'use strict';

/**
 * تشغيل اللعبة أونلاين برابط https عام (بدون حساب ولا إعدادات راوتر).
 *
 * بيشتغل كده:
 *   1) بيتأكد إن السيرفر شغال (أو بيشغله).
 *   2) بينزّل cloudflared أول مرة (مرة واحدة بس) وبيشغّل "Quick Tunnel".
 *   3) بيطلعلك لينك زي https://xxxx.trycloudflare.com — ابعت للناس وخلاص.
 *
 * التشغيل: node online.js     (أو دبل كليك على start-online.cmd)
 * يقفل بـ Ctrl+C.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

const PORT = Number(process.env.PORT) || 3000;
const TOOL_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), '.omda');
const IS_WIN = process.platform === 'win32';
const BIN = path.join(TOOL_DIR, IS_WIN ? 'cloudflared.exe' : 'cloudflared');

const DOWNLOADS = {
  win32: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
  linux: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
  darwin: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz'
};

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

function checkServer() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/health', timeout: 1200 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function waitForServer(tries) {
  return new Promise((resolve) => {
    let left = tries;
    const tick = async () => {
      if (await checkServer()) return resolve(true);
      if (--left <= 0) return resolve(false);
      setTimeout(tick, 500);
    };
    tick();
  });
}

async function ensureCloudflared() {
  if (fs.existsSync(BIN)) return;
  const url = DOWNLOADS[process.platform];
  if (!url) throw new Error('النظام ده مش مدعوم تلقائيًا — نزّل cloudflared من cloudflare.com');

  console.log('\n⬇️  بننزّل أداة النفق (cloudflared) أول مرة — حوالي 40 ميجا...');
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error('فشل التنزيل: HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());

  if (url.endsWith('.tgz')) {
    const tmp = path.join(TOOL_DIR, 'cf.tgz');
    fs.writeFileSync(tmp, buf);
    const tar = spawn('tar', ['-xzf', tmp, '-C', TOOL_DIR], { stdio: 'inherit' });
    await new Promise((resolve, reject) => {
      tar.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('tar failed'))));
    });
    fs.rmSync(tmp, { force: true });
  } else {
    fs.writeFileSync(BIN, buf);
    if (!IS_WIN) fs.chmodSync(BIN, 0o755);
  }
  console.log('✅ الأداة جاهزة.');
}

function openBrowser(url) {
  try {
    if (IS_WIN) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* مش مشكلة */
  }
}

function copyToClipboard(text) {
  try {
    if (IS_WIN) {
      const p = spawn('cmd', ['/c', 'clip'], { stdio: ['pipe', 'ignore', 'ignore'] });
      p.stdin.end(text);
    }
  } catch {
    /* مش مشكلة */
  }
}

async function main() {
  fs.mkdirSync(TOOL_DIR, { recursive: true });

  let serverChild = null;
  const alreadyRunning = await checkServer();
  if (alreadyRunning) {
    console.log('✅ السيرفر شغال بالفعل على المنفذ ' + PORT);
  } else {
    console.log('🚀 بشغّل السيرفر...');
    serverChild = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: ['ignore', 'ignore', 'inherit']
    });
    const ok = await waitForServer(30);
    if (!ok) throw new Error('السيرفر مش راضي يقوم على المنفذ ' + PORT);
  }

  await ensureCloudflared();

  console.log('🌍 بفتح النفق العام...');
  const tunnel = spawn(BIN, ['tunnel', '--url', `http://localhost:${PORT}`, '--no-autoupdate'], {
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let found = false;
  const onData = (chunk) => {
    const text = chunk.toString();
    const match = text.match(URL_RE);
    if (match && !found) {
      found = true;
      const url = match[0];
      copyToClipboard(url);
      console.log('\n' + '='.repeat(58));
      console.log('  🎬 اللعبة بقت أونلاين!');
      console.log('  ' + url);
      console.log('='.repeat(58));
      console.log('  ابعت اللينك ده لأصحابك — يفتحوه من أي مكان في العالم.');
      console.log('  الكاميرا والصوت هيشتغلوا لأن اللينك https.');
      console.log('  ⚠️ اللينك ده بيعيش طول ما الشباك ده مفتوح.');
      console.log('  أوقف بـ Ctrl+C.\n');
      if (process.env.NO_OPEN !== '1') openBrowser(url);
    }
  };
  tunnel.stdout.on('data', onData);
  tunnel.stderr.on('data', onData);

  tunnel.on('exit', (code) => {
    console.error('\n⚠️ النفق قفل (كود ' + code + ').');
    if (serverChild) serverChild.kill();
    process.exit(0);
  });

  const shutdown = () => {
    console.log('\nباي 👋');
    try {
      tunnel.kill();
    } catch {
      /* ignore */
    }
    if (serverChild) {
      try {
        serverChild.kill();
      } catch {
        /* ignore */
      }
    }
    setTimeout(() => process.exit(0), 300);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  setTimeout(() => {
    if (!found) {
      console.error('\n⚠️ النفق اشتغل بس مطلعش لينك. جرب تاني أو شوف رسايل cloudflared فوق.');
    }
  }, 25000);
}

main().catch((err) => {
  console.error('\n💥 ' + err.message);
  console.error('لو التنزيل فشل، نزّل cloudflared بنفسك من: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/');
  process.exit(1);
});
