/* ============================================================
   العمدة — واجهة اللعبة (JS خالص، بدون مكتبات)
   ============================================================ */

(function () {
  'use strict';

  var app = document.getElementById('app');
  var bannerEl = document.getElementById('banner');
  var toastEl = document.getElementById('toast');

  var LS_NAME = 'omda.name';
  var SS_TOKEN = 'omda.token';
  var SS_CODE = 'omda.code';

  var store = {
    connected: false,
    state: null,
    name: localStorage.getItem(LS_NAME) || '',
    codeInput: '',
    rejoinAttempt: false,
    scramble: null,
    rules: null,
    toastTimer: null
  };

  var ws = null;
  var reconnectTimer = null;
  var retry = 0;
  var lastPong = 0;
  var pingTimer = null;

  // ------------------------------------------------------------------
  // أدوات
  // ------------------------------------------------------------------

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(store.toastTimer);
    store.toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 2600);
  }

  function token() {
    var t = sessionStorage.getItem(SS_TOKEN);
    if (!t) {
      t =
        window.crypto && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '')
          : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      sessionStorage.setItem(SS_TOKEN, t);
    }
    return t;
  }

  function send(payload) {
    if (!ws || ws.readyState !== 1) {
      toast('الاتصال بالسيرفر لسه ما اترجعش...');
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  }

  function teamName(state, team) {
    return (state.teamNames && state.teamNames[team]) || team;
  }

  function modeLabel(mode) {
    if (mode === 'scramble') return '🔀 معكوسة';
    if (mode === 'twenty') return '🤔 آه ولا لأ';
    if (mode === 'trivia') return '🧠 أسئلة';
    return '🎭 بدون كلام';
  }

  // ------------------------------------------------------------------
  // إرشادات اللعب
  // ------------------------------------------------------------------

  var RULE_TABS = [
    { key: 'charades', label: '🎭 بدون كلام' },
    { key: 'twenty', label: '🤔 آه ولا لأ' },
    { key: 'scramble', label: '🔀 معكوسة' },
    { key: 'trivia', label: '🧠 أسئلة' }
  ];

  function rulesContent(mode) {
    if (mode === 'twenty') {
      return (
        '<h4>🎯 الهدف</h4>' +
        '<p>فريقك يخمن الكارت اللي شايفه صاحب الكارت — بأسئلة إجابتها «آه» أو «لأ» بس.</p>' +
        '<h4>إزاي تلعب</h4>' +
        '<ul>' +
        '<li>صاحب الكارت بيشوف <strong>الاسم + الفئة + معلومة مساعدة</strong>.</li>' +
        '<li>الفريق كله بيشوف <strong>الفئة</strong> بس (زي «لاعب كورة» أو «فاكهة»).</li>' +
        '<li>اسألوه أسئلة من نوع آه/لأ: «هو بيلعب في الدوري الإنجليزي؟» «هو مصري؟» «هو فاكهة صيفية؟»</li>' +
        '<li>صاحب الكارت يجاوب «آه» أو «لأ» بس — من غير تلميحات.</li>' +
        '<li>أول ما حد يخمن صح، صاحب الكارت يدوس <strong>✅ خمّنوها</strong> → نقطة + كارت جديد فورًا.</li>' +
        '</ul>' +
        '<h4>الإعدادات</h4>' +
        '<p>المدة الافتراضية دقيقتين (أو ٣٠–١٢٠ ث) • ٣ تخطي في الدور • <strong>اختيار الفئات</strong>: لاعب كورة، شخصية مشهورة، حيوان، فاكهة، أكل، حاجة في البيت، مكان، مهنة.</p>' +
        '<div class="rules-tip">💡 كل ما تسألوا أسئلة أذكى، تقربوا أسرع. «هل هو من أوروبا؟» أحسن من «هل هو صلاح؟»</div>'
      );
    }
    if (mode === 'scramble') {
      return (
        '<h4>🎯 الهدف</h4>' +
        '<p>الفريق كله يشوف الحروف المبعوترة ويطلع الكلمة الأصلية.</p>' +
        '<h4>إزاي تلعب</h4>' +
        '<ul>' +
        '<li>الفريق صاحب الدور بس هو اللي شايف الحروف — الفريق التاني مش شايف حاجة.</li>' +
        '<li>الحروف <strong>مخلوطة</strong> (أصعب) أو <strong>معكوسة بالترتيب</strong> — حسب إعداد الغرفة.</li>' +
        '<li>اكتبوا الإجابة في الخانة (إعداد «بالكتابة»)، أو قولوها بصوت عالي وأي حد في الفريق يدوس <strong>✅ قالوها صح</strong> (إعداد «بالكلام»).</li>' +
        '<li>صح → نقطة + كلمة جديدة فورًا. غلط → جرّبوا تاني.</li>' +
        '<li>٣ تخطي في الدور، والتخطي بيكشف الإجابة في السجل.</li>' +
        '</ul>' +
        '<p>فوق فيه تلميح دايمًا: <strong>عدد الكلمات وعدد الحروف</strong>.</p>' +
        '<div class="rules-tip">💡 الجمل الطويلة (زي «الولايات المتحدة الأمريكية») بتتفك أحسن لو قسمتوها كلمات كلمات.</div>'
      );
    }
    if (mode === 'trivia') {
      return (
        '<h4>🎯 الهدف</h4>' +
        '<p>فريقك يجيب نقاط أكتر من الأسئلة.</p>' +
        '<h4>إزاي تلعب</h4>' +
        '<ul>' +
        '<li>سؤال بأربع اختيارات بيظهر للكل في نفس الوقت.</li>' +
        '<li><strong>أول واحد</strong> يدوس على إجابة صح بياخد النقطة لفريقه والسؤال يتقفل.</li>' +
        '<li>اللي يجاوب غلط يتقفل من السؤال ده بس (من غير خصم).</li>' +
        '<li>لو الوقت خلص: الإجابة الصح بتظهر ومحدش بياخد نقطة.</li>' +
        '</ul>' +
        '<h4>الإعدادات</h4>' +
        '<p>عدد الأسئلة (٥–١٥) • مدة السؤال (١٠–٣٠ ث) • الفئات: رياضة، معلومات عامة، فن وسينما، جغرافيا، علوم، دين.</p>' +
        '<div class="rules-tip">💡 الاتفاق مع فريقك قبل ما تدوس: مين بيجاوب الأول في الأسئلة السريعة؟</div>'
      );
    }
    return (
      '<h4>🎯 الهدف</h4>' +
      '<p>فريقك يخمن الكلمة اللي بتشوفها إنت — <strong>من غير ما تتكلم</strong>.</p>' +
      '<h4>إزاي تلعب</h4>' +
      '<ul>' +
      '<li>الأدوار بالتبادل بين الفريق الأحمر والأزرق.</li>' +
      '<li>مش عارف في أنهي فريق؟ في اللوبي <strong>دوس على اسمك</strong> وهتتنقل للفريق التاني.</li>' +
      '<li>في دوركم لاعب واحد بس بيشوف الكلمة، والباقي مش شايفين حاجة.</li>' +
      '<li>مثّل الكلمة بإيديك ووشك وجسمك — ممنوع الكلام والكتابة والإشارة للحروف.</li>' +
      '<li>لما حد يخمن صح، اللي بيمثل يدوس <strong>✅ خمّنوها</strong> → نقطة + كلمة جديدة فورًا.</li>' +
      '<li>٣ تخطي في الدور.</li>' +
      '<li><strong>الصوت تلقائيًا:</strong> صوت اللي بيمثل والفريق التاني بيتكتم لوحدهم، وصوت فريق اللي بيمثل بس هو اللي شغال — والكاميرات كلها تفضل شغالة. (تقدر تقفلها من إعدادات الغرفة).</li>' +
      '</ul>' +
      '<h4>الإعدادات</h4>' +
      '<p>مدة الدور (٣٠–١٢٠ ث) • عداد سريع لكل كلمة (اختياري) • عدد الأدوار لكل فريق • <strong>اختيار الفئات</strong> (تقدر تختار فئة أو أكتر، لحد الكل): فيلم عربي/أجنبي، مسلسل عربي/أجنبي، مسرحية عربية/أجنبية، شخصية.</p>' +
      '<div class="rules-tip">💡 الكاميرا هي الشاشة: اللي بيمثل لازم كاميرته مفتوحة، والباقي يقدر يقفلوا كاميراتهم ويخمنوا بالصوت.</div>'
    );
  }

  function renderRules(mode) {
    var active = 'charades';
    RULE_TABS.forEach(function (t) {
      if (t.key === mode) active = t.key;
    });
    var tabs = RULE_TABS.map(function (t) {
      return (
        '<button class="modal-tab' +
        (t.key === active ? ' on' : '') +
        '" data-action="rules-tab" data-mode="' +
        t.key +
        '">' +
        t.label +
        '</button>'
      );
    }).join('');
    return (
      '<div class="modal-backdrop" data-action="rules-close">' +
      '<div class="modal-sheet" role="dialog" aria-modal="true" aria-label="إرشادات اللعب">' +
      '<div class="modal-head"><strong>📖 إرشادات اللعب</strong>' +
      '<button class="modal-close" data-action="rules-close" aria-label="قفل">✕</button></div>' +
      '<div class="rules-top">' +
      '<p><strong>👥 الفرق:</strong> اللعبة بتوزعكم تلقائيًا على فريقين. عايز تبدّل فريقك؟ <strong>دوس على اسمك</strong> في اللوبي وهتتنقل للفريق التاني.</p>' +
      '<p><strong>🎥 المكالمة:</strong> من أول اللوبي دوس «ادخل المكالمة» — الصوت والصورة جوه اللعبة.</p>' +
      '<p><strong>🎯 الفئات:</strong> صاحب الغرفة يختار الفئات اللي تتلعّب — فئة واحدة أو أكتر (لحد الكل).</p>' +
      '</div>' +
      '<div class="modal-tabs">' + tabs + '</div>' +
      '<div class="rules-body">' + rulesContent(active) + '</div>' +
      '</div></div>'
    );
  }

  // ------------------------------------------------------------------
  // الاتصال
  // ------------------------------------------------------------------

  function wsUrl() {
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    var delay = Math.min(8000, 400 * Math.pow(1.6, retry++));
    reconnectTimer = setTimeout(connect, delay);
  }

  function updateBanner() {
    if (!bannerEl) return;
    if (store.connected) {
      bannerEl.hidden = true;
    } else {
      bannerEl.hidden = false;
      bannerEl.textContent = '📴 الاتصال اتقطع — بنحاول نرجع...';
    }
  }

  function connect() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    var socket;
    try {
      socket = new WebSocket(wsUrl());
      ws = socket;
    } catch (err) {
      scheduleReconnect();
      return;
    }

    socket.onopen = function () {
      if (ws !== socket) return;
      store.connected = true;
      retry = 0;
      lastPong = Date.now();
      updateBanner();

      var savedCode = sessionStorage.getItem(SS_CODE);
      var savedToken = sessionStorage.getItem(SS_TOKEN);
      if (savedCode && savedToken) {
        store.rejoinAttempt = true;
        send({
          type: 'room:join',
          code: savedCode,
          token: savedToken,
          name: store.name
        });
      }
    };

    socket.onmessage = function (event) {
      if (ws !== socket) return;
      var msg;
      try {
        msg = JSON.parse(event.data);
      } catch (err) {
        return;
      }
      if (msg.type === 'pong') {
        lastPong = Date.now();
        return;
      }
      handleMessage(msg);
    };

    socket.onclose = function () {
      if (ws !== socket) return;
      store.connected = false;
      updateBanner();
      scheduleReconnect();
    };

    socket.onerror = function () {
      /* onclose بيكفي */
    };
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'state':
        store.state = msg;
        store.rejoinAttempt = false;
        render();
        if (window.OmdaCall) window.OmdaCall.update(msg);
        break;

      case 'joined':
        sessionStorage.setItem(SS_TOKEN, msg.token);
        sessionStorage.setItem(SS_CODE, msg.code);
        break;

      case 'error':
        toast(msg.message || 'حصل خطأ');
        if (store.rejoinAttempt) {
          store.rejoinAttempt = false;
          sessionStorage.removeItem(SS_CODE);
          store.state = null;
          render();
          if (window.OmdaCall) window.OmdaCall.reset();
        }
        break;

      case 'call:signal':
        if (window.OmdaCall) window.OmdaCall.signal(msg.from, msg.data);
        break;

      case 'left':
        store.state = null;
        sessionStorage.removeItem(SS_CODE);
        render();
        if (window.OmdaCall) window.OmdaCall.reset();
        break;

      case 'pong':
        lastPong = Date.now();
        break;

      default:
        break;
    }
  }

  // ------------------------------------------------------------------
  // شاشة البداية
  // ------------------------------------------------------------------

  function renderHome() {
    return (
      '<div class="hero">' +
      '<span class="dice">🎬</span>' +
      '<div class="logo">العمدة</div>' +
      '<div class="sub">لعبة فرق أونلاين — بدون كلام وأسئلة</div>' +
      '</div>' +

      '<div class="card">' +
      '<div class="small muted" style="margin-bottom:8px">اسمك إيه؟</div>' +
      '<input id="nameInput" class="field" maxlength="20" placeholder="اكتب اسمك" value="' +
      esc(store.name) +
      '" autocomplete="nickname" />' +
      '</div>' +

      '<button class="btn btn-primary btn-block" data-action="create">🎲 اعمل غرفة جديدة</button>' +

      '<div class="divider">أو ادخل بكود</div>' +

      '<div class="card">' +
      '<div class="row">' +
      '<input id="codeInput" class="field" maxlength="4" placeholder="ABCD" value="' +
      esc(store.codeInput) +
      '" style="text-align:center;letter-spacing:8px;font-weight:900;direction:ltr;text-transform:uppercase" ' +
      'autocomplete="off" autocapitalize="characters" spellcheck="false" />' +
      '<button class="btn btn-ghost" data-action="join" style="min-width:110px">دخول</button>' +
      '</div>' +
      '<div class="small muted" style="margin-top:10px">الكود ٤ حروف — بتلاقيه عند صاحب الغرفة</div>' +
      '</div>' +

      '<button class="btn btn-ghost btn-block" data-action="rules" data-mode="charades">📖 إرشادات اللعب — إزاي نلعب؟</button>' +

      '<div class="footer-note">' +
      'اللعبة أونلاين: كل واحد على موبايله، والصوت والصورة جوه اللعبة نفسها 🎥<br />' +
      'وضع «بدون كلام»: واحد بس بيشوف الكلمة، والباقي بيخمنوا.' +
      (window.isSecureContext
        ? ''
        : '<br /><span style="color:#c98a2e">⚠️ افتح اللعبة من لينك https عشان الكاميرا تشتغل</span>') +
      '</div>'
    );
  }

  // ------------------------------------------------------------------
  // اللوبي
  // ------------------------------------------------------------------

  function playerChip(state, player) {
    var me = state.you.id === player.id;
    var classes = 'player-chip' + (me ? ' me' : '') + (player.connected ? '' : ' offline');
    var inner =
      '<span class="name">' +
      esc(player.name) +
      '</span>' +
      (player.isHost ? '<span class="tag">👑</span>' : '') +
      (me ? '<span class="tag">أنت</span>' : '');
    if (me) {
      return (
        '<button class="' + classes + '" data-action="switch-team" title="بدّل فريقك">' + inner + '</button>'
      );
    }
    return '<div class="' + classes + '">' + inner + '</div>';
  }

  function renderTeamColumn(state, team, players) {
    var chips = players.map(function (p) {
      return playerChip(state, p);
    });
    if (!players.length) {
      chips.push('<div class="empty-slot">فاضي</div>');
    }
    return (
      '<div class="team ' + (team === 'A' ? 'a' : 'b') + '">' +
      '<div class="team-title"><span>' + teamName(state, team) + '</span><span>' +
      players.length +
      '</span></div>' +
      chips.join('') +
      '</div>'
    );
  }

  function seg(label, key, values, current, unit) {
    var buttons = values
      .map(function (v) {
        return (
          '<button class="' + (Number(current) === v ? 'on' : '') + '" data-action="setting" data-key="' +
          key +
          '" data-value="' +
          v +
          '">' +
          v +
          (unit || '') +
          '</button>'
        );
      })
      .join('');
    return (
      '<div class="setting-row"><span class="label">' + label + '</span><div class="seg">' + buttons + '</div></div>'
    );
  }

  function segLabeled(label, key, pairs, current) {
    var buttons = pairs
      .map(function (pair) {
        return (
          '<button class="' + (Number(current) === pair[0] ? 'on' : '') + '" data-action="setting" data-key="' +
          key +
          '" data-value="' +
          pair[0] +
          '">' +
          pair[1] +
          '</button>'
        );
      })
      .join('');
    return (
      '<div class="setting-row"><span class="label">' + label + '</span><div class="seg">' + buttons + '</div></div>'
    );
  }

  function segOpts(label, key, pairs, current) {
    var buttons = pairs
      .map(function (pair) {
        return (
          '<button class="' + (String(current) === String(pair[0]) ? 'on' : '') + '" data-action="setting" data-key="' +
          key +
          '" data-value="' +
          pair[0] +
          '">' +
          pair[1] +
          '</button>'
        );
      })
      .join('');
    return (
      '<div class="setting-row"><span class="label">' + label + '</span><div class="seg">' + buttons + '</div></div>'
    );
  }

  function catIconFor(meta, key) {
    for (var i = 0; i < (meta || []).length; i++) {
      if (meta[i].key === key) return meta[i].icon;
    }
    return '🏷️';
  }

  function catLabelFor(meta, key) {
    for (var i = 0; i < (meta || []).length; i++) {
      if (meta[i].key === key) return meta[i].label;
    }
    return key;
  }

  function categoryPicker(meta, selected, settingsKey, title) {
    var set = {};
    (selected || []).forEach(function (k) {
      set[k] = true;
    });
    var list = meta || [];
    return (
      '<div class="cat-picker">' +
      '<div class="setting-row" style="margin-top:14px">' +
      '<span class="label">' + title + '</span>' +
      '<div class="row" style="gap:8px">' +
      '<span class="small muted">' +
      (selected ? selected.length : list.length) +
      ' من ' +
      list.length +
      '</span>' +
      '<button class="btn btn-ghost btn-sm" data-action="cat-all" data-key="' +
      settingsKey +
      '">الكل</button>' +
      '</div></div>' +
      '<div class="cat-grid">' +
      list
        .map(function (c) {
          var on = !!set[c.key];
          return (
            '<button class="cat-toggle' +
            (on ? ' on' : '') +
            '" data-action="toggle-category" data-key="' +
            settingsKey +
            '" data-cat="' +
            esc(c.key) +
            '"><span class="cat-icon">' +
            c.icon +
            '</span><span>' +
            esc(c.label) +
            '</span></button>'
          );
        })
        .join('') +
      '</div>' +
      '<div class="small muted" style="margin-top:8px">دوس على أي فئة عشان تقفلها/تفتحها — تقدر تختار أكتر من فئة.</div>' +
      '</div>'
    );
  }

  function renderLobby(state) {
    var isHost = state.you.isHost;
    var a = state.players.filter(function (p) {
      return p.team === 'A';
    });
    var b = state.players.filter(function (p) {
      return p.team === 'B';
    });
    var s = state.settings;
    var shareText =
      'تعالى نلعب «العمدة» 🎬 كود الغرفة: ' + state.code + ' — ' + location.origin;
    var shareHref = 'https://wa.me/?text=' + encodeURIComponent(shareText);

    var settingsHtml = '';
    if (isHost) {
      var modeCards =
        '<div class="mode-picker">' +
        '<div class="mode-card ' + (s.mode === 'charades' ? 'on' : '') + '" data-action="mode" data-mode="charades">' +
        '<button class="mode-help" data-action="rules" data-mode="charades" title="إرشادات الوضع">؟</button>' +
        '<span class="emoji">🎭</span><div class="title">بدون كلام</div>' +
        '<div class="desc">واحد بيمثل وفريقه بيخمن</div></div>' +
        '<div class="mode-card ' + (s.mode === 'twenty' ? 'on' : '') + '" data-action="mode" data-mode="twenty">' +
        '<button class="mode-help" data-action="rules" data-mode="twenty" title="إرشادات الوضع">؟</button>' +
        '<span class="emoji">🤔</span><div class="title">آه ولا لأ</div>' +
        '<div class="desc">واحد شايف والباقي بيسألوا</div></div>' +
        '<div class="mode-card ' + (s.mode === 'scramble' ? 'on' : '') + '" data-action="mode" data-mode="scramble">' +
        '<button class="mode-help" data-action="rules" data-mode="scramble" title="إرشادات الوضع">؟</button>' +
        '<span class="emoji">🔀</span><div class="title">معكوسة</div>' +
        '<div class="desc">رتّبوا الحروف المبعوترة</div></div>' +
        '<div class="mode-card ' + (s.mode === 'trivia' ? 'on' : '') + '" data-action="mode" data-mode="trivia">' +
        '<button class="mode-help" data-action="rules" data-mode="trivia" title="إرشادات الوضع">؟</button>' +
        '<span class="emoji">🧠</span><div class="title">أسئلة</div>' +
        '<div class="desc">رياضة، معلومات، فن وأكتر</div></div>' +
        '</div>';

      var scrambleOpts =
        s.mode === 'scramble'
          ? segOpts(
              'شكل الحروف',
              'scrambleOrder',
              [
                ['shuffled', 'مخلوطة (أصعب)'],
                ['reverse', 'معكوسة بس']
              ],
              s.scrambleOrder
            ) +
            segOpts(
              'الإجابة',
              'scrambleAnswer',
              [
                ['type', 'بالكتابة'],
                ['say', 'بالكلام']
              ],
              s.scrambleAnswer
            )
          : '';

      var options =
        s.mode === 'trivia'
          ? seg('عدد الأسئلة', 'triviaQuestions', [5, 8, 10, 12, 15], s.triviaQuestions, '') +
            seg('مدة السؤال', 'triviaSeconds', [10, 15, 20, 30], s.triviaSeconds, 'ث')
          : seg('مدة الدور', 'charadeSeconds', [30, 60, 90, 120], s.charadeSeconds, 'ث') +
            segLabeled(
              'عداد سريع لكل كلمة',
              'cardSeconds',
              [
                [0, 'مقفول'],
                [15, '15ث'],
                [20, '20ث'],
                [30, '30ث']
              ],
              s.cardSeconds
            ) +
            seg('أدوار لكل فريق', 'turnsPerTeam', [1, 2, 3, 4], s.turnsPerTeam, '') +
            scrambleOpts +
            (s.mode === 'charades'
              ? segOpts(
                  'كتم صوت تلقائي',
                  'autoMute',
                  [
                    ['on', 'شغال'],
                    ['off', 'مقفول']
                  ],
                  s.autoMute === false ? 'off' : 'on'
                )
              : '');

      var categoryOpts = '';
      if (s.mode === 'charades') {
        categoryOpts = categoryPicker(
          state.charadeCategoryMeta,
          s.charadeCategories,
          'charadeCategories',
          '🎯 الفئات اللي تلعب فيها'
        );
      } else if (s.mode === 'twenty') {
        categoryOpts = categoryPicker(
          state.twentyCategoryMeta,
          s.twentyCategories,
          'twentyCategories',
          '🎯 الفئات اللي تلعب فيها'
        );
      }

      settingsHtml =
        '<div class="card">' +
        '<div class="row between"><strong>إعدادات اللعبة</strong><span class="chip">لصاحب الغرفة</span></div>' +
        modeCards +
        options +
        categoryOpts +
        '</div>';
    } else {
      settingsHtml =
        '<div class="card">' +
        '<div class="row between"><strong>إعدادات اللعبة</strong><span class="chip">' +
        modeLabel(s.mode) +
        '</span></div>' +
        '<div class="small muted" style="margin-top:10px">' +
        (s.mode !== 'trivia'
          ? 'مدة الدور ' + s.charadeSeconds + ' ثانية • ' + s.turnsPerTeam + ' أدوار لكل فريق' +
            (s.cardSeconds > 0 ? ' • عداد ' + s.cardSeconds + 'ث لكل كلمة' : '')
          : s.triviaQuestions + ' سؤال • ' + s.triviaSeconds + ' ثانية للسؤال') +
        (s.mode === 'charades' && s.charadeCategories
          ? '<br />الفئات: ' +
            s.charadeCategories
              .map(function (k) {
                return catIconFor(state.charadeCategoryMeta, k) + ' ' + esc(catLabelFor(state.charadeCategoryMeta, k));
              })
              .join(' • ')
          : '') +
        (s.mode === 'twenty' && s.twentyCategories
          ? '<br />الفئات: ' +
            s.twentyCategories
              .map(function (k) {
                return catIconFor(state.twentyCategoryMeta, k) + ' ' + esc(catLabelFor(state.twentyCategoryMeta, k));
              })
              .join(' • ')
          : '') +
        '</div></div>';
    }

    var startArea;
    if (isHost) {
      startArea =
        '<button class="btn btn-primary btn-block" data-action="start" ' +
        (state.canStart ? '' : 'disabled') +
        '>🚀 ابدأ اللعبة</button>' +
        (state.startHint ? '<div class="small muted center">' + esc(state.startHint) + '</div>' : '');
    } else {
      startArea = '<div class="card center muted small">مستنيين صاحب الغرفة يبدأ اللعبة ⏳</div>';
    }

    var feed = state.feed.length
      ? '<div class="feed">' +
        state.feed
          .slice(-3)
          .map(function (f) {
            return '<div class="item">' + esc(f.text) + '</div>';
          })
          .join('') +
        '</div>'
      : '';

    return (
      '<div class="room-code">' +
      '<div><div class="label">كود الغرفة</div><div class="code">' + esc(state.code) + '</div></div>' +
      '<div class="row">' +
      '<button class="btn btn-ghost btn-sm" data-action="copy">📋 نسخ</button>' +
      '<a class="btn btn-ghost btn-sm" href="' + shareHref + '" target="_blank" rel="noopener">💬 واتساب</a>' +
      '</div></div>' +

      '<button class="btn btn-ghost btn-block" data-action="rules" data-mode="' + esc(s.mode) + '">📖 إرشادات — إزاي نلعب «' + esc(modeLabel(s.mode)) + '»؟</button>' +

      '<div class="card">' +
      '<div class="row between" style="margin-bottom:10px">' +
      '<strong>اللاعبين (' + state.players.length + ')</strong>' +
      '<span class="small muted">دوس على اسمك تبدّل فريق</span>' +
      '</div>' +
      '<div class="teams">' + renderTeamColumn(state, 'A', a) + renderTeamColumn(state, 'B', b) + '</div>' +
      '</div>' +

      settingsHtml +
      startArea +
      feed +

      '<div class="row" style="justify-content:center">' +
      '<button class="btn btn-danger btn-sm" data-action="leave">سيب الغرفة</button>' +
      '</div>'
    );
  }

  // ------------------------------------------------------------------
  // شريط النتيجة + المؤقت
  // ------------------------------------------------------------------

  function scoreBar(state, activeTeam) {
    return (
      '<div class="row" style="justify-content:space-between">' +
      '<div class="score a ' + (activeTeam === 'A' ? 'active' : '') + '">' +
      teamName(state, 'A') +
      ' <span class="num">' + state.scores.A + '</span></div>' +
      '<div class="score b ' + (activeTeam === 'B' ? 'active' : '') + '">' +
      teamName(state, 'B') +
      ' <span class="num">' + state.scores.B + '</span></div>' +
      '</div>'
    );
  }

  function timerHtml(endsAt, totalMs) {
    return (
      '<div class="timer" data-ends="' + (endsAt || 0) + '" data-total="' + (totalMs || 0) + '">' +
      '<span class="timer-text">—</span>' +
      '<div class="timer-bar"><i></i></div></div>'
    );
  }

  function cardTimerRow(c) {
    if (!c.cardEndsAt) return '';
    return (
      '<div class="row" style="justify-content:center;gap:8px">' +
      '<span class="small muted">الكلمة دي باقي لها</span>' +
      timerHtml(c.cardEndsAt, c.cardDurationMs) +
      '</div>'
    );
  }

  // ------------------------------------------------------------------
  // بدون كلام
  // ------------------------------------------------------------------

  function renderCharades(state) {
    var c = state.charades;
    if (!c) return renderLobby(state);

    var isTwenty = c.kind === 'twenty';
    var icon = isTwenty ? '🤔' : '🎬';
    var roleVerb = isTwenty ? 'عنده الكارت' : 'بيمثل';

    var head =
      scoreBar(state, c.team) +
      '<div class="row" style="justify-content:space-between;margin-top:10px">' +
      '<span class="pill">' + icon + ' الدور ' + c.turnNumber + ' من ' + c.totalTurns + '</span>' +
      timerHtml(c.endsAt, c.durationMs) +
      '</div>';

    var body;
    if (c.youAreActor && c.word) {
      var wordCatIcon = isTwenty ? catIconFor(state.twentyCategoryMeta, c.word.category) : '';
      body =
        '<div class="word-card">' +
        '<div class="cat' + (isTwenty ? ' big-cat' : '') + '">' +
        (isTwenty ? wordCatIcon + ' ' : '') +
        esc(isTwenty ? catLabelFor(state.twentyCategoryMeta, c.word.category) : c.word.category) +
        '</div>' +
        '<div class="word">' + esc(c.word.text) + '</div>' +
        (isTwenty && c.word.hint
          ? '<div class="word-hint">💡 ' + esc(c.word.hint) + '</div>'
          : '') +
        '</div>' +
        cardTimerRow(c) +
        '<div class="center"><span class="pill">عدّت في الدور ده: ' + c.solvedThisTurn + '</span></div>' +
        '<div class="small muted center">' +
        (isTwenty
          ? '🤫 إنت اللي عارف — جاوب أسئلتهم بـ «آه» أو «لأ» بس'
          : '🎭 مثل بس — ممنوع الكلام والكتابة • الكاميرا هي الشاشة') +
        '</div>' +
        '<div class="big-actions">' +
        '<button class="btn btn-green btn-block" data-action="correct">✅ خمّنوها</button>' +
        '<button class="btn btn-ghost btn-block" data-action="skip" ' +
        (c.skipsLeft > 0 ? '' : 'disabled') +
        '>⏭️ تخطي (' + c.skipsLeft + ')</button>' +
        '</div>';
    } else {
      var catBadge = '';
      if (c.category) {
        catBadge =
          '<div class="cat-chip big-cat">' +
          (isTwenty ? catIconFor(state.twentyCategoryMeta, c.category) + ' ' : '') +
          esc(isTwenty ? catLabelFor(state.twentyCategoryMeta, c.category) : c.category) +
          '</div>';
      }
      body =
        '<div class="blind-card">' +
        '<div class="q">؟؟؟</div>' +
        catBadge +
        '<div class="actor-name">' + esc(c.actorName) + ' ' + roleVerb + '</div>' +
        '<div class="small muted" style="margin-top:6px">' +
        (isTwenty
          ? 'اسألوه أسئلة إجابتها «آه» أو «لأ» بس — وكل مرة تقربوا من الإجابة'
          : 'خمّنوا بصوت عالي — بصّوا على كاميرا اللي بيمثل') +
        '</div>' +
        '</div>' +
        cardTimerRow(c) +
        '<div class="card row between">' +
        '<span class="muted small">عدّت في الدور ده</span>' +
        '<strong style="font-size:20px">' + c.solvedThisTurn + '</strong>' +
        '</div>' +
        '<div class="small muted center">دور ' + teamName(state, c.team) + '</div>';
    }

    var feed = state.feed.length
      ? '<div class="feed">' +
        state.feed
          .slice(-2)
          .map(function (f) {
            return '<div class="item">' + esc(f.text) + '</div>';
          })
          .join('') +
        '</div>'
      : '';

    var hostFooter = state.you.isHost
      ? '<div class="row" style="justify-content:center"><button class="btn btn-danger btn-sm" data-action="stop">إنهاء اللعبة</button></div>'
      : '';

    return head + body + feed + hostFooter;
  }

  // ------------------------------------------------------------------
  // معكوسة (ترتيب الحروف)
  // ------------------------------------------------------------------

  function renderScramble(state) {
    var c = state.charades;
    if (!c) return renderLobby(state);

    var mine = !!c.youAreTeam;
    var solved = store.scramble;
    if (!solved || solved.cardNo !== c.cardNo) {
      store.scramble = { cardNo: c.cardNo, draft: '' };
      solved = store.scramble;
    }

    var head =
      scoreBar(state, c.team) +
      '<div class="row" style="justify-content:space-between;margin-top:10px">' +
      '<span class="pill">🔀 الدور ' + c.turnNumber + ' من ' + c.totalTurns + '</span>' +
      timerHtml(c.endsAt, c.durationMs) +
      '</div>';

    var body;
    if (mine && c.scrambled) {
      var small = c.cardHint && c.cardHint.letters > 12 ? ' sm' : '';
      var rows = c.scrambled
        .map(function (word) {
          return (
            '<div class="letter-row">' +
            word
              .map(function (ch) {
                return '<span class="letter' + small + '">' + esc(ch) + '</span>';
              })
              .join('') +
            '</div>'
          );
        })
        .join('');

      body =
        '<div class="scramble-card">' + rows + '</div>' +
        '<div class="row" style="justify-content:center;gap:8px">' +
        '<span class="pill">' +
        (c.letterOrder === 'reverse' ? '⤺ معكوسة بالترتيب' : '🔀 مخلوطة') +
        '</span>' +
        '<span class="pill">' +
        c.cardHint.words +
        (c.cardHint.words > 1 ? ' كلمات' : ' كلمة') +
        '</span>' +
        '<span class="pill">' + c.cardHint.letters + ' حرف</span>' +
        '<span class="pill">عدّت: ' + c.solvedThisTurn + '</span>' +
        '</div>' +
        cardTimerRow(c) +
        (c.answerMode === 'say'
          ? '<div class="small muted center">قولوا الإجابة بصوت عالي 🗣️ — وأول ما حد فيكم يقولها صح، اضغطوا هنا</div>' +
            '<button class="btn btn-green btn-block" data-action="correct">✅ قالوها صح</button>' +
            '<button class="btn btn-ghost btn-block" data-action="skip" ' +
            (c.skipsLeft > 0 ? '' : 'disabled') +
            '>🙈 كشف الإجابة / تخطي (' + c.skipsLeft + ')</button>'
          : '<div class="row" style="gap:8px">' +
            '<input id="scrambleInput" class="field" placeholder="اكتب الكلمة…" autocomplete="off" ' +
            'autocorrect="off" spellcheck="false" value="' + esc(solved.draft) + '" />' +
            '<button class="btn btn-ghost scramble-skip" data-action="skip" ' +
            (c.skipsLeft > 0 ? '' : 'disabled') +
            '>⏭️ تخطي (' + c.skipsLeft + ')</button>' +
            '</div>' +
            '<button class="btn btn-green btn-block" data-action="scramble-submit">✅ جرب</button>');
    } else {
      body =
        '<div class="blind-card">' +
        '<div class="q">🔀</div>' +
        '<div class="actor-name">' +
        teamName(state, c.team) +
        ' بيرتبوا الحروف</div>' +
        '<div class="small muted" style="margin-top:6px">' +
        (c.letterOrder === 'reverse'
          ? 'الحروف معكوسة بالترتيب — شوفوا هم هيحلوها ولا لأ'
          : 'الحروف مبعوترة ومقلوبة — شوفوا هما هيوصلوا لإيه') +
        '</div></div>' +
        cardTimerRow(c) +
        '<div class="card row between">' +
        '<span class="muted small">حلّوا في الدور ده</span>' +
        '<strong style="font-size:20px">' + c.solvedThisTurn + '</strong></div>';
    }

    var feed = state.feed.length
      ? '<div class="feed">' +
        state.feed
          .slice(-2)
          .map(function (f) {
            return '<div class="item">' + esc(f.text) + '</div>';
          })
          .join('') +
        '</div>'
      : '';

    var hostFooter = state.you.isHost
      ? '<div class="row" style="justify-content:center"><button class="btn btn-danger btn-sm" data-action="stop">إنهاء اللعبة</button></div>'
      : '';

    return head + body + feed + hostFooter;
  }

  // ------------------------------------------------------------------
  // أسئلة
  // ------------------------------------------------------------------

  var OPTION_KEYS = ['أ', 'ب', 'ج', 'د'];

  function renderTrivia(state) {
    var t = state.trivia;
    if (!t || !t.question) {
      return '<div class="card center muted">بنجهز السؤال...</div>';
    }

    var reveal = t.reveal;
    var letters = OPTION_KEYS;

    var optionsHtml = t.question.options
      .map(function (opt, i) {
        var cls = 'opt';
        var disabled = false;

        if (reveal) {
          if (i === reveal.correctIndex) cls += ' correct';
          else if (t.yourAnswer === i) cls += ' wrong';
          else cls += ' dim';
          disabled = true;
        } else if (t.youAnswered) {
          if (t.yourAnswer === i) cls += ' picked';
          disabled = true;
        }

        return (
          '<button class="' + cls + '" data-action="answer" data-index="' + i + '"' +
          (disabled ? ' disabled' : '') + '>' +
          '<span class="key">' + letters[i] + '</span>' +
          '<span>' + esc(opt) + '</span>' +
          '</button>'
        );
      })
      .join('');

    var banner = '';
    if (reveal) {
      if (reveal.winnerName) {
        banner =
          '<div class="reveal-banner win">🎉 ' + esc(reveal.winnerName) + ' جاوب صح! +١ لـ ' +
          teamName(state, reveal.winnerTeam) + '</div>';
      } else {
        banner =
          '<div class="reveal-banner timeout">⏰ الوقت خلص — الإجابة الصح: ' +
          esc(reveal.correctText) + '</div>';
      }
    }

    var status;
    if (reveal) status = 'الإجابة ظهرت — السؤال الجاي حالًا';
    else if (t.youAnswered) status = 'جاوبت — استنى الباقي';
    else status = t.answeredCount + ' من ' + state.onlineCount + ' جاوبوا';

    return (
      scoreBar(state, null) +
      '<div class="row" style="justify-content:space-between;margin-top:10px">' +
      '<span class="pill">🧠 سؤال ' + t.index + ' من ' + t.total + '</span>' +
      timerHtml(t.endsAt, t.durationMs) +
      '</div>' +

      '<div class="q-card">' +
      '<div class="cat">' + esc(t.question.category) + '</div>' +
      '<div class="qtext">' + esc(t.question.text) + '</div>' +
      '</div>' +

      '<div class="options">' + optionsHtml + '</div>' +
      banner +
      '<div class="small muted center">' + esc(status) + '</div>' +

      (state.you.isHost
        ? '<div class="row" style="justify-content:center"><button class="btn btn-danger btn-sm" data-action="stop">إنهاء اللعبة</button></div>'
        : '')
    );
  }

  // ------------------------------------------------------------------
  // النتيجة
  // ------------------------------------------------------------------

  function renderResults(state) {
    var r = state.results;
    if (!r) return renderLobby(state);

    var crown = '🏆';
    var title;
    if (r.winner === 'draw') {
      crown = '🤝';
      title = 'تعادل!';
    } else {
      title = teamName(state, r.winner) + ' كسب!';
    }

    var historyHtml = '';
    if ((r.mode === 'charades' || r.mode === 'twenty' || r.kind) && r.charadesHistory.length) {
      historyHtml =
        '<div class="card"><strong>ملخص الأدوار</strong><div class="history">' +
        r.charadesHistory
          .map(function (h, i) {
            return (
              '<div class="item"><span>' +
              (i + 1) + '. ' + esc(h.actorName) +
              ' <span class="muted">(' + teamName(state, h.team) + ')</span></span>' +
              '<strong>' + h.solved + ' نقطة</strong></div>'
            );
          })
          .join('') +
        '</div></div>';
    } else if (r.mode === 'trivia' && r.triviaHistory.length) {
      historyHtml =
        '<div class="card"><strong>ملخص الأسئلة</strong><div class="history">' +
        r.triviaHistory
          .map(function (h) {
            return (
              '<div class="item"><span>' + esc(h.text) + '</span><strong>' +
              (h.winnerName ? esc(h.winnerName) : 'محدش') +
              '</strong></div>'
            );
          })
          .join('') +
        '</div></div>';
    }

    var actions = state.you.isHost
      ? '<button class="btn btn-primary btn-block" data-action="lobby">🔁 لعب تاني</button>' +
        '<button class="btn btn-danger btn-block" data-action="leave">سيب الغرفة</button>'
      : '<div class="card center muted small">صاحب الغرفة يبدأ جولة جديدة</div>' +
        '<button class="btn btn-ghost btn-block" data-action="leave">سيب الغرفة</button>';

    return (
      '<div class="winner">' +
      '<div class="crown">' + crown + '</div>' +
      '<div class="title">' + esc(title) + '</div>' +
      '<div class="final-scores">' +
      '<div class="final-score a"><div class="t">' + teamName(state, 'A') + '</div><div class="v">' + r.scores.A + '</div></div>' +
      '<div class="final-score b"><div class="t">' + teamName(state, 'B') + '</div><div class="v">' + r.scores.B + '</div></div>' +
      '</div></div>' +
      historyHtml +
      actions
    );
  }

  // ------------------------------------------------------------------
  // الرسم
  // ------------------------------------------------------------------

  function render() {
    var state = store.state;
    var keepFocus =
      document.activeElement && document.activeElement.id === 'scrambleInput';
    var rulesHtml = store.rules ? renderRules(store.rules) : '';

    if (!state) {
      app.innerHTML = renderHome() + rulesHtml;
      delete document.body.dataset.team;
      delete document.body.dataset.phase;
      updateBanner();
      return;
    }

    var pageHtml;
    if (state.phase === 'lobby') pageHtml = renderLobby(state);
    else if (state.phase === 'charades')
      pageHtml =
        state.charades && state.charades.kind === 'scramble'
          ? renderScramble(state)
          : renderCharades(state);
    else if (state.phase === 'trivia') pageHtml = renderTrivia(state);
    else if (state.phase === 'results') pageHtml = renderResults(state);
    else pageHtml = renderLobby(state);

    var fab = store.rules
      ? ''
      : '<button class="help-fab" data-action="rules" data-mode="' +
        esc(state.settings.mode) +
        '" title="إرشادات اللعب" aria-label="إرشادات اللعب">؟</button>';
    app.innerHTML = pageHtml + rulesHtml + fab;
    document.body.dataset.team = state.you.team;
    document.body.dataset.phase = state.phase;

    if (keepFocus) {
      var input = document.getElementById('scrambleInput');
      if (input) {
        input.focus();
        try {
          input.setSelectionRange(input.value.length, input.value.length);
        } catch (err) {
          /* ignore */
        }
      }
    }

    updateBanner();
    tick();
  }

  function tick() {
    var now = Date.now();
    var timers = document.querySelectorAll('.timer[data-ends]');
    for (var i = 0; i < timers.length; i++) {
      var el = timers[i];
      var ends = Number(el.getAttribute('data-ends') || 0);
      var total = Number(el.getAttribute('data-total') || 0) || 1;
      var textEl = el.querySelector('.timer-text');
      var barEl = el.querySelector('.timer-bar i');
      if (!ends) {
        if (textEl) textEl.textContent = '';
        if (barEl) barEl.style.width = '0%';
        el.classList.add('idle');
        continue;
      }
      el.classList.remove('idle');
      var left = Math.max(0, ends - now);
      var sec = Math.ceil(left / 1000);
      var m = Math.floor(sec / 60);
      var s = sec % 60;
      if (textEl) textEl.textContent = m + ':' + (s < 10 ? '0' + s : s);
      if (barEl) barEl.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + '%';
      if (left <= 10000) el.classList.add('hurry');
      else el.classList.remove('hurry');
    }
  }

  setInterval(tick, 200);

  // ------------------------------------------------------------------
  // الأحداث
  // ------------------------------------------------------------------

  function currentName() {
    var name = (store.name || '').trim();
    if (!name) {
      var input = document.getElementById('nameInput');
      if (input) {
        input.classList.add('shake');
        setTimeout(function () {
          input.classList.remove('shake');
        }, 400);
        input.focus();
      }
      toast('اكتب اسمك الأول 😄');
      return null;
    }
    localStorage.setItem(LS_NAME, name);
    return name;
  }

  function copyCode() {
    var code = store.state ? store.state.code : '';
    if (!code) return;
    var done = function () {
      toast('اتنقل الكود: ' + code);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done, fallback);
    } else {
      fallback();
    }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = code;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        done();
      } catch (err) {
        toast('الكود: ' + code);
      }
      document.body.removeChild(ta);
    }
  }

  app.addEventListener('click', function (event) {
    var el = event.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');
    var state = store.state;

    switch (action) {
      case 'create': {
        var name = currentName();
        if (!name) return;
        sessionStorage.removeItem(SS_CODE);
        if (window.OmdaCall) window.OmdaCall.reset();
        store.state = null;
        send({ type: 'room:create', name: name, token: token() });
        break;
      }

      case 'join': {
        var name2 = currentName();
        if (!name2) return;
        var input = document.getElementById('codeInput');
        var code = ((input && input.value) || store.codeInput || '').trim().toUpperCase();
        if (code.length !== 4) {
          toast('الكود ٤ حروف — راجعه تاني');
          return;
        }
        store.codeInput = code;
        sessionStorage.removeItem(SS_CODE);
        if (window.OmdaCall) window.OmdaCall.reset();
        store.state = null;
        send({ type: 'room:join', code: code, name: name2, token: token() });
        break;
      }

      case 'switch-team': {
        if (!state) return;
        send({ type: 'team:set', team: state.you.team === 'A' ? 'B' : 'A' });
        break;
      }

      case 'mode': {
        send({ type: 'settings:update', settings: { mode: el.getAttribute('data-mode') } });
        break;
      }

      case 'setting': {
        var key = el.getAttribute('data-key');
        var raw = el.getAttribute('data-value');
        var value = /^-?\d+$/.test(raw) ? Number(raw) : raw;
        var patch = {};
        patch[key] = value;
        send({ type: 'settings:update', settings: patch });
        break;
      }

      case 'toggle-category': {
        if (!state) return;
        var keyCat = el.getAttribute('data-key');
        var catName = el.getAttribute('data-cat');
        var current = (state.settings[keyCat] || []).slice();
        var at = current.indexOf(catName);
        if (at === -1) current.push(catName);
        else current.splice(at, 1);
        if (current.length === 0) {
          toast('لازم تختار فئة واحدة على الأقل');
          return;
        }
        var catPatch = {};
        catPatch[keyCat] = current;
        send({ type: 'settings:update', settings: catPatch });
        break;
      }

      case 'cat-all': {
        if (!state) return;
        var keyAll = el.getAttribute('data-key');
        var metaAll = keyAll === 'twentyCategories' ? state.twentyCategoryMeta : state.charadeCategoryMeta;
        var allPatch = {};
        allPatch[keyAll] = (metaAll || []).map(function (c) {
          return c.key;
        });
        send({ type: 'settings:update', settings: allPatch });
        break;
      }

      case 'rules': {
        var wantedMode = el.getAttribute('data-mode') || (state ? state.settings.mode : 'charades');
        store.rules = wantedMode;
        render();
        break;
      }

      case 'rules-tab': {
        store.rules = el.getAttribute('data-mode') || 'charades';
        render();
        break;
      }

      case 'rules-close': {
        // لو الدوس على الخلفية نفسها (مش على الكارت) نقفل
        if (el.classList.contains('modal-backdrop') && event.target !== el) break;
        store.rules = null;
        render();
        break;
      }

      case 'start':
        send({ type: 'game:start' });
        break;

      case 'correct':
        send({ type: 'charades:correct' });
        break;

      case 'skip':
        send({ type: 'charades:skip' });
        break;

      case 'answer':
        el.disabled = true;
        send({ type: 'trivia:answer', index: Number(el.getAttribute('data-index')) });
        break;

      case 'scramble-submit': {
        var input = document.getElementById('scrambleInput');
        var text = input ? input.value.trim() : '';
        if (!text) {
          toast('اكتب إجابتك الأول');
          if (input) input.focus();
          return;
        }
        send({ type: 'scramble:answer', text: text });
        break;
      }

      case 'stop':
        if (confirm('متأكد إنك عايز تخلص اللعبة؟')) send({ type: 'game:stop' });
        break;

      case 'lobby':
        send({ type: 'game:lobby' });
        break;

      case 'leave':
        send({ type: 'room:leave' });
        break;

      case 'copy':
        copyCode();
        break;

      default:
        break;
    }
  });

  app.addEventListener('input', function (event) {
    if (event.target.id === 'nameInput') {
      store.name = event.target.value;
    }
    if (event.target.id === 'codeInput') {
      var upper = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      event.target.value = upper;
      store.codeInput = upper;
    }
    if (event.target.id === 'scrambleInput') {
      var st = store.state;
      if (st && st.charades) {
        store.scramble = { cardNo: st.charades.cardNo, draft: event.target.value };
      }
    }
  });

  app.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    if (event.target.id === 'nameInput') {
      var btn = app.querySelector('[data-action="create"]');
      if (btn) btn.click();
    }
    if (event.target.id === 'codeInput') {
      var joinBtn = app.querySelector('[data-action="join"]');
      if (joinBtn) joinBtn.click();
    }
    if (event.target.id === 'scrambleInput') {
      var submitBtn = app.querySelector('[data-action="scramble-submit"]');
      if (submitBtn) submitBtn.click();
    }
  });

  // المكالمة (فيديو/صوت)
  if (window.OmdaCall) {
    window.OmdaCall.init({
      send: send,
      toast: toast,
      dock: document.getElementById('callDock')
    });
  }

  // ---------------------------------------------------------------- الاستعادة بعد الخلفية
  // لما الموبايل الشاشة بتقفل أو المستخدم بيروح لتطبيق تاني، المتصفح ممكن يقتل الاتصال.
  // هنا بنشيك على الاتصال ونرجّعه أول ما المستخدم يرجع.

  function pingTick() {
    if (!ws || ws.readyState !== 1) return;
    if (lastPong && Date.now() - lastPong > 45000) {
      // الاتصال "مفتوح" شكليًا لكن ميت — نقفله ونجدد
      try {
        ws.close();
      } catch (err) {
        /* ignore */
      }
      return;
    }
    ws.send(JSON.stringify({ type: 'ping' }));
  }

  pingTimer = setInterval(pingTick, 15000);

  function onResume() {
    if (document.visibilityState === 'hidden') return;
    if (!ws || ws.readyState > 1 || (lastPong && Date.now() - lastPong > 35000)) {
      try {
        if (ws) ws.close();
      } catch (err) {
        /* ignore */
      }
      lastPong = 0;
      connect();
    } else if (store.state) {
      // الاتصال شغال — نطلب الحالة من جديد عشان أي حاجة فاتتنا والعدّادات تتظبط
      try {
        ws.send(JSON.stringify({ type: 'sync' }));
      } catch (err) {
        /* ignore */
      }
    }
    if (window.OmdaCall && window.OmdaCall.resume) window.OmdaCall.resume();
  }

  document.addEventListener('visibilitychange', onResume);
  window.addEventListener('pageshow', onResume);
  window.addEventListener('online', function () {
    lastPong = 0;
    connect();
  });

  // أول زيارة: نفتح الإرشادات تلقائيًا مرة واحدة
  try {
    if (!localStorage.getItem('omda.seenRules')) {
      store.rules = 'charades';
      localStorage.setItem('omda.seenRules', '1');
    }
  } catch (err) {
    /* ignore */
  }

  // ابدأ
  render();
  connect();
})();
