'use strict';

/**
 * أدوات صغيرة للتحكم في كروم عن طريق CDP (بدون مكتبات).
 * مستخدمة في test/ui-shots.js و test/call-test.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 15000, interval = 200) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      last = err;
    }
    await sleep(interval);
  }
  throw new Error('مهلة انتظار: ' + label + (last ? ' — ' + last.message : ''));
}

function findChrome() {
  for (const p of CHROME_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error('مفيش كروم أو إيدج على الجهاز');
}

class Browser {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
  }

  open() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error('CDP connect timeout')), 8000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('CDP error'));
      };
      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!msg.id || !this.pending.has(msg.id)) return;
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message));
        else entry.resolve(msg.result);
      };
    });
  }

  send(method, params, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params: params || {} };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP timeout: ' + method));
      }, 20000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        }
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return sessionId;
  }

  async newPage(url) {
    const { targetId } = await this.send('Target.createTarget', { url });
    const sessionId = await this.attach(targetId);
    return { targetId, sessionId };
  }
}

class Page {
  constructor(browser, sessionId, targetId, shotsDir) {
    this.browser = browser;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.shotsDir = shotsDir;
  }

  send(method, params) {
    return this.browser.send(method, params, this.sessionId);
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails;
      throw new Error(
        'JS error: ' + (detail.exception ? detail.exception.description : JSON.stringify(detail))
      );
    }
    return res.result.value;
  }

  async waitForSelector(selector, label, timeout) {
    return waitFor(
      () => this.eval(`!!document.querySelector(${JSON.stringify(selector)})`),
      label || selector,
      timeout
    );
  }

  async init() {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    // نوقف الأنيميشن عشان اللقطات تطلع واضحة
    await this.eval(`
      (function(){
        var s = document.createElement('style');
        s.textContent = '*{animation-duration:0.001s !important;transition:none !important}';
        document.head.appendChild(s);
      })()
    `);
  }

  async shot(name) {
    await this.browser.send('Target.activateTarget', { targetId: this.targetId });
    await sleep(250);
    const res = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false
    });
    fs.mkdirSync(this.shotsDir, { recursive: true });
    const file = path.join(this.shotsDir, name + '.png');
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    console.log('  📸 ' + name + '.png');
    return file;
  }
}

/**
 * بيشغّل كروم مخفي ويفتح عدد تابات على نفس السيرفر (?p=1, ?p=2 ...).
 */
async function startSession(opts) {
  const base = opts.base || 'http://127.0.0.1:3000';
  const count = opts.count || 2;
  const port = opts.port || 9222;
  const shotsDir = opts.shotsDir || path.join(__dirname, '..', 'shots');
  const extraArgs = opts.extraArgs || [];

  let profile = opts.profile || path.join(os.tmpdir(), 'omda-profile-' + port);
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* مقفول؟ هنستخدم اسم جديد */
  }
  if (fs.existsSync(profile)) profile = profile + '-' + Date.now();

  const chrome = findChrome();
  let log = '';
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--remote-debugging-port=' + port,
      '--user-data-dir=' + profile,
      '--window-size=390,844',
      ...extraArgs,
      `${base}/?p=1`
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  child.stdout.on('data', (c) => {
    log = (log + c.toString()).slice(-4000);
  });
  child.stderr.on('data', (c) => {
    log = (log + c.toString()).slice(-4000);
  });

  let browser = null;
  try {
    const version = await waitFor(
      async () => {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        return res.ok ? res.json() : null;
      },
      'بدء كروم',
      25000
    );

    browser = new Browser(version.webSocketDebuggerUrl);
    await browser.open();

    const first = await waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      return list.find((t) => t.type === 'page' && t.url.includes('?p=1')) || null;
    }, 'إيجاد التاب الأول', 15000);

    const pages = [new Page(browser, await browser.attach(first.id), first.id, shotsDir)];
    for (let n = 2; n <= count; n++) {
      const { sessionId, targetId } = await browser.newPage(`${base}/?p=${n}`);
      pages.push(new Page(browser, sessionId, targetId, shotsDir));
    }

    for (let i = 0; i < pages.length; i++) {
      await pages[i].init();
      await waitFor(
        () =>
          pages[i].eval(
            "document.readyState === 'complete' && !!document.querySelector('[data-action=\"create\"]')"
          ),
        'تحميل الصفحة ' + (i + 1)
      );
    }

    const close = async () => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      await sleep(300);
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    };

    return { browser, pages, child, close, log: () => log };
  } catch (err) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    throw err;
  }
}

module.exports = { Browser, Page, startSession, findChrome, waitFor, sleep };
