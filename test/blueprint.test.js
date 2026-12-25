'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/constants.js');
require('../js/blueprint.js');
const PP = globalThis.PP, BP = PP.Blueprint;

const P = (c, r, type = 'plank', rot = 0) => ({ c, r, type, rot });

test('starter machine is legal, attached and within the part limit', () => {
  const s = BP.starter();
  assert.ok(s.length <= PP.RULES.MAX_PARTS);
  assert.equal(BP.loose(s).length, 0);
  assert.equal(new Set(s.map((p) => p.c + ',' + p.r)).size, s.length);
  for (const p of s) assert.ok(BP.inGrid(p.c, p.r) && !BP.isBase(p.c, p.r) && !BP.isEgg(p.c, p.r));
});

test('placing toggles, replaces and never changes the input', () => {
  const bp = [];
  const a = BP.edit(bp, 'place', 2, 2, 'plank', 1, null);
  assert.equal(a.did, 'placed');
  assert.equal(bp.length, 0);
  const b = BP.edit(a.bp, 'place', 2, 2, 'glove', 2, null);
  assert.equal(b.did, 'replaced');
  assert.deepEqual(b.bp, [P(2, 2, 'glove', 2)]);
  const c = BP.edit(b.bp, 'place', 2, 2, 'glove', 0, null);
  assert.equal(c.did, 'removed');
  assert.equal(c.bp.length, 0);
});

test('base, egg seat, off-grid and floating cells are refused', () => {
  for (const [c, r] of [[3, 1], [3, 2], [-1, 0], [7, 0], [0, 5]]) {
    const res = BP.edit([], 'place', c, r, 'plank', 0, null);
    assert.equal(res.ok, false, c + ',' + r);
    assert.ok(res.why);
  }
});

test('wheels do not carry other parts', () => {
  const bp = [P(2, 0, 'wheel')];
  assert.equal(BP.edit(bp, 'place', 1, 0, 'plank', 0, null).ok, false);
});

test('the 13th part is refused but replacing at 12 is fine', () => {
  let bp = [];
  const cells = [[0, 1], [0, 2], [0, 3], [1, 1], [1, 2], [1, 3], [2, 2], [2, 3], [4, 2], [4, 3], [5, 1], [5, 2]];
  cells.sort((a, b) => Math.abs(a[0] - 3) - Math.abs(b[0] - 3) || a[1] - b[1]);
  for (const [c, r] of cells) {
    const res = BP.edit(bp, 'place', c, r, 'plank', 0, null);
    assert.ok(res.ok, res.why);
    bp = res.bp;
  }
  assert.equal(bp.length, 12);
  assert.equal(BP.edit(bp, 'place', 5, 3, 'plank', 0, null).ok, false);
  assert.ok(BP.edit(bp, 'place', 5, 2, 'rocket', 0, null).ok);
});

test('rotation cycles and wheels refuse', () => {
  let bp = [P(5, 1, 'plank', 3), P(2, 0, 'wheel')];
  bp = BP.edit(bp, 'rotate', 5, 1, 'plank', 0, null).bp;
  assert.equal(BP.at(bp, 5, 1).rot, 0);
  assert.equal(BP.edit(bp, 'rotate', 2, 0, 'plank', 0, null).ok, false);
});

test('swap cost: a move, a replace and a rotate are one swap each; undoing is free', () => {
  const from = [P(5, 1), P(1, 1), P(2, 2)];
  assert.equal(BP.swapCost(from, from), 0);
  assert.equal(BP.swapCost(from, [P(5, 1), P(1, 1), P(4, 2)]), 1);
  assert.equal(BP.swapCost(from, [P(5, 1, 'glove'), P(1, 1), P(2, 2)]), 1);
  assert.equal(BP.swapCost(from, [P(5, 1, 'plank', 1), P(1, 1), P(2, 2)]), 1);
  assert.equal(BP.swapCost(from, []), 3);
});

test('rework limit allows three swaps and refuses a fourth', () => {
  const baseline = BP.starter();
  const limit = { baseline, max: 3 };
  let bp = baseline;
  for (const [c, r] of [[2, 2], [5, 2], [1, 1]]) bp = BP.edit(bp, 'place', c, r, BP.at(bp, c, r).type, 0, limit).bp;
  assert.equal(bp.length, 3);
  assert.equal(BP.edit(bp, 'place', 5, 1, 'plank', 0, limit).ok, false);
  const back = BP.edit(bp, 'place', 2, 2, 'plank', 2, limit);
  assert.ok(back.ok);
  assert.equal(BP.swapCost(baseline, back.bp), 2);
});

test('balance point is centred when symmetric and follows weight', () => {
  assert.ok(Math.abs(BP.balance([]).x) < 1e-9);
  assert.ok(BP.balance([P(5, 1, 'rocket')]).x > 0);
  assert.ok(BP.balance([P(1, 1, 'rocket')]).x < 0);
});
