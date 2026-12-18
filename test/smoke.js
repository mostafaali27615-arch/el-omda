'use strict';

/**
 * اختبار سريع بيشغّل ٤ لاعبين حقيقيين على السيرفر ويتأكد من:
 * - إنشاء غرفة والانضمام بكود
 * - إعادة الاتصال بنفس اللاعب
 * - سرية الكلمة في وضع "بدون كلام" (اللاعب اللي بيمثل بس بيشوفها)
 * - النقاط وتغيير الأدوار وانتقال صلاحية صاحب الغرفة
 * - إجابة الأسئلة، القفل بعد الإجابة، وكشف الإجابة
 *
 * التشغيل: السيرفر لازم يكون شغال، بعدين: node test/smoke.js
 */

const { EventEmitter } = require('events');
const TRIVIA_BANK = require('../data/trivia');
const SCRAMBLE_BANK = require('../data/scramble');

const WS_URL = process.env.WS_URL || 'ws://127.0.0.1:3000/ws';
const HTTP_BASE = WS_URL.replace(/^ws/, 'http').replace(/\/ws$/, '');

let passed = 0;
let failed = 0;

function ok(condition, label) {
  if (condition) {
    passed += 1;
    console.log('  \u2713 ' + label);
  } else {
    failed += 1;
    console.error('  \u2717 ' + label);
  }
}

function section(title) {
  console.log('\n' + title);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(fn, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await delay(150);
  }
  throw new Error('مهلة انتظار: ' + label);
}

class Client extends EventEmitter {
  constructor(name) {
    super();
    this.name = name;
    this.state = null;
    this.joined = null;
    this.errors = [];
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(WS_URL);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error(this.name + ': فشل الاتصال')), 5000);

      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error(this.name + ': خطأ في الاتصال'));
      };
      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'state') {
          this.state = msg;
          this.emit('state', msg);
        } else {
          if (msg.type === 'joined') this.joined = msg;
          if (msg.type === 'error') this.errors.push(msg.message);
          this.emit('msg', msg);
        }
      };
      ws.onclose = () => {
        this.closed = true;
        this.emit('gone');
      };
    });
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }

  waitState(predicate, label, timeout) {
    // TEST_TIMEOUT بيرفع كل المهل (مفيد لما نختبر على سيرفر بعيد)
    const limit = Math.max(timeout || 20000, Number(process.env.TEST_TIMEOUT) || 0);
    if (this.state && predicate(this.state)) return Promise.resolve(this.state);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off('state', handler);
        reject(new Error('مهلة انتظار الحالة: ' + (label || '')));
      }, limit);
      const handler = (state) => {
        if (predicate(state)) {
          clearTimeout(timer);
          this.off('state', handler);
          resolve(state);
        }
      };
      this.on('state', handler);
    });
  }
}

async function makeClient(name) {
  const c = new Client(name);
  await c.connect();
  return c;
}

function correctIndexOf(state) {
  const question = state.trivia.question;
  const source = TRIVIA_BANK.find((q) => q.text === question.text);
  if (!source) return -1;
  const correctText = source.options[source.correct];
  return question.options.indexOf(correctText);
}

async function main() {
  const clients = [];

  // -----------------------------------------------------------------
  section('١) الاتصال وإنشاء الغرفة');
  const host = await makeClient('host');
  clients.push(host);
  host.send({ type: 'room:create', name: 'أحمد', token: 'tok-host' });

  const hostState = await host.waitState((s) => s.phase === 'lobby' && s.players.length === 1, 'لوبي بس');
  const code = hostState.code;
  ok(/^[A-Z0-9]{4}$/.test(code), 'كود الغرفة ٤ حروف: ' + code);
  ok(hostState.you.isHost === true, 'اللي عمل الغرفة بقى صاحبها');
  ok(hostState.canStart === false, 'مش بيبدأ لوحده');

  // -----------------------------------------------------------------
  section('٢) الانضمام بكود');
  const p2 = await makeClient('p2');
  const p3 = await makeClient('p3');
  const p4 = await makeClient('p4');
  clients.push(p2, p3, p4);

  p2.send({ type: 'room:join', code: code, name: 'منى', token: 'tok-p2' });
  p3.send({ type: 'room:join', code: code.toLowerCase(), name: 'كريم', token: 'tok-p3' });
  p4.send({ type: 'room:join', code: code, name: 'سارة', token: 'tok-p4' });

  await host.waitState((s) => s.players.length === 4, '٤ لاعبين');
  ok(host.state.players.length === 4, 'الغرفة فيها ٤ لاعبين');

  const teamA = host.state.players.filter((p) => p.team === 'A').length;
  const teamB = host.state.players.filter((p) => p.team === 'B').length;
  ok(teamA === 2 && teamB === 2, 'الفرق متوازنة (٢ / ٢)');
  ok(host.state.canStart === true, 'الغرفة جاهزة للبدء');

  // كود غلط
  const stranger = await makeClient('stranger');
  stranger.send({ type: 'room:join', code: 'ZZZZ', name: 'غريب', token: 'tok-x' });
  await delay(300);
  ok(stranger.errors.length > 0, 'كود غلط بيرجع رسالة خطأ');
  stranger.close();

  // -----------------------------------------------------------------
  section('٣) إعادة الاتصال بنفس اللاعب');
  const p5 = await makeClient('p5');
  p5.send({ type: 'room:join', code: code, name: 'يوسف', token: 'tok-p5' });
  const s5 = await p5.waitState((s) => s.players.length === 5, 'خمسة لاعبين');
  const p5id = s5.you.id;
  p5.close();
  await delay(250);

  const p5b = await makeClient('p5b');
  p5b.send({ type: 'room:join', code: code, name: 'يوسف', token: 'tok-p5' });
  const s5b = await p5b.waitState((s) => s.players.length === 5, 'رجوع اللاعب');
  ok(s5b.you.id === p5id, 'نفس اللاعب رجع بنفس الـ id');
  p5b.send({ type: 'room:leave' });
  await host.waitState((s) => s.players.length === 4, 'رجوع لـ٤ لاعبين');

  // -----------------------------------------------------------------
  section('٤) ضبط اللعبة والبدء');
  const wrongHost = p2;
  wrongHost.send({ type: 'game:start' });
  let blockedStart = false;
  try {
    await waitUntil(
      () => wrongHost.errors.some((e) => e.includes('صاحب الغرفة')),
      'رسالة منع البدء',
      10000
    );
    blockedStart = true;
  } catch (err) {
    blockedStart = false;
  }
  ok(blockedStart, 'غير صاحب الغرفة ما يقدرش يبدأ');

  host.send({
    type: 'settings:update',
    settings: {
      mode: 'charades',
      charadeSeconds: 30,
      turnsPerTeam: 1,
      charadeCategories: ['فيلم عربي']
    }
  });
  await host.waitState(
    (s) =>
      s.settings.mode === 'charades' &&
      s.settings.turnsPerTeam === 1 &&
      s.settings.charadeCategories.length === 1,
    'الإعدادات اتحدثت'
  );
  ok(host.state.settings.charadeSeconds === 30, 'مدة الدور اتظبطت');
  ok(
    host.state.settings.charadeCategories[0] === 'فيلم عربي',
    'اختيار الفئات اتسجل (فيلم عربي بس)'
  );
  ok(
    Array.isArray(host.state.charadeCategoryMeta) && host.state.charadeCategoryMeta.length >= 6,
    'قايمة الفئات المتاحة وصلت للواجهة'
  );
  ok(host.state.settings.autoMute === true, 'الكتم التلقائي للصوت مفعّل افتراضيًا في بدون كلام');

  host.send({ type: 'game:start' });
  await host.waitState((s) => s.phase === 'charades', 'بداية بدون كلام');
  ok(host.state.phase === 'charades', 'اللعبة بدأت في وضع بدون كلام');
  ok(host.state.charades.turnNumber === 1, 'الدور الأول');
  ok(host.state.charades.team === 'A', 'الفريق الأحمر بيبدأ');

  // -----------------------------------------------------------------
  section('٥) سرية الكلمة');
  await p2.waitState((s) => s.phase === 'charades', 'اللاعب التاني شاف البداية');

  await Promise.all(
    [host, p2, p3, p4].map((c) => c.waitState((s) => s.phase === 'charades', c.name + ' في الدور'))
  );

  const actor = [host, p2, p3, p4].find((c) => c.state.charades.youAreActor);
  ok(!!actor, 'فيه لاعب واحد بس بيمثل');
  ok(
    [host, p2, p3, p4].filter((c) => c.state.charades.youAreActor).length === 1,
    'لاعب واحد بالظبط شايف إنه بيمثل'
  );
  const others = [host, p2, p3, p4].filter((c) => c !== actor);
  ok(actor.state.charades.word && actor.state.charades.word.text.length > 0, 'اللي بيمثل شايف الكلمة');
  ok(
    actor.state.charades.word.category === 'فيلم عربي',
    'الكلمة جت من الفئة المختارة بس (فيلم عربي)'
  );
  ok(
    others.every((c) => c.state.charades.word === null),
    'الباقي مش شايفين الكلمة خالص'
  );
  ok(
    others.every((c) => c.state.charades.actorName === actor.state.you.name),
    'الباقي عارفين مين اللي بيمثل'
  );

  // -----------------------------------------------------------------
  section('٦) النقاط والتخطي وتغيير الدور');
  const firstWord = actor.state.charades.word.text;
  actor.send({ type: 'charades:correct' });

  const scored = await p2.waitState((s) => s.charades && s.scores.A + s.scores.B > 0, 'أول نقطة');
  ok(scored.scores.A + scored.scores.B === 1, 'النقطة اتحسبت');
  await actor.waitState((s) => s.charades.word && s.charades.word.text !== firstWord, 'كلمة جديدة');
  ok(actor.state.charades.word.text !== firstWord, 'الكلمة اتغيرت بعد ما عداها');

  const skipsBefore = actor.state.charades.skipsLeft;
  actor.send({ type: 'charades:skip' });
  await actor.waitState((s) => s.charades.skipsLeft === skipsBefore - 1, 'تخطي');
  ok(actor.state.charades.skipsLeft === skipsBefore - 1, 'التخطي نقص واحد');

  // غير اللي بيمثل ما يقدرش ينقط
  others[0].send({ type: 'charades:correct' });
  await delay(250);
  ok(others[0].state.scores.A + others[0].state.scores.B === 1, 'اللي مش بيمثل ما يقدرش ينقط');

  // خروج اللي بيمثل بيخلص الدور
  const firstActorName = actor.state.you.name;
  const remaining = others.slice();
  actor.close();

  const turn2 = await remaining[0].waitState(
    (s) => s.phase === 'charades' && s.charades.turnNumber === 2,
    'الدور التاني'
  );
  ok(turn2.charades.turnNumber === 2, 'الدور اتغير للتاني بعد خروج ' + firstActorName);
  ok(turn2.charades.team === 'B', 'الفريق التاني بياخد الدور');

  // نستنى كل اللاعبين يستلموا حالة الدور التاني (مهم على سيرفر بعيد)
  await Promise.all(
    remaining.map((c) =>
      c.waitState(
        (s) => s.phase === 'charades' && s.charades && s.charades.turnNumber === 2,
        'الدور التاني عند ' + c.name,
        20000
      )
    )
  );

  const actor2 = remaining.find((c) => c.state.charades.youAreActor);
  ok(!!actor2, 'فيه لاعب من الفريق التاني بيمثل');
  ok(actor2 && actor2.state.charades.word !== null, 'اللاعب الجديد شايف كلمته');

  // -----------------------------------------------------------------
  section('٧) نهاية اللعبة وانتقال الملكية');
  actor2.close();
  const hostNow = remaining.find((c) => c !== actor2);
  const results = await hostNow.waitState((s) => s.phase === 'results', 'النتيجة', 8000);
  ok(results.phase === 'results', 'اللعبة خلصت بعد آخر دور');
  ok(results.results && results.results.scores.A === 1, 'النتيجة محفوظة صح');
  ok(results.results.winner === 'A', 'الفريق اللي نقّط هو اللي كسب');
  ok(results.results.charadesHistory.length === 2, 'سجل الأدوار فيه دورين');
  let hostMoved = false;
  try {
    await hostNow.waitState((s) => s.you.isHost === true, 'انتقال ملكية الغرفة');
    hostMoved = true;
  } catch (err) {
    hostMoved = false;
  }
  ok(hostMoved, 'الملكية انتقلت لآخر لاعب متصل');

  // -----------------------------------------------------------------
  section('٨) وضع الأسئلة');
  hostNow.send({ type: 'game:lobby' });
  await hostNow.waitState((s) => s.phase === 'lobby', 'رجوع اللوبي');
  ok(hostNow.state.phase === 'lobby', 'رجعنا اللوبي');

  const players = remaining.filter((c) => c !== actor2);
  ok(players.length === 2, 'فاضل لاعبين متصلين');

  hostNow.send({
    type: 'settings:update',
    settings: { mode: 'trivia', triviaQuestions: 3, triviaSeconds: 10 }
  });
  await hostNow.waitState((s) => s.settings.mode === 'trivia', 'وضع الأسئلة');
  ok(hostNow.state.settings.mode === 'trivia', 'اتحول لوضع الأسئلة');

  hostNow.send({ type: 'game:start' });
  await hostNow.waitState((s) => s.phase === 'trivia' && s.trivia && s.trivia.question, 'أول سؤال');
  ok(hostNow.state.phase === 'trivia', 'الأسئلة بدأت');
  ok(hostNow.state.trivia.index === 1, 'السؤال الأول');
  ok(hostNow.state.trivia.question.options.length === 4, '٤ اختيارات');
  ok(hostNow.state.trivia.question.correctIndex === undefined, 'الإجابة الصح مش مبعوتة للعميل');

  const other = players.find((c) => c !== hostNow);
  await other.waitState((s) => s.phase === 'trivia' && s.trivia && s.trivia.question, 'السؤال عند التاني');
  const q1 = correctIndexOf(hostNow.state);
  ok(q1 >= 0, 'الاختبار عرف الإجابة الصح من البنك');

  const wrongIndex = [0, 1, 2, 3].find((i) => i !== q1);
  other.send({ type: 'trivia:answer', index: wrongIndex });
  await other.waitState((s) => s.trivia.youAnswered, 'إجابة غلط');
  ok(other.state.trivia.youAnswered === true, 'اللاعب اتقفل بعد إجابة غلط');
  ok(other.state.trivia.youAnswered && other.state.trivia.answeredCount === 1, 'العداد زاد');
  ok(other.state.trivia.reveal === null, 'الإجابة مش اتكشفت');

  other.send({ type: 'trivia:answer', index: q1 });
  await delay(200);
  ok(other.state.trivia.reveal === null, 'ما ينفعش يجاوب تاني بعد القفل');

  hostNow.send({ type: 'trivia:answer', index: q1 });
  const revealed = await hostNow.waitState((s) => s.trivia.reveal, 'كشف الإجابة');
  ok(revealed.trivia.reveal.winnerName === hostNow.state.you.name, 'أول واحد يجاوب صح بياخد النقطة');
  ok(revealed.scores.A + revealed.scores.B === 1, 'النقطة اتحسبت في الأسئلة');

  const q2state = await hostNow.waitState((s) => s.trivia.index === 2 && s.trivia.question, 'السؤال التاني', 8000);
  ok(q2state.trivia.index === 2, 'السؤال التاني بدأ لوحده');

  const q2 = correctIndexOf(q2state);
  await delay(150);
  hostNow.send({ type: 'trivia:answer', index: q2 });
  const q2reveal = await hostNow.waitState((s) => s.trivia.reveal && s.trivia.index === 2, 'كشف التاني', 5000);
  ok(q2reveal.trivia.reveal.timedOut === false, 'التاني اتجاوب');

  const q3state = await hostNow.waitState((s) => s.trivia.index === 3 && s.trivia.question, 'السؤال التالت', 8000);
  const q3 = correctIndexOf(q3state);
  await delay(150);
  hostNow.send({ type: 'trivia:answer', index: q3 });

  const finalState = await hostNow.waitState((s) => s.phase === 'results', 'نهاية الأسئلة', 9000);
  ok(finalState.phase === 'results', 'الأسئلة خلصت بعد ٣ أسئلة');
  ok(finalState.results.mode === 'trivia', 'النتيجة بتاعة وضع الأسئلة');
  ok(finalState.results.scores.A + finalState.results.scores.B === 3, 'كل النقاط اتحسبت');
  ok(finalState.results.triviaHistory.length === 3, 'السجل فيه ٣ أسئلة');

  // -----------------------------------------------------------------
  section('٩) التحقق من الملفات والحالة');
  const res = await fetch(HTTP_BASE + '/health');
  const health = await res.json();
  ok(health.ok === true, 'سيرفر الصحة شغال (غرف: ' + health.rooms + ')');

  const page = await fetch(HTTP_BASE + '/');
  const html = await page.text();
  ok(page.status === 200 && html.includes('العمدة'), 'الصفحة الرئيسية بتخدم');

  // -----------------------------------------------------------------
  section('١٠) وضع «آه ولا لأ» (أسئلة آه/لأ)');
  const h1 = await makeClient('h1');
  const h2 = await makeClient('h2');
  h1.send({ type: 'room:create', name: 'سامي', token: 'tok-h1' });
  const h1state = await h1.waitState((s) => s.phase === 'lobby' && s.players.length === 1, 'غرفة سامي');
  h2.send({ type: 'room:join', code: h1state.code, name: 'نوره', token: 'tok-h2' });
  await h1.waitState((s) => s.players.length === 2, 'نوره دخلت');

  h1.send({
    type: 'settings:update',
    settings: { mode: 'twenty', turnsPerTeam: 1, twentyCategories: ['فاكهة'] }
  });
  const ts = await h1.waitState((s) => s.settings.mode === 'twenty', 'وضع آه ولا لأ');
  ok(ts.settings.mode === 'twenty', 'الوضع اتغيّر لآه ولا لأ');
  ok(ts.settings.charadeSeconds === 120, 'المدة الافتراضية دقيقتين (' + ts.settings.charadeSeconds + ' ث)');
  ok(ts.canStart === true, 'الغرفة جاهزة للبدء في الوضع الجديد');
  ok(ts.settings.twentyCategories.length === 1, 'اختيار فئات «آه ولا لأ» اتسجل (فاكهة بس)');

  h1.send({ type: 'game:start' });
  const tstart = await h1.waitState((s) => s.phase === 'charades', 'بداية آه ولا لأ');
  ok(tstart.charades.kind === 'twenty', 'المحرك شغال بوضع twenty');

  await h2.waitState((s) => s.phase === 'charades' && s.charades, 'نوره في الجولة');
  const knower = [h1, h2].find((c) => c.state.charades.youAreActor);
  const asker = [h1, h2].find((c) => c !== knower);
  ok(!!knower, 'فيه واحد شايف الكارت');
  ok(knower.state.charades.word && knower.state.charades.word.text.length > 0, 'صاحب الكارت شايف الاسم');
  ok(asker.state.charades.word === null, 'الباقي مش شايفين الاسم');
  ok(
    asker.state.charades.category === knower.state.charades.word.category,
    'الفئة (مثلًا «لاعب كرة قدم») ظاهرة للكل عشان يعرفوا يسألوا'
  );
  ok(
    knower.state.charades.word.category === 'فاكهة',
    'الكارت جاي من الفئة المختارة (فاكهة)'
  );
  ok(!!knower.state.charades.word.hint, 'صاحب الكارت شايف معلومة مساعدة (hint)');
  ok(asker.state.charades.word === null, 'المعلومة المساعدة مش مبعوتة للباقي');
  ok(
    asker.state.charades.youAreActor === false,
    'اللي بيسأل عارف إنه مش صاحب الكارت'
  );

  knower.send({ type: 'charades:correct' });
  const tscore = await asker.waitState((s) => s.scores.A + s.scores.B === 1, 'نقطة آه ولا لأ');
  ok(tscore.scores.A + tscore.scores.B === 1, 'النقطة اتحسبت في الوضع الجديد');

  h1.send({ type: 'game:stop' });
  const tdone = await h1.waitState((s) => s.phase === 'results', 'نهاية آه ولا لأ');
  ok(tdone.results.kind === 'twenty', 'النتيجة مسجلة بإنها آه ولا لأ');
  h1.close();
  h2.close();

  // -----------------------------------------------------------------
  section('١١) وضع «معكوسة» (ترتيب الحروف)');
  const s1 = await makeClient('s1');
  const s2 = await makeClient('s2');
  s1.send({ type: 'room:create', name: 'طارق', token: 'tok-s1' });
  const s1state = await s1.waitState((st) => st.phase === 'lobby' && st.players.length === 1, 'غرفة طارق');
  s2.send({ type: 'room:join', code: s1state.code, name: 'هالة', token: 'tok-s2' });
  await s1.waitState((st) => st.players.length === 2, 'هالة دخلت');

  s1.send({
    type: 'settings:update',
    settings: { mode: 'scramble', turnsPerTeam: 1, charadeSeconds: 120 }
  });
  await s1.waitState((st) => st.settings.mode === 'scramble', 'وضع معكوسة');
  s1.send({ type: 'game:start' });

  const scStart = await s1.waitState(
    (st) => st.phase === 'charades' && st.charades && st.charades.scrambled,
    'بداية معكوسة',
    6000
  );
  ok(scStart.charades.kind === 'scramble', 'المحرك شغال بوضع scramble');
  await s2.waitState((st) => st.phase === 'charades' && st.charades, 'هالة في الجولة');

  ok(Array.isArray(scStart.charades.scrambled), 'الفريق صاحب الدور شايف الحروف');
  ok(
    scStart.charades.scrambled.every((w) => Array.isArray(w) && w.length > 0),
    'الحروف متقسمة كلمات'
  );
  ok(scStart.charades.word === null, 'الإجابة نفسها مش مبعوتة للفريق صاحب الدور');
  ok(s2.state.charades.scrambled === null, 'الفريق التاني مش شايف الحروف خالص');
  ok(s2.state.charades.word === null, 'ومش شايف الإجابة');

  // نتأكد إن الحروف فعلاً بتخص كلمة من البنك
  const key = (w) => Array.from(w).sort().join('');
  const target = scStart.charades.scrambled.map((w) => key(w.join(''))).join('|');
  const candidates = SCRAMBLE_BANK.filter(
    (item) => item.text.split(/\s+/).map(key).join('|') === target
  );
  ok(candidates.length >= 1, 'الحروف المبعوترة بتطابق كلمة حقيقية من البنك');

  s1.send({ type: 'scramble:answer', text: 'حاجة غلط خالص' });
  await delay(300);
  ok(s1.errors.some((e) => e.includes('مش دي')), 'الإجابة الغلط بترجع رسالة');

  const cardBefore = scStart.charades.cardNo;
  s1.send({ type: 'scramble:answer', text: candidates[0].text });
  const scScored = await s1.waitState(
    (st) => st.charades && st.charades.cardNo > cardBefore,
    'كارت جديد بعد الإجابة الصح',
    5000
  );
  ok(scScored.scores.A + scScored.scores.B === 1, 'الإجابة الصح حسبت نقطة');
  ok(scScored.charades.cardNo === cardBefore + 1, 'الكارت اتغير بعد الحل');

  const scSkipsBefore = scScored.charades.skipsLeft;
  s2.send({ type: 'charades:skip' });
  await delay(250);
  ok(s1.state.charades.skipsLeft === scSkipsBefore, 'الفريق التاني مش قادر يتخطى');
  s1.send({ type: 'charades:skip' });
  const scSkipped = await s1.waitState(
    (st) => st.charades.skipsLeft === scSkipsBefore - 1,
    'تخطي',
    3000
  );
  ok(scSkipped.charades.skipsLeft === scSkipsBefore - 1, 'الفريق صاحب الدور يقدر يتخطى');

  // عداد الكارت: الكارت بيتغير لوحده
  s1.send({ type: 'game:stop' });
  await s1.waitState((st) => st.phase === 'results', 'نهاية معكوسة');
  s1.send({ type: 'game:lobby' });
  await s1.waitState((st) => st.phase === 'lobby', 'رجوع اللوبي');
  s1.send({ type: 'settings:update', settings: { cardSeconds: 5 } });
  await s1.waitState((st) => st.settings.cardSeconds === 5, 'عداد الكارت');
  s1.send({ type: 'game:start' });

  const timed = await s1.waitState(
    (st) => st.phase === 'charades' && st.charades && st.charades.cardEndsAt > 0,
    'عداد شغال',
    4000
  );
  ok(timed.charades.cardDurationMs === 5000, 'عداد الكارت ٥ ثواني');
  const autoBefore = timed.charades.cardNo;
  const autoAfter = await s1.waitState(
    (st) => st.charades && st.charades.cardNo > autoBefore,
    'الكارت اتغير لوحده',
    9000
  );
  ok(autoAfter.charades.cardNo > autoBefore, 'الكارت بيتغير لوحده لما العداد يخلص');

  // معكوسة بالترتيب + الإجابة بالكلام
  s1.send({ type: 'game:stop' });
  await s1.waitState((st) => st.phase === 'results', 'نهاية الجولة');
  s1.send({ type: 'game:lobby' });
  await s1.waitState((st) => st.phase === 'lobby', 'لوبي تاني');
  s1.send({
    type: 'settings:update',
    settings: { cardSeconds: 0, scrambleOrder: 'reverse', scrambleAnswer: 'say' }
  });
  const revSettings = await s1.waitState(
    (st) => st.settings.scrambleOrder === 'reverse' && st.settings.scrambleAnswer === 'say',
    'إعدادات الترتيب والكلام'
  );
  ok(revSettings.settings.scrambleOrder === 'reverse', 'الترتيب اتظبط على «معكوسة بس»');
  ok(revSettings.settings.scrambleAnswer === 'say', 'الإجابة اتظبطت على «بالكلام»');

  s1.send({ type: 'game:start' });
  const rev = await s1.waitState(
    (st) => st.phase === 'charades' && st.charades && st.charades.scrambled,
    'بداية معكوسة بالترتيب',
    6000
  );
  ok(rev.charades.answerMode === 'say', 'الشاشة عارفة إن الإجابة بالكلام');
  ok(rev.charades.letterOrder === 'reverse', 'الشاشة عارفة إن الحروف معكوسة بالترتيب');

  const revTarget = rev.charades.scrambled.map((w) => key(w.join(''))).join('|');
  const revCandidates = SCRAMBLE_BANK.filter(
    (item) => item.text.split(/\s+/).map(key).join('|') === revTarget
  );
  const exactReverse = revCandidates.some((item) =>
    item.text
      .split(/\s+/)
      .every((w, i) => rev.charades.scrambled[i].join('') === Array.from(w).reverse().join(''))
  );
  ok(exactReverse, 'الحروف معكوسة بالترتيب بالظبط زي ما المستخدم طلب (مصر → ر ص م)');

  const revScoreBefore = rev.scores.A + rev.scores.B;
  s2.send({ type: 'charades:correct' });
  await delay(300);
  ok(s1.state.scores.A + s1.state.scores.B === revScoreBefore, 'الفريق التاني مش قادر ينقّط');
  s1.send({ type: 'charades:correct' });
  const revScored = await s1.waitState(
    (st) => st.scores.A + st.scores.B > revScoreBefore,
    'نقطة بالكلام',
    4000
  );
  ok(revScored.scores.A + revScored.scores.B === revScoreBefore + 1, 'دوسة «قالوها صح» حسبت النقطة');

  s1.close();
  s2.close();

  for (const c of clients) c.close();

  console.log('\n' + '='.repeat(46));
  console.log('نجح: ' + passed + '   |   فشل: ' + failed);
  console.log('='.repeat(46) + '\n');
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\n💥 الاختبار وقع:', err.message);
  process.exit(1);
});
