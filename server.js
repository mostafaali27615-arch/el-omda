'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { handleUpgrade } = require('./lib/ws');
const game = require('./lib/game');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8'
};

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('مش موجود');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': data.length
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    res.end('bad request');
    return;
  }

  if (pathname === '/health') {
    const body = JSON.stringify({
      ok: true,
      rooms: game.rooms.size,
      uptime: Math.round(process.uptime())
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
    return;
  }

  if (pathname === '/' || pathname === '') pathname = '/index.html';

  const resolved = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  sendFile(res, resolved);
});

const connections = new Set();

server.on('upgrade', (req, socket, head) => {
  handleUpgrade(req, socket, head, (conn) => {
    connections.add(conn);
    conn.on('close', () => connections.delete(conn));
    game.handleConnection(conn);
  });
});

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

// heartbeat
const heartbeat = setInterval(() => {
  for (const conn of connections) {
    if (!conn.alive) {
      conn.close(1001);
      connections.delete(conn);
      continue;
    }
    conn.alive = false;
    conn.ping();
  }
}, 30000);
heartbeat.unref();

const sweeper = setInterval(() => game.sweep(), 60000);
sweeper.unref();

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

server.listen(PORT, HOST, () => {
  console.log(`\n🎬 لعبة العمدة شغالة على:`);
  console.log(`   http://localhost:${PORT}`);
  for (const ip of lanAddresses()) {
    console.log(`   http://${ip}:${PORT}   (للموبايل على نفس الواي فاي)`);
  }
  console.log('');

  if (process.env.OPEN === '1') {
    setTimeout(() => {
      try {
        const { spawn } = require('child_process');
        spawn('cmd', ['/c', 'start', '', `http://localhost:${PORT}`], {
          detached: true,
          stdio: 'ignore'
        }).unref();
      } catch {
        /* مش مشكلة لو المتصفح ما فتحش */
      }
    }, 800);
  }
});

process.on('SIGINT', () => {
  console.log('\nباي 👋');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500);
});
