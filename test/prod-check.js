'use strict';

/**
 * اختبار "دخان" على سيرفر منشور فعليًا (مش محلي).
 * بيلعب جولة قصيرة في الأوضاع الأربعة من غير خطوات خروج/انقطاع،
 * عشان يبقى مستقل عن تأخير الـ Proxy.
 *
 * التشغيل:
 *   WS_URL=wss://your-app.onrender.com/ws node test/prod-check.js
 */

const TRIVIA_BANK = require('../data/trivia');
const SCRAMBLE_BANK = require('../data/scramble');

const WS_URL = process.env.WS_URL || 'wss://el-omda.onrender.com/ws';
const TIMEOUT = Number(process.env.TEST_TIMEOUT) || 30000;

let passed = 0;
let failed = 0;

function ok(cond, label) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + label);
  } else {
    failed++;
    console.error('  ✗ ' + label);
  }
}

function section(t) {
  console.log('\n' + t);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name;
    this.state = null;
    this.waiters = [];
    this.errors = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(WS_URL);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error(this.name + ': فشل الاتصال')), 15000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error(this.name + ': خطأ اتصال'));
      };
      ws.onmessage = (ev) => {
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.type === 'state') {
          this.state = m;
          this.waiters = this.waiters.filter((w) => {
            if (w.pred(m)) {
              w.resolve(m);
              return false;
            }
            return true;
          });
        } else if (m.type === 'error') {
          this.errors.push(m.message);
        }
      };
    });
  }

  send(o) {
    this.ws.send(JSON.stringify(o));
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }

  wait(pred, label) {
    if (this.state && pred(this.state)) return Promise.resolve(this.state);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('مهلة: ' + label)), TIMEOUT);
      this.waiters.push({
        pred,
        resolve: (s) => {
          clearTimeout(timer);
          resolve(s);
        }
      });
    });
  }
}

const key = (w) => Array.from(w).sort().join('');

function findScrambleAnswer(scrambled) {
  const target = scrambled.map((w) => key(w.join(''))).join('|');
  return SCRAMBLE_BANK.find(
    (item) => item.text.split(/\s+/).map(key).join('|') === target
  );
}

function findTriviaIndex(state) {
  const q = state.trivia.question;
  const src = TRIVIA_BANK.find((x) => x.text === q.text);
  if (!src) return -1;
  return q.options.indexOf(src.options[src.correct]);
}

async function main() {
  console.log('السيرفر: ' + WS_URL);
  const clients = [];
  const names = ['أحمد', 'منى', 'كريم', 'سارة'];

  section('٠) الاتصال والسيرفر');
  for (let i = 0; i < 4; i++) {
    const c = new Client(names[i]);
    let connected = false;
    for (let attempt = 1; attempt <= 3 && !connected; attempt++) {
      try {
        await c.connect();
        connected = true;
      } catch (err) {
        if (attempt === 3) throw err;
        await sleep(1000);
      }
    }
    clients.push(c);
    await sleep(300);
  }
  ok(true, '٤ اتصالات WebSocket اتعملوا');

  const [host, p2, p3, p4] = clients;
  host.send({ type: 'room:create', name: names[0], token: 'prod-' + Date.now() });
  await host.wait((s) => s.phase === 'lobby', 'غرفة');
  const code = host.state.code;
  ok(/^[A-Z0-9]{4}$/.test(code), 'الغرفة اتعملت بكود ' + code);

  for (let i = 1; i < 4; i++) {
    clients[i].send({ type: 'room:join', code, name: names[i], token: 'prod-' + i + '-' + Date.now() });
    await clients[i].wait((s) => s.phase === 'lobby', 'دخول ' + names[i]);
  }
  await host.wait((s) => s.players.length === 4, '٤ لاعبين');
  ok(host.state.players.length === 4, 'الأربعة جوه الغرفة');

  // ---------------------------------------------------------------- بدون كلام
  section('١) بدون كلام');
  host.send({ type: 'settings:update', settings: { mode: 'charades', charadesSeconds: 60, charadeSeconds: 60, turnsPerTeam: 1 } });
  await host.wait((s) => s.settings.mode === 'charades', 'الإعدادات');
  host.send({ type: 'game:start' });
  await Promise.all(clients.map((c) => c.wait((s) => s.phase === 'charades', 'بداية بدون كلام')));
  ok(true, 'اللعبة بدأت');

  const actor = clients.find((c) => c.state.charades.youAreActor);
  ok(!!actor, 'فيه لاعب واحد شايف الكلمة');
  ok(actor.state.charades.word && actor.state.charades.word.text.length > 0, 'الكلمة مخفية عن الباقي');
  ok(
    clients.filter((c) => c !== actor).every((c) => c.state.charades.word === null),
    'الباقي مش شايفين الكلمة'
  );

  actor.send({ type: 'charades:correct' });
  await host.wait((s) => s.scores.A + s.scores.B === 1, 'أول نقطة');
  ok(true, 'النقطة اتحسبت');
  await sleep(700); // السيرفر بيرفض أي دوسة في خلال ٣٠٠ مللي (حماية من الدبل كليك)
  actor.send({ type: 'charades:correct' });
  await host.wait((s) => s.scores.A + s.scores.B === 2, 'تاني نقطة');
  ok(true, 'تاني نقطة اتحسبت');

  host.send({ type: 'game:stop' });
  await host.wait((s) => s.phase === 'results', ' résultat');
  ok(host.state.results.scores.A + host.state.results.scores.B === 2, 'النتيجة اتسجلت صح');

  // ---------------------------------------------------------------- أسئلة
  section('٢) أسئلة');
  host.send({ type: 'game:lobby' });
  await host.wait((s) => s.phase === 'lobby', 'لوبي');
  host.send({ type: 'settings:update', settings: { mode: 'trivia', triviaQuestions: 3, triviaSeconds: 20 } });
  await host.wait((s) => s.settings.mode === 'trivia', 'وضع الأسئلة');
  host.send({ type: 'game:start' });
  await host.wait((s) => s.phase === 'trivia' && s.trivia.question, 'سؤال أول');

  const idx = findTriviaIndex(host.state);
  ok(idx >= 0, 'السؤال وصل والإجابة مش مكشوفة');
  host.send({ type: 'trivia:answer', index: idx });
  const revealed = await host.wait((s) => s.trivia.reveal, 'كشف');
  ok(revealed.trivia.reveal.winnerName === host.state.you.name, 'أول واحد جاوب صح خد النقطة');
  ok(revealed.scores.A + revealed.scores.B === 1, 'نقطة الأسئلة اتحسبت');

  host.send({ type: 'game:stop' });
  await host.wait((s) => s.phase === 'results', 'نهاية الأسئلة');

  // ---------------------------------------------------------------- آه ولا لأ
  section('٣) آه ولا لأ');
  host.send({ type: 'game:lobby' });
  await host.wait((s) => s.phase === 'lobby', 'لوبي');
  host.send({ type: 'settings:update', settings: { mode: 'twenty', turnsPerTeam: 1 } });
  await host.wait((s) => s.settings.mode === 'twenty', 'وضع آه ولا لأ');
  host.send({ type: 'game:start' });
  await Promise.all(clients.map((c) => c.wait((s) => s.phase === 'charades' && s.charades, 'بداية آه ولا لأ')));
  const knower = clients.find((c) => c.state.charades.youAreActor);
  ok(!!knower, 'فيه صاحب كارت');
  ok(knower.state.charades.word && knower.state.charades.word.text.length > 0, 'صاحب الكارت شايف الاسم');
  ok(
    knower.state.charades.category &&
      clients.filter((c) => c !== knower).every((c) => c.state.charades.category === knower.state.charades.category),
    'الفئة ظاهرة للكل'
  );
  ok(clients.filter((c) => c !== knower).every((c) => c.state.charades.word === null), 'الاسم مخفي');
  knower.send({ type: 'charades:correct' });
  await host.wait((s) => s.scores.A + s.scores.B === 1, 'نقطة');
  ok(true, 'النقطة اتحسبت في آه ولا لأ');

  // ---------------------------------------------------------------- معكوسة
  section('٤) معكوسة');
  host.send({ type: 'game:stop' });
  await host.wait((s) => s.phase === 'results', 'نهاية');
  host.send({ type: 'game:lobby' });
  await host.wait((s) => s.phase === 'lobby', 'لوبي');
  host.send({ type: 'settings:update', settings: { mode: 'scramble', scrambleOrder: 'shuffled', scrambleAnswer: 'type', turnsPerTeam: 1, charadeSeconds: 90 } });
  await host.wait((s) => s.settings.mode === 'scramble', 'وضع معكوسة');
  host.send({ type: 'game:start' });

  await host.wait((s) => s.phase === 'charades' && s.charades, 'بداية معكوسة');
  await sleep(1500); // فرصة لباقي اللاعبين يستلموا التحديث عبر النت
  console.log(
    '   (تشخيص) ' +
      clients.map((c) => c.name + '=' + (c.state ? c.state.phase : '?') + (c.state && c.state.charades ? '/' + c.state.charades.kind : '')).join('، ')
  );
  const withState = clients.filter((c) => c.state && c.state.charades);
  const teamMate = withState.find((c) => c.state.charades.scrambled);
  ok(!!teamMate, 'الفريق شايف الحروف');
  if (!teamMate) throw new Error('مفيش لاعب مستلم حالة الحروف');

  const answer = findScrambleAnswer(teamMate.state.charades.scrambled);
  ok(!!answer, 'الحروف بتطابق كلمة من البنك');
  const sameTeam = withState.filter((c) => c.state.charades.youAreTeam);
  const otherTeam = withState.filter((c) => !c.state.charades.youAreTeam);
  ok(otherTeam.every((c) => c.state.charades.scrambled === null), 'الفريق التاني مش شايف الحروف');

  const solver = sameTeam[0];
  solver.send({ type: 'scramble:answer', text: 'إجابة غلط' });
  await sleep(600);
  ok(solver.errors.some((e) => e.includes('مش دي')), 'الإجابة الغلط اترفضت');

  solver.send({ type: 'scramble:answer', text: answer.text });
  await host.wait((s) => s.scores.A + s.scores.B === 1, 'نقطة معكوسة');
  ok(true, 'حل المعكوسة حسب نقطة');

  host.send({ type: 'game:stop' });
  await host.wait((s) => s.phase === 'results', 'النهاية');
  ok(host.state.results.kind === 'scramble', 'النتيجة مسجلة صح');

  console.log('\n' + '='.repeat(46));
  console.log('نجح: ' + passed + '   |   فشل: ' + failed);
  console.log('='.repeat(46) + '\n');
  for (const c of clients) c.close();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\n💥 ' + err.message);
  if (err && err.stack) console.error(err.stack.split('\n').slice(1, 4).join('\n'));
  process.exit(1);
});
