'use strict';
/* Finds other copies of the game on the local network, so nobody has to type an address.
 * A copy with a waiting player asks "anyone waiting?" by UDP broadcast; copies with a waiting player answer. */
const dgram = require('node:dgram');
const os = require('node:os');

const FIND = { PORT: 47810, EVERY: 700 }; // ms between questions while someone waits
const ID = /^[0-9a-f]{16}$/;

/** Broadcast address of every network this computer is on. Windows sends 255.255.255.255 to only one. */
function broadcasts() {
  const out = new Set(['255.255.255.255']);
  for (const a of Object.values(os.networkInterfaces()).flat()) {
    if (!a || a.family !== 'IPv4' || a.internal) continue;
    const mask = a.netmask.split('.').map(Number);
    out.add(a.address.split('.').map((n, i) => (Number(n) | (~mask[i] & 255))).join('.'));
  }
  return [...out];
}

function parse(buf) {
  if (buf.length > 200) return null;
  try {
    const m = JSON.parse(buf.toString('utf8'));
    if (m && m.game === 'physics-playground' && ID.test(m.id) && (m.ask === 1 || (Number.isInteger(m.port) && m.port > 0 && m.port < 65536))) return m;
  } catch (err) { /* not ours */ }
  return null;
}

/** on.waiting() -> is a player waiting here?  on.found({ host, port, id }) -> another copy has one waiting. */
function createFinder(id, port, on) {
  let closed = false;
  // One socket hears questions on the shared port. The other asks, from a port of its own, so
  // answers reach the right copy even when two run on one computer. Without them, addresses still work.
  const open = (handler) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const ear = { s, up: false, shut() { ear.up = false; try { s.close(); } catch (err) { /* already closed */ } } };
    s.on('error', ear.shut);
    s.on('message', (buf, from) => {
      const m = parse(buf);
      if (m && m.id !== id && on.waiting()) handler(m, from);
    });
    return ear;
  };
  const pack = (m) => JSON.stringify(Object.assign({ game: 'physics-playground', id }, m));
  const hear = open((m, from) => { if (m.ask) hear.s.send(pack({ port }), from.port, from.address, () => {}); });
  const call = open((m, from) => { if (!m.ask) on.found({ host: from.address, port: m.port, id: m.id }); });
  const ask = () => {
    if (call.up && on.waiting()) for (const a of broadcasts()) call.s.send(pack({ ask: 1 }), FIND.PORT, a, () => {});
  };
  const timer = setInterval(ask, FIND.EVERY);
  hear.s.bind(FIND.PORT, () => { hear.up = true; });
  call.s.bind(0, () => { if (closed) return; call.up = true; call.s.setBroadcast(true); ask(); });
  return { ask, close() { closed = true; clearInterval(timer); hear.shut(); call.shut(); } };
}

module.exports = { createFinder, parse, broadcasts, FIND };
