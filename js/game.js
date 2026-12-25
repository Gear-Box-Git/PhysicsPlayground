/* Input, match phases, clash recording and replay, and the main loop.
 * Everything advances in fixed 1/60 s ticks, so tests can drive it without a screen. */
(function (PP) {
  'use strict';
  const R = PP.RULES, PH = PP.PHYS, GR = PP.GRID, V = PP.VIEW, BP = PP.Blueprint;

  const TICK = 1 / 60;
  const MAX_TICKS = 4;          // per drawn frame; slower machines get slow motion, not a pile-up
  const REPEAT_DELAY = 0.24, REPEAT_EVERY = 0.075; // held cursor keys
  const HOLD_TIME = 0.8;        // hold Space this long to finish building
  const HIT_WINDOW = 0.07;      // seconds either side of the winning hit at slowest speed
  const MSG_TIME = 1.6;
  const LIVE = ['build', 'rework', 'ready', 'clash', 'aftermath', 'replay', 'result']; // can be paused

  // Drawing, sound and online play are optional, so the rules also run in Node.
  const audio = {
    events: (list, rate) => PP.Audio && PP.Audio.events(list, rate),
    ui: (name) => { if (outbox) outbox.ui.push(name); if (PP.Audio) PP.Audio.ui(name); },
    thrust: (v) => PP.Audio && PP.Audio.thrust(v)
  };
  const NO_FX = { events() {}, update() {}, draw() {}, clear() {}, shake: { x: 0, y: 0, a: 0 } };
  const newFX = () => (PP.createFX ? PP.createFX() : NO_FX);

  const G = {
    phase: 'title', time: 0, phaseT: 0, timeLeft: 0, round: 1, score: [0, 0],
    players: [], sim: null, snap: null, fx: newFX(), result: null, paused: false, hold: 0,
    lobby: null,  // the online menu over the title: { mode, state, code, text }
    net: null     // in an online match: { role, me, rival, away, by, ready: [bool, bool] }
  };

  let recording = [];      // [{ snap, events }] one per tick of the clash
  let replay = null;       // { t, end, hit, owner, i }
  let camera = null;       // { x, y, zoom } during the replay
  let freeze = 0;          // ticks of hit-stop left
  let lastBeep = null;     // last countdown number that beeped
  let go = [false, false]; // Space held (building) or pressed (replay, result); one keyboard sets both
  let session = null;      // online: the connection to the rival, see net.js
  let outbox = null;       // host: { q, ui } events and sounds since the last send
  let epoch = 0;           // counts phase and sim changes, so a guest never blends across one
  let testId = 0;          // the same for each test drive
  let fxId = 0;            // counts fresh effects, so a guest clears its own at the same time
  let speed = 1, roar = 0; // how fast the world is moving, and how loud the rockets are
  const held = new Map();  // code -> { player, dir, next } (next = time until repeat)

  // ---------------------------------------------------------------- players

  const newPlayer = (owner) => ({
    owner, cursor: { c: 4, r: 2 }, part: 0, rot: 0,
    blueprint: BP.starter(), baseline: BP.starter(), test: null, msg: null, wins: 0
  });

  const facingOf = (owner) => (owner === 0 ? 1 : -1);

  function say(p, text) { p.msg = { text, t: MSG_TIME }; }

  function moveCursor(p, dir) {
    if (p.test) return;
    let dc = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
    const dr = dir === 'up' ? 1 : dir === 'down' ? -1 : 0;
    dc *= facingOf(p.owner); // player 2's grid is drawn mirrored
    const c = p.cursor.c + dc, r = p.cursor.r + dr;
    if (!BP.inGrid(c, r)) return;
    p.cursor = { c, r };
    audio.ui('move');
  }

  function edit(p, action) {
    const type = PP.PARTS[p.part];
    const limit = G.phase === 'rework' ? { baseline: p.baseline, max: R.MAX_SWAPS } : null;
    const res = BP.edit(p.blueprint, action, p.cursor.c, p.cursor.r, type, p.rot, limit);
    if (!res.ok) { say(p, res.why); audio.ui('deny'); return; }
    p.blueprint = res.bp;
    p.msg = null;
    audio.ui(res.did === 'removed' ? 'remove' : res.did === 'rotated' ? 'rotate' : 'place');
  }

  function rotate(p) {
    const type = PP.PARTS[p.part];
    const here = BP.at(p.blueprint, p.cursor.c, p.cursor.r);
    if (here) {
      edit(p, 'rotate');
      // The next part of this kind goes down at the same angle.
      if (here.type === type) p.rot = BP.at(p.blueprint, p.cursor.c, p.cursor.r).rot;
      return;
    }
    const n = PP.PART_INFO[type].rots;
    if (n < 2) { say(p, 'Wheels are round!'); audio.ui('deny'); return; }
    p.rot = (p.rot + 1) % n;
    audio.ui('rotate');
  }

  function startTest(p) {
    const facing = facingOf(p.owner);
    const sim = PP.createSim({
      machines: [{ owner: p.owner, blueprint: BP.clone(p.blueprint), x: -facing * (PH.YARD_HALF_W - GR.COLS / 2 - 0.2), facing }],
      halfW: PH.YARD_HALF_W, dummy: true
    });
    sim.drive = true;
    sim.armed = true;
    p.test = { sim, snap: sim.snapshot(), fx: newFX(), fired: false, ep: ++testId };
    audio.ui('test');
  }

  function stopTest(p) {
    if (!p.test) return;
    p.test = null;
    audio.ui('reset');
  }

  function buildKey(p, action) {
    if (action === 'fire') {
      if (!p.test) startTest(p);
      else if (!p.test.fired) { p.test.fired = true; p.test.sim.fire(p.owner); }
      else stopTest(p);
    } else if (p.test) {
      if (action === 'place') stopTest(p);
    } else if (action === 'place') edit(p, 'place');
    else if (action === 'rotate') rotate(p);
    else if (action === 'part') {
      p.part = (p.part + 1) % PP.PARTS.length;
      p.rot %= PP.PART_INFO[PP.PARTS[p.part]].rots;
      audio.ui('pick');
    }
  }

  // ---------------------------------------------------------------- phases

  function enter(phase, timeLeft) {
    G.phase = phase;
    G.phaseT = 0;
    G.timeLeft = timeLeft || 0;
    G.hold = 0;
    go = [false, false];
    lastBeep = null;
    epoch++;
  }

  function newClashSim() {
    const machines = G.players.map((p) => ({
      owner: p.owner, blueprint: BP.clone(p.blueprint), x: -facingOf(p.owner) * PH.SPAWN_X, facing: facingOf(p.owner)
    }));
    if (Math.random() < 0.5) machines.reverse(); // the solver slightly favours one; keep it a coin toss
    G.sim = PP.createSim({
      machines,
      halfW: PH.ARENA_HALF_W, dummy: false
    });
    G.sim.drive = false;
    G.sim.armed = false;
    G.snap = G.sim.snapshot();
    freshFX();
    recording = [];
    replay = null;
    camera = null;
    freeze = 0;
  }

  function toTitle() {
    G.players = [newPlayer(0), newPlayer(1)];
    G.score = [0, 0];
    G.round = 1;
    G.result = null;
    G.paused = false;
    G.sim = G.snap = null;
    enter('title');
  }

  function freshFX() {
    G.fx = newFX();
    fxId++;
  }

  /** New match. A rematch keeps both machines so rivals can keep tinkering. */
  function start(keepMachines) {
    const old = G.players;
    G.players = [newPlayer(0), newPlayer(1)];
    if (keepMachines === true) G.players.forEach((p, i) => { p.blueprint = BP.clone(old[i].blueprint); });
    G.score = [0, 0];
    G.round = 1;
    G.result = null;
    G.paused = false;
    toBuilding('build', R.BUILD_TIME);
    audio.ui('start');
  }

  function toBuilding(phase, time) {
    for (const p of G.players) {
      p.baseline = BP.clone(p.blueprint);
      p.test = null;
      p.msg = null;
    }
    enter(phase, time);
  }

  function toReady() {
    for (const p of G.players) p.test = null;
    G.result = null;
    newClashSim();
    enter('ready', R.CLASH_TIME);
  }

  function toClash() {
    G.sim.drive = true;
    G.sim.armed = true;
    G.sim.drainEvents();
    recording = [{ snap: G.sim.snapshot(), events: [] }];
    enter('clash', R.CLASH_TIME);
    audio.ui('go');
  }

  /** The round is over: work out who won, then let the crash play on for a moment. */
  function decide() {
    const e = G.sim.eggs;
    const damage = [0, 1].map((o) => (e[o].cracked ? 100 : Math.min(99, Math.round(e[o].damage))));
    let winner = -1, reason;
    if (e[0].cracked && e[1].cracked) reason = 'double';
    else if (e[0].cracked || e[1].cracked) { reason = 'crack'; winner = e[0].cracked ? 1 : 0; }
    else if (damage[0] === damage[1]) reason = 'draw';
    else { reason = 'damage'; winner = damage[0] < damage[1] ? 0 : 1; }
    G.result = { winner, reason, damage };
    G.sim.armed = false; // nothing after this can change the result
    if (reason === 'draw' || reason === 'damage') G.sim.drive = false;
    const left = G.timeLeft;
    enter('aftermath', left);
  }

  function toReplay() {
    const { winner, reason } = G.result;
    const loser = 1 - winner;
    let hit = null;
    if (winner >= 0) {
      const egg = G.sim.eggs[loser];
      hit = reason === 'crack' ? egg.crackTime : egg.bestHit && egg.bestHit.t;
    }
    if (hit === null || hit === undefined || recording.length < 2) return toResult();
    const first = recording[0].snap.t, last = recording[recording.length - 1].snap.t;
    const t = Math.max(first, hit - R.REPLAY_LEAD);
    let i = 0;
    while (i + 1 < recording.length && recording[i + 1].snap.t <= t) i++;
    replay = { t, i, end: Math.min(last, hit + R.REPLAY_TAIL), hit, owner: loser };
    camera = { x: 0, y: homeY(), zoom: 1 };
    freshFX();
    G.snap = blend(recording[i].snap, recording[Math.min(i + 1, recording.length - 1)].snap, t);
    enter('replay');
  }

  function toResult() {
    replay = null;
    camera = null;
    G.snap = G.sim.snapshot();
    G.sim.drive = false;
    freshFX();
    const w = G.result.winner;
    if (w >= 0) {
      G.score[w]++;
      G.players[w].wins = G.score[w];
    }
    enter('result', R.RESULT_TIME);
    audio.ui(w >= 0 ? 'win' : 'draw');
  }

  function afterResult() {
    if (G.result.winner < 0) return toReady();
    if (Math.max(G.score[0], G.score[1]) >= R.WINS_NEEDED) {
      enter('over');
      audio.ui('match');
      return undefined;
    }
    G.round++;
    return toBuilding('rework', R.REWORK_TIME);
  }

  // ---------------------------------------------------------------- replay maths

  const lerp = (a, b, k) => a + (b - a) * k;
  function lerpAngle(a, b, k) {
    const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
    return a + d * k;
  }

  function blendThing(a, b, k) {
    const o = Object.assign({}, a);
    for (const f of ['x', 'y', 'ax', 'ay', 'ext', 'thrust', 'fear', 'damage']) {
      if (typeof a[f] === 'number' && typeof b[f] === 'number') o[f] = lerp(a[f], b[f], k);
    }
    o.a = lerpAngle(a.a, b.a, k);
    return o;
  }

  function blend(a, b, t) {
    return mixSnaps(a, b, b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0);
  }

  /** In-between snapshot, k = 0..1 of the way, matching parts by id and eggs by owner. */
  function mixSnaps(a, b, k) {
    const ents = new Map(b.ents.map((e) => [e.id, e]));
    const eggs = new Map(b.eggs.map((e) => [e.owner, e]));
    const mix = (map, key) => (e) => (map.has(e[key]) ? blendThing(e, map.get(e[key]), k) : e);
    return Object.assign({}, a, { t: lerp(a.t, b.t, k), ents: a.ents.map(mix(ents, 'id')), eggs: a.eggs.map(mix(eggs, 'owner')) });
  }

  function replaySpeed(t) {
    const away = Math.abs(t - replay.hit) - HIT_WINDOW;
    const k = Math.max(0, Math.min(1, away / 0.2));
    return lerp(R.REPLAY_HIT_SPEED, R.REPLAY_SPEED, k);
  }

  const homeY = () => (V.GROUND_Y - V.H / 2) / V.PPU; // world height at screen centre

  function tickReplay() {
    speed = replaySpeed(replay.t);
    replay.t += TICK * speed;
    const last = recording.length - 1;
    let events = [];
    while (replay.i < last && recording[replay.i + 1].snap.t <= replay.t) {
      replay.i++;
      events = events.concat(recording[replay.i].events);
    }
    G.snap = blend(recording[replay.i].snap, recording[Math.min(replay.i + 1, last)].snap, replay.t);
    G.fx.events(events);
    G.fx.update(TICK * speed, G.snap);
    emit(-1, events, speed);

    const egg = G.snap.eggs.find((e) => e.owner === replay.owner);
    const near = Math.max(0, 1 - Math.abs(replay.t - replay.hit) / R.REPLAY_LEAD);
    const ease = 0.06;
    camera.zoom = lerp(camera.zoom, 1.35 + 0.75 * near, ease);
    if (egg) {
      camera.x = lerp(camera.x, egg.x, ease);
      camera.y = lerp(camera.y, egg.y, ease);
    }
    if (replay.t >= replay.end) toResult();
  }

  const ARENA_VIEW = { ox: V.W / 2, oy: V.GROUND_Y, ppu: V.PPU, clip: { x: 0, y: 0, w: V.W, h: V.H } };

  /** Replay camera as { x, y, zoom } in canvas pixels, kept inside the normal picture. */
  function lens() {
    if (!camera || camera.zoom <= 1) return null;
    const { zoom } = camera, room = (1 - 1 / zoom) / 2;
    const clamp = (v, mid, r) => Math.max(mid - r, Math.min(mid + r, v));
    return {
      zoom,
      x: clamp(ARENA_VIEW.ox + camera.x * V.PPU, V.W / 2, V.W * room),
      y: clamp(ARENA_VIEW.oy - camera.y * V.PPU, V.H / 2, V.H * room)
    };
  }

  // ---------------------------------------------------------------- ticking

  /** Advance a sim one tick and hand its events to effects and sound. */
  function runSim(sim, fx, quiet, yard) {
    for (let i = 0; i < PH.STEPS_PER_FRAME; i++) sim.step();
    return publish(sim, fx, quiet, yard);
  }

  /** Sound for some events, here and at an online rival's. target -1 = arena, else whose test yard. rate 0 = silent. */
  function emit(target, events, rate) {
    if (!events.length) return;
    if (outbox) outbox.q.push([target, rate, events]);
    if (rate > 0) audio.events(events, rate);
  }

  function publish(sim, fx, quiet, yard) {
    const events = sim.drainEvents();
    const snap = sim.snapshot();
    fx.events(events);
    fx.update(TICK, snap);
    emit(yard === undefined ? -1 : yard, events, quiet ? 0 : 1);
    return { snap, events };
  }

  const loudestThrust = (snap) => (snap ? snap.ents.reduce((m, e) => Math.max(m, e.thrust || 0), 0) : 0);

  /** Beep once for each whole second (or slice) left. */
  function beep(left, from, slice) {
    const n = Math.ceil(left / (slice || 1) - 1e-6);
    if (n === lastBeep) return;
    lastBeep = n;
    if (n >= 1 && n <= from) audio.ui('tick');
  }

  function tickBuilding() {
    for (const [, k] of held) {
      if (!k.dir) continue;
      k.next -= TICK;
      if (k.next <= 0) { k.next += REPEAT_EVERY; moveCursor(G.players[k.player], k.dir); }
    }
    for (const p of G.players) {
      if (p.msg && (p.msg.t -= TICK) <= 0) p.msg = null;
      if (p.test) p.test.snap = runSim(p.test.sim, p.test.fx, false, p.owner).snap;
    }
    G.timeLeft = Math.max(0, G.timeLeft - TICK);
    beep(G.timeLeft, 5);
    G.hold = go[0] && go[1] ? Math.min(1, G.hold + TICK / HOLD_TIME) : 0;
    if (G.timeLeft <= 1e-6 || G.hold >= 1) toReady();
  }

  function tickClash() {
    let cracked = false;
    for (let i = 0; i < PH.STEPS_PER_FRAME; i++) {
      G.sim.step();
      // Checked every physics step: only eggs that crack in the same step count as a double.
      if (!cracked && (G.sim.eggs[0].cracked || G.sim.eggs[1].cracked)) { cracked = true; break; }
    }
    const frame = publish(G.sim, G.fx);
    recording.push(frame);
    G.snap = frame.snap;
    G.timeLeft = Math.max(0, G.timeLeft - TICK);
    if (cracked) { freeze = 7; decide(); return; }
    if (frame.events.some((e) => e.type === 'eggHit' && e.amount >= 20)) freeze = 3;
    if (G.timeLeft <= 1e-6) decide();
    else beep(G.timeLeft, 5);
  }

  function tick() {
    G.time += TICK;
    speed = 1;
    if (freeze > 0) { // hit-stop: the world holds its breath, sparks keep flying
      freeze--;
      speed = 0.25;
      G.fx.update(TICK * 0.25, G.snap);
      return;
    }
    G.phaseT += TICK;
    switch (G.phase) {
      case 'build':
      case 'rework': tickBuilding(); break;
      case 'ready':
        G.snap = runSim(G.sim, G.fx, true).snap;
        beep(R.READY_TIME - G.phaseT, 3, R.READY_TIME / 3);
        if (G.phaseT >= R.READY_TIME - 1e-6) toClash();
        break;
      case 'clash': tickClash(); break;
      case 'aftermath': {
        const frame = runSim(G.sim, G.fx);
        recording.push(frame);
        G.snap = frame.snap;
        if (G.phaseT >= R.AFTERMATH_TIME - 1e-6) toReplay();
        break;
      }
      case 'replay':
        if (go[0] && go[1]) toResult(); else tickReplay();
        break;
      case 'result':
        G.snap = runSim(G.sim, G.fx, true).snap;
        G.timeLeft = Math.max(0, R.RESULT_TIME - G.phaseT);
        if (G.timeLeft <= 1e-6 || (go[0] && go[1] && G.phaseT > 0.5)) afterResult();
        break;
      case 'over':
        G.snap = runSim(G.sim, G.fx, true).snap;
        break;
      default:
    }
    roar = 0;
    if (G.phase === 'clash' || G.phase === 'aftermath') roar = loudestThrust(G.snap);
    else if (G.phase === 'replay') roar = loudestThrust(G.snap) * 0.5;
    else if (G.phase === 'build' || G.phase === 'rework') {
      roar = Math.max(...G.players.map((p) => (p.test ? loudestThrust(p.test.snap) : 0))) * 0.7;
    }
    audio.thrust(roar);
  }

  let owed = 0;
  function advance(seconds) {
    if (G.net) {
      G.net.away = session.away;
      if (G.net.role === 'guest') { guestFrame(seconds); return; }
      G.net.ready = go.slice();
      sendFrame();
      if (G.net.away) { audio.thrust(0); return; } // wait for the rival instead of playing on without them
    }
    if (G.paused) return;
    owed += seconds;
    while (owed >= TICK - 1e-9 && !G.paused) { owed -= TICK; tick(); }
  }

  // ---------------------------------------------------------------- input

  const KEYMAP = new Map();
  PP.KEYS.forEach((keys, player) => {
    for (const action of Object.keys(keys)) KEYMAP.set(keys[action], { player, action });
  });
  const COMMON = new Set(['Space', 'Escape', 'KeyP', 'KeyM', 'KeyR', 'KeyO', 'KeyJ', 'KeyL']);
  const isGameKey = (code) => KEYMAP.has(code) || COMMON.has(code);

  function setPaused(on, by) {
    G.paused = on;
    if (G.net) G.net.by = by || 0;
    held.clear();
    go = [false, false];
    G.hold = 0;
    if (on) audio.thrust(0);
  }

  /** Online, the clock stands still while either player is away, so nobody may build or fire then. */
  const frozen = () => !!G.net && (session.away || (typeof document !== 'undefined' && document.hidden));

  const MOVES = ['up', 'down', 'left', 'right'];
  const building = () => G.phase === 'build' || G.phase === 'rework';

  /** A player's key went down. id names the physical key, for repeat and release. */
  function act(player, action, id) {
    if (G.paused || frozen()) return;
    const p = G.players[player], isMove = MOVES.includes(action);
    held.set(id, { player, dir: isMove ? action : null, next: REPEAT_DELAY });
    if (building()) {
      if (isMove) moveCursor(p, action);
      else buildKey(p, action);
    } else if (G.phase === 'clash' && action === 'fire') G.sim.fire(player);
  }

  /** Space: hold to finish building, tap to skip. Online it takes both players. */
  function goKey(players, down) {
    if (G.paused) return;
    for (const o of players) {
      if (building()) go[o] = down;
      else if (down && (G.phase === 'replay' || G.phase === 'result')) go[o] = true;
    }
    if (down && !G.net) {
      if (G.phase === 'replay') toResult();
      else if (G.phase === 'result' && G.phaseT > 0.5) afterResult();
      else if (G.phase === 'result') go = [false, false];
    }
  }

  const rematch = () => { if (G.phase === 'over' && G.phaseT > 0.5 && !G.paused) start(true); };

  function press(code) {
    if (held.has(code)) return;
    if (G.lobby) { lobbyKey(code); return; }
    if (code === 'KeyM') { if (PP.Audio) PP.Audio.toggleMute(); return; }
    if (G.net && G.net.away && code === 'Escape') { quit(); return; } // no one there to pause for
    if (G.net && G.net.role === 'guest') { guestKey(code); return; }
    if (code === 'KeyP') { if (G.paused || LIVE.includes(G.phase)) setPaused(!G.paused); return; }
    if (code === 'Escape') {
      // One tap only pauses, so a stray key can't throw a match away.
      if (!G.paused && LIVE.includes(G.phase)) setPaused(true);
      else if (G.phase !== 'title') quit();
      return;
    }
    if (G.paused) return;
    if (G.phase === 'title') {
      if (code === 'Space') { held.set(code, {}); start(); }
      else if (code === 'KeyO') openLobby('host');
      else if (code === 'KeyJ') openLobby('join');
      else if (code === 'KeyL') openLobby('lan');
      return;
    }
    if (code === 'Space') {
      held.set(code, {});
      goKey(G.net ? [0] : [0, 1], true);
      return;
    }
    if (code === 'KeyR' && G.phase === 'over') { held.set(code, {}); rematch(); return; }
    const key = KEYMAP.get(code);
    // Online, everyone has a whole keyboard, so both key sets control your own machine.
    if (key) act(G.net ? 0 : key.player, key.action, code);
  }

  function release(code) {
    if (G.net && G.net.role === 'guest') {
      const a = held.get(code);
      held.delete(code);
      if (a && a.action) sendInput(a.action, false);
      return;
    }
    held.delete(code);
    if (code === 'Space' && building()) goKey(G.net ? [0] : [0, 1], false);
  }

  /** Let go of everything held on this computer. */
  function releaseAll() {
    if (G.net && G.net.role === 'guest') sendInput('clear', true);
    for (const code of [...held.keys()]) if (!code.startsWith('net:')) held.delete(code);
    if (building()) goKey(G.net ? [0] : [0, 1], false);
  }

  function quit() {
    if (connecting) connecting.leave(); // says goodbye first
    else if (session) session.leave();
    endOnline();
    toTitle();
  }

  // ---------------------------------------------------------------- online: menu

  const LAN_HELP = 'Run "npm run lan" in the game folder on one computer, then open the address it prints on both.';
  let connecting = null;  // the attempt in progress, from net.js
  let broker = '';        // optional own matchmaking server, from the page address

  function openLobby(mode, code) {
    if (!PP.Net) return;
    G.lobby = { mode, state: 'connecting', code: code || '', text: '', copied: false };
    if (mode === 'join' && (!code || code.length < PP.Net.N.CODE_LENGTH)) { G.lobby.state = 'typing'; return; }
    if (mode === 'lan' && !G.lan) { G.lobby.state = 'help'; G.lobby.text = LAN_HELP; return; }
    connect();
  }

  function connect() {
    const L = G.lobby;
    let attempt = null;
    const mine = (fn) => (...args) => { if (attempt === null || attempt === connecting) fn(...args); };
    L.state = 'connecting';
    const cb = {
      status: mine((state, code) => { L.state = state; if (code) L.code = code; }),
      start: mine(startOnline),
      message: mine(onMessage),
      end: mine(endWith)
    };
    attempt = connecting = L.mode === 'lan' ? PP.Net.openLan(cb) : PP.Net.openPeer(L.mode, L.code, broker, cb);
  }

  function closeLobby() {
    if (G.net) quit(); // connected, but the first picture isn't here yet
    if (connecting) connecting.leave();
    connecting = null;
    G.lobby = null;
  }

  function lobbyKey(code) {
    const L = G.lobby, n = PP.Net.N.CODE_LENGTH;
    if (code === 'Escape') { closeLobby(); return; }
    if (L.state === 'typing') {
      if (code === 'Backspace') L.code = L.code.slice(0, -1);
      else if (code === 'Enter' && L.code.length === n) connect();
    } else if (L.state === 'error' || L.state === 'help') {
      if (code === 'Space' || code === 'Enter') closeLobby();
    } else if (L.state === 'waiting' && code === 'KeyC' && L.mode === 'host') copyInvite();
  }

  /** Letters typed or pasted while entering a code. A pasted invite link works too. */
  function typeText(s) {
    const L = G.lobby;
    if (!L || L.state !== 'typing') return;
    const link = /[?&]join=([a-z]+)/i.exec(s);
    L.code = PP.Net.cleanCode(link ? link[1] : L.code + s);
    audio.ui('move');
    if (L.code.length === PP.Net.N.CODE_LENGTH && s.length > 1) connect();
  }

  function copyInvite() {
    const L = G.lobby, web = /^https?:$/.test(location.protocol);
    const text = web ? location.origin + location.pathname + '?join=' + L.code + (broker ? '&broker=' + encodeURIComponent(broker) : '') : L.code;
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => { L.copied = web ? 'link' : 'code'; }, () => {});
  }

  // ---------------------------------------------------------------- online: match

  function startOnline(s) {
    session = s;
    const host = s.role === 'host';
    G.net = { role: s.role, me: host ? 0 : 1, rival: host ? 1 : 0, away: false, by: 0, ready: [false, false] };
    held.clear();
    outbox = host ? { q: [], ui: [] } : null;
    lastSent = -1;
    frames = [];
    batches = [];
    playhead = null;
    shown = null;
    askedPause = -9;
    if (host) { G.lobby = null; start(); sendFrame(); } // at once, in case this tab is hidden and not drawing
    // The guest's lobby closes when the first picture arrives.
  }

  function endOnline() {
    session = connecting = outbox = null;
    G.net = null;
    camera = null;
    held.clear();
    audio.thrust(0);
  }

  /** The connection failed or the rival left: back to the title with the reason. */
  function endWith(text) {
    endOnline();
    toTitle();
    G.lobby = { mode: 'over', state: 'error', code: '', text };
  }

  function onMessage(m) {
    if (!G.net) return;
    if (G.net.role === 'host') {
      const input = m.k === 'i' && PP.Net.readInput(m);
      if (input) remoteInput(input);
    } else if (m.k === 's') {
      const f = PP.Net.readFrame(m);
      if (f) receiveFrame(f);
    } else if (m.k === 'e') {
      const e = PP.Net.readEvents(m);
      if (e && batches.length < 300) batches.push(e);
    }
  }

  // ---- host side

  let lastSent = -1;

  /** The guest pressed or released something. Always applied to player 2, whatever was sent. */
  function remoteInput({ a, down }) {
    if (a === 'pause' || a === 'resume') {
      const on = a === 'pause';
      if (on !== G.paused && (!on || LIVE.includes(G.phase))) setPaused(on, 1);
    } else if (a === 'rematch') { if (down) rematch(); }
    else if (a === 'clear') {
      for (const id of [...held.keys()]) if (id.startsWith('net:')) held.delete(id);
      if (building()) goKey([1], false);
    } else if (a === 'go') goKey([1], down);
    else if (!down) held.delete('net:' + a);
    else if (!held.has('net:' + a)) act(1, a, 'net:' + a);
  }

  function sendFrame() {
    const t = PP.Net.now();
    if (outbox.q.length || outbox.ui.length) {
      session.send({ k: 'e', h: t, u: outbox.ui.slice(-60), q: outbox.q.slice(-60).map(([o, rate, list]) => [o, rate, list.slice(0, 200).map(PP.Net.packEvent)]) });
      outbox = { q: [], ui: [] };
    }
    if (t - lastSent < PP.Net.N.SEND_EVERY - 0.004) return;
    lastSent = t;
    session.send(PP.Net.packFrame(G, {
      h: t, ep: epoch, fx: fxId, speed: G.paused ? 0 : speed, roar: G.paused ? 0 : roar, camera, by: G.net.by, ready: go
    }), true);
  }

  // ---- guest side: draw what the host sends, a moment behind

  let frames = [];     // decoded pictures, oldest first
  let batches = [];    // decoded events waiting for their moment
  let playhead = null; // host time being drawn
  let askedPause = -9; // when the guest last pressed Escape to pause
  let shown = null;    // { ep, fx } of the picture on screen

  function receiveFrame(f) {
    const last = frames[frames.length - 1];
    if (last && f.h <= last.h) return; // late or repeated
    frames.push(f);
    if (frames.length > 60) frames.splice(0, frames.length - 60);
  }

  const sendInput = (a, down) => session.send({ k: 'i', a, d: down ? 1 : 0 });

  function guestKey(code) {
    if (code === 'KeyP') { if (G.paused || LIVE.includes(G.phase)) sendInput(G.paused ? 'resume' : 'pause', true); return; }
    if (code === 'Escape') {
      // The pause shows up a moment later. A second tap leaves even if it never does.
      const t = PP.Net.now();
      if (!G.paused && LIVE.includes(G.phase) && t - askedPause > 2) { askedPause = t; sendInput('pause', true); }
      else quit();
      return;
    }
    if (G.paused) return;
    const key = KEYMAP.get(code);
    const action = code === 'Space' ? 'go' : code === 'KeyR' && G.phase === 'over' ? 'rematch' : key && key.action;
    if (!action) return;
    held.set(code, { action });
    sendInput(action, true);
  }

  function guestFrame(dt) {
    if (!frames.length) return;
    const newest = frames[frames.length - 1], target = newest.h - PP.Net.N.DELAY;
    if (playhead === null || Math.abs(target - playhead) > 0.6) playhead = target;
    // Run at real speed, nudged gently toward the target so jitter doesn't show.
    else playhead = Math.min(newest.h, playhead + dt * (1 + Math.max(-0.5, Math.min(0.5, (target - playhead) * 2))));
    while (frames.length > 1 && frames[1].h <= playhead) frames.shift();
    const a = frames[0], b = frames[1];
    const k = b && b.ep === a.ep ? Math.max(0, Math.min(1, (playhead - a.h) / (b.h - a.h))) : 0;
    showFrame(a, b, k, newest);

    let room = 400; // events per drawn frame; a tick has a handful, so only a flood or a long stall gets near
    while (batches.length && batches[0].h <= playhead) {
      const e = batches.shift();
      for (const g of e.q) {
        const fx = g.target < 0 ? G.fx : G.players[g.target].test && G.players[g.target].test.fx;
        const list = g.list.slice(0, room);
        room -= list.length;
        if (fx) fx.events(list);
        if (g.rate > 0) audio.events(list, g.rate);
      }
      e.ui.forEach((name) => audio.ui(name));
    }
    const step = G.net.away ? 0 : dt * a.speed;
    G.fx.update(step, G.snap);
    for (const p of G.players) if (p.test) p.test.fx.update(step, p.test.snap);
    audio.thrust(G.net.away ? 0 : a.roar);
  }

  /** Copy a received picture into G, k of the way toward the next one. */
  function showFrame(a, b, k, newest) {
    const mix = (x, y) => (x && y && k > 0 ? mixSnaps(x, y, k) : x);
    G.lobby = null;
    if (!shown || shown.fx !== a.fx) G.fx = newFX();
    shown = { ep: a.ep, fx: a.fx };
    const tests = G.players.map((p) => p.test);
    const now = newest.ep === a.ep ? newest : a; // your own edits should show as soon as possible
    G.players = a.players.map((p, i) => {
      const n = now.players[i], q = b && b.players[i], old = tests[i];
      let test = p.test;
      if (test) {
        const next = q && q.test && q.test.ep === test.ep ? q.test : null;
        test = {
          ep: test.ep, fired: test.fired, sim: null, fx: old && old.ep === test.ep ? old.fx : newFX(),
          snap: next ? mix(test.snap, next.snap) : test.snap
        };
      }
      return { owner: i, wins: p.wins, cursor: n.cursor, part: n.part, rot: n.rot, blueprint: n.blueprint, baseline: n.baseline, msg: n.msg, test };
    });
    G.phase = a.phase;
    G.time = b && b.ep === a.ep ? lerp(a.time, b.time, k) : a.time;
    G.phaseT = b && b.ep === a.ep ? lerp(a.phaseT, b.phaseT, k) : a.phaseT;
    G.timeLeft = a.timeLeft;
    G.round = a.round;
    G.score = a.score;
    G.paused = now.paused;
    if (G.paused) askedPause = -9;
    G.hold = now.hold;
    G.result = a.result;
    G.snap = b && b.ep === a.ep ? mix(a.snap, b.snap) : a.snap;
    G.sim = { fired: a.fired };
    G.net.by = now.by;
    G.net.ready = now.ready;
    camera = a.camera && b && b.camera && b.ep === a.ep ? {
      x: lerp(a.camera.x, b.camera.x, k), y: lerp(a.camera.y, b.camera.y, k), zoom: lerp(a.camera.zoom, b.camera.zoom, k)
    } : a.camera;
  }

  // ---------------------------------------------------------------- drawing

  let layer = null; // the backdrop at normal size, so zoom and shake never repaint it

  /** World, particles and shake inside a clipped view. zoom = lens() or null. */
  function drawWorld(ctx, view, halfW, snap, fx, zoom) {
    const c = view.clip, s = fx.shake || NO_FX.shake;
    ctx.save();
    ctx.beginPath();
    ctx.rect(c.x, c.y, c.w, c.h);
    ctx.clip();
    const shaking = s.x || s.y || s.a;
    if (!shaking && !zoom) PP.Art.arena(ctx, view, halfW, G.time);
    else {
      const m = ctx.getTransform();
      layer = layer || document.createElement('canvas');
      if (layer.width !== ctx.canvas.width || layer.height !== ctx.canvas.height) {
        layer.width = ctx.canvas.width;
        layer.height = ctx.canvas.height;
      }
      const back = layer.getContext('2d');
      back.setTransform(m);
      PP.Art.arena(back, view, halfW, G.time);
      const mx = c.x + c.w / 2, my = c.y + c.h / 2;
      if (shaking) {
        // Grow the picture just enough that shaking never shows its edges.
        const grow = 1 + 2 * (Math.max(Math.abs(s.x) / c.w, Math.abs(s.y) / c.h) + Math.abs(s.a));
        ctx.translate(mx + s.x, my + s.y);
        ctx.rotate(s.a);
        ctx.scale(grow, grow);
        ctx.translate(-mx, -my);
      }
      if (zoom) {
        ctx.translate(mx, my);
        ctx.scale(zoom.zoom, zoom.zoom);
        ctx.translate(-zoom.x, -zoom.y);
      }
      ctx.drawImage(layer, c.x * m.a, c.y * m.d, c.w * m.a, c.h * m.d, c.x, c.y, c.w, c.h);
    }
    if (snap) PP.Art.world(ctx, view, snap, G.time);
    fx.draw(ctx, view);
    ctx.restore();
  }

  function draw(ctx) {
    const UI = PP.UI;
    if (G.phase === 'title') {
      UI.title(ctx, G);
      if (G.lobby) UI.lobby(ctx, G);
      return;
    }
    if (building()) {
      for (const p of G.players) {
        if (p.test) drawWorld(ctx, UI.yardView(p.owner), PH.YARD_HALF_W, p.test.snap, p.test.fx, null);
      }
      UI.build(ctx, G);
    } else {
      drawWorld(ctx, ARENA_VIEW, PH.ARENA_HALF_W, G.snap, G.fx, lens());
      if (G.phase === 'replay') UI.replay(ctx, G);
      else if (G.phase === 'over') UI.over(ctx, G);
      else {
        UI.hud(ctx, G);
        if (G.phase === 'ready') UI.ready(ctx, G);
        if (G.phase === 'result') UI.result(ctx, G);
      }
    }
    if (G.paused) UI.pause(ctx, G);
    else if (G.net && G.net.away) UI.away(ctx, G);
  }

  function boot(canvas) {
    const ctx = canvas.getContext('2d');
    let scale = 1;
    function resize() {
      const w = window.innerWidth, h = window.innerHeight;
      const fit = Math.min(w / V.W, h / V.H);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.width = Math.round(V.W * fit) + 'px';
      canvas.style.height = Math.round(V.H * fit) + 'px';
      canvas.width = Math.max(1, Math.round(V.W * fit * dpr));
      canvas.height = Math.max(1, Math.round(V.H * fit * dpr));
      scale = canvas.width / V.W;
    }

    window.addEventListener('resize', resize);
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (!G.lobby && !isGameKey(e.code))) return;
      if (G.lobby && /^(F\d+|Tab)$/.test(e.key)) return;
      e.preventDefault();
      if (PP.Audio) PP.Audio.unlock();
      if (G.lobby && G.lobby.state === 'typing' && /^[a-z]$/i.test(e.key)) typeText(e.key);
      else if (!e.repeat || (G.lobby && e.code === 'Backspace')) press(e.code);
    });
    window.addEventListener('paste', (e) => { if (e.clipboardData) typeText(e.clipboardData.getData('text')); });
    window.addEventListener('keyup', (e) => release(e.code));
    window.addEventListener('pointerdown', () => { canvas.focus(); if (PP.Audio) PP.Audio.unlock(); });
    const away = () => {
      releaseAll();
      // Online the match plays on; a hidden tab tells the rival, whose screen then waits for us.
      if (!G.net && !G.paused && LIVE.includes(G.phase)) setPaused(true);
    };
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) away();
      if (session) session.ping();
    });

    let before = null;
    function frame(now) {
      requestAnimationFrame(frame);
      const dt = before === null ? 0 : Math.max(0, (now - before) / 1000);
      before = now;
      if (PP.game.auto) advance(Math.min(dt, MAX_TICKS * TICK));
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      draw(ctx);
    }
    resize();
    canvas.focus();
    requestAnimationFrame(frame);

    if (PP.Net) {
      const q = new URLSearchParams(location.search);
      broker = q.get('broker') || '';
      const code = PP.Net.cleanCode(q.get('join') || '');
      if (code) openLobby('join', code);
      PP.Net.probeLan().then((yes) => { G.lan = yes; });
    }
  }

  // auto = false stops the real-time clock, so browser tests can step with advance().
  PP.game = { G, start, advance, press, release, draw, typeText, startOnline, onMessage, endWith, auto: true };

  toTitle();
  if (typeof document !== 'undefined') {
    const canvas = document.getElementById('game');
    if (canvas) boot(canvas);
  }
})(globalThis.PP = globalThis.PP || {});
