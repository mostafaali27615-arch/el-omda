/**
 * مكالمة الفيديو والصوت جوه اللعبة.
 * WebRTC بين المتصفحات (mesh) — السيرفر بيمرر الإشارات بس، الصورة والصوت
 * بيمشوا بين الأجهزة مباشرة (ومع TURN لو الاتصال المباشر فشل).
 */

window.OmdaCall = (function () {
  'use strict';

  var DEFAULT_ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
  ];
  var TURN = (window.OMDA_CONFIG && window.OMDA_CONFIG.turn) || [];
  var ICE_SERVERS = DEFAULT_ICE.concat(TURN);

  var sendFn = function () {};
  var toastFn = function () {};
  var dockEl = null;

  var state = null;
  var myId = null;
  var inCall = false;
  var localStream = null;
  var starting = false;
  var pendingLeave = false;
  var peers = new Map();
  var media = { audio: true, video: true };
  var theater = false;
  var built = false;
  var refs = {};
  var pendingSignals = [];
  var autoMuted = false;
  var lastReportedAudio = true;

  // ---------------------------------------------------------------- أدوات

  function playersById() {
    var map = {};
    if (!state) return map;
    for (var i = 0; i < state.players.length; i++) map[state.players[i].id] = state.players[i];
    return map;
  }

  function mediaError(err) {
    var name = err && err.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'لازم تسمح للمتصفح بالكاميرا والمايك من الإعدادات';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'مفيش كاميرا أو مايك على الجهاز ده';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'الكاميرا مشغولة في تطبيق تاني — اقفلها وجرب تاني';
    }
    if (!window.isSecureContext) {
      return 'الكاميرا بتشتغل بس على https — افتح اللعبة من لينك https';
    }
    return 'مش قادر أشغل الكاميرا: ' + ((err && err.message) || 'خطأ غير معروف');
  }

  // ---------------------------------------------------------------- الواجهة

  function build() {
    if (built || !dockEl) return;
    built = true;
    dockEl.innerHTML =
      '<div class="dock-inner">' +
      '<div class="dock-head">' +
      '<div class="dock-title">🎥 <strong>المكالمة</strong> <span class="dock-sub" data-ref="sub"></span></div>' +
      '<div class="dock-actions">' +
      '<button class="dock-btn" data-call="theater" title="تكبير المكالمة">⤢</button>' +
      '<button class="dock-btn" data-call="reconnect" title="إعادة توصيل الكاميرات">🔄</button>' +
      '<button class="dock-btn" data-call="mic" title="المايك">🎤</button>' +
      '<button class="dock-btn" data-call="cam" title="الكاميرا">📷</button>' +
      '<button class="dock-btn danger" data-call="leave" title="خروج من المكالمة">📴</button>' +
      '</div></div>' +
      '<div class="tiles" data-ref="tiles"></div>' +
      '<div class="dock-join">' +
      '<button class="btn btn-primary btn-sm" data-call="join">🎥 ادخل المكالمة</button>' +
      '<span class="small muted" data-ref="hint"></span>' +
      '</div>' +
      '</div>';

    refs.sub = dockEl.querySelector('[data-ref="sub"]');
    refs.tiles = dockEl.querySelector('[data-ref="tiles"]');
    refs.hint = dockEl.querySelector('[data-ref="hint"]');
    refs.mic = dockEl.querySelector('[data-call="mic"]');
    refs.cam = dockEl.querySelector('[data-call="cam"]');
    refs.join = dockEl.querySelector('[data-call="join"]');

    dockEl.addEventListener('click', function (event) {
      var btn = event.target.closest('[data-call]');
      if (btn) {
        var action = btn.getAttribute('data-call');
        if (action === 'join') joinCall();
        else if (action === 'leave') leave();
        else if (action === 'mic') setAudio(!media.audio);
        else if (action === 'cam') setVideo(!media.video);
        else if (action === 'theater') toggleTheater();
        else if (action === 'reconnect') reconnectAll();
        return;
      }
      var tile = event.target.closest('.tile');
      if (tile) {
        if (tile.classList.contains('blocked') || tile.classList.contains('needs-unmute')) {
          resumeVideos();
          return;
        }
        toggleTheater();
      }
    });
  }

  function tileFor(id, name, isLocal) {
    var existing = refs.tiles && refs.tiles.querySelector('.tile[data-id="' + id + '"]');
    if (existing) return existing;

    var el = document.createElement('div');
    el.className = 'tile' + (isLocal ? ' local' : '');
    el.setAttribute('data-id', id);

    var video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.muted = !!isLocal;

    var top = document.createElement('div');
    top.className = 'tile-top';
    var nameEl = document.createElement('span');
    nameEl.className = 'tile-name';
    nameEl.textContent = name || '';
    var muteEl = document.createElement('span');
    muteEl.className = 'tile-mute';
    muteEl.textContent = '';
    var roleEl = document.createElement('span');
    roleEl.className = 'tile-role';
    roleEl.textContent = '';
    top.appendChild(nameEl);
    top.appendChild(roleEl);
    top.appendChild(muteEl);

    var status = document.createElement('div');
    status.className = 'tile-status';
    status.textContent = isLocal ? '' : 'بيتصل...';

    el.appendChild(video);
    el.appendChild(top);
    el.appendChild(status);
    refs.tiles.appendChild(el);

    return el;
  }

  function playVideo(el, video) {
    if (!video) return;
    var attempt = video.play();
    if (!attempt || !attempt.then) return;
    attempt
      .then(function () {
        el.classList.remove('blocked');
      })
      .catch(function () {
        // المتصفح رافض التشغيل التلقائي — نجرب صامت عشان الصورة تبان على الأقل
        el.classList.add('blocked');
        if (!video.muted) {
          video.muted = true;
          el.classList.add('needs-unmute');
          var again = video.play();
          if (again && again.catch) {
            again.catch(function () {
              /* ignore */
            });
          }
        }
      });
  }

  function setTileStream(id, stream) {
    var el = refs.tiles && refs.tiles.querySelector('.tile[data-id="' + id + '"]');
    if (!el) return;
    var video = el.querySelector('video');
    if (!video) return;
    if (video.srcObject !== stream) video.srcObject = stream;
    if (video.paused) playVideo(el, video);
  }

  // لمّا المستخدم يدوس على أي مكان (أو يرجع من الخلفية) نشغّل الكاميرات اللي المتصفح قفلها
  function resumeVideos() {
    if (!refs.tiles) return;
    var tiles = refs.tiles.querySelectorAll('.tile');
    for (var i = 0; i < tiles.length; i++) {
      var el = tiles[i];
      var video = el.querySelector('video');
      if (!video) continue;
      var isLocal = el.getAttribute('data-id') === myId;
      if (!isLocal && el.classList.contains('needs-unmute')) {
        video.muted = false;
        el.classList.remove('needs-unmute');
      }
      if (video.paused) playVideo(el, video);
    }
  }

  function updateBadges() {
    if (!refs.tiles) return;
    var byId = playersById();
    var tiles = refs.tiles.querySelectorAll('.tile');
    for (var i = 0; i < tiles.length; i++) {
      var el = tiles[i];
      var id = el.getAttribute('data-id');
      var player = byId[id];
      var isLocal = id === myId;
      var nameEl = el.querySelector('.tile-name');
      var muteEl = el.querySelector('.tile-mute');
      var roleEl = el.querySelector('.tile-role');
      var statusEl = el.querySelector('.tile-status');
      var who = isLocal ? 'أنت' : player ? player.name : '';
      if (nameEl && nameEl.textContent !== who) nameEl.textContent = who;

      var m = isLocal
        ? { audio: media.audio && !autoMuted, video: media.video }
        : (player && player.media) || { audio: true, video: true };
      if (muteEl) muteEl.textContent = m.audio ? '' : '🔇';
      if (m.video === false) el.classList.add('cam-off');
      else el.classList.remove('cam-off');

      var acting = !!(state.charades && state.charades.actorId === id);
      el.classList.toggle('acting', acting);
      if (roleEl) roleEl.textContent = acting ? '🎭 بيمثل' : '';

      if (statusEl) {
        if (isLocal) {
          statusEl.textContent = '';
        } else {
          var entry = peers.get(id);
          if (!entry) statusEl.textContent = 'بيتصل...';
          else if (entry.pc.connectionState === 'connected') statusEl.textContent = '';
          else if (entry.pc.connectionState === 'failed') statusEl.textContent = 'الاتصال فشل';
          else statusEl.textContent = 'بيتصل...';
        }
      }
    }
  }

  function render() {
    if (!dockEl) return;
    if (!state) {
      dockEl.hidden = true;
      return;
    }
    build();
    dockEl.hidden = false;

    var inCallCount = state.call ? state.call.inCall : 0;
    dockEl.classList.toggle('in-call', inCall);
    dockEl.classList.toggle('theater', theater && inCall);
    document.body.classList.toggle('theater-open', theater && inCall);

    if (refs.sub) {
      if (inCall && autoMuted) {
        refs.sub.textContent = '🔇 صوتك مكتوم تلقائيًا في الدور ده';
        refs.sub.classList.add('warn');
      } else if (inCallCount > 6) {
        refs.sub.textContent = '⚠️ ' + inCallCount + ' في المكالمة — لو بطيء اقفلوا الكاميرا';
        refs.sub.classList.add('warn');
      } else {
        refs.sub.classList.remove('warn');
        refs.sub.textContent = inCall
          ? ''
          : inCallCount > 0
          ? inCallCount + ' في المكالمة'
          : '';
      }
    }
    if (refs.mic) refs.mic.classList.toggle('off', !(media.audio && !autoMuted));
    if (refs.cam) refs.cam.classList.toggle('off', !media.video);
    if (refs.hint) {
      refs.hint.textContent = window.isSecureContext
        ? 'صوت وصورة من المتصفح'
        : 'محتاج https للكاميرا';
    }
    updateBadges();
  }

  // ---------------------------------------------------------------- الوسائط

  function attachLocal() {
    if (!localStream) return;
    tileFor(myId, 'أنت', true);
    setTileStream(myId, localStream);
    updateBadges();
  }

  function startMedia() {
    if (localStream || starting) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toastFn('المتصفح ده مش بيدعم الكاميرا');
      return;
    }
    starting = true;
    navigator.mediaDevices
      .getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      .then(function (stream) {
        starting = false;
        localStream = stream;
        media = { audio: true, video: true };
        attachLocal();
        if (state && state.you.inCall) {
          syncPeers();
          flushSignals();
          render();
        }
      })
      .catch(function (err) {
        starting = false;
        toastFn(mediaError(err));
        if (state && state.you.inCall) sendFn({ type: 'call:leave' });
      });
  }

  function joinCall() {
    if (!state) return;
    if (inCall || pendingLeave) return;
    pendingLeave = false;
    theater = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toastFn('المتصفح ده مش بيدعم الكاميرا — افتح اللعبة من كروم أو سفاري');
      return;
    }
    if (!window.isSecureContext) {
      toastFn('الكاميرا محتاجة لينك https — شوف "اللعب أونلاين" في الدليل');
      return;
    }
    if (localStream) {
      sendFn({ type: 'call:join', audio: media.audio, video: media.video });
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      .then(function (stream) {
        localStream = stream;
        media = { audio: true, video: true };
        attachLocal();
        sendFn({ type: 'call:join' });
      })
      .catch(function (err) {
        toastFn(mediaError(err));
      });
  }

  function leave() {
    if (!state) return;
    pendingLeave = true;
    sendFn({ type: 'call:leave' });
    endCallLocal();
  }

  function endCallLocal() {
    peers.forEach(function (entry) {
      try {
        entry.pc.close();
      } catch (err) {
        /* ignore */
      }
    });
    peers.clear();
    if (localStream) {
      localStream.getTracks().forEach(function (track) {
        try {
          track.stop();
        } catch (err) {
          /* ignore */
        }
      });
      localStream = null;
    }
    inCall = false;
    theater = false;
    autoMuted = false;
    media = { audio: true, video: true };
    if (refs.tiles) refs.tiles.innerHTML = '';
    render();
  }

  // كتم الصوت تلقائيًا في «بدون كلام»:
  // اللي بيمثل مكتوم، الفريق التاني مكتوم، وصوت فريق اللي بيمثل مفتوح (اللي بيخمنوا).
  function computeAutoMute(st) {
    if (!st || st.phase !== 'charades' || !st.charades) return false;
    if (st.charades.kind !== 'charades') return false;
    if (st.settings && st.settings.autoMute === false) return false;
    if (st.you.team !== st.charades.team) return true;
    if (st.charades.actorId && st.you.id === st.charades.actorId) return true;
    return false;
  }

  function applyLocalTracks() {
    if (!localStream) return;
    var audioOn = media.audio && !autoMuted;
    localStream.getAudioTracks().forEach(function (track) {
      track.enabled = audioOn;
    });
    localStream.getVideoTracks().forEach(function (track) {
      track.enabled = media.video;
    });
  }

  function reportMedia() {
    if (!inCall) return;
    var effectiveAudio = media.audio && !autoMuted;
    lastReportedAudio = effectiveAudio;
    sendFn({ type: 'call:state', audio: effectiveAudio, video: media.video });
  }

  function setAudio(on) {
    media.audio = !!on;
    if (media.audio && autoMuted) {
      toastFn('صوتك مكتوم تلقائيًا في الدور ده — هيفتح لما يجي دور فريقكم');
    }
    applyLocalTracks();
    reportMedia();
    render();
  }

  function setVideo(on) {
    media.video = !!on;
    applyLocalTracks();
    reportMedia();
    render();
  }

  function toggleTheater() {
    if (!inCall) return;
    theater = !theater;
    render();
  }

  // ---------------------------------------------------------------- الـ peers

  function sendSignal(to, payload) {
    sendFn({ type: 'call:signal', to: to, data: payload });
  }

  function createPeer(id) {
    var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    var entry = {
      id: id,
      pc: pc,
      stream: new MediaStream(),
      makingOffer: false,
      ignoreOffer: false,
      createdAt: Date.now(),
      lastRenegotiateAt: 0,
      polite: String(myId) > String(id),
      // جانب واحد بس هو اللي يبدأ التفاوض (اتجاه ثابت عشان الاتنين ما يتخانقوش)
      initiator: String(myId) > String(id)
    };

    if (localStream) {
      localStream.getTracks().forEach(function (track) {
        pc.addTrack(track, localStream);
      });
    }

    pc.onnegotiationneeded = function () {
      if (!entry.initiator) return;
      entry.makingOffer = true;
      pc.setLocalDescription()
        .then(function () {
          sendSignal(id, { description: pc.localDescription });
        })
        .catch(function (err) {
          console.warn('[rtc] negotiation', err);
        })
        .then(function () {
          entry.makingOffer = false;
        });
    };

    pc.onicecandidate = function (event) {
      if (event.candidate) sendSignal(id, { candidate: event.candidate });
    };

    pc.ontrack = function (event) {
      if (entry.stream.getTracks().indexOf(event.track) === -1) {
        entry.stream.addTrack(event.track);
      }
      var player = playersById()[id];
      tileFor(id, player ? player.name : '', false);
      setTileStream(id, entry.stream);
      updateBadges();
    };

    pc.onconnectionstatechange = function () {
      updateBadges();
      if (pc.connectionState === 'failed') {
        try {
          pc.restartIce();
          renegotiate(entry);
        } catch (err) {
          /* ignore */
        }
      }
    };

    peers.set(id, entry);
    var player = playersById()[id];
    tileFor(id, player ? player.name : '', false);
    return entry;
  }

  function renegotiate(entry) {
    var pc = entry.pc;
    if (!pc || pc.signalingState === 'closed') return;
    if (Date.now() - entry.lastRenegotiateAt < 6000) return;
    entry.lastRenegotiateAt = Date.now();
    pc.createOffer({ iceRestart: true })
      .then(function (offer) {
        return pc.setLocalDescription(offer);
      })
      .then(function () {
        sendSignal(entry.id, { description: pc.localDescription });
      })
      .catch(function () {
        /* ignore */
      });
  }

  function reconnectAll() {
    peers.forEach(function (entry) {
      try {
        entry.pc.restartIce();
      } catch (err) {
        /* ignore */
      }
      renegotiate(entry);
    });
    toastFn('بنعيد توصيل الكاميرات...');
  }

  function closePeer(id) {
    var entry = peers.get(id);
    if (!entry) return;
    try {
      entry.pc.close();
    } catch (err) {
      /* ignore */
    }
    peers.delete(id);
    if (refs.tiles) {
      var el = refs.tiles.querySelector('.tile[data-id="' + id + '"]');
      if (el) el.remove();
    }
  }

  function syncPeers() {
    if (!state) return;
    var wanted = {};
    for (var i = 0; i < state.players.length; i++) {
      var p = state.players[i];
      if (p.id !== myId && p.inCall && p.connected) wanted[p.id] = true;
    }
    Array.from(peers.keys()).forEach(function (id) {
      if (!wanted[id]) closePeer(id);
    });
    if (!inCall || !localStream) return;
    Object.keys(wanted).forEach(function (id) {
      if (!peers.has(id)) createPeer(id);
    });
  }

  function flushSignals() {
    if (!inCall || !localStream || pendingSignals.length === 0) return;
    var list = pendingSignals.splice(0);
    list.forEach(function (item) {
      handleSignal(item.from, item.data);
    });
  }

  async function onSignal(from, data) {
    if (!data) return;
    if (!inCall || !localStream) {
      pendingSignals.push({ from: from, data: data });
      if (pendingSignals.length > 300) pendingSignals.shift();
      return;
    }
    await handleSignal(from, data);
  }

  async function handleSignal(from, data) {
    var entry = peers.get(from) || createPeer(from);
    var pc = entry.pc;

    try {
      if (data.description) {
        var desc = data.description;
        var collision =
          desc.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable');
        entry.ignoreOffer = !entry.polite && collision;
        if (entry.ignoreOffer) return;
        await pc.setRemoteDescription(desc);
        if (desc.type === 'offer') {
          await pc.setLocalDescription();
          sendSignal(from, { description: pc.localDescription });
        }
      } else if (data.candidate) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!entry.ignoreOffer) console.warn('[rtc] ice', err);
        }
      }
    } catch (err) {
      console.warn('[rtc] signal', err);
    }
  }

  // ---------------------------------------------------------------- الخارج

  function update(next) {
    state = next;

    if (!state) {
      if (built && dockEl) dockEl.hidden = true;
      endCallLocal();
      return;
    }

    var prevId = myId;
    myId = state.you.id;
    if (prevId && prevId !== myId) {
      // دخلنا غرفة تانية — ننضف كل حاجة قديمة
      inCall = false;
      endCallLocal();
    }
    var serverSaysInCall = !!state.you.inCall;

    if (!serverSaysInCall && pendingLeave) pendingLeave = false;

    if (serverSaysInCall && !inCall && !pendingLeave) {
      inCall = true;
      if (!localStream) startMedia();
    }
    if (!serverSaysInCall && inCall) {
      // حد تاني فصل أو إحنا خرجنا — نظّف محليًا
      inCall = false;
      endCallLocal();
    }

    if (inCall && localStream) {
      syncPeers();
      flushSignals();
    }
    var prevAuto = autoMuted;
    autoMuted = computeAutoMute(state);
    if (inCall && localStream) applyLocalTracks();
    if (inCall && prevAuto !== autoMuted) reportMedia();
    render();
  }

  function reset() {
    state = null;
    pendingSignals = [];
    if (built && dockEl) {
      dockEl.hidden = true;
      dockEl.classList.remove('theater', 'in-call');
    }
    document.body.classList.remove('theater-open');
    endCallLocal();
  }

  function init(opts) {
    sendFn = opts.send || sendFn;
    toastFn = opts.toast || toastFn;
    dockEl = opts.dock;
    media.audio = true;
    media.video = true;
    if (dockEl) dockEl.hidden = true;
    if (typeof setInterval === 'function') {
      // فحص دوري: لو الاتصال "متصل" بس مفيش فيديو وصل، نعيد التفاوض
      setInterval(function () {
        if (!inCall || !localStream) return;
        peers.forEach(function (entry) {
          if (
            entry.pc.connectionState === 'connected' &&
            entry.stream.getVideoTracks().length === 0 &&
            Date.now() - entry.createdAt > 6000
          ) {
            renegotiate(entry);
          }
        });
      }, 5000);
    }
  }

  function debug() {
    return {
      inCall: inCall,
      autoMuted: autoMuted,
      local: localStream
        ? localStream.getTracks().map(function (t) {
            return { kind: t.kind, enabled: t.enabled, state: t.readyState };
          })
        : [],
      peers: Array.from(peers.values()).map(function (e) {
        return {
          id: e.id,
          state: e.pc.connectionState,
          ice: e.pc.iceConnectionState,
          tracks: e.stream.getTracks().length
        };
      })
    };
  }

  return {
    init: init,
    update: update,
    signal: onSignal,
    reset: reset,
    join: joinCall,
    leave: leave,
    resume: resumeVideos,
    reconnect: reconnectAll,
    debug: debug
  };
})();
