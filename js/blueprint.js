/* Blueprint rules: a machine on the grid, stored facing right (+x = toward the rival).
 * A blueprint is a plain array of { c, r, type, rot }; row 0 is the bottom. */
(function (PP) {
  'use strict';
  const G = PP.GRID;
  const DIRS = [[0, 1], [1, 0], [-1, 0], [0, -1]]; // up first: wheels prefer to hang from above

  const BP = PP.Blueprint = {
    DIRS,
    clone: (bp) => bp.map((p) => ({ c: p.c, r: p.r, type: p.type, rot: p.rot })),
    at: (bp, c, r) => bp.find((p) => p.c === c && p.r === r) || null,
    isBase: (c, r) => G.BASE.some((b) => b.c === c && b.r === r),
    isEgg: (c, r) => G.EGG.c === c && G.EGG.r === r,
    inGrid: (c, r) => c >= 0 && r >= 0 && c < G.COLS && r < G.ROWS,

    /** Cell centre in machine space: x = 0 is the middle column, y = 0 the grid's bottom edge. */
    cellPos: (c, r) => ({ x: c - (G.COLS - 1) / 2, y: r + 0.5 }),

    /** Angle of a part in its forward-facing frame, radians counter-clockwise. */
    angle: (type, rot) => (type === 'plank' ? rot * Math.PI / 4 : rot * Math.PI / 2),

    /** Set of "c,r" keys connected to the base. Wheels hang on but never carry other parts. */
    connected(bp) {
      const map = new Map(bp.map((p) => [p.c + ',' + p.r, p]));
      const seen = new Set();
      const queue = G.BASE.map((b) => [b.c, b.r]);
      while (queue.length) {
        const [c, r] = queue.pop();
        for (const [dc, dr] of DIRS) {
          const k = (c + dc) + ',' + (r + dr);
          const p = map.get(k);
          if (!p || seen.has(k)) continue;
          seen.add(k);
          if (p.type !== 'wheel') queue.push([p.c, p.r]);
        }
      }
      return seen;
    },

    /** Parts that are not attached and will simply fall off. */
    loose(bp) {
      const ok = BP.connected(bp);
      return bp.filter((p) => !ok.has(p.c + ',' + p.r));
    },

    /** Swaps needed to get from one blueprint to another. Moving one part = 1 swap. */
    swapCost(from, to) {
      const same = (a, b) => a && b && a.type === b.type && a.rot === b.rot;
      let removed = 0, added = 0;
      for (const p of from) if (!same(p, BP.at(to, p.c, p.r))) removed++;
      for (const p of to) if (!same(p, BP.at(from, p.c, p.r))) added++;
      return Math.max(removed, added);
    },

    /** Balance point (centre of mass) in machine space, egg and base included. */
    balance(bp) {
      const M = PP.PHYS.MASS;
      let m = 0, x = 0, y = 0;
      const add = (mass, c, r) => { const q = BP.cellPos(c, r); m += mass; x += mass * q.x; y += mass * q.y; };
      for (const b of G.BASE) add(M.base / G.BASE.length, b.c, b.r);
      add(M.egg, G.EGG.c, G.EGG.r);
      const ok = BP.connected(bp);
      for (const p of bp) if (ok.has(p.c + ',' + p.r)) add(M[p.type] + (p.type === 'glove' ? M.fist : 0), p.c, p.r);
      return { x: x / m, y: y / m, mass: m };
    },

    /** One edit. action: 'place' (toggles) or 'rotate'. limit = { baseline, max } or null.
     *  Returns { ok, bp, why, did } and never changes its input. */
    edit(bp, action, c, r, type, rot, limit) {
      const fail = (why) => ({ ok: false, bp, why });
      if (!BP.inGrid(c, r)) return fail('Off the grid');
      if (BP.isBase(c, r)) return fail('The base stays put');
      if (BP.isEgg(c, r)) return fail("That's the egg's seat");
      const here = BP.at(bp, c, r);
      const next = BP.clone(bp);
      let did;
      if (action === 'rotate') {
        if (!here) return fail('Nothing to rotate');
        const n = PP.PART_INFO[here.type].rots;
        if (n < 2) return fail('Wheels are round!');
        BP.at(next, c, r).rot = (here.rot + 1) % n;
        did = 'rotated';
      } else if (here && here.type === type) {
        next.splice(next.findIndex((p) => p.c === c && p.r === r), 1);
        did = 'removed';
      } else {
        const part = { c, r, type, rot: rot % PP.PART_INFO[type].rots };
        if (here) { Object.assign(BP.at(next, c, r), part); did = 'replaced'; }
        else {
          if (bp.length >= PP.RULES.MAX_PARTS) return fail('All ' + PP.RULES.MAX_PARTS + ' parts used');
          next.push(part);
          if (!BP.connected(next).has(c + ',' + r)) return fail('Must touch your machine');
          did = 'placed';
        }
      }
      if (limit && BP.swapCost(limit.baseline, next) > limit.max) return fail('Only ' + limit.max + ' swaps');
      return { ok: true, bp: next, did };
    },

    starter: () => [
      { c: 2, r: 0, type: 'wheel', rot: 0 },
      { c: 4, r: 0, type: 'wheel', rot: 0 },
      { c: 5, r: 1, type: 'plank', rot: 2 },
      { c: 5, r: 2, type: 'glove', rot: 0 },
      { c: 1, r: 1, type: 'rocket', rot: 0 },
      { c: 2, r: 2, type: 'plank', rot: 2 }
    ]
  };
})(globalThis.PP = globalThis.PP || {});
