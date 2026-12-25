'use strict';
/* Match rules, driven through the real game with a scripted physics stand-in. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/constants.js');
require('../js/blueprint.js');
const PP = globalThis.PP;
const R = PP.RULES;
require('../js/fx.js');
const { createFX } = PP;
delete PP.createFX; // the match tests run without effects

let sims = [];
let script = null; // (sim) => void, runs each armed clash step

PP.createSim = (opts) => {
  const egg = () => ({ damage: 0, cracked: false, crackTime: null, bestHit: null });
  let events = [];
  const sim = {
    opts, time: 0, drive: false, armed: false, eggs: [egg(), egg()], fired: [false, false], steps: 0, armedFor: 0,
    step() {
      sim.time += PP.PHYS.DT;
      sim.steps++;
      if (sim.armed) { sim.armedFor += PP.PHYS.DT; if (script && !opts.dummy) script(sim); }
    },
    fire(o) { if (sim.fired[o]) return false; sim.fired[o] = true; return true; },
    hurt(o, amount) {
      const e = sim.eggs[o];
      e.damage = Math.min(100, e.damage + amount);
      if (!e.bestHit || amount > e.bestHit.amount) e.bestHit = { t: sim.time, amount, x: 0, y: 1 };
      events.push({ type: 'eggHit', t: sim.time, x: 0, y: 1, owner: o, amount, damage: e.damage });
      if (e.damage >= 100) { e.cracked = true; e.crackTime = sim.time; events.push({ type: 'eggCrack', t: sim.time, x: 0, y: 1, owner: o }); }
    },
    drainEvents() { const l = events; events = []; return l; },
    snapshot: () => ({
      t: sim.time,
      ents: opts.machines.map((m, i) => ({ id: i, type: 'base', owner: m.owner, facing: m.facing, rot: 0, x: m.x + sim.time, y: 1, a: 3.1 + sim.time * 0.5, thrust: 0 })),
      eggs: opts.machines.map((m) => ({ owner: m.owner, x: m.x, y: 2, a: 0, fear: 0, damage: sim.eggs[m.owner].damage }))
    })
  };
  sims.push(sim);
  return sim;
};
require('../js/game.js');
const { G, press, release, advance } = PP.game;

const tap = (code) => { press(code); release(code); };
/** Run until the phase changes to one of the given names. */
function until(...phases) {
  for (let i = 0; i < 60 * 90; i++) {
    if (phases.includes(G.phase)) return;
    advance(1 / 60);
  }
  assert.fail('stuck in ' + G.phase + ', wanted ' + phases);
}
function fresh() {
  if (G.paused) tap('KeyP');
  while (G.phase !== 'title') tap('Escape');
  script = null;
  sims = [];
  tap('Space');
  assert.equal(G.phase, 'build');
}
const finishBuilding = () => { press('Space'); advance(1); release('Space'); assert.equal(G.phase, 'ready'); };
const crackAt = (owner, t) => (sim) => { if (sim.armedFor >= t && !sim.eggs[owner].cracked) sim.hurt(owner, 100); };

test('build lasts 60 seconds, then a ready pause with wheels and damage off', () => {
  fresh();
  advance(59.5);
  assert.equal(G.phase, 'build');
  advance(1);
  assert.equal(G.phase, 'ready');
  assert.equal(G.sim.drive, false);
  assert.equal(G.sim.armed, false);
  until('clash');
  assert.ok(G.sim.drive && G.sim.armed);
  const machines = G.sim.opts.machines.slice().sort((a, b) => a.owner - b.owner); // build order is a coin toss
  assert.deepEqual(machines.map((m) => [m.owner, m.facing, Math.sign(m.x)]), [[0, 1, -1], [1, -1, 1]]);
});

test('starting with Space still held does not skip building', () => {
  fresh();
  tap('KeyP');
  tap('Escape');
  assert.equal(G.phase, 'title');
  press('Space');
  advance(3);
  assert.equal(G.phase, 'build');
  assert.equal(G.hold, 0);
  release('Space');
});

test('cursor keys follow the screen for both players, at the same time, with repeat', () => {
  fresh();
  const [a, b] = G.players;
  const c0 = a.cursor.c, c1 = b.cursor.c;
  press('KeyD');
  press('ArrowRight');
  assert.equal(a.cursor.c, c0 + 1);
  assert.equal(b.cursor.c, c1 - 1); // player 2 is mirrored
  advance(1.5);
  assert.equal(a.cursor.c, PP.GRID.COLS - 1);
  assert.equal(b.cursor.c, 0);
  release('KeyD');
  release('ArrowRight');
  tap('KeyA');
  assert.equal(a.cursor.c, PP.GRID.COLS - 2);
});

test('part, place and rotate keys edit the right blueprint', () => {
  fresh();
  const [a, b] = G.players;
  a.cursor = { c: 4, r: 2 };
  const n = a.blueprint.length;
  tap('KeyR');
  assert.equal(a.rot, 1);
  tap('KeyE');
  assert.equal(a.blueprint.length, n + 1);
  assert.equal(PP.Blueprint.at(a.blueprint, 4, 2).rot, 1);
  tap('KeyR');
  assert.equal(PP.Blueprint.at(a.blueprint, 4, 2).rot, 2);
  tap('KeyE');
  assert.equal(a.blueprint.length, n);
  tap('Comma');
  assert.equal(PP.PARTS[b.part], 'wheel');
  assert.equal(a.part, 0);
  b.cursor = { c: 3, r: 2 };
  tap('Period');
  assert.ok(b.msg.text);
});

test('testing: start, fire, reset, and place also resets', () => {
  fresh();
  const p = G.players[1];
  tap('Enter');
  assert.ok(p.test);
  assert.equal(p.test.sim.opts.dummy, true);
  assert.equal(p.test.sim.opts.halfW, PP.PHYS.YARD_HALF_W);
  const { c } = p.cursor;
  tap('ArrowLeft');
  assert.equal(p.cursor.c, c);
  tap('Enter');
  assert.ok(p.test.fired && p.test.sim.fired[1]);
  tap('Enter');
  assert.equal(p.test, null);
  tap('Enter');
  tap('Period');
  assert.equal(p.test, null);
  assert.equal(p.blueprint.length, PP.Blueprint.starter().length);
});

test('fire only works in the clash', () => {
  fresh();
  finishBuilding();
  tap('KeyF');
  assert.equal(G.sim.fired[0], false);
  until('clash');
  tap('KeyF');
  assert.deepEqual(G.sim.fired, [true, false]);
});

test('a crack ends the round, shows the replay, scores and leads to rework', () => {
  fresh();
  finishBuilding();
  script = crackAt(1, 2);
  until('aftermath');
  assert.deepEqual(G.result, { winner: 0, reason: 'crack', damage: [0, 100] });
  assert.equal(G.sim.armed, false);
  until('replay');
  assert.deepEqual(G.score, [0, 0]);
  const t0 = G.snap.t;
  assert.ok(Math.abs(t0 - (G.sim.eggs[1].crackTime - R.REPLAY_LEAD)) < 0.02);
  advance(0.5);
  assert.ok(G.snap.t > t0 && G.snap.t < t0 + 0.4, 'slow motion');
  const e = G.snap.ents[0];
  assert.ok(Math.abs(e.x - (e.facing * -PP.PHYS.SPAWN_X + G.snap.t)) < 1e-6, 'blended position');
  until('result');
  assert.deepEqual(G.score, [1, 0]);
  until('rework');
  assert.equal(G.round, 2);
  assert.ok(Math.abs(G.timeLeft - R.REWORK_TIME) < 0.05);
});

test('rework allows three swaps', () => {
  const p = G.players[0];
  assert.equal(G.phase, 'rework');
  const setPart = (type) => { while (PP.PARTS[p.part] !== type) tap('KeyQ'); };
  for (const [c, r, type] of [[2, 2, 'plank'], [5, 2, 'glove'], [1, 1, 'rocket']]) {
    p.cursor = { c, r };
    setPart(type);
    tap('KeyE');
  }
  assert.equal(p.blueprint.length, 3);
  p.cursor = { c: 5, r: 1 };
  setPart('plank');
  tap('KeyE');
  assert.equal(p.blueprint.length, 3);
  assert.match(p.msg.text, /3 swaps/);
});

test('time-out: the less damaged egg wins', () => {
  fresh();
  finishBuilding();
  script = (s) => { if (s.steps % 600 === 0 && s.eggs[0].damage < 30) s.hurt(0, 12); };
  until('clash');
  advance(19.5);
  assert.equal(G.phase, 'clash');
  until('aftermath');
  assert.equal(G.result.winner, 1);
  assert.equal(G.result.reason, 'damage');
  until('replay');
  tap('Space');
  assert.equal(G.phase, 'result');
  assert.deepEqual(G.score, [0, 1]);
});

test('equal shown damage and double cracks replay the round with the same machines', () => {
  const near = (s) => { if (s.steps % 600 === 0 && !s.eggs[0].damage) { s.hurt(0, 10.2); s.hurt(1, 9.9); } };
  const both = (s) => { if (s.armedFor > 1 && !s.eggs[0].cracked) { s.hurt(0, 100); s.hurt(1, 100); } };
  for (const [fn, reason] of [[near, 'draw'], [both, 'double']]) {
    fresh();
    finishBuilding();
    const before = JSON.stringify(G.players.map((p) => p.blueprint));
    script = fn;
    until('aftermath');
    assert.equal(G.result.winner, -1);
    assert.equal(G.result.reason, reason);
    until('replay', 'result');
    assert.equal(G.phase, 'result');
    until('ready');
    assert.equal(G.round, 1);
    assert.deepEqual(G.score, [0, 0]);
    assert.equal(JSON.stringify(G.players.map((p) => p.blueprint)), before);
  }
});

test('eggs cracking one physics step apart are not a double', () => {
  fresh();
  finishBuilding();
  let first = null;
  script = (s) => {
    if (s.armedFor < 1) return;
    if (first === null) { first = s.steps; s.hurt(0, 100); } else if (s.steps === first + 1) s.hurt(1, 100);
  };
  until('aftermath');
  assert.equal(G.result.reason, 'crack');
  assert.equal(G.result.winner, 1);
});

test('first to three wins the match, and R starts a rematch', () => {
  fresh();
  script = crackAt(0, 1);
  for (let i = 1; i <= 3; i++) {
    finishBuilding();
    until('result');
    assert.deepEqual(G.score, [0, i]);
    until('rework', 'over');
  }
  assert.equal(G.phase, 'over');
  advance(5);
  assert.equal(G.phase, 'over');
  tap('KeyR');
  assert.equal(G.phase, 'build');
  assert.deepEqual(G.score, [0, 0]);
  assert.equal(G.round, 1);
});

test('pause stops the clock; Escape pauses first, then quits', () => {
  fresh();
  advance(1);
  const left = G.timeLeft;
  tap('KeyP');
  advance(5);
  tap('KeyD');
  assert.equal(G.timeLeft, left);
  tap('KeyP');
  advance(1);
  assert.ok(G.timeLeft < left);
  tap('Escape');
  assert.ok(G.paused && G.phase === 'build');
  tap('Escape');
  assert.ok(!G.paused && G.phase === 'title');
});

test('the result card can be paused, and one Escape there does not throw the match away', () => {
  fresh();
  finishBuilding();
  script = crackAt(1, 1);
  until('result');
  tap('Escape');
  assert.ok(G.paused && G.phase === 'result');
  advance(10);
  assert.equal(G.phase, 'result');
  tap('KeyP');
  until('rework');
  assert.deepEqual(G.score, [1, 0]);
});

test('a test drive started in the last moment ends with building, and a held fire key does not fire the clash', () => {
  fresh();
  advance(R.BUILD_TIME - 0.05);
  tap('KeyF');
  press('Enter');
  until('ready');
  assert.deepEqual(G.players.map((p) => p.test), [null, null]);
  until('clash');
  advance(0.2);
  assert.deepEqual(G.sim.fired, [false, false]);
  release('Enter');
  tap('Enter');
  assert.deepEqual(G.sim.fired, [false, true]);
});

test('comic words never pile up and stay clear of eggs', () => {
  const fx = createFX(), at = [];
  const ctx = new Proxy({}, {
    get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 200 }) : k === 'fillText' ? (s) => at.push([s, ...o.pos])
      : k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k === 'translate' ? (x, y) => { o.pos = [x, y]; } : () => {}),
    set: (o, k, v) => { o[k] = v; return true; }
  });
  const view = { ox: 800, oy: 790, ppu: 50 }, egg = { owner: 0, x: 0, y: 2.9 };
  fx.update(1 / 60, { ents: [], eggs: [egg] });
  fx.events([{ type: 'hit', strength: 1, x: 0.3, y: 0 }]); // a wheel thumping the ground under the egg
  fx.draw(ctx, view);
  assert.equal(at.length, 1);
  assert.ok((view.oy - at[0][2]) / view.ppu > egg.y + 1.5, 'above the egg');
  fx.events([{ type: 'eggLoose', owner: 0, x: 0, y: 2.9 }, { type: 'eggCrack', owner: 0, x: 0, y: 2.9 }]);
  at.length = 0;
  fx.draw(ctx, view);
  assert.deepEqual(at.map((a) => a[0]), ['CRACK!']);
});
