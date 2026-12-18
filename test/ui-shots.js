'use strict';

/**
 * لقطات شاشة حقيقية للعبة عن طريق Chrome DevTools Protocol.
 * بيفتح ٤ تابات (٤ لاعبين)، بيلعب دور كامل، وبيحفظ PNG في shots/.
 *
 * التشغيل: node test/ui-shots.js   (لازم السيرفر يكون شغال على 3000)
 */

const path = require('path');
const TRIVIA_BANK = require('../data/trivia');
const { startSession, sleep } = require('./cdp');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = path.join(__dirname, '..', 'shots');

async function main() {
  const session = await startSession({
    base: BASE,
    count: 4,
    port: 9222,
    profile: path.join(require('os').tmpdir(), 'omda-shots-profile'),
    shotsDir: SHOTS
  });

  const [host, p2, p3] = session.pages;
  const names = ['أحمد', 'منى', 'كريم', 'سارة'];

  try {
    // أول زيارة بتفتح الإرشادات تلقائيًا — نصوّرها وبعدين نقفلها
    console.log('\n٠) إرشادات اللعب');
    await host.waitForSelector('.modal-sheet', 'نافذة الإرشادات');
    await sleep(300);
    await host.shot('21-rules');
    await host.eval("document.querySelector('.modal-tab[data-mode=\"twenty\"]').click()");
    await sleep(250);
    await host.shot('22-rules-twenty');
    for (const page of session.pages) {
      await page.eval("(function(){var b=document.querySelector('.modal-close'); if(b) b.click();})()");
    }
    await sleep(300);

    console.log('\n١) الشاشة الرئيسية');
    await sleep(400);
    await host.shot('01-home');

    console.log('٢) إنشاء الغرفة');
    await host.eval(`
      (function(){
        var i = document.getElementById('nameInput');
        i.value = 'أحمد';
        i.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('[data-action="create"]').click();
      })()
    `);
    await host.waitForSelector('.room-code', 'لوبي صاحب الغرفة');
    const code = await host.eval("document.querySelector('.room-code .code').textContent.trim()");
    console.log('   كود الغرفة: ' + code);

    console.log('٣) انضمام التلاتة الباقيين');
    for (let i = 1; i < 4; i++) {
      const page = session.pages[i];
      await page.eval(`
        (function(){
          var n = document.getElementById('nameInput');
          n.value = ${JSON.stringify(names[i])};
          n.dispatchEvent(new Event('input', { bubbles: true }));
          var c = document.getElementById('codeInput');
          c.value = ${JSON.stringify(code)};
          c.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-action="join"]').click();
        })()
      `);
      await page.waitForSelector('.room-code', 'لوبي ' + names[i]);
      await sleep(250);
    }

    await host.waitForSelector('.team .player-chip', 'لوبي فيه أربعة');
    await sleep(600);
    await host.shot('02-lobby');
    await host.eval('window.scrollTo(0, document.body.scrollHeight)');
    await sleep(300);
    await host.shot('20-lobby-categories');
    await host.eval('window.scrollTo(0, 0)');
    await p2.shot('03-lobby-guest');

    console.log('٤) بدء وضع بدون كلام');
    await host.eval("document.querySelector('[data-action=\"start\"]').click()");
    await host.waitForSelector('.word-card, .blind-card', 'بداية الجولة');
    await sleep(700);

    let actorPage = null;
    let actorName = '';
    for (let i = 0; i < 4; i++) {
      const isActor = await session.pages[i].eval("!!document.querySelector('.word-card')");
      if (isActor) {
        actorPage = session.pages[i];
        actorName = names[i];
        break;
      }
    }
    if (!actorPage) throw new Error('مفيش لاعب شايف الكلمة');
    const guesser = session.pages.find((p) => p !== actorPage);
    console.log('   اللي بيمثل: ' + actorName);

    await actorPage.shot('04-charades-actor');
    await guesser.shot('05-charades-guesser');

    console.log('٥) النقاط');
    await actorPage.eval("document.querySelector('[data-action=\"correct\"]').click()");
    await sleep(400);
    await actorPage.eval("document.querySelector('[data-action=\"correct\"]').click()");
    await sleep(600);
    await actorPage.shot('06-charades-scored');

    console.log('٦) النتيجة');
    await host.eval('window.confirm = function(){ return true; };');
    await host.eval("var b=document.querySelector('[data-action=\"stop\"]'); if(b) b.click();");
    await host.waitForSelector('.winner', 'شاشة النتيجة');
    await sleep(700);
    await host.shot('07-results');

    console.log('٧) وضع الأسئلة');
    await host.eval("document.querySelector('[data-action=\"lobby\"]').click()");
    await host.waitForSelector('.room-code', 'رجوع اللوبي');
    await sleep(500);
    await host.eval("document.querySelector('[data-action=\"mode\"][data-mode=\"trivia\"]').click()");
    await host.waitForSelector('.mode-card.on[data-mode="trivia"]', 'اختيار الأسئلة');
    await sleep(500);
    await host.eval("document.querySelector('[data-action=\"start\"]').click()");
    await host.waitForSelector('.q-card', 'بداية الأسئلة');
    await p2.waitForSelector('.q-card', 'السؤال عند منى');
    await p3.waitForSelector('.q-card', 'السؤال عند كريم');
    await sleep(800);
    await host.shot('08-trivia');

    await p2.eval("document.querySelectorAll('.opt')[1].click()");
    await sleep(350);
    const qText = await host.eval("document.querySelector('.q-card .qtext').textContent.trim()");
    const source = TRIVIA_BANK.find((q) => q.text === qText);
    let correctIdx = 0;
    if (source) {
      const correctText = source.options[source.correct];
      correctIdx = await host.eval(
        `Array.from(document.querySelectorAll('.opt')).findIndex(function(b){return b.textContent.indexOf(${JSON.stringify(
          correctText
        )}) !== -1;})`
      );
    }
    await p3.eval(`document.querySelectorAll('.opt')[${correctIdx >= 0 ? correctIdx : 0}].click()`);
    await sleep(700);
    await host.shot('09-trivia-reveal');

    console.log('٨) وضع آه ولا لأ');
    await host.eval('window.confirm = function(){ return true; };');
    await host.eval("var b=document.querySelector('[data-action=\"stop\"]'); if(b) b.click();");
    await host.waitForSelector('.winner', 'نتيجة الأسئلة');
    await host.eval("document.querySelector('[data-action=\"lobby\"]').click()");
    await host.waitForSelector('.room-code', 'لوبي جديد');
    await sleep(400);
    await host.eval("document.querySelector('[data-action=\"mode\"][data-mode=\"twenty\"]').click()");
    await host.waitForSelector('.mode-card.on[data-mode="twenty"]', 'اختيار آه ولا لأ');
    await sleep(400);
    await host.shot('14-lobby-four-modes');
    await host.eval("document.querySelector('[data-action=\"start\"]').click()");
    await host.waitForSelector('.word-card, .blind-card', 'بداية آه ولا لأ');
    await sleep(700);

    let knowerPage = null;
    for (let i = 0; i < 4; i++) {
      const isKnower = await session.pages[i].eval("!!document.querySelector('.word-card')");
      if (isKnower) {
        knowerPage = session.pages[i];
        break;
      }
    }
    if (!knowerPage) throw new Error('مفيش صاحب كارت في آه ولا لأ');
    const askerPage = session.pages.find((p) => p !== knowerPage);
    await knowerPage.shot('15-twenty-knower');
    await askerPage.shot('16-twenty-asker');

    console.log('٩) وضع معكوسة');
    await host.eval('window.confirm = function(){ return true; };');
    await host.eval("var b=document.querySelector('[data-action=\"stop\"]'); if(b) b.click();");
    await host.waitForSelector('.winner', 'نتيجة آه ولا لأ');
    await host.eval("document.querySelector('[data-action=\"lobby\"]').click()");
    await host.waitForSelector('.room-code', 'لوبي جديد');
    await sleep(400);
    await host.eval("document.querySelector('[data-action=\"mode\"][data-mode=\"scramble\"]').click()");
    await host.waitForSelector('.mode-card.on[data-mode="scramble"]', 'اختيار معكوسة');
    await sleep(400);
    await host.eval('window.scrollTo(0, document.body.scrollHeight)');
    await sleep(300);
    await host.shot('19-scramble-settings');
    await host.eval('window.scrollTo(0, 0)');
    await host.eval("document.querySelector('[data-action=\"start\"]').click()");
    await host.waitForSelector('.scramble-card, .blind-card', 'بداية معكوسة');
    await sleep(700);

    let teamPage = null;
    for (let i = 0; i < 4; i++) {
      const isTeam = await session.pages[i].eval("!!document.querySelector('.scramble-card')");
      if (isTeam) {
        teamPage = session.pages[i];
        break;
      }
    }
    if (!teamPage) throw new Error('مفيش فريق شايف الحروف');
    const otherPage = session.pages.find((p) => p !== teamPage);
    await teamPage.shot('17-scramble-team');
    await otherPage.shot('18-scramble-others');

    console.log('\nخلصت اللقطات في: ' + SHOTS);
  } finally {
    await session.close();
  }
}

main().catch((err) => {
  console.error('\n💥 ' + err.message);
  process.exit(1);
});
