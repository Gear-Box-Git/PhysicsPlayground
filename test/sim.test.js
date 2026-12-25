'use strict';
/* The physics world itself: nothing leaks, teleports or escapes, and clashes come to a result. */
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.planck = require('../vendor/planck.min.js');
require('../js/constants.js');
require('../js/blueprint.js');
require('../js/sim.js');
const PP = globalThis.PP, P = PP.PHYS, BP = PP.Blueprint;

const part = (type) => (c, r, rot = 0) => ({ c, r, type, rot });
const [plank, wheel, glove, rocket] = PP.PARTS.map(part);
const GLOVES = [glove(5, 1), glove(5, 2), glove(4, 2), glove(2, 2), glove(1, 1), glove(1, 2), glove(3, 3), glove(4, 3), glove(5, 3), glove(2, 3), glove(5, 0), glove(4, 0)];
const ROCKETS = [rocket(1, 1), rocket(5, 1), rocket(1, 2), rocket(2, 2), rocket(4, 2), rocket(5, 2), rocket(1, 3), rocket(2, 3), rocket(3, 3), rocket(4, 3), rocket(5, 3), rocket(0, 1)];
const LOOSE = [wheel(2, 0), plank(5, 1), plank(0, 4), glove(6, 5), rocket(0, 5), wheel(6, 3), wheel(0, 2), plank(3, 5, 1)];

function randomBlueprint(rand) {
  let bp = [];
  for (let i = 0; i < 150 && bp.length < PP.RULES.MAX_PARTS; i++) {
    const res = BP.edit(bp, 'place', Math.floor(rand() * 7), Math.floor(rand() * 6), PP.PARTS[Math.floor(rand() * 4)], Math.floor(rand() * 4));
    if (res.ok && res.did === 'placed') bp = res.bp;
  }
  return bp;
}
const duel = (a, b) => PP.createSim({
  machines: [{ owner: 0, blueprint: a, x: -P.SPAWN_X, facing: 1 }, { owner: 1, blueprint: b, x: P.SPAWN_X, facing: -1 }], halfW: P.ARENA_HALF_W
});
const run = (sim, seconds, each) => { for (let i = 0; i < seconds * 120; i++) { sim.step(); if (each) each(i); } };

/** Settle, then clash. Returns the sim and all its events. */
function clash(a, b, fireA, fireB, seconds, each) {
  const sim = duel(a, b);
  run(sim, 2.4);
  const quiet = sim.drainEvents();
  sim.drive = sim.armed = true;
  let events = [];
  for (let i = 0; i < seconds * 120 && !sim.eggs[0].cracked && !sim.eggs[1].cracked; i++) {
    if (i === Math.round(fireA * 120)) sim.fire(0);
    if (i === Math.round(fireB * 120)) sim.fire(1);
    sim.step();
    events = events.concat(sim.drainEvents());
    if (each) each(sim, i);
  }
  return { sim, events, quiet };
}

function count(sim) {
  let bodies = 0, empty = 0, joints = 0;
  for (let b = sim.world.getBodyList(); b; b = b.getNext()) { bodies++; if (!b.getFixtureList()) empty++; }
  for (let j = sim.world.getJointList(); j; j = j.getNext()) joints++;
  return { bodies, empty, joints };
}

function checkPicture(sim) {
  const { ents, eggs } = sim.snapshot(), ids = new Set();
  assert.ok(ents.length <= 90);
  for (const e of ents) {
    assert.ok(Number.isInteger(e.id) && !ids.has(e.id), 'unique whole id');
    ids.add(e.id);
    for (const k of ['x', 'y', 'a', 'hurt']) assert.ok(Number.isFinite(e[k]), e.type + '.' + k);
  }
  for (const e of ents.concat(eggs)) assert.ok(Math.abs(e.x) < P.ARENA_HALF_W + 0.3 && e.y > -0.3 && e.y < P.ARENA_CEIL + 0.3, 'escaped: ' + JSON.stringify(e));
  const n = (type) => ents.filter((e) => e.type === type).length, seated = eggs.filter((e) => e.seated).length;
  const c = count(sim);
  assert.equal(c.empty, 0, 'no bodies without a shape');
  assert.ok(c.joints >= n('glove') + seated && c.joints <= n('glove') + seated + n('wheel'), 'no stray joints');
}

test('odd and random machines stay inside, finite and tidy', () => {
  let seed = 11;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const list = [[GLOVES, ROCKETS], [ROCKETS, ROCKETS], [LOOSE, []], [GLOVES, BP.starter()]];
  for (let i = 0; i < 14; i++) list.push([randomBlueprint(rand), randomBlueprint(rand)]);
  for (const [a, b] of list) clash(a, b, rand() * 4, rand() * 4, 8, (sim, i) => { if (i % 20 === 0) checkPicture(sim); });
});

test('pieces that break off inside a machine do not fling it when they turn solid', () => {
  let last = null;
  clash(GLOVES, BP.starter(), 0.4, 99, 1.5, (sim) => {
    const at = sim.snapshot().ents.find((e) => e.type === 'base' && e.owner === 0);
    if (last) assert.ok(Math.hypot(at.x - last.x, at.y - last.y) < 0.4, 'jumped at ' + sim.time);
    last = at;
  });
});

test('nothing breaks or hurts while unarmed', () => {
  for (const bp of [BP.starter(), ROCKETS, GLOVES, LOOSE]) {
    const sim = duel(bp, bp);
    sim.drive = true;
    sim.fire(0);
    sim.fire(1);
    run(sim, 5);
    assert.deepEqual([sim.eggs[0].damage, sim.eggs[1].damage], [0, 0]);
    assert.equal(sim.drainEvents().filter((e) => /snap|detach|egg/.test(e.type)).length, 0);
  }
});

test('the same clash always plays out the same', () => {
  const once = () => { const { sim } = clash(BP.starter(), BP.starter(), 2.6, 2.9, 6); return JSON.stringify(sim.snapshot()); };
  assert.equal(once(), once());
});

test('fire works once', () => {
  const sim = duel(BP.starter(), BP.starter());
  assert.equal(sim.fire(0), true);
  assert.equal(sim.fire(0), false);
  assert.deepEqual(sim.fired, { 0: true, 1: false });
});

test('machines that lean on each other back off, ram again and do damage', () => {
  const { sim } = clash(BP.starter(), BP.starter(), 99, 99, 20);
  assert.ok(sim.eggs[0].damage > 1 && sim.eggs[1].damage > 1);
});

test('damage events add up to the damage shown, and stop at 100', () => {
  const { sim, events } = clash(BP.starter(), BP.starter(), 2.6, 99, 20);
  for (const o of [0, 1]) {
    const sum = events.filter((e) => e.type === 'eggHit' && e.owner === o).reduce((s, e) => s + e.amount, 0);
    assert.ok(Math.abs(sum - sim.eggs[o].damage) < 1e-6);
    assert.ok(sim.eggs[o].damage <= 100);
  }
  assert.ok(events.some((e) => e.type === 'eggCrack'), 'a starter clash cracks an egg');
});
