'use strict';

/**
 * Minimal RFC 6455 WebSocket server (no dependencies).
 * Text frames only in this app's protocol, but binary/continuation
 * frames and ping/pong/close are handled correctly.
 */

const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 1024 * 1024; // 1 MB

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

class WSConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.closed = false;
    this.alive = true;

    socket.setNoDelay(true);
    socket.setTimeout(0);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._finish());
    socket.on('end', () => this._finish());
    socket.on('error', () => this._finish());
  }

  _finish() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }

  _onData(chunk) {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this._drain();
  }

  _drain() {
    while (!this.closed) {
      const frame = this._parse();
      if (!frame) return;
      const { opcode, payload, fin } = frame;

      if (opcode === 0x8) { this.close(1000); return; }
      if (opcode === 0x9) { this._sendFrame(0xA, payload); continue; }
      if (opcode === 0xA) { this.alive = true; continue; }

      if (opcode === 0x0) {
        this.fragments.push(payload);
        if (fin) {
          const data = Buffer.concat(this.fragments);
          this.fragments = [];
          if (this.fragmentOpcode === 0x1) this.emit('message', data.toString('utf8'));
        }
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (!fin) {
          this.fragmentOpcode = opcode;
          this.fragments = [payload];
          continue;
        }
        if (opcode === 0x1) this.emit('message', payload.toString('utf8'));
        continue;
      }
    }
  }

  /** Returns a parsed frame and consumes it, or null when more bytes are needed. */
  _parse() {
    const buf = this.buffer;
    if (buf.length < 2) return null;

    const b0 = buf[0];
    const b1 = buf[1];
    const fin = (b0 & 0x80) !== 0;
    const rsv = b0 & 0x70;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;

    if (len === 126) {
      if (buf.length < 4) return null;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) return null;
      const hi = buf.readUInt32BE(2);
      const lo = buf.readUInt32BE(6);
      len = hi * 4294967296 + lo;
      offset = 10;
    }

    if (len > MAX_PAYLOAD) { this.close(1009); return null; }

    let maskKey = null;
    if (masked) {
      if (buf.length < offset + 4) return null;
      maskKey = buf.subarray(offset, offset + 4);
      offset += 4;
    }

    if (buf.length < offset + len) return null;

    let payload = buf.subarray(offset, offset + len);
    if (masked) {
      payload = Buffer.from(payload);
      for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
    }

    this.buffer = buf.subarray(offset + len);

    // Control frames must never be fragmented and must be <= 125 bytes.
    if (opcode >= 0x8 && (!fin || len > 125)) { this.close(1002); return null; }
    if (rsv !== 0) { this.close(1002); return null; }

    return { opcode, payload, fin };
  }

  send(text) {
    this._sendFrame(0x1, Buffer.from(text, 'utf8'));
  }

  sendJSON(obj) {
    this.send(JSON.stringify(obj));
  }

  _sendFrame(opcode, payload) {
    if (this.closed) return;
    const len = payload.length;
    let header;

    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 127;
      header.writeUInt32BE(Math.floor(len / 4294967296), 2);
      header.writeUInt32BE(len >>> 0, 6);
    }
    header[0] = 0x80 | opcode;

    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch {
      this._finish();
    }
  }

  ping() {
    if (!this.closed) this._sendFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000) {
    if (this.closed) return;
    const buf = Buffer.alloc(2);
    buf.writeUInt16BE(code, 0);
    this._sendFrame(0x8, buf);
    this._finish();
    try { this.socket.end(); } catch { /* ignore */ }
  }
}

/** Completes the HTTP upgrade handshake and hands back a WSConnection. */
function handleUpgrade(req, socket, head, onConnection) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return;
  }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
  );

  const conn = new WSConnection(socket);
  conn.path = req.url || '/';
  if (head && head.length) conn._onData(head);
  onConnection(conn);
}

module.exports = { WSConnection, handleUpgrade };
