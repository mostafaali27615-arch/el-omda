'use strict';

/**
 * اختبار المكالمة (فيديو + صوت) في متصفح حقيقي.
 * بيفتح ٣ تابات بكاميرا ومايك وهميين، بيدخلهم نفس الغرفة، بيشغل المكالمة،
 * وبيتأكد إن كل واحد شايف التانيين فعلاً (فريمات فيديو حقيقية بتوصل).
 *
 * التشغيل: node test/call-test.js   (السيرفر لازم يكون شغال)
 */

const path = require('path');
const os = require('os');
const { startSession, waitFor, sleep } = require('./cdp');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = path.join(__dirname, '..', 'shots');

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

const fakeMedia = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required'
];

async function main() {
  const session = await startSession({
    base: BASE,
    count: 3,
    port: 9223,
    profile: path.join(os.tmpdir(), 'omda-call-profile'),
    shotsDir: SHOTS,
    extraArgs: fakeMedia
  });

  const [a, b, c] = session.pages;

  try {
    // قفل نافذة الإرشادات اللي بتفتح أول زيارة
    for (const page of session.pages) {
      await page.eval(
        "(function(){var b=document.querySelector('.modal-close'); if(b) b.click();})()"
      );
    }
    await sleep(300);

    console.log('\n١) غرفة بثلاث لاعبين');
    await a.eval(`
      (function(){
        var i = document.getElementById('nameInput');
        i.value = 'أحمد';
        i.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('[data-action="create"]').click();
      })()
    `);
    await a.waitForSelector('.room-code', 'لوبي أحمد');
    const code = await a.eval("document.querySelector('.room-code .code').textContent.trim()");

    const join = (page, name) =>
      page.eval(`
        (function(){
          var n = document.getElementById('nameInput');
          n.value = ${JSON.stringify(name)};
          n.dispatchEvent(new Event('input', { bubbles: true }));
          var c = document.getElementById('codeInput');
          c.value = ${JSON.stringify(code)};
          c.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-action="join"]').click();
        })()
      `);

    await join(b, 'منى');
    await b.waitForSelector('.room-code', 'لوبي منى');
    await join(c, 'كريم');
    await c.waitForSelector('.room-code', 'لوبي كريم');
    await a.waitForSelector('.team .player-chip', 'التلاتة في اللوبي');
    ok(await a.eval("document.querySelectorAll('.team .player-chip').length === 3"), 'التلاتة دخلوا الغرفة');

    console.log('\n٢) زر المكالمة ظاهر');
    for (const [i, page] of [a, b, c].entries()) {
      const joinVisible = await page.eval(
        "!!document.querySelector('[data-call=\"join\"]') && !document.querySelector('.dock').hidden"
      );
      ok(joinVisible, 'زر «ادخل المكالمة» ظاهر للاعب ' + (i + 1));
    }

    console.log('\n٣) الكل بيدخل المكالمة');
    for (const page of [a, b, c]) {
      await page.eval("document.querySelector('[data-call=\"join\"]').click()");
    }

    await waitFor(() => a.eval('window.OmdaCall.debug().inCall === true'), 'أحمد في المكالمة', 15000);
    await waitFor(() => b.eval('window.OmdaCall.debug().inCall === true'), 'منى في المكالمة', 15000);
    await waitFor(() => c.eval('window.OmdaCall.debug().inCall === true'), 'كريم في المكالمة', 15000);
    ok(true, 'التلاتة دخلوا المكالمة');

    const localMedia = await a.eval('window.OmdaCall.debug().local');
    ok(localMedia.length >= 2, 'الكاميرا والمايك شغالين محليًا (tracks: ' + localMedia.length + ')');
    ok(
      localMedia.some((t) => t.kind === 'video' && t.state === 'live'),
      'تراك الفيديو المحلي live'
    );
    ok(
      localMedia.some((t) => t.kind === 'audio' && t.state === 'live'),
      'تراك الصوت المحلي live'
    );

    console.log('\n٤) الاتصال المباشر بين المتصفحات (P2P)');
    for (const [label, page] of [
      ['أحمد', a],
      ['منى', b],
      ['كريم', c]
    ]) {
      const dbg = await waitFor(
        () =>
          page
            .eval('window.OmdaCall.debug()')
            .then((d) =>
              d.peers.length === 2 && d.peers.every((p) => p.state === 'connected') ? d : null
            ),
        'اتصال ' + label + ' بالباقي',
        25000
      );
      ok(dbg.peers.length === 2, label + ' متصل بالاتنين التانيين');
      ok(
        dbg.peers.every((p) => p.state === 'connected'),
        label + ' حالة الاتصال connected'
      );
      ok(
        dbg.peers.every((p) => p.tracks >= 2),
        label + ' مستلم صوت وصورة من كل واحد (tracks/peer: ' + dbg.peers.map((p) => p.tracks).join('+') + ')'
      );
    }

    console.log('\n٥) الفيديو بيوصل فعلاً (فريمات)');
    for (const [label, page] of [
      ['أحمد', a],
      ['منى', b]
    ]) {
      const widths = await waitFor(
        () =>
          page
            .eval(
              "Array.from(document.querySelectorAll('.tile video')).map(function(v){return v.videoWidth;})"
            )
            .then((w) => (w.length === 3 && w.every((x) => x > 0) ? w : null)),
        'فريمات الفيديو عند ' + label,
        20000
      );
      ok(widths.length === 3 && widths.every((w) => w > 0), label + ' شايف ٣ كاميرات بأبعاد ' + widths.join('/'));
    }

    await sleep(800);
    await a.shot('10-call-lobby');
    await b.shot('11-call-lobby-other');

    console.log('\n٦) كتم المايك');
    await b.eval("document.querySelector('[data-call=\"mic\"]').click()");
    await waitFor(
      () =>
        a.eval(
          "Array.from(document.querySelectorAll('.tile')).some(function(t){return t.querySelector('.tile-name').textContent === 'منى' && t.querySelector('.tile-mute').textContent === '🔇';})"
        ),
      'ظهور علامة الكتم عند أحمد',
      8000
    );
    const mutedTracks = await b.eval(
      "window.OmdaCall.debug().local.filter(function(t){return t.kind==='audio';}).map(function(t){return t.enabled;})"
    );
    ok(mutedTracks.every((e) => e === false), 'المايك اتكتم عند صاحبه');
    ok(true, 'الباقي شايفين علامة 🔇');
    await b.eval("document.querySelector('[data-call=\"mic\"]').click()");

    console.log('\n٧) المكالمة فضلت شغالة واللعبة بدأت');
    await a.eval("document.querySelector('[data-action=\"start\"]').click()");
    await a.waitForSelector('.word-card, .blind-card', 'بداية اللعبة');
    await sleep(900);
    const tilesDuringGame = await a.eval("document.querySelectorAll('.dock .tile').length");
    ok(tilesDuringGame === 3, 'الكاميرات لسه ظاهرة وإحنا بنلعب (' + tilesDuringGame + ' كاميرات)');

    const actingTiles = await a.eval("document.querySelectorAll('.dock .tile.acting').length");
    ok(actingTiles === 1, 'كاميرا اللي بيمثل عليها علامة 🎭');

    // الكتم التلقائي في «بدون كلام»
    const callInfo = [];
    for (const [label, page] of [
      ['أحمد', a],
      ['منى', b],
      ['كريم', c]
    ]) {
      const dbg = await page.eval('window.OmdaCall.debug()');
      const team = await page.eval('document.body.dataset.team');
      const isActor = await page.eval("!!document.querySelector('.word-card')");
      const audioTrack = (dbg.local || []).find((t) => t.kind === 'audio');
      callInfo.push({
        label,
        team,
        isActor,
        autoMuted: dbg.autoMuted,
        audio: audioTrack ? audioTrack.enabled : null
      });
    }
    const actorInfo = callInfo.find((i) => i.isActor);
    const mate = callInfo.find((i) => i !== actorInfo && i.team === actorInfo.team);
    const rival = callInfo.find((i) => i.team !== actorInfo.team);
    ok(!!actorInfo, 'فيه لاعب واحد بيمثل');
    ok(actorInfo.autoMuted === true, 'صوت اللي بيمثل اتكتم تلقائيًا');
    ok(mate && mate.autoMuted === false, 'فريق اللي بيمثل صوته شغال (بيخمنوا)');
    ok(rival && rival.autoMuted === true, 'الفريق التاني صوته اتكتم تلقائيًا');
    ok(
      actorInfo.audio === false && mate.audio === true && rival.audio === false,
      'تراكات الصوت الفعلية متظبطة (الممثل والتاني مقفولين، والفريق مفتوح)'
    );
    ok(
      await a.eval("document.querySelector('.dock .tile[data-id] video') !== null"),
      'الكاميرات فضلت شغالة رغم كتم الصوت'
    );
    await a.shot('12-call-charades');

    console.log('\n٨) وضع التكبير');
    await a.eval("document.querySelector('[data-call=\"theater\"]').click()");
    await sleep(500);
    ok(
      await a.eval("document.querySelector('.dock').classList.contains('theater')"),
      'المكالمة اتكبرت لشاشة كاملة'
    );
    ok(
      await a.eval("document.body.classList.contains('theater-open')"),
      'الصفحة ورا المكالمة قفلت السكرول'
    );
    await a.shot('13-call-theater');
    await a.eval("document.querySelector('[data-call=\"theater\"]').click()");
    await sleep(300);
    ok(
      await a.eval("!document.querySelector('.dock').classList.contains('theater')"),
      'رجعت للحجم العادي'
    );

    console.log('\n٩) الخروج من المكالمة');
    await c.eval("document.querySelector('[data-call=\"leave\"]').click()");
    const after = await waitFor(
      () => a.eval('window.OmdaCall.debug()').then((d) => (d.peers.length === 1 ? d : null)),
      'خروج كريم من المكالمة',
      15000
    );
    ok(after.peers.length === 1, 'كريم خرج وفضل واحد متصل');
    const tileCount = await a.eval("document.querySelectorAll('.dock .tile').length");
    ok(tileCount === 2, 'كاميرا كريم اتشالت (' + tileCount + ' فاضلين)');
    ok(after.peers[0].state === 'connected', 'الاتصال الباقي سليم');

    console.log('\n' + '='.repeat(46));
    console.log('نجح: ' + passed + '   |   فشل: ' + failed);
    console.log('='.repeat(46) + '\n');
  } finally {
    await session.close();
  }

  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error('\n💥 الاختبار وقع: ' + err.message);
  process.exit(1);
});
