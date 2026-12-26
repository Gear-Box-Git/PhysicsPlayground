'use strict';
/* Online play: wire format, hostile input, handshake, LAN server, and a whole match over a fake link. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
require('../js/constants.js');
require('../js/blueprint.js');
require('../js/net.js');
const { createServer, createParser, encodeFrame, LIMITS } = require('../lan-server.js');
const PP = globalThis.PP, { Net, Blueprint: BP } = PP;

const wire = (m) => Net.parse(JSON.stringify(m));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function eventually(fn, what) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await wait(10); }
  assert.fail('never happened: ' + what);
}

const ent = (over) => Object.assign({
  id: 3, type: 'plankHalf', owner: 1, facing: -1, rot: 3, x: 1.23456, y: 2, a: 0.5, hurt: 0.25, loose: true,
  thrust: 0, ext: 0, glow: 0, side: 1, cut: false, spent: true, ax: 1, ay: 2
}, over);
const egg = (owner) => ({ owner, facing: owner ? -1 : 1, x: 0, y: 2, a: 0, damage: 12.345, cracked: false, seated: true, fear: 0.5, vx: 1, vy: -1 });
function state(over) {
  const player = (o) => ({ owner: o, cursor: { c: 1, r: 2 }, part: 2, rot: 3, blueprint: BP.starter(), baseline: BP.starter(), msg: { text: 'Only 3 swaps', t: 1 }, test: null });
  const G = {
    phase: 'rework', time: 12.3456, phaseT: 1, timeLeft: 19, round: 2, score: [1, 0], paused: true, hold: 0.5,
    players: [player(0), player(1)], sim: { fired: [true, false] }, snap: { t: 4, ents: [ent()], eggs: [egg(0), egg(1)] },
    result: { winner: 0, reason: 'damage', damage: [10, 20] }
  };
  G.players[1].test = { ep: 7, fired: true, snap: { t: 1, ents: [ent({ type: 'dummy', owner: -1 })], eggs: [egg(1)] } };
  return Object.assign(G, over);
}
const extra = { h: 5, ep: 9, fx: 2, speed: 0.35, roar: 0.5, camera: { x: 1, y: 2, zoom: 1.5 }, by: 1, ready: [true, false] };

test('a picture survives the trip', () => {
  const f = Net.readFrame(wire(Net.packFrame(state(), extra)));
  assert.equal(f.phase, 'rework');
  assert.deepEqual([f.paused, f.by, f.hold, f.ep, f.fx, f.round], [true, 1, 0.5, 9, 2, 2]);
  assert.deepEqual([f.score, f.fired, f.ready], [[1, 0], [true, false], [true, false]]);
  assert.deepEqual(f.camera, extra.camera);
  assert.deepEqual(f.result, { winner: 0, reason: 'damage', damage: [10, 20] });
  assert.deepEqual(f.players[0].blueprint, BP.starter());
  assert.equal(f.players[0].msg.text, 'Only 3 swaps');
  assert.equal(f.players[1].test.snap.ents[0].type, 'dummy');
  const e = f.snap.ents[0];
  assert.deepEqual([e.type, e.owner, e.facing, e.rot, e.x, e.loose, e.spent, e.cut, e.side], ['plankHalf', 1, -1, 3, 1.235, true, true, false, 1]);
  assert.equal(f.snap.eggs[1].damage, 12.35);
});

test('a busy picture stays small', () => {
  const ents = Array.from({ length: 40 }, (_, i) => ent({ id: i, x: Math.random() * 15, y: Math.random() * 9 }));
  const size = JSON.stringify(Net.packFrame(state({ snap: { t: 4, ents, eggs: [egg(0), egg(1)] } }), extra)).length;
  assert.ok(size < 5000, size + ' bytes');
});

test('broken pictures are thrown away, never half applied', () => {
  const bad = (change) => { const m = wire(Net.packFrame(state(), extra)); change(m); assert.equal(Net.readFrame(m), null, String(change)); };
  bad((m) => { m.ph = 99; });
  bad((m) => { m.ph = '1'; });
  bad((m) => { m.sn[1] = new Array(5000).fill(m.sn[1][0]); });
  bad((m) => { m.sn[1][0][5] = 'x'; });
  bad((m) => { m.sn[1][0][1] = -1; });
  bad((m) => { m.pl.pop(); });
  bad((m) => { m.pl[0][4][0][2] = 44; });
  bad((m) => { m.pl[0][4][1] = m.pl[0][4][0]; });
  bad((m) => { m.pl[0][6] = 'a'.repeat(5000); });
  bad((m) => { m.sc = [1]; });
  bad((m) => { delete m.pl; });
  bad((m) => { m.t = null; });
  bad((m) => { m.ph = 6; m.res = 0; });
});

test('events and inputs are filtered', () => {
  const e = Net.readEvents(wire({
    k: 'e', h: 1, u: ['go', '__proto__', 'constructor', 5],
    q: [[-1, 1, [Net.packEvent({ type: 'hit', t: 1, x: 2, y: 3, strength: 0.51234, a: 'plank' }), { type: 'toString', t: 1, x: 1, y: 1 }]]]
  }));
  assert.deepEqual(e.ui, ['go']);
  assert.deepEqual(e.q, [{ target: -1, rate: 1, list: [{ type: 'hit', t: 1, x: 2, y: 3, strength: 0.51 }] }]);
  assert.deepEqual(Net.readInput(wire({ k: 'i', a: 'fire', d: 1, player: 0 })), { a: 'fire', down: true });
  assert.equal(Net.readInput(wire({ k: 'i', a: 'winNow', d: 1 })), null);
  assert.equal(Net.readInput(wire({ k: 'i', a: 'fire', d: 7 })), null);
  for (const s of ['', '[]', 'null', '{"k":1}', '{', 'x'.repeat(70000), 5]) assert.equal(Net.parse(s), null);
});

test('codes', () => {
  for (let i = 0; i < 50; i++) assert.match(Net.makeCode(), /^[A-HJ-NP-Z]{5}$/);
  assert.equal(Net.cleanCode(' ab-c1de9fgh'), 'ABCDE');
});

/** Two ends of a pretend connection. */
function fakeLink() {
  const make = () => ({ onmessage: null, onclose: null, open: true, sent: [], close() { if (this.open) { this.open = false; queueMicrotask(() => { this.other.open = false; if (this.other.onclose) this.other.onclose(); }); } } });
  const a = make(), b = make();
  a.other = b; b.other = a;
  for (const l of [a, b]) l.send = (s) => { l.sent.push(s); if (l.open) queueMicrotask(() => { if (l.other.onmessage) l.other.onmessage(s); }); };
  return [a, b];
}
const listener = () => { const l = { started: 0, got: [], ended: null, start() { l.started++; }, message: (m) => l.got.push(m), end: (t) => { l.ended = t; } }; return l; };

test('handshake, messages and goodbye', async () => {
  const [a, b] = fakeLink(), h = listener(), g = listener();
  const host = Net.session(a, 'host', h), guest = Net.session(b, 'guest', g);
  await wait(5);
  assert.deepEqual([h.started, g.started], [1, 1]);
  host.send({ k: 's', n: 1 });
  await wait(5);
  assert.equal(g.got[0].n, 1);
  assert.equal(host.away, false);
  guest.leave();
  await wait(5);
  assert.match(h.ended, /left/);
  assert.equal(g.ended, null, 'leaving is not an error for the one who left');
});

test('different versions and full games are refused', async () => {
  const [a, b] = fakeLink(), h = listener();
  let reply = null;
  b.onmessage = (s) => { reply = JSON.parse(s); };
  Net.session(a, 'host', h);
  b.send('{"k":"hi","v":999}');
  await wait(5);
  assert.deepEqual([reply.k, reply.why, h.started], ['no', 'version', 0]);

  const [c, d] = fakeLink(), g = listener();
  Net.session(c, 'host', Object.assign(listener(), { admit: () => false }));
  Net.session(d, 'guest', g);
  await wait(5);
  assert.match(g.ended, /two players/);
});

test('a flooding guest is cut off', async () => {
  const [a, b] = fakeLink(), h = listener();
  Net.session(a, 'host', h);
  b.send('{"k":"hi","v":1}');
  for (let i = 0; i < 400; i++) b.send('{"k":"i","a":"up","d":1}');
  await wait(5);
  assert.match(h.ended, /too much/);
});

test('a flooding host is cut off too, by count or by size', async () => {
  for (const [text, times] of [['{"k":"e"}', 1600], ['{"k":"e","x":"' + 'y'.repeat(60000) + '"}', 30]]) {
    const [a, b] = fakeLink(), g = listener();
    Net.session(b, 'guest', g);
    a.send('{"k":"ok"}');
    for (let i = 0; i < times; i++) a.send(text);
    await wait(5);
    assert.match(g.ended, /too much/);
  }
});

test('someone who connects and pings but never says hello is dropped', () => {
  const clock = makeClock(), P = computer(clock), [a, b] = fakeLink(), h = listener();
  P.Net.session(a, 'host', h);
  for (let i = 0; i < 20; i++) { a.onmessage('{"k":"p","z":0}'); clock.pass(0.5); }
  assert.match(h.ended, /No answer/);
  assert.equal(h.started, 0);
  assert.ok(b);
});

test('a lost packet does not make the rival look away, but a hidden tab does', () => {
  const clock = makeClock(), P = computer(clock), [a, b] = fakeLink(), sent = [];
  const guest = P.Net.session(b, 'guest', listener());
  b.send = (s, lossy) => sent.push([JSON.parse(s), !!lossy]);
  clock.pass(0.5);
  assert.deepEqual(sent.map(([m, lossy]) => [m.k, m.z, lossy]), [['p', 0, false], ['p', undefined, true]]);
  b.onmessage('{"k":"ok"}');
  assert.equal(guest.away, false);
  b.onmessage('{"k":"p","z":1}'); b.onmessage('{"k":"p"}');
  assert.equal(guest.away, true, 'the spare ping says nothing about the tab');
  b.onmessage('{"k":"p","z":0}');
  assert.equal(guest.away, false);
  assert.ok(a);
});

// ------------------------------------------------------------------ LAN server

/** A browser's masked frame, by hand. */
function masked(text, first) {
  const body = Buffer.from(text), n = body.length, mask = Buffer.from([1, 2, 3, 4]);
  const head = n < 126 ? Buffer.from([first === undefined ? 0x81 : first, 0x80 | n]) : Buffer.from([first === undefined ? 0x81 : first, 0x80 | 126, n >> 8, n & 255]);
  return Buffer.concat([head, mask, body.map((v, i) => v ^ mask[i & 3])]);
}

test('websocket framing: split bytes, fragments, big frames, bad frames', () => {
  const run = (chunks) => { const out = []; const feed = createParser({ text: (t) => out.push(t), ping: () => out.push('PING'), pong() {}, close: (c) => out.push(c) }); chunks.forEach(feed); return out; };
  const bytes = masked('héllo');
  assert.deepEqual(run([...bytes].map((v) => Buffer.from([v]))), ['héllo']);
  assert.deepEqual(run([Buffer.concat([masked('one'), masked('two')])]), ['one', 'two']);
  assert.deepEqual(run([masked('he', 0x01), masked('', 0x89), masked('y', 0x80)]), ['PING', 'hey']);
  assert.deepEqual(run([masked('x'.repeat(3000))]), ['x'.repeat(3000)]);
  assert.deepEqual(run([encodeFrame('not masked')]), [1002]);
  assert.deepEqual(run([masked('y', 0x80)]), [1002], 'continuation of nothing');
  assert.deepEqual(run([masked('bin', 0x82)]), [1003]);
  const huge = Buffer.alloc(14); huge[0] = 0x81; huge[1] = 0xff; huge.writeBigUInt64BE(BigInt(LIMITS.MESSAGE + 1), 2);
  assert.deepEqual(run([huge]), [1009]);
  assert.equal(encodeFrame('x'.repeat(70000)).length, 70010);
});

test('websocket framing: endless empty pieces are refused', () => {
  let code = 0;
  const feed = createParser({ text() {}, ping() {}, pong() {}, close: (c) => { code = c; } });
  feed(masked('', 0x01));
  for (let i = 0; i < LIMITS.FRAGMENTS + 5; i++) feed(masked('', 0x00));
  assert.equal(code, 1009);
});

async function lan(t) {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.stop());
  return server.address().port;
}
const get = (port, path, method) => new Promise((ok, bad) => {
  http.request({ port, path, method: method || 'GET', agent: false }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok({ code: res.statusCode, type: res.headers['content-type'], body: b })); }).on('error', bad).end();
});
function join(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/play', { headers: { origin: 'http://127.0.0.1:' + port } });
  ws.got = [];
  ws.onmessage = (e) => ws.got.push(e.data);
  ws.onclose = () => { ws.gone = true; };
  ws.onerror = () => {};
  return ws;
}

test('LAN server serves the game and nothing else', async (t) => {
  const port = await lan(t);
  assert.match((await get(port, '/')).body, /<canvas/);
  assert.match((await get(port, '/?join=ABCDE')).body, /<canvas/);
  assert.match((await get(port, '/js/constants.js')).type, /javascript/);
  assert.equal(JSON.parse((await get(port, '/lan')).body).game, 'physics-playground');
  for (const p of ['/package.json', '/lan-server.js', '/.git/config', '/js/../package.json', '/js/..%2fpackage.json', '/js/', '//etc/passwd', '/test/net.test.js', '/vendor/peerjs-LICENSE.txt']) {
    assert.equal((await get(port, p)).code, 404, p);
  }
  assert.equal((await get(port, '/', 'POST')).code, 405);
});

test('LAN relay pairs the first two, keeps later pairs apart, and reports a leaver', async (t) => {
  const port = await lan(t);
  const a = join(port); await eventually(() => a.got.includes('!host'), 'first hosts');
  const b = join(port); await eventually(() => b.got.includes('!open') && a.got.includes('!open'), 'paired');
  assert.ok(b.got.includes('!guest'));
  const c = join(port); await eventually(() => c.got.includes('!host'), 'third starts a new game');
  a.send('{"k":"x"}'); a.send('!gone'); b.send('{"k":"' + 'y'.repeat(20000) + '"}');
  await eventually(() => b.got.includes('{"k":"x"}') && a.got.some((m) => m.length > 20000), 'relayed both ways');
  assert.ok(!b.got.includes('!gone'), 'players cannot fake server lines');
  assert.deepEqual(c.got, ['!host']);
  b.close();
  await eventually(() => a.got.includes('!gone') && a.gone, 'host told');
  c.close();
});

/** A WebSocket request by hand. The socket never hangs up by itself. */
function knock(port, host, origin) {
  const s = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true });
  s.got = '';
  s.on('data', (d) => { s.got += d.toString('latin1'); });
  s.on('error', () => {});
  s.write('GET /play HTTP/1.1\r\nHost: ' + host + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nOrigin: ' + origin + '\r\n\r\n');
  return s;
}

test('LAN relay refuses other web pages, even ones posing as this computer', async (t) => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.stop());
  const port = server.address().port, me = '127.0.0.1:' + port;
  const answer = async (host, origin) => { const s = knock(port, host, origin); await eventually(() => s.got, 'answer'); return Number(s.got.slice(9, 12)); };
  assert.equal(await answer(me, 'http://evil.example'), 400);
  assert.equal(await answer(me, 'null'), 400);
  assert.equal(await answer('evil.example:' + port, 'http://evil.example:' + port), 400, 'DNS rebinding');
  let open = -1;
  for (let i = 0; i < 100 && open !== 0; i++) { await wait(20); open = await new Promise((r) => server.getConnections((e, n) => r(n))); }
  assert.equal(open, 0, 'refused callers are hung up on');
  for (const name of ['192.168.1.5', 'localhost', 'my-pc.local', '[::1]']) assert.equal(await answer(name + ':' + port, 'http://' + name + ':' + port), 101, name);
});

test('LAN server does not follow links out of the game folder', async (t) => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lan-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, 'js'));
  fs.writeFileSync(path.join(root, 'secret'), 'secret');
  fs.writeFileSync(path.join(root, 'js', 'ok.js'), 'ok');
  try { fs.symlinkSync(path.join(root, 'secret'), path.join(root, 'js', 'x.js')); } catch (err) { t.skip('no links here'); return; }
  const server = createServer(root);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.stop());
  assert.equal((await get(server.address().port, '/js/ok.js')).body, 'ok');
  assert.equal((await get(server.address().port, '/js/x.js')).code, 404);
});

test('LAN server does not pile up answers for a browser that never reads', async (t) => {
  const port = await lan(t), s = knock(port, '127.0.0.1:' + port, 'http://127.0.0.1:' + port);
  await eventually(() => s.got.includes('!host'), 'joined');
  s.pause();
  const pings = Buffer.concat(new Array(8000).fill(masked('p'.repeat(125), 0x89)));
  const before = process.memoryUsage().rss;
  for (let i = 0; i < 100; i++) if (!s.write(pings)) await Promise.race([new Promise((r) => s.once('drain', r)), wait(200)]);
  const grown = (process.memoryUsage().rss - before) / 1e6;
  s.destroy();
  assert.ok(grown < 120, Math.round(grown) + ' MB');
});

// ------------------------------------------------------------------ a match between two copies of the game

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/** Time that only moves when told to. Sessions ping and time out by it too. */
function makeClock() {
  let timers = [];
  const clock = {
    t: 100,
    every(fn, ms) { const o = { fn, ms, at: clock.t + ms / 1000 }; timers.push(o); return o; },
    stop(o) { timers = timers.filter((x) => x !== o); },
    pass(dt) { clock.t += dt; for (const o of [...timers]) if (clock.t >= o.at) { o.at += o.ms / 1000; o.fn(); } }
  };
  return clock;
}

/** A separate copy of the game, as if on another computer. */
function computer(clock) {
  const box = vm.createContext({ performance: { now: () => clock.t * 1000 }, setInterval: clock.every, clearInterval: clock.stop, setTimeout, clearTimeout, queueMicrotask, crypto, console });
  const load = (f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), box, { filename: f });
  ['constants.js', 'blueprint.js', 'net.js'].forEach(load);
  const P = box.PP;
  P.createSim = (opts) => { // just enough physics to have something to send
    let events = [];
    const eggs = [0, 1].map(() => ({ damage: 0, cracked: false, crackTime: null, bestHit: null }));
    const sim = {
      time: 0, drive: false, armed: false, fired: [false, false], eggs,
      step() { sim.time += P.PHYS.DT; },
      fire(o) {
        if (sim.fired[o]) return false;
        sim.fired[o] = true;
        events.push({ type: 'punch', t: sim.time, x: 0, y: 1, owner: o, dx: 1, dy: 0 });
        if (sim.armed && !opts.dummy) {
          Object.assign(eggs[1 - o], { damage: 100, cracked: true, crackTime: sim.time });
          events.push({ type: 'eggCrack', t: sim.time, x: 0, y: 1, owner: 1 - o });
        }
        return true;
      },
      drainEvents() { const e = events; events = []; return e; },
      snapshot: () => ({ t: sim.time, ents: [ent({ x: sim.time })], eggs: opts.machines.map((m) => Object.assign(egg(m.owner), { cracked: eggs[m.owner].cracked })) })
    };
    return sim;
  };
  P.seen = { fx: [], ui: [] };
  P.createFX = () => ({ events: (l) => P.seen.fx.push(...l.map((e) => e.type)), update() {}, draw() {}, clear() {}, shake: { x: 0, y: 0, a: 0 } });
  P.Audio = { events() {}, ui: (n) => P.seen.ui.push(n), thrust() {}, toggleMute() {} };
  load('game.js');
  return P;
}

test('online match: only your own machine, both-ready, pause, fire, rematch, leaving', async () => {
  const clock = makeClock(), A = computer(clock), B = computer(clock);
  const [la, lb] = fakeLink();
  const hook = (P) => ({ start: P.game.startOnline, message: P.game.onMessage, end: P.game.endWith });
  A.Net.session(la, 'host', hook(A));
  B.Net.session(lb, 'guest', hook(B));
  await wait(5);
  const run = async (seconds) => {
    for (let i = 0; i < seconds * 60; i++) {
      clock.pass(1 / 60);
      A.game.advance(1 / 60); B.game.advance(1 / 60);
      await null; await null; await null;
    }
  };
  const both = (code, down) => { for (const P of [A, B]) P.game[down ? 'press' : 'release'](code); };
  const tap = (P, code) => { P.game.press(code); P.game.release(code); };
  await run(0.3);
  assert.deepEqual([A.game.G.phase, B.game.G.phase], ['build', 'build']);

  // Both key sets move your own cursor; the guest's screen is mirrored like player 2's.
  const cur = (P, o) => [P.game.G.players[o].cursor.c, P.game.G.players[o].cursor.r];
  assert.deepEqual(cur(A, 1), [4, 2]);
  tap(B, 'KeyD'); tap(B, 'ArrowUp');
  await run(0.3);
  assert.deepEqual(cur(A, 1), [3, 3]);
  assert.deepEqual(cur(B, 1), [3, 3]);
  assert.deepEqual(cur(A, 0), [4, 2], 'the host cursor did not move');
  tap(A, 'ArrowLeft');
  await run(0.3);
  assert.deepEqual([cur(A, 0), cur(B, 0)], [[3, 2], [3, 2]]);

  // Private tests are visible to both.
  tap(B, 'KeyF');
  await run(0.3);
  assert.ok(A.game.G.players[1].test && B.game.G.players[1].test.snap);
  tap(B, 'Period');

  // One player holding Space is not enough.
  A.game.press('Space');
  await run(1.5);
  assert.equal(A.game.G.phase, 'build');
  assert.ok(B.game.G.net.ready[0] && !B.game.G.net.ready[1]);
  B.game.press('Space');
  await run(1.2);
  assert.deepEqual([A.game.G.phase, B.game.G.phase], ['ready', 'ready']);
  both('Space', false);

  // Either can pause, either can carry on.
  tap(B, 'KeyP');
  await run(0.3);
  assert.ok(A.game.G.paused && B.game.G.paused && B.game.G.net.by === 1);
  tap(A, 'KeyP');
  await run(0.3);
  assert.ok(!A.game.G.paused && !B.game.G.paused);

  for (let round = 0; round < 3; round++) {
    if (A.game.G.phase === 'rework') { both('Space', true); await run(1.2); both('Space', false); }
    await run(3);
    assert.equal(B.game.G.phase, 'clash');
    B.seen.fx.length = 0;
    tap(B, 'Enter');
    await run(1);
    assert.equal(B.seen.fx.filter((e) => e === 'eggCrack').length, 1, 'the crack is seen exactly once live');
    assert.equal(B.game.G.result.winner, 1);
    for (let i = 0; i < 40 && !['rework', 'over'].includes(B.game.G.phase); i++) await run(0.5);
  }
  assert.equal(B.game.G.phase, 'over');
  assert.deepEqual([...B.game.G.score], [0, 3]);
  assert.ok(B.seen.ui.includes('match'));
  await run(1);
  tap(B, 'KeyR');
  await run(0.5);
  assert.deepEqual([A.game.G.phase, B.game.G.phase, ...B.game.G.score], ['build', 'build', 0, 0]);

  tap(B, 'Escape'); await run(0.3); tap(B, 'Escape'); await run(0.3);
  assert.equal(B.game.G.phase, 'title');
  assert.equal(A.game.G.phase, 'title');
  assert.match(A.game.G.lobby.text, /left/);
});

test('online: leaving before the first picture, double Escape, and no building while the rival is away', async () => {
  const clock = makeClock(), A = computer(clock), B = computer(clock), [la, lb] = fakeLink();
  const hook = (P) => ({ start: P.game.startOnline, message: P.game.onMessage, end: P.game.endWith });
  A.Net.session(la, 'host', hook(A)); B.Net.session(lb, 'guest', hook(B));
  B.game.G.lobby = { mode: 'join', state: 'connecting', code: 'ABCDE', text: '' };
  await wait(5);

  // The host sends one picture at once, even if its hidden tab never draws.
  B.game.advance(1 / 60);
  assert.equal(B.game.G.phase, 'build');
  assert.equal(B.game.G.lobby, null);

  const cursor = () => ({ ...A.game.G.players[0].cursor });
  const was = cursor();
  la.onmessage('{"k":"p","z":1}');
  A.game.press('KeyA'); A.game.release('KeyA');
  assert.deepEqual(cursor(), was);
  la.onmessage('{"k":"p","z":0}');
  A.game.press('KeyA'); A.game.release('KeyA');
  assert.notDeepEqual(cursor(), was);

  // No more pictures: the second Escape still gets the guest out.
  B.game.press('Escape'); B.game.release('Escape');
  assert.equal(B.game.G.phase, 'build');
  B.game.press('Escape'); B.game.release('Escape');
  assert.equal(B.game.G.phase, 'title');

  // Cancelling in the moment between connecting and the first picture must leave a working title screen.
  const C = computer(clock), [lc, ld] = fakeLink();
  C.game.G.lobby = { mode: 'join', state: 'connecting', code: 'ABCDE', text: '' };
  C.Net.session(ld, 'guest', hook(C));
  lc.send('{"k":"ok"}');
  await wait(5);
  C.game.press('Escape'); C.game.release('Escape');
  assert.deepEqual([C.game.G.lobby, C.game.G.net], [null, null]);
  C.game.press('Space');
  assert.equal(C.game.G.phase, 'build');
});

test('LAN: copies of the game on different ports find each other and share one match', async (t) => {
  const ports = [];
  for (let i = 0; i < 2; i++) {
    const server = createServer();
    await new Promise((r) => server.listen(0, r));
    t.after(() => server.stop());
    server.find();
    ports.push(server.address().port);
  }
  await wait(200);
  const [a, b] = ports.map(join); // both at once: exactly one must end up hosting
  await eventually(() => a.got.includes('!open') && b.got.includes('!open'), 'found each other');
  assert.equal([a, b].filter((w) => w.got.includes('!guest')).length, 1);
  a.send('{"k":"x"}'); b.send('{"k":"' + 'y'.repeat(20000) + '"}');
  await eventually(() => b.got.includes('{"k":"x"}') && a.got.some((m) => m.length > 20000), 'passed both ways');
  a.close();
  await eventually(() => b.got.includes('!gone') || b.gone, 'the other side is told');
});

test('LAN: another copy cannot join when nobody is waiting', async (t) => {
  const port = await lan(t);
  const s = net.connect(port, '127.0.0.1');
  s.on('error', () => {});
  let got = '';
  s.on('data', (d) => { got += d; });
  s.write('GET /play?join=0123456789abcdef HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nOrigin: http://127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
  await eventually(() => got, 'answer');
  assert.match(got, /^HTTP\/1.1 409/);
});

test('LAN: junk on the discovery port is ignored', () => {
  const { parse } = require('../lan-find.js');
  const ok = { game: 'physics-playground', id: '0123456789abcdef' };
  assert.ok(parse(Buffer.from(JSON.stringify({ ...ok, ask: 1 }))));
  assert.ok(parse(Buffer.from(JSON.stringify({ ...ok, port: 8080 }))));
  for (const m of ['', 'null', '{', JSON.stringify(ok), JSON.stringify({ ...ok, port: 99999 }), JSON.stringify({ ...ok, port: '80' }), JSON.stringify({ ...ok, id: 'x\r\n', ask: 1 }), 'x'.repeat(300)]) {
    assert.equal(parse(Buffer.from(m)), null, m);
  }
});
