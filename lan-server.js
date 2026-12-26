#!/usr/bin/env node
'use strict';
/* LAN play: serves the game's own files and passes messages between two browsers. No dependencies.
 * The Windows app runs this too. Copies on different computers find each other (lan-find.js), and
 * the one that joins passes its browser's connection straight through to the one that hosts. */
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createFinder } = require('./lan-find.js');

const LIMITS = {
  MESSAGE: 256 * 1024,   // bytes per message
  FRAGMENTS: 1024,       // pieces per message
  CLIENTS: 32,
  PING_EVERY: 5000,      // ms
  SILENCE: 20000,        // ms without a sign of life before a browser is dropped
  BACKLOG: 128 * 1024,   // bytes queued before pictures are skipped
  DIAL: 1500,            // ms to reach another copy of the game
  DIAL_AGAIN: 4000       // ms before trying again after that failed
};
const PAGE = /^\/(?:index\.html)?$/;
const FILE = /^\/(js|vendor)\/([A-Za-z0-9][A-Za-z0-9._-]*\.js)$/; // nothing else is ever served

/** Is this Host header a name for a computer on the local network? A public name could be another
 *  web site pointed at this computer (DNS rebinding), and then its Origin would match its Host. */
function isLocalName(header) {
  let name;
  try { name = new URL('http://' + header).hostname; } catch (err) { return false; }
  return net.isIPv4(name) || name[0] === '[' || !name.includes('.') || name === os.hostname().toLowerCase() || /\.(?:local|lan|home|internal|home\.arpa)$/.test(name);
}
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// ------------------------------------------------------------------ WebSocket framing (RFC 6455)

function encodeFrame(data, opcode) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  const n = body.length;
  let head;
  if (n < 126) head = Buffer.from([0x80 | (opcode || 1), n]);
  else if (n < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(n, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  head[0] = 0x80 | (opcode || 1);
  return Buffer.concat([head, body]);
}

/** Feed it bytes from a browser; it calls on.text(str), on.ping(buf), on.pong() and on.close(code). */
function createParser(on) {
  let buf = Buffer.alloc(0), parts = [], size = 0, inside = false, dead = false;
  let queue = [], have = 0, need = 2; // bytes are only joined up once there are enough to go on
  const stop = (code) => { dead = true; on.close(code); };
  return function feed(chunk) {
    if (dead) return;
    queue.push(chunk); have += chunk.length;
    if (have < need) return;
    buf = queue.length > 1 ? Buffer.concat(queue) : chunk;
    parse();
    queue = dead || !buf.length ? [] : [buf]; have = dead ? 0 : buf.length;
  };
  function parse() {
    need = 2;
    while (!dead && buf.length >= 2) {
      const fin = !!(buf[0] & 0x80), op = buf[0] & 15, masked = !!(buf[1] & 0x80);
      let n = buf[1] & 127, at = 2;
      if (buf[0] & 0x70 || !masked) return stop(1002);
      if (op >= 8 && (!fin || n > 125)) return stop(1002);
      if (n === 126) { if (buf.length < 4) { need = 4; return; } n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) {
        if (buf.length < 10) { need = 10; return; }
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(LIMITS.MESSAGE)) return stop(1009);
        n = Number(big); at = 10;
      }
      if (n + (op < 8 ? size : 0) > LIMITS.MESSAGE) return stop(1009);
      if (buf.length < at + 4 + n) { need = at + 4 + n; return; }
      const mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) return stop(1000);
      if (op === 9) { on.ping(body); continue; }
      if (op === 10) { on.pong(); continue; }
      if (op === 2) return stop(1003); // text only
      if (op !== (inside ? 0 : 1)) return stop(1002);
      if (parts.length >= LIMITS.FRAGMENTS) return stop(1009); // empty pieces add no size but still cost memory
      parts.push(body); size += n; inside = !fin;
      if (fin) {
        const text = Buffer.concat(parts).toString('utf8');
        parts = []; size = 0;
        on.text(text);
      }
    }
  }
}

// ------------------------------------------------------------------ server

/** root: the game's folder. files: a Map of path -> Buffer to serve instead (inside the Windows app). */
function createServer(root, files) {
  root = root || __dirname;
  const id = crypto.randomBytes(8).toString('hex');
  let dial = null, dialAfter = 0; // an attempt to join a player waiting on another computer
  const clients = new Set();
  let waiting = null; // a host with no rival yet

  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    const reply = (code, type, body) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'text/plain', 'Not allowed');
    if (url === '/lan' && isLocalName(req.headers.host)) return reply(200, 'application/json', JSON.stringify({ game: 'physics-playground', addresses: addresses().map((a) => a + ':' + server.address().port) }));
    const page = PAGE.test(url), m = page ? ['', '', 'index.html'] : FILE.exec(url);
    if (!m) return reply(404, 'text/plain', 'Not found');
    const send = (data) => reply(200, page ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8', data);
    if (files) {
      const data = files.get((m[1] ? m[1] + '/' : '') + m[2]);
      return data ? send(data) : reply(404, 'text/plain', 'Not found');
    }
    // Looked up in the folder listing first, so links and Windows device names (con.js) are never opened.
    const dir = path.join(root, m[1]);
    return fs.readdir(dir, { withFileTypes: true }, (gone, list) => {
      if (gone || !list.some((f) => f.name === m[2] && f.isFile())) return reply(404, 'text/plain', 'Not found');
      return fs.readFile(path.join(dir, m[2]), (err, data) => {
        if (err) return reply(404, 'text/plain', 'Not found');
        return send(data);
      });
    });
  });

  function leave(c, code) {
    if (!clients.delete(c)) return;
    if (waiting === c) { waiting = null; hangUp(); }
    if (c.tunnel) c.tunnel.destroy();
    if (!c.socket.destroyed) {
      const why = Buffer.alloc(2);
      why.writeUInt16BE(code || 1000);
      c.socket.end(encodeFrame(why, 8));
      setTimeout(() => c.socket.destroy(), 500).unref();
    }
    const rival = c.rival;
    c.rival = null;
    if (rival) { rival.rival = null; say(rival, '!gone'); leave(rival); }
  }
  const say = (c, text) => { if (!c.socket.destroyed) c.socket.write(encodeFrame(text)); };

  function relay(c, text) {
    // Lines starting with "!" are the server's own, so players can't fake them.
    if (!c.rival || text[0] !== '{') return;
    const lossy = text.startsWith('{"k":"s"');
    if (lossy && c.rival.socket.writableLength > LIMITS.BACKLOG) return; // slow link: skip pictures, never events
    if (c.rival.socket.writableLength > LIMITS.MESSAGE * 16) { leave(c.rival, 1008); return; }
    say(c.rival, text);
  }

  function hangUp() {
    if (dial) { const d = dial; dial = null; d.destroy(); }
  }

  /** Another copy of the game has a player waiting too: connect our waiting browser to it. */
  function join(there) {
    // Both sides hear of each other, so the larger id calls. The other calls only if that isn't working.
    if (!waiting || dial || Date.now() < dialAfter || (id < there.id && Date.now() - waiting.since < LIMITS.DIAL * 2)) return;
    const c = waiting, at = there.host + ':' + there.port;
    const far = dial = net.connect(there.port, there.host);
    let got = Buffer.alloc(0);
    far.setNoDelay(true);
    const giveUp = setTimeout(() => far.destroy(), LIMITS.DIAL);
    far.on('error', () => {});
    far.on('connect', () => far.write('GET /play?join=' + id + ' HTTP/1.1\r\nHost: ' + at + '\r\nOrigin: http://' + at + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64') + '\r\n\r\n'));
    const reading = (d) => {
      got = Buffer.concat([got, d]);
      const end = got.indexOf('\r\n\r\n');
      if (end < 0) { if (got.length > 4096) far.destroy(); return; }
      if (!got.toString('latin1', 0, end).startsWith('HTTP/1.1 101') || waiting !== c || dial !== far) { far.destroy(); return; }
      // From here on both ends speak WebSocket, so the bytes pass through untouched.
      far.off('data', reading);
      clearTimeout(giveUp);
      dial = null; waiting = null;
      c.tunnel = far;
      c.socket.write(got.subarray(end + 4));
      far.pipe(c.socket);
    };
    far.on('data', reading);
    far.on('close', () => {
      clearTimeout(giveUp);
      if (dial === far) { dial = null; dialAfter = Date.now() + LIMITS.DIAL_AGAIN; }
      if (c.tunnel === far) leave(c);
    });
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    let sameSite = false; // other web pages must not be able to reach into the game
    try { sameSite = new URL(req.headers.origin).host === req.headers.host; } catch (err) { /* no origin */ }
    if (req.url.split('?')[0] !== '/play' || !sameSite || !isLocalName(req.headers.host) || req.headers['sec-websocket-version'] !== '13' || !/^[A-Za-z0-9+/]{22}==$/.test(key || '')) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      setTimeout(() => socket.destroy(), 500).unref(); // even if the other side never hangs up
      return;
    }
    const from = (/^\/play\?join=([0-9a-f]{16})$/.exec(req.url) || [])[1];
    // A copy on another computer may only join a player who is waiting. If both call at once, the larger id wins.
    if (from && (!waiting || (dial && id > from))) {
      socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
      setTimeout(() => socket.destroy(), 500).unref();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.setNoDelay(true);
    socket.setTimeout(0);

    const c = { socket, rival: null, tunnel: null, since: Date.now(), seen: Date.now() };
    clients.add(c);
    const feed = createParser({
      text: (t) => relay(c, t),
      ping: (b) => { if (!socket.destroyed && socket.writableLength < LIMITS.BACKLOG) socket.write(encodeFrame(b, 10)); },
      pong: () => {},
      close: (code) => leave(c, code)
    });
    socket.on('data', (d) => { c.seen = Date.now(); if (c.tunnel) c.tunnel.write(d); else feed(d); });
    socket.on('close', () => leave(c));
    socket.on('end', () => leave(c));

    if (clients.size > LIMITS.CLIENTS) { say(c, '!busy'); leave(c, 1013); return; }
    if (waiting) {
      const host = waiting;
      waiting = null;
      hangUp();
      host.rival = c; c.rival = host;
      say(c, '!guest'); say(c, '!open'); say(host, '!open');
    } else { waiting = c; say(c, '!host'); if (finder) finder.ask(); }
    if (head && head.length) feed(head);
  });

  const pinger = setInterval(() => {
    for (const c of [...clients]) {
      if (c.tunnel) continue; // the hosting computer keeps watch
      if (Date.now() - c.seen > LIMITS.SILENCE) { c.socket.destroy(); leave(c); }
      else if (!c.socket.destroyed) c.socket.write(encodeFrame('', 9));
    }
  }, LIMITS.PING_EVERY);
  pinger.unref();
  let finder = null;
  /** Start looking for other copies on the network. Call once the server is listening. */
  server.find = () => { finder = finder || createFinder(id, server.address().port, { waiting: () => !!waiting, found: join }); };
  server.on('close', () => { clearInterval(pinger); hangUp(); if (finder) finder.close(); });
  server.stop = () => { for (const c of [...clients]) c.socket.destroy(); server.close(); server.closeAllConnections(); };
  return server;
}

function addresses() {
  return Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
}

/** Listen on the asked port, or the first free one from 8080. ready(port, server) runs once it is up. */
function run(asked, files, ready) {
  let port = asked || 8080;
  const server = createServer(null, files);
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && !asked && port < 8099) { server.listen(++port); return; }
    console.error(err.code === 'EADDRINUSE' ? 'Port ' + port + ' is busy. Try: npm run lan -- 9000' : err.message);
    process.exitCode = 1;
  });
  server.on('listening', () => { server.find(); ready(port, server); });
  server.listen(port);
}

function main() {
  run(Number(process.argv[2] || process.env.PORT || 0), null, (port) => {
    console.log('\nPhysics Playground is ready for LAN play.');
    console.log('Open this address on both computers, then press L on each:\n');
    for (const a of addresses()) console.log('   http://' + a + ':' + port);
    console.log('   http://localhost:' + port + '   (this computer only)');
    console.log('\nIf the other computer cannot connect, allow Node.js through this computer\'s firewall.');
    console.log('Press Ctrl+C to stop.\n');
  });
}

module.exports = { createServer, createParser, encodeFrame, addresses, run, LIMITS };
if (require.main === module) main();
