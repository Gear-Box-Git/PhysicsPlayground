/* Online play: what goes over the wire, and the two ways of getting it there.
 * The host runs the whole game. The guest (always player 2) sends key actions and draws what it is sent.
 * Everything that arrives is untrusted: the decoders rebuild it field by field or throw it away. */
(function (PP) {
  'use strict';

  const N = {
    VERSION: 1,               // bump when messages change; both sides must match
    SEND_EVERY: 1 / 30,       // seconds between pictures from the host
    DELAY: 0.1,               // the guest draws this far behind, to smooth over late packets
    PING_EVERY: 0.5,
    AWAY_AFTER: 1.5,          // silence before "Rival is away"
    LOST_AFTER: 8,            // silence before giving up
    CONNECT_TIMEOUT: 20,
    MAX_MESSAGE: 65536,       // characters
    MAX_BACKLOG: 65536,       // bytes queued before pictures are skipped
    MAX_INPUTS: 240,          // messages a guest may send per second
    MAX_PICTURES: 1500,       // messages a host may send per second; about 60 is normal, more after a hiccup
    MAX_RATE: 1e6,            // characters either may send per second; about 50 000 is normal
    MAX_ENTS: 90,
    CODE_LENGTH: 5,
    CODE_LETTERS: 'ABCDEFGHJKLMNPQRSTUVWXYZ', // no I or O
    PEER_PREFIX: 'gearbox-physics-playground-v1-',
    LAN_PROBE: '/lan', LAN_SOCKET: '/play'
  };

  const PHASES = ['title', 'build', 'ready', 'clash', 'aftermath', 'replay', 'result', 'rework', 'over'];
  const REASONS = ['crack', 'damage', 'draw', 'double'];
  const ENTS = ['base', 'plank', 'plankHalf', 'wheel', 'glove', 'fist', 'rocket', 'dummy'];
  const EVENTS = ['hit', 'snap', 'detach', 'punch', 'rocket', 'rocketEnd', 'eggHit', 'eggLoose', 'eggCrack'];
  const SOUNDS = ['move', 'pick', 'place', 'remove', 'rotate', 'deny', 'test', 'reset', 'tick', 'go', 'win', 'draw', 'match', 'start'];
  const ACTIONS = ['up', 'left', 'down', 'right', 'part', 'place', 'rotate', 'fire', 'go', 'rematch', 'pause', 'resume', 'clear'];

  const now = () => performance.now() / 1000;

  // ---------------------------------------------------------------- encoding (host)

  const rnd = (v, k) => (Number.isFinite(v) ? Math.round(v * k) / k : 0);
  const r2 = (v) => rnd(v, 100), r3 = (v) => rnd(v, 1000);
  const wrap = (a) => Math.atan2(Math.sin(a || 0), Math.cos(a || 0));
  const bit = (v, n) => (v ? n : 0);

  const packEnt = (e) => [
    e.id, ENTS.indexOf(e.type), e.owner,
    bit(e.facing < 0, 1) | bit(e.loose, 2) | bit(e.cut, 4) | bit(e.spent, 8) | bit(e.side > 0, 16),
    e.rot || 0, r3(e.x), r3(e.y), r3(wrap(e.a)), r2(e.hurt), r2(e.thrust), r2(e.ext), r2(e.glow), r3(e.ax), r3(e.ay)
  ];
  const packEgg = (e) => [
    e.owner, bit(e.facing < 0, 1) | bit(e.cracked, 2) | bit(e.seated, 4),
    r3(e.x), r3(e.y), r3(wrap(e.a)), r2(e.damage), r2(e.fear), r2(e.vx), r2(e.vy)
  ];
  const packSnap = (s) => (s ? [r3(s.t), s.ents.map(packEnt), s.eggs.map(packEgg)] : 0);
  const packPrint = (bp) => bp.map((p) => [p.c, p.r, PP.PARTS.indexOf(p.type), p.rot]);

  /** One complete picture of the game. extra = { h, ep, fx, speed, roar, camera, by, ready }. */
  function packFrame(G, extra) {
    const res = G.result, cam = extra.camera, f = G.sim ? G.sim.fired : null;
    const rework = G.phase === 'rework';
    return {
      k: 's', h: r3(extra.h), ep: extra.ep, f: extra.fx, sp: r3(extra.speed), ro: r2(extra.roar),
      ph: PHASES.indexOf(G.phase), t: r3(G.time), pt: r3(G.phaseT), tl: r3(G.timeLeft), r: G.round, sc: G.score,
      z: G.paused ? 1 + extra.by : 0, ho: r2(G.hold), go: extra.ready.map((v) => bit(v, 1)),
      cam: cam ? [r3(cam.x), r3(cam.y), r3(cam.zoom)] : 0,
      fd: f ? [bit(f[0], 1), bit(f[1], 1)] : [0, 0],
      res: res ? [res.winner, REASONS.indexOf(res.reason), res.damage[0], res.damage[1]] : 0,
      sn: packSnap(G.snap),
      pl: G.players.map((p) => [
        p.cursor.c, p.cursor.r, p.part, p.rot, packPrint(p.blueprint), rework ? packPrint(p.baseline) : 0,
        p.msg ? p.msg.text : 0, p.test ? [p.test.ep, bit(p.test.fired, 1), packSnap(p.test.snap)] : 0
      ])
    };
  }

  function packEvent(e) {
    const o = { type: e.type, t: r3(e.t), x: r2(e.x), y: r2(e.y) };
    for (const f of ['strength', 'owner', 'amount', 'damage', 'dx', 'dy']) if (typeof e[f] === 'number') o[f] = r2(e[f]);
    return o;
  }

  // ---------------------------------------------------------------- decoding (nothing here is trusted)

  class Bad extends Error {}
  const num = (v, lo, hi) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Bad('number');
    return Math.max(lo, Math.min(hi, v));
  };
  const int = (v, lo, hi) => {
    if (!Number.isInteger(v) || v < lo || v > hi) throw new Bad('integer');
    return v;
  };
  const arr = (v, max, exact) => {
    if (!Array.isArray(v) || v.length > max || (exact && v.length !== max)) throw new Bad('array');
    return v;
  };
  const COORD = 100;

  function readEnt(a) {
    arr(a, 14, true);
    const fl = int(a[3], 0, 31);
    return {
      id: int(a[0], 0, 1e9), type: ENTS[int(a[1], 0, ENTS.length - 1)], owner: int(a[2], -1, 1),
      facing: fl & 1 ? -1 : 1, loose: !!(fl & 2), cut: !!(fl & 4), spent: !!(fl & 8), side: fl & 16 ? 1 : -1,
      rot: int(a[4], 0, 3), x: num(a[5], -COORD, COORD), y: num(a[6], -COORD, COORD), a: num(a[7], -7, 7),
      hurt: num(a[8], 0, 1), thrust: num(a[9], 0, 1), ext: num(a[10], -10, 10), glow: num(a[11], 0, 1),
      ax: num(a[12], -COORD, COORD), ay: num(a[13], -COORD, COORD)
    };
  }
  function readEgg(a) {
    arr(a, 9, true);
    const fl = int(a[1], 0, 7);
    return {
      owner: int(a[0], 0, 1), facing: fl & 1 ? -1 : 1, cracked: !!(fl & 2), seated: !!(fl & 4),
      x: num(a[2], -COORD, COORD), y: num(a[3], -COORD, COORD), a: num(a[4], -7, 7),
      damage: num(a[5], 0, 100), fear: num(a[6], 0, 1), vx: num(a[7], -COORD, COORD), vy: num(a[8], -COORD, COORD)
    };
  }
  function readSnap(s) {
    if (s === 0) return null;
    arr(s, 3, true);
    return { t: num(s[0], 0, 1e6), ents: arr(s[1], N.MAX_ENTS).map(readEnt), eggs: arr(s[2], 2).map(readEgg) };
  }
  function readPrint(list) {
    const seen = new Set();
    return arr(list, PP.RULES.MAX_PARTS).map((p) => {
      arr(p, 4, true);
      const c = int(p[0], 0, PP.GRID.COLS - 1), r = int(p[1], 0, PP.GRID.ROWS - 1);
      const type = PP.PARTS[int(p[2], 0, PP.PARTS.length - 1)];
      if (seen.has(c + ',' + r)) throw new Bad('two parts in one cell');
      seen.add(c + ',' + r);
      return { c, r, type, rot: int(p[3], 0, PP.PART_INFO[type].rots - 1) };
    });
  }
  function readText(s, max) {
    if (typeof s !== 'string' || s.length > max) throw new Bad('text');
    return s.replace(/[^\x20-\x7e]/g, '?');
  }
  function readPlayer(a, owner, wins) {
    arr(a, 8, true);
    const blueprint = readPrint(a[4]);
    let test = null;
    if (a[7] !== 0) {
      arr(a[7], 3, true);
      test = { ep: int(a[7][0], 0, 1e9), fired: !!int(a[7][1], 0, 1), snap: readSnap(a[7][2]) };
    }
    return {
      owner, wins, cursor: { c: int(a[0], 0, PP.GRID.COLS - 1), r: int(a[1], 0, PP.GRID.ROWS - 1) },
      part: int(a[2], 0, PP.PARTS.length - 1), rot: int(a[3], 0, 3), blueprint,
      baseline: a[5] === 0 ? blueprint : readPrint(a[5]),
      msg: a[6] === 0 ? null : { text: readText(a[6], 80), t: 1 }, test
    };
  }

  const guard = (fn) => (m) => {
    try { return fn(m); } catch (err) { if (err instanceof Bad || err instanceof TypeError) return null; throw err; }
  };

  const readFrame = guard((m) => {
    const score = arr(m.sc, 2, true).map((v) => int(v, 0, 99));
    const bits = (v) => arr(v, 2, true).map((b) => !!int(b, 0, 1));
    let result = null, camera = null;
    if (m.res !== 0) {
      arr(m.res, 4, true);
      result = {
        winner: int(m.res[0], -1, 1), reason: REASONS[int(m.res[1], 0, 3)],
        damage: [int(m.res[2], 0, 100), int(m.res[3], 0, 100)]
      };
    }
    if (m.cam !== 0) {
      arr(m.cam, 3, true);
      camera = { x: num(m.cam[0], -COORD, COORD), y: num(m.cam[1], -COORD, COORD), zoom: num(m.cam[2], 1, 4) };
    }
    const z = int(m.z, 0, 2), phase = PHASES[int(m.ph, 1, PHASES.length - 1)];
    if (['result', 'over'].includes(phase) && !result) throw new Bad('no result');
    const snap = readSnap(m.sn);
    return {
      h: num(m.h, 0, 1e9), ep: int(m.ep, 0, 1e9), fx: int(m.f, 0, 1e9), speed: num(m.sp, 0, 1), roar: num(m.ro, 0, 1),
      phase, time: num(m.t, 0, 1e9), phaseT: num(m.pt, 0, 1e6), timeLeft: num(m.tl, 0, 1e4), round: int(m.r, 1, 9999), score,
      paused: z > 0, by: Math.max(0, z - 1), hold: num(m.ho, 0, 1), ready: bits(m.go), camera, fired: bits(m.fd), result, snap,
      players: arr(m.pl, 2, true).map((p, i) => readPlayer(p, i, score[i]))
    };
  });

  /** Events: { h, q: [{ target, rate, list }], ui: [names] }. target -1 = arena, 0 / 1 = that player's test yard. */
  const readEvents = guard((m) => ({
    h: num(m.h, 0, 1e9),
    ui: arr(m.u, 60).filter((s) => SOUNDS.includes(s)),
    q: arr(m.q, 60).map((g) => {
      arr(g, 3, true);
      return {
        target: int(g[0], -1, 1), rate: num(g[1], 0, 1),
        list: arr(g[2], 200).filter((e) => e && EVENTS.includes(e.type)).map((e) => {
          const o = { type: e.type, t: num(e.t, 0, 1e6), x: num(e.x, -COORD, COORD), y: num(e.y, -COORD, COORD) };
          for (const f of ['strength', 'amount', 'damage', 'dx', 'dy']) if (e[f] !== undefined) o[f] = num(e[f], -1e4, 1e4);
          if (e.owner !== undefined) o.owner = int(e.owner, -1, 1);
          return o;
        })
      };
    })
  }));

  /** A guest's key action: { a, down }. There is no player field, so a guest can only ever be player 2. */
  const readInput = guard((m) => {
    if (!ACTIONS.includes(m.a)) throw new Bad('action');
    return { a: m.a, down: !!int(m.d, 0, 1) };
  });

  function parse(str) {
    if (typeof str !== 'string' || str.length > N.MAX_MESSAGE) return null;
    try {
      const m = JSON.parse(str);
      return m && typeof m === 'object' && typeof m.k === 'string' ? m : null;
    } catch (err) { return null; }
  }

  function makeCode() {
    const L = N.CODE_LETTERS, out = [];
    while (out.length < N.CODE_LENGTH) {
      const b = crypto.getRandomValues(new Uint8Array(1))[0];
      if (b < L.length * 10) out.push(L[b % L.length]); // no bias toward early letters
    }
    return out.join('');
  }
  const cleanCode = (s) => String(s).toUpperCase().split('').filter((c) => N.CODE_LETTERS.includes(c)).join('').slice(0, N.CODE_LENGTH);

  // ---------------------------------------------------------------- session: handshake, pings, goodbyes

  const OLD_VERSION = 'You two have different versions of the game. Reload or update both.';

  /** Wraps an open link { send(str, lossy), close(), onmessage, onclose }.
   *  cb = { admit() -> bool, start(session), message(m), end(text) } */
  function session(link, role, cb) {
    let live = false, over = false, heard = now(), checked = now(), rivalHidden = false, budget = 0, budgetAt = 0, chars = 0;
    const born = now(), most = role === 'host' ? N.MAX_INPUTS : N.MAX_PICTURES;
    const send = (m, lossy) => { if (!over) link.send(JSON.stringify(m), !!lossy); };

    function finish(text, linger) {
      if (over) return;
      over = true;
      clearInterval(timer);
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', bye);
      if (linger) setTimeout(() => link.close(), 300); else link.close(); // let the goodbye get out first
      if (text !== null) cb.end(text);
    }
    function go() { live = true; cb.start(self); }
    function refuse(why) { send({ k: 'no', why }); finish(OLD_VERSION, true); }

    link.onmessage = (str) => {
      if (over) return;
      const t = now();
      if (t - budgetAt > 1) { budget = chars = 0; budgetAt = t; } // a rival that floods us is cut off
      chars += (str && (str.length || str.byteLength)) || 0;
      if (++budget > most || chars > N.MAX_RATE) return finish('Your rival sent too much data.');
      const m = parse(str);
      if (!m) return undefined;
      heard = t;
      if (m.k === 'bye') return finish('Your rival left the match.');
      if (m.k === 'p') { if (m.z !== undefined) rivalHidden = m.z === 1; return undefined; }
      if (live) return cb.message(m);
      if (role === 'host') {
        if (m.k !== 'hi') return undefined;
        if (m.v !== N.VERSION) return refuse('version');
        if (cb.admit && !cb.admit()) return refuse('full');
        send({ k: 'ok' });
        return go();
      }
      if (m.k === 'ok') return go();
      if (m.k === 'no') {
        return finish(m.why === 'full' ? 'That game already has two players.' : OLD_VERSION);
      }
      return undefined;
    };
    link.onclose = () => finish(live ? 'The connection to your rival was lost.' : 'The connection closed before the game started.');

    const hidden = () => typeof document !== 'undefined' && document.hidden;
    const ping = () => send({ k: 'p', z: hidden() ? 1 : 0 });
    const timer = setInterval(() => {
      const t = now();
      // If this computer slept or froze, give the rival a fresh chance to be heard.
      if (t - checked > 3) heard = Math.max(heard, t - N.AWAY_AFTER);
      checked = t;
      if (t - heard > N.LOST_AFTER) return finish(live ? 'The connection to your rival was lost.' : 'No answer from the other player.');
      // Someone who connects but never says hello must not keep the place taken.
      if (!live && t - born > N.LOST_AFTER) return finish('No answer from the other player.');
      ping();
      // A second sign of life that never waits for a lost packet, so one hiccup doesn't freeze the match.
      return send({ k: 'p' }, true);
    }, N.PING_EVERY * 1000);
    if (timer.unref) timer.unref();
    const bye = () => { send({ k: 'bye' }); };
    if (typeof window !== 'undefined') window.addEventListener('pagehide', bye);

    const self = {
      role, send, ping,
      get away() { return live && (rivalHidden || now() - heard > N.AWAY_AFTER); },
      leave() { send({ k: 'bye' }); finish(null, true); }
    };
    if (role === 'guest') send({ k: 'hi', v: N.VERSION });
    return self;
  }

  // ---------------------------------------------------------------- getting connected

  /** Same network, through lan-server.js. The server says who hosts: whoever arrives first. */
  function openLan(cb) {
    let ses = null, done = false, role = 'host';
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + N.LAN_SOCKET;
    const ws = new WebSocket(url);
    const link = {
      send(str, lossy) { if (ws.readyState === 1 && !(lossy && ws.bufferedAmount > N.MAX_BACKLOG)) ws.send(str); },
      close() { ws.close(); }, onmessage: null, onclose: null
    };
    const fail = (text) => { if (!done) { done = true; ws.close(); cb.end(text); } };
    ws.onmessage = (e) => {
      if (done) return;
      const s = e.data;
      if (typeof s !== 'string') return;
      if (s[0] !== '!') { if (link.onmessage) link.onmessage(s); return; }
      if (s === '!host') cb.status('waiting', '');
      else if (s === '!guest') role = 'guest';
      else if (s === '!open') {
        ses = session(link, role, { start: cb.start, message: cb.message, end: (t) => fail(t) });
        cb.status('joining', '');
      } else if (s === '!gone' && link.onclose) link.onclose();
      else if (s === '!busy') fail('The LAN server is full.');
    };
    ws.onclose = () => { if (ses && link.onclose) link.onclose(); fail('Lost the LAN server. Is it still running?'); };
    return { leave() { done = true; if (ses) ses.leave(); else ws.close(); } };
  }

  let peerLoading = null;
  function loadPeer() {
    if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
    peerLoading = peerLoading || new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = 'vendor/peerjs.min.js';
      s.onload = () => (globalThis.Peer ? ok(globalThis.Peer) : bad(new Error('peerjs')));
      s.onerror = () => { peerLoading = null; bad(new Error('peerjs')); };
      document.head.appendChild(s);
    });
    return peerLoading;
  }

  /** "host:port/path" from the page address, for running your own matchmaking server. */
  function brokerOptions(text) {
    const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?(\/[\w/-]*)?$/i.exec(text || '');
    if (!m) return {};
    const port = Number(m[2] || 443);
    return { host: m[1], port, path: m[3] || '/', secure: port === 443 || location.protocol === 'https:' };
  }

  /** Link over a PeerJS connection. Pictures get their own channel that drops late packets instead of queueing them. */
  function peerLink(conn) {
    let fast = null;
    const link = {
      send(str, lossy) {
        const main = conn.dataChannel;
        try {
          if (!lossy) conn.send(str);
          else if (fast && fast.readyState === 'open') { if (fast.bufferedAmount < N.MAX_BACKLOG) fast.send(str); }
          else if (main && main.bufferedAmount < N.MAX_BACKLOG) conn.send(str);
        } catch (err) { /* closing; the close event follows */ }
      },
      close() { conn.close(); }, onmessage: null, onclose: null
    };
    const take = (d) => { if (link.onmessage) link.onmessage(d); };
    conn.on('data', take);
    conn.on('close', () => { if (link.onclose) link.onclose(); });
    conn.on('error', () => { if (link.onclose) link.onclose(); });
    try {
      fast = conn.peerConnection.createDataChannel('pictures', { negotiated: true, id: 200, ordered: false, maxRetransmits: 0 });
      fast.onmessage = (e) => take(e.data);
    } catch (err) { fast = null; }
    return link;
  }

  const BROKER_DOWN = 'Could not reach the matchmaking server. Check your internet, or play on one keyboard or LAN.';

  /** Over the internet. A public PeerJS server introduces the two browsers; the game itself goes directly between them. */
  function openPeer(mode, code, broker, cb) {
    let peer = null, done = false, current = null, tries = 0, drops = 0, opened = false, timer = null;
    const pending = new Set();
    const stop = () => { done = true; clearTimeout(timer); };
    const destroy = () => setTimeout(() => { if (peer) peer.destroy(); }, 400);
    const fail = (text) => { if (!done) { stop(); destroy(); cb.end(text); } };

    function hostConn(conn) {
      // The caller picks the encoding. Anything but plain text would be unpacked before our size checks.
      if (done || pending.size >= 4 || conn.serialization !== 'raw') { conn.close(); return; }
      pending.add(conn);
      const giveUp = setTimeout(() => { pending.delete(conn); conn.close(); }, N.CONNECT_TIMEOUT * 1000);
      conn.on('close', () => { clearTimeout(giveUp); pending.delete(conn); });
      conn.on('open', () => {
        clearTimeout(giveUp);
        if (done) { conn.close(); return; }
        const s = session(peerLink(conn), 'host', {
          admit: () => !current && !done,
          start: (self) => { current = self; pending.delete(conn); cb.start(self); },
          message: cb.message,
          end: (text) => { pending.delete(conn); if (current === s) fail(text); }
        });
      });
    }

    function listen(Peer) {
      if (done) return;
      const id = mode === 'host' ? N.PEER_PREFIX + (code = makeCode()) : undefined;
      const me = peer = new Peer(id, Object.assign({ debug: 0 }, brokerOptions(broker)));
      peer.on('open', () => {
        if (done || current) return;
        clearTimeout(timer);
        opened = true; drops = 0;
        if (mode === 'host') { cb.status('waiting', code); return; }
        timer = setTimeout(() => fail('Found the game but could not connect. Some networks block direct connections; try another network.'), N.CONNECT_TIMEOUT * 1000);
        const conn = peer.connect(N.PEER_PREFIX + code, { reliable: true, serialization: 'raw' });
        conn.on('open', () => {
          if (done) return;
          clearTimeout(timer);
          current = session(peerLink(conn), 'guest', { start: cb.start, message: cb.message, end: fail });
        });
      });
      peer.on('connection', (conn) => (mode === 'host' ? hostConn(conn) : conn.close()));
      peer.on('disconnected', () => { // the introducer dropped us; an ongoing match doesn't need it
        if (!done && mode === 'host' && !current) setTimeout(() => { if (!done && !me.destroyed && me.disconnected) me.reconnect(); }, 1500);
      });
      peer.on('error', (err) => {
        if (done || current) return;
        const type = err && err.type;
        // A host already showing its code gets some tries to reconnect (see 'disconnected') before giving up.
        if (mode === 'host' && opened && ['network', 'socket-error', 'socket-closed'].includes(type) && ++drops <= 8) return;
        if (type === 'unavailable-id' && ++tries < 5) { me.destroy(); listen(Peer); }
        else if (type === 'peer-unavailable') fail('No game found with the code ' + code + '.');
        else if (type === 'browser-incompatible') fail('This browser cannot play online. Try Chrome, Edge, Firefox or Safari.');
        else if (type === 'webrtc') { if (mode !== 'host') fail('The connection failed. Please try again.'); }
        else fail(BROKER_DOWN);
      });
    }

    timer = setTimeout(() => fail(BROKER_DOWN), N.CONNECT_TIMEOUT * 1000);
    loadPeer().then(listen).catch(() => fail('Could not load the online part of the game.'));
    return { leave() { stop(); if (current) current.leave(); destroy(); } };
  }

  /** Is this page being served by lan-server.js? */
  /** What serves this page: { address } if it can do LAN play, else null. */
  function probeLan() {
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return Promise.resolve(null);
    return fetch(N.LAN_PROBE, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j || j.game !== 'physics-playground') return null;
      const list = Array.isArray(j.addresses) ? j.addresses.filter((a) => /^[\d.]{7,15}:\d{1,5}$/.test(a)) : [];
      const home = list.find((a) => a.startsWith('192.168.')) || list[0]; // skip virtual adapters where we can
      return { address: list.includes(location.host) ? location.host : home || '' };
    }).catch(() => null);
  }

  PP.Net = {
    N, now, packFrame, packEvent, readFrame, readEvents, readInput, parse, makeCode, cleanCode, brokerOptions, session, openLan, openPeer, probeLan
  };
})(globalThis.PP = globalThis.PP || {});
