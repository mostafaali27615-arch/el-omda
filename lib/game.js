'use strict';

/**
 * منطق الغرف واللعبة.
 * كل حاجة بتشتغل على السيرفر، والعميل بيستقبل حالة (state) مخصصة لكل لاعب،
 * عشان كلمة "بدون كلام" متتبعتش غير للّي بيمثل بس.
 */

const CHARADES = require('../data/charades');
const TRIVIA = require('../data/trivia');
const TWENTYQ = require('../data/twentyq');
const SCRAMBLE = require('../data/scramble');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TEAM_NAMES = { A: 'الفريق الأحمر', B: 'الفريق الأزرق' };
const MAX_PLAYERS = 16;
const SKIPS_PER_TURN = 3;
const TRIVIA_REVEAL_MS = 4000;
const ACTOR_GRACE_MS = 6000;

// فئات بنك "بدون كلام"
const CHARADE_CATEGORY_META = [
  { key: 'فيلم عربي', label: 'فيلم عربي', icon: '🎬' },
  { key: 'فيلم أجنبي', label: 'فيلم أجنبي', icon: '🍿' },
  { key: 'مسلسل عربي', label: 'مسلسل عربي', icon: '📺' },
  { key: 'مسلسل أجنبي', label: 'مسلسل أجنبي', icon: '📡' },
  { key: 'مسرحية عربية', label: 'مسرحية عربية', icon: '🎭' },
  { key: 'مسرحية أجنبية', label: 'مسرحية أجنبية', icon: '🎪' },
  { key: 'شخصية', label: 'شخصية', icon: '⭐' }
];

// فئات كروت "آه ولا لأ"
const TWENTY_CATEGORY_META = [
  { key: 'لاعب كرة قدم', label: 'لاعب كورة', icon: '⚽' },
  { key: 'شخصية مشهورة', label: 'شخصية مشهورة', icon: '🌟' },
  { key: 'حيوان', label: 'حيوان', icon: '🦁' },
  { key: 'فاكهة', label: 'فاكهة', icon: '🍉' },
  { key: 'أكل', label: 'أكل', icon: '🍲' },
  { key: 'حاجة في البيت', label: 'حاجة في البيت', icon: '🏠' },
  { key: 'مكان', label: 'مكان', icon: '🌍' },
  { key: 'مهنة', label: 'مهنة', icon: '👷' }
];

const CHARADE_CATEGORY_KEYS = CHARADE_CATEGORY_META.map((c) => c.key);
const TWENTY_CATEGORY_KEYS = TWENTY_CATEGORY_META.map((c) => c.key);

const rooms = new Map();

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function makeCode() {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  throw new Error('تعذر توليد كود غرفة');
}

function makeId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-5);
}

function sanitizeName(name) {
  const clean = String(name == null ? '' : name)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 20);
  return clean || 'لاعب';
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------------------
// room model
// ---------------------------------------------------------------------------

class Room {
  constructor(code) {
    this.code = code;
    this.createdAt = Date.now();
    this.players = [];
    this.hostId = null;
    this.scores = { A: 0, B: 0 };
    this.settings = {
      mode: 'charades',
      charadeSeconds: 60,
      cardSeconds: 0,
      scrambleOrder: 'shuffled',
      scrambleAnswer: 'type',
      charadeCategories: CHARADE_CATEGORY_KEYS.slice(),
      twentyCategories: TWENTY_CATEGORY_KEYS.slice(),
      autoMute: true,
      turnsPerTeam: 2,
      triviaQuestions: 8,
      triviaSeconds: 15
    };
    this.phase = 'lobby';
    this.charades = null;
    this.trivia = null;
    this.results = null;
    this.timer = null;
    this.feed = [];
  }
}

function getRoom(code) {
  if (!code) return null;
  return rooms.get(String(code).toUpperCase()) || null;
}

function pushFeed(room, text) {
  room.feed.push({ text, at: Date.now() });
  if (room.feed.length > 20) room.feed.splice(0, room.feed.length - 20);
}

function clearTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function scheduleTimer(room, ms, fn) {
  clearTimer(room);
  room.timer = setTimeout(() => {
    room.timer = null;
    try {
      fn();
    } catch (err) {
      console.error('[timer]', err);
    }
  }, Math.max(50, ms));
  if (typeof room.timer.unref === 'function') room.timer.unref();
}

function pickTeam(room) {
  const countA = room.players.filter((p) => p.team === 'A').length;
  const countB = room.players.filter((p) => p.team === 'B').length;
  if (countA < countB) return 'A';
  if (countB < countA) return 'B';
  return room.players.length % 2 === 0 ? 'A' : 'B';
}

function addPlayer(room, name, token, conn) {
  const wanted = typeof token === 'string' && token ? token.slice(0, 64) : null;
  const existing = wanted ? room.players.find((p) => p.token === wanted) : null;

  if (existing) {
    existing.conn = conn;
    existing.connected = true;
    existing.disconnectedAt = null;
    existing.inCall = false;
    if (room.charades && room.charades.actorId === existing.id) clearActorGrace(room);
    if (name) existing.name = sanitizeName(name);
    return existing;
  }

  const player = {
    id: makeId(),
    token: wanted || makeId(),
    name: sanitizeName(name),
    team: pickTeam(room),
    connected: true,
    disconnectedAt: null,
    inCall: false,
    media: { audio: true, video: true },
    conn
  };
  room.players.push(player);
  return player;
}

function bind(conn, room, player) {
  conn.roomCode = room.code;
  conn.playerId = player.id;
}

function playerOf(conn) {
  const room = getRoom(conn.roomCode);
  if (!room) return { room: null, player: null };
  const player = room.players.find((p) => p.id === conn.playerId) || null;
  return { room, player };
}

// ---------------------------------------------------------------------------
// state serialization
// ---------------------------------------------------------------------------

function canStart(room) {
  if (room.phase !== 'lobby') return false;
  const online = room.players.filter((p) => p.connected);
  if (online.length < 2) return false;
  if (room.settings.mode !== 'trivia') {
    return online.some((p) => p.team === 'A') && online.some((p) => p.team === 'B');
  }
  return true;
}

function startHint(room) {
  if (room.phase !== 'lobby') return '';
  const online = room.players.filter((p) => p.connected);
  if (online.length < 2) return 'محتاجين لاعبين على الأقل (٢) عشان اللعبة تبدأ';
  if (room.settings.mode !== 'trivia') {
    const hasA = online.some((p) => p.team === 'A');
    const hasB = online.some((p) => p.team === 'B');
    if (!hasA || !hasB) return 'كل فريق لازم يكون فيه لاعب واحد على الأقل';
  }
  return '';
}

function stateFor(room, player) {
  const online = room.players.filter((p) => p.connected);
  const state = {
    type: 'state',
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    you: {
      id: player.id,
      name: player.name,
      team: player.team,
      isHost: room.hostId === player.id,
      inCall: player.inCall,
      media: { ...player.media }
    },
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      connected: p.connected,
      isHost: room.hostId === p.id,
      inCall: p.inCall,
      media: { ...p.media }
    })),
    onlineCount: online.length,
    scores: { A: room.scores.A, B: room.scores.B },
    settings: { ...room.settings },
    canStart: canStart(room) && room.hostId === player.id,
    startHint: startHint(room),
    feed: room.feed.slice(-6),
    teamNames: TEAM_NAMES,
    charadeCategoryMeta: CHARADE_CATEGORY_META,
    twentyCategoryMeta: TWENTY_CATEGORY_META,
    skipsPerTurn: SKIPS_PER_TURN
  };

  if (room.charades) {
    const c = room.charades;
    const actor = room.players.find((p) => p.id === c.actorId) || null;
    const isActor = !!actor && actor.id === player.id;
    const myTeamTurn = player.team === c.team;
    const scrambled =
      c.kind === 'scramble' && c.scrambled && myTeamTurn ? c.scrambled : null;
    state.charades = {
      kind: c.kind,
      team: c.team,
      actorId: c.actorId,
      actorName: actor ? actor.name : '—',
      turnNumber: c.turnNumber,
      totalTurns: c.totalTurns,
      endsAt: c.endsAt,
      durationMs: room.settings.charadeSeconds * 1000,
      cardEndsAt: c.cardEndsAt || 0,
      solvedThisTurn: c.solvedThisTurn,
      solvedTotal: c.history.reduce((n, h) => n + h.solved, 0) + c.solvedThisTurn,
      skipsLeft: c.skipsLeft,
      word: isActor ? c.word : null,
      category: c.kind === 'twenty' && c.word ? c.word.category : null,
      scrambled: scrambled,
      cardNo: c.cardNo,
      answerMode: c.kind === 'scramble' ? room.settings.scrambleAnswer : 'type',
      letterOrder: c.kind === 'scramble' ? room.settings.scrambleOrder : null,
      cardDurationMs: c.cardSeconds * 1000,
      cardHint: scrambled
        ? {
            words: scrambled.length,
            letters: scrambled.reduce((n, w) => n + w.length, 0)
          }
        : null,
      youAreActor: isActor,
      youAreTeam: myTeamTurn,
      history: c.history
    };
  }

  if (room.trivia) {
    const t = room.trivia;
    const q = t.current;
    const mine = t.answers.get(player.id);
    state.trivia = {
      index: t.index,
      total: room.settings.triviaQuestions,
      question: q
        ? { text: q.text, category: q.category, options: q.options }
        : null,
      endsAt: t.endsAt,
      durationMs: room.settings.triviaSeconds * 1000,
      answeredCount: t.answers.size,
      youAnswered: !!mine,
      yourAnswer: mine ? mine.index : null,
      reveal: t.reveal,
      history: t.history
    };
  }

  state.call = {
    inCall: room.players.filter((p) => p.inCall && p.connected).length,
    anyoneInCall: room.players.some((p) => p.inCall)
  };

  state.results = room.results;
  return state;
}

function broadcast(room) {
  for (const player of room.players) {
    if (!player.connected || !player.conn) continue;
    try {
      player.conn.sendJSON(stateFor(room, player));
    } catch {
      /* ignore broken sockets */
    }
  }
}

function fail(conn, message) {
  conn.sendJSON({ type: 'error', message });
}

// ---------------------------------------------------------------------------
// محرك الأدوار: "بدون كلام" و"آه ولا لأ" و"معكوسة"
// نفس المحرك: الفريق بياخد دور، وكل كارت صح = نقطة.
// - بدون كلام: لاعب واحد بيمثل
// - آه ولا لأ: لاعب واحد عارف الكارت وبيرد آه/لأ
// - معكوسة: الفريق كله بيشوف الحروف المبعوترة وبيكتب الإجابة
// ---------------------------------------------------------------------------

function wordBank(kind) {
  if (kind === 'twenty') return TWENTYQ;
  if (kind === 'scramble') return SCRAMBLE;
  return CHARADES;
}

function defaultTurnSeconds(kind) {
  if (kind === 'twenty') return 120;
  if (kind === 'scramble') return 90;
  return 60;
}

const AR_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;

function normalizeAr(value) {
  return String(value == null ? '' : value)
    .replace(AR_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064Aa-zA-Z0-9]/g, '')
    .toLowerCase();
}

function reverseLetters(word) {
  return Array.from(word).reverse();
}

function shuffleLetters(word) {
  const letters = Array.from(word);
  if (letters.length < 2) return letters;
  const reversed = letters.slice().reverse();
  // نقلب + نخلط
  for (let i = reversed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = reversed[i];
    reversed[i] = reversed[j];
    reversed[j] = tmp;
  }
  if (reversed.join('') === word) {
    // لو طلعت زي الأصل بالصدفة، نلف مكان واحد
    reversed.push(reversed.shift());
  }
  return reversed;
}

function scrambleWord(text, order) {
  return String(text)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (order === 'reverse' ? reverseLetters(w) : shuffleLetters(w)));
}

function nextWord(room) {
  const c = room.charades;
  const bank = wordBank(c.kind);
  const used = new Set(c.usedWords);
  const allowed =
    c.kind === 'twenty'
      ? room.settings.twentyCategories
      : c.kind === 'charades'
      ? room.settings.charadeCategories
      : null;
  const source =
    Array.isArray(allowed) && allowed.length > 0
      ? bank.filter((w) => allowed.indexOf(w.category) !== -1)
      : bank;
  const safeSource = source.length > 0 ? source : bank;
  let pool = safeSource.filter((w) => !used.has(w.text));
  if (pool.length === 0) {
    c.usedWords = [];
    pool = safeSource.slice();
  }
  const word = pool[Math.floor(Math.random() * pool.length)];
  c.usedWords.push(word.text);
  if (c.usedWords.length > 30) c.usedWords.shift();
  return { text: word.text, category: word.category, hint: word.hint || null };
}

function startCharades(room, kind) {
  const modeKind =
    kind === 'twenty' ? 'twenty' : kind === 'scramble' ? 'scramble' : 'charades';
  const turnsPerTeam = clampInt(room.settings.turnsPerTeam, 1, 10, 2);
  room.settings.turnsPerTeam = turnsPerTeam;
  room.settings.charadeSeconds = clampInt(
    room.settings.charadeSeconds,
    20,
    300,
    defaultTurnSeconds(modeKind)
  );
  room.phase = 'charades';
  room.results = null;

  const plan = [];
  for (let i = 0; i < turnsPerTeam; i++) {
    plan.push('A', 'B');
  }

  room.charades = {
    kind: modeKind,
    plan,
    turnNumber: 0,
    totalTurns: plan.length,
    turnsByTeam: { A: 0, B: 0 },
    team: 'A',
    actorId: null,
    word: null,
    scrambled: null,
    cardNo: 0,
    cardSeconds: 0,
    endsAt: 0,
    solvedThisTurn: 0,
    skipsLeft: SKIPS_PER_TURN,
    history: [],
    usedWords: [],
    lastScoreAt: 0
  };
  room.trivia = null;
  clearCardTimer(room);

  beginCharadeTurn(room);
}

// ---------------------------------------------------------------------------
// عداد الكارت (اختياري): لو خلص، الكارت بيتغير لوحده
// ---------------------------------------------------------------------------

function clearCardTimer(room) {
  if (room.cardTimer) {
    clearTimeout(room.cardTimer);
    room.cardTimer = null;
  }
}

function scheduleCardTimer(room, ms, fn) {
  clearCardTimer(room);
  room.cardTimer = setTimeout(() => {
    room.cardTimer = null;
    try {
      fn();
    } catch (err) {
      console.error('[cardTimer]', err);
    }
  }, Math.max(50, ms));
  if (typeof room.cardTimer.unref === 'function') room.cardTimer.unref();
}

function cardSecondsFor(room) {
  return clampInt(room.settings.cardSeconds, 0, 120, 0);
}

function newCard(room) {
  const c = room.charades;
  if (!c) return;
  c.word = nextWord(room);
  c.cardNo += 1;
  if (c.kind === 'scramble') {
    c.scrambled = scrambleWord(c.word.text, room.settings.scrambleOrder);
  }
  c.cardSeconds = cardSecondsFor(room);
  if (c.cardSeconds > 0) {
    c.cardEndsAt = Date.now() + c.cardSeconds * 1000;
    scheduleCardTimer(room, c.cardSeconds * 1000, () => expireCard(room));
  } else {
    c.cardEndsAt = 0;
    clearCardTimer(room);
  }
}

function expireCard(room) {
  const c = room.charades;
  if (!c || room.phase !== 'charades') return;
  const was = c.word ? c.word.text : '';
  pushFeed(room, `⌛ عدّت الكلمة — كانت: ${was}`);
  c.cardEndsAt = 0;
  newCard(room);
  broadcast(room);
}

function beginCharadeTurn(room) {
  const c = room.charades;
  if (!c || room.phase !== 'charades') return;

  if (c.turnNumber >= c.totalTurns) {
    finishGame(room, 'charades');
    return;
  }

  const team = c.plan[c.turnNumber];
  c.turnNumber += 1;
  c.team = team;

  const teamPlayers = room.players.filter((p) => p.team === team && p.connected);
  if (teamPlayers.length === 0) {
    c.history.push({ team, actorName: '—', solved: 0, skipped: true, word: '' });
    return beginCharadeTurn(room);
  }

  c.solvedThisTurn = 0;
  c.skipsLeft = SKIPS_PER_TURN;
  c.endsAt = Date.now() + room.settings.charadeSeconds * 1000;
  c.lastScoreAt = 0;

  if (c.kind === 'scramble') {
    c.actorId = null;
    newCard(room);
    pushFeed(room, `🔀 دور ${TEAM_NAMES[team]} — رتّبوا الحروف`);
  } else {
    const n = c.turnsByTeam[team] || 0;
    c.turnsByTeam[team] = n + 1;
    const actor = teamPlayers[n % teamPlayers.length];
    c.actorId = actor.id;
    newCard(room);
    pushFeed(
      room,
      c.kind === 'twenty'
        ? `🤔 دور ${TEAM_NAMES[team]} — ${actor.name} عنده الكارت`
        : `🎬 دور ${TEAM_NAMES[team]} — ${actor.name} بيمثل`
    );
  }

  scheduleTimer(room, room.settings.charadeSeconds * 1000, () => endCharadeTurn(room));
  broadcast(room);
}

function endCharadeTurn(room, reason) {
  const c = room.charades;
  if (!c || room.phase !== 'charades') return;
  clearTimer(room);
  clearCardTimer(room);
  clearActorGrace(room);

  const actor = room.players.find((p) => p.id === c.actorId);
  const lastWord = c.word ? c.word.text : '';
  c.history.push({
    team: c.team,
    actorName: actor ? actor.name : c.kind === 'scramble' ? 'الفريق' : '—',
    solved: c.solvedThisTurn,
    word: lastWord,
    skipped: false,
    reason: reason || 'time'
  });
  pushFeed(
    room,
    `⏱️ خلص دور ${TEAM_NAMES[c.team]} بـ ${c.solvedThisTurn} نقطة` +
      (lastWord ? ` • الكارت كان: ${lastWord}` : '')
  );

  c.endsAt = 0;
  c.actorId = null;
  c.word = null;
  c.scrambled = null;
  c.cardSeconds = 0;
  c.cardEndsAt = 0;

  beginCharadeTurn(room);
}

function charadesCorrect(room, player) {
  const c = room.charades;
  if (room.phase !== 'charades' || !c) return;
  if (c.kind === 'scramble') {
    // في وضع "بالكلام" أي حد من الفريق يقدر يدوس صح
    if (room.settings.scrambleAnswer !== 'say') return;
    if (player.team !== c.team) return;
  } else if (player.id !== c.actorId) {
    return;
  }
  const now = Date.now();
  if (now - c.lastScoreAt < 300) return; // ضد الدبل كليك
  c.lastScoreAt = now;

  room.scores[c.team] += 1;
  c.solvedThisTurn += 1;
  pushFeed(room, `✅ ${player.name} عداها! +١ لـ ${TEAM_NAMES[c.team]}`);
  newCard(room);
  broadcast(room);
}

function charadesSkip(room, player) {
  const c = room.charades;
  if (room.phase !== 'charades' || !c) return;
  if (c.kind === 'scramble') {
    if (player.team !== c.team) return;
  } else if (player.id !== c.actorId) {
    return;
  }
  if (c.skipsLeft <= 0) return;
  c.skipsLeft -= 1;
  if (c.word && c.word.text) pushFeed(room, `🙈 تخطي — كانت: ${c.word.text}`);
  newCard(room);
  broadcast(room);
}

function scrambleAnswer(room, player, value) {
  const c = room.charades;
  if (!c || room.phase !== 'charades' || c.kind !== 'scramble') return { ok: false, quiet: true };
  if (player.team !== c.team) return { ok: false, message: 'مش دور فريقكم دلوقتي' };
  if (!c.word) return { ok: false, quiet: true };

  const now = Date.now();
  if (now - c.lastScoreAt < 250) return { ok: false, quiet: true };

  const guess = normalizeAr(value);
  if (!guess) return { ok: false, message: 'اكتب إجابتك الأول' };
  if (guess.length > 80) return { ok: false, message: 'الكلمة طويلة أوي' };

  if (guess !== normalizeAr(c.word.text)) {
    return { ok: false, message: 'مش دي — جرب تاني' };
  }

  c.lastScoreAt = now;
  room.scores[c.team] += 1;
  c.solvedThisTurn += 1;
  pushFeed(room, `✅ ${player.name} حلّها! +١ لـ ${TEAM_NAMES[c.team]}`);
  newCard(room);
  broadcast(room);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// trivia ("أسئلة")
// ---------------------------------------------------------------------------

function startTrivia(room) {
  room.settings.triviaQuestions = clampInt(room.settings.triviaQuestions, 3, 30, 8);
  room.settings.triviaSeconds = clampInt(room.settings.triviaSeconds, 8, 60, 15);
  room.phase = 'trivia';
  room.results = null;
  room.charades = null;
  room.trivia = {
    index: 0,
    used: [],
    current: null,
    answers: new Map(),
    endsAt: 0,
    reveal: null,
    history: []
  };
  nextQuestion(room);
}

function nextQuestion(room) {
  const t = room.trivia;
  if (!t || room.phase !== 'trivia') return;
  clearTimer(room);

  if (t.index >= room.settings.triviaQuestions) {
    finishGame(room, 'trivia');
    return;
  }

  let pool = TRIVIA.filter((q) => !t.used.includes(q.text));
  if (pool.length === 0) {
    t.used = [];
    pool = TRIVIA.slice();
  }
  const picked = pool[Math.floor(Math.random() * pool.length)];
  t.used.push(picked.text);

  const order = shuffle([0, 1, 2, 3]);
  const options = order.map((i) => picked.options[i]);
  const correctIndex = order.indexOf(picked.correct);

  t.index += 1;
  t.current = {
    text: picked.text,
    category: picked.category,
    options,
    correctIndex
  };
  t.answers = new Map();
  t.reveal = null;
  t.endsAt = Date.now() + room.settings.triviaSeconds * 1000;

  scheduleTimer(room, room.settings.triviaSeconds * 1000, () => revealTrivia(room, null));
  broadcast(room);
}

function answerTrivia(room, player, value) {
  const t = room.trivia;
  if (room.phase !== 'trivia' || !t || !t.current || t.reveal) return;
  const index = Number(value);
  if (!Number.isInteger(index) || index < 0 || index > 3) return;
  if (t.answers.has(player.id)) return;

  const correct = index === t.current.correctIndex;
  t.answers.set(player.id, { index, correct });

  if (correct) {
    revealTrivia(room, player);
    return;
  }
  broadcast(room);
}

function revealTrivia(room, winner) {
  const t = room.trivia;
  if (!t || !t.current || t.reveal) return;
  clearTimer(room);

  const correctText = t.current.options[t.current.correctIndex];
  t.reveal = {
    correctIndex: t.current.correctIndex,
    correctText,
    winnerId: winner ? winner.id : null,
    winnerName: winner ? winner.name : null,
    winnerTeam: winner ? winner.team : null,
    timedOut: !winner,
    answeredCount: t.answers.size
  };
  t.endsAt = 0;

  if (winner) {
    room.scores[winner.team] += 1;
    pushFeed(room, `✅ ${winner.name} جاوب صح! +١ لـ ${TEAM_NAMES[winner.team]}`);
  } else {
    pushFeed(room, `⏰ مفيش حد جاوب صح — الإجابة: ${correctText}`);
  }

  t.history.push({
    text: t.current.text,
    correctText,
    winnerName: winner ? winner.name : null,
    winnerTeam: winner ? winner.team : null
  });

  scheduleTimer(room, TRIVIA_REVEAL_MS, () => nextQuestion(room));
  broadcast(room);
}

// ---------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------

function finishGame(room, mode) {
  clearTimer(room);
  clearCardTimer(room);
  clearActorGrace(room);
  room.phase = 'results';

  // لو اللعبة اتوقفت في نص دور، بنسجل اللي اتحقق فيه
  if (room.charades && room.charades.actorId) {
    const actor = room.players.find((p) => p.id === room.charades.actorId);
    room.charades.history.push({
      team: room.charades.team,
      actorName: actor ? actor.name : '—',
      solved: room.charades.solvedThisTurn,
      word: room.charades.word ? room.charades.word.text : '',
      skipped: false,
      reason: 'stopped'
    });
    room.charades.solvedThisTurn = 0;
  }

  const a = room.scores.A;
  const b = room.scores.B;
  room.results = {
    mode,
    kind: room.charades ? room.charades.kind : null,
    scores: { A: a, B: b },
    winner: a === b ? 'draw' : a > b ? 'A' : 'B',
    charadesHistory: room.charades ? room.charades.history : [],
    triviaHistory: room.trivia ? room.trivia.history : []
  };
  if (room.charades) {
    room.charades.endsAt = 0;
    room.charades.actorId = null;
    room.charades.word = null;
  }
  if (room.trivia) room.trivia.endsAt = 0;
  pushFeed(room, '🏁 خلصت اللعبة');
  broadcast(room);
}

function backToLobby(room) {
  clearTimer(room);
  clearCardTimer(room);
  clearActorGrace(room);
  room.phase = 'lobby';
  room.scores = { A: 0, B: 0 };
  room.charades = null;
  room.trivia = null;
  room.results = null;
  room.feed = [];
  broadcast(room);
}

function startGame(room, player) {
  if (room.hostId !== player.id) return 'بس صاحب الغرفة هو اللي بيبدأ اللعبة';
  if (room.phase !== 'lobby') return 'اللعبة بدأت بالفعل';
  if (!canStart(room)) return startHint(room) || 'مش جاهزين للبدء';
  room.scores = { A: 0, B: 0 };
  room.results = null;
  room.feed = [];
  if (room.settings.mode === 'twenty') startCharades(room, 'twenty');
  else if (room.settings.mode === 'scramble') startCharades(room, 'scramble');
  else if (room.settings.mode === 'charades') startCharades(room, 'charades');
  else startTrivia(room);
  return null;
}

function removePlayer(room, player) {
  const idx = room.players.indexOf(player);
  if (idx >= 0) room.players.splice(idx, 1);
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected) || room.players[0];
    room.hostId = next ? next.id : null;
    if (next) pushFeed(room, `👑 ${next.name} بقى صاحب الغرفة`);
  }
  if (room.players.length === 0) {
    clearTimer(room);
    rooms.delete(room.code);
    return;
  }
  broadcast(room);
}

// ---------------------------------------------------------------------------
// websocket protocol
// ---------------------------------------------------------------------------

function handleConnection(conn) {
  conn.on('message', (raw) => {
    try {
      handleMessage(conn, raw);
    } catch (err) {
      console.error('[message]', err);
      fail(conn, 'حصل خطأ في السيرفر');
    }
  });
  conn.on('close', () => handleDisconnect(conn));
}

function handleMessage(conn, raw) {
  let msg;
  try {
    msg = JSON.parse(String(raw));
  } catch {
    return;
  }
  if (!msg || typeof msg.type !== 'string') return;

  const room = getRoom(conn.roomCode);
  const player = room ? room.players.find((p) => p.id === conn.playerId) : null;

  switch (msg.type) {
    case 'room:create': {
      if (player && room) removePlayer(room, player);
      const code = makeCode();
      const newRoom = new Room(code);
      const host = addPlayer(newRoom, msg.name, msg.token, conn);
      newRoom.hostId = host.id;
      rooms.set(code, newRoom);
      bind(conn, newRoom, host);
      pushFeed(newRoom, `${host.name} عمل الغرفة`);
      conn.sendJSON({
        type: 'joined',
        code: newRoom.code,
        playerId: host.id,
        token: host.token
      });
      broadcast(newRoom);
      return;
    }

    case 'room:join': {
      const target = getRoom(msg.code);
      if (!target) return fail(conn, 'مفيش غرفة بالكود ده — راجع الكود تاني');
      if (player && room) removePlayer(room, player);

      const token = typeof msg.token === 'string' ? msg.token.slice(0, 64) : '';
      const returning = token && target.players.find((p) => p.token === token);

      if (!returning && target.phase !== 'lobby') {
        return fail(conn, 'اللعبة بدأت في الغرفة دي خلاص — استنى الجولة الجاية');
      }
      if (!returning && target.players.length >= MAX_PLAYERS) {
        return fail(conn, 'الغرفة مليانة');
      }

      const joined = addPlayer(target, msg.name, token || undefined, conn);
      bind(conn, target, joined);
      if (!returning) pushFeed(target, `${joined.name} دخل الغرفة`);
      conn.sendJSON({
        type: 'joined',
        code: target.code,
        playerId: joined.id,
        token: joined.token
      });
      broadcast(target);
      return;
    }

    case 'team:set': {
      if (!room || !player) return;
      const team = msg.team === 'B' ? 'B' : 'A';
      if (room.phase !== 'lobby') return fail(conn, 'تغيير الفرق متاح في اللوبي بس');
      player.team = team;
      broadcast(room);
      return;
    }

    case 'player:rename': {
      if (!room || !player) return;
      player.name = sanitizeName(msg.name);
      broadcast(room);
      return;
    }

    case 'settings:update': {
      if (!room || !player) return;
      if (room.hostId !== player.id) return fail(conn, 'الإعدادات لصاحب الغرفة بس');
      if (room.phase !== 'lobby') return fail(conn, 'مش قادرين نغير الإعدادات بعد بداية اللعبة');
      const s = room.settings;
      const patch = msg.settings || {};
      if (['charades', 'trivia', 'twenty', 'scramble'].indexOf(patch.mode) !== -1) {
        s.mode = patch.mode;
        // "آه ولا لأ" بياخد وقت أطول بطبيعته
        if (patch.mode === 'twenty' && s.charadeSeconds < 90) s.charadeSeconds = 120;
        if (patch.mode === 'scramble' && s.charadeSeconds < 60) s.charadeSeconds = 90;
      }
      if (patch.charadeSeconds !== undefined) s.charadeSeconds = clampInt(patch.charadeSeconds, 20, 300, 60);
      if (patch.cardSeconds !== undefined) s.cardSeconds = clampInt(patch.cardSeconds, 0, 120, 0);
      if (patch.scrambleOrder === 'reverse' || patch.scrambleOrder === 'shuffled') {
        s.scrambleOrder = patch.scrambleOrder;
      }
      if (patch.scrambleAnswer === 'type' || patch.scrambleAnswer === 'say') {
        s.scrambleAnswer = patch.scrambleAnswer;
      }
      if (Array.isArray(patch.charadeCategories)) {
        const picked = patch.charadeCategories.filter((k) => CHARADE_CATEGORY_KEYS.indexOf(k) !== -1);
        if (picked.length === 0) return fail(conn, 'اختار فئة واحدة على الأقل من فئات «بدون كلام»');
        s.charadeCategories = picked;
      }
      if (Array.isArray(patch.twentyCategories)) {
        const picked = patch.twentyCategories.filter((k) => TWENTY_CATEGORY_KEYS.indexOf(k) !== -1);
        if (picked.length === 0) return fail(conn, 'اختار فئة واحدة على الأقل من فئات «آه ولا لأ»');
        s.twentyCategories = picked;
      }
      if (patch.autoMute === true || patch.autoMute === 'true' || patch.autoMute === 'on') {
        s.autoMute = true;
      } else if (patch.autoMute === false || patch.autoMute === 'false' || patch.autoMute === 'off') {
        s.autoMute = false;
      }
      if (patch.turnsPerTeam !== undefined) s.turnsPerTeam = clampInt(patch.turnsPerTeam, 1, 10, 2);
      if (patch.triviaQuestions !== undefined) s.triviaQuestions = clampInt(patch.triviaQuestions, 3, 30, 8);
      if (patch.triviaSeconds !== undefined) s.triviaSeconds = clampInt(patch.triviaSeconds, 8, 60, 15);
      broadcast(room);
      return;
    }

    case 'game:start': {
      if (!room || !player) return;
      const error = startGame(room, player);
      if (error) return fail(conn, error);
      return;
    }

    case 'game:stop': {
      if (!room || !player) return;
      if (room.hostId !== player.id) return fail(conn, 'صاحب الغرفة بس');
      if (room.phase === 'lobby') return;
      finishGame(room, room.settings.mode);
      return;
    }

    case 'game:lobby': {
      if (!room || !player) return;
      if (room.hostId !== player.id) return fail(conn, 'صاحب الغرفة بس');
      backToLobby(room);
      return;
    }

    case 'charades:correct': {
      if (!room || !player) return;
      charadesCorrect(room, player);
      return;
    }

    case 'charades:skip': {
      if (!room || !player) return;
      charadesSkip(room, player);
      return;
    }

    case 'scramble:answer': {
      if (!room || !player) return;
      const result = scrambleAnswer(room, player, msg.text);
      if (!result.ok && !result.quiet) fail(conn, result.message || 'مش دي');
      return;
    }

    case 'trivia:answer': {
      if (!room || !player) return;
      answerTrivia(room, player, msg.index);
      return;
    }

    // ------- المكالمة (فيديو/صوت) — السيرفر بيمرر الإشارات بس، الصورة بتتبعت
    // بين المتصفحات نفسها peer-to-peer -------

    case 'call:join': {
      if (!room || !player) return;
      player.inCall = true;
      player.media = { audio: msg.audio !== false, video: msg.video !== false };
      broadcast(room);
      return;
    }

    case 'call:leave': {
      if (!room || !player) return;
      player.inCall = false;
      broadcast(room);
      return;
    }

    case 'call:state': {
      if (!room || !player || !player.inCall) return;
      player.media = { audio: msg.audio !== false, video: msg.video !== false };
      broadcast(room);
      return;
    }

    case 'call:signal': {
      if (!room || !player) return;
      const target = room.players.find((p) => p.id === msg.to);
      if (!target || !target.connected || !target.conn) return;
      // ما بنمررش بيانات إلا بين لاعبين في المكالمة
      if (!player.inCall || !target.inCall) return;
      target.conn.sendJSON({ type: 'call:signal', from: player.id, data: msg.data });
      return;
    }

    case 'room:leave': {
      if (!room || !player) return;
      removePlayer(room, player);
      conn.roomCode = null;
      conn.playerId = null;
      conn.sendJSON({ type: 'left' });
      return;
    }

    case 'ping': {
      conn.sendJSON({ type: 'pong', at: Date.now() });
      return;
    }

    case 'sync': {
      if (room && player) broadcast(room);
      return;
    }

    default:
      return;
  }
}

function handleDisconnect(conn) {
  const room = getRoom(conn.roomCode);
  if (!room) return;
  const player = room.players.find((p) => p.id === conn.playerId);
  if (!player) return;

  player.connected = false;
  player.conn = null;
  player.disconnectedAt = Date.now();
  player.inCall = false;
  pushFeed(room, `📴 ${player.name} فصل`);

  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected);
    if (next) {
      room.hostId = next.id;
      pushFeed(room, `👑 ${next.name} بقى صاحب الغرفة`);
    }
  }

  // لو اللي بيمثل خرج، نستناه شوية (ممكن يكون الموبايل قفل أو الشبكة قطعت)
  if (room.phase === 'charades' && room.charades && room.charades.actorId === player.id) {
    pushFeed(room, `اللي بيمثل (${player.name}) فصله — مستنيينه يرجع...`);
    clearActorGrace(room);
    room.actorGraceTimer = setTimeout(() => {
      room.actorGraceTimer = null;
      if (
        room.phase === 'charades' &&
        room.charades &&
        room.charades.actorId === player.id
      ) {
        pushFeed(room, 'اللي كان بيمثل خرج — الدور خلص');
        endCharadeTurn(room, 'left');
      }
    }, ACTOR_GRACE_MS);
    if (typeof room.actorGraceTimer.unref === 'function') room.actorGraceTimer.unref();
    broadcast(room);
    return;
  }

  broadcast(room);
}

function clearActorGrace(room) {
  if (room.actorGraceTimer) {
    clearTimeout(room.actorGraceTimer);
    room.actorGraceTimer = null;
  }
}

/** تنظيف الغرف الفاضية واللاعبين المنقطعين. */
function sweep() {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    const online = room.players.filter((p) => p.connected);
    if (online.length === 0 && now - room.createdAt > 120 * 60 * 1000) {
      clearTimer(room);
      rooms.delete(room.code);
      continue;
    }
    if (room.phase === 'lobby') {
      const before = room.players.length;
      room.players = room.players.filter(
        (p) => p.connected || !p.disconnectedAt || now - p.disconnectedAt < 15 * 60 * 1000
      );
      if (room.players.length !== before) {
        if (!room.players.some((p) => p.id === room.hostId)) {
          const next = room.players.find((p) => p.connected) || room.players[0];
          room.hostId = next ? next.id : null;
        }
        if (room.players.length === 0) {
          clearTimer(room);
          rooms.delete(room.code);
        } else {
          broadcast(room);
        }
      }
    }
  }
}

module.exports = {
  handleConnection,
  handleMessage,
  handleDisconnect,
  sweep,
  getRoom,
  rooms,
  TEAM_NAMES,
  MAX_PLAYERS
};
