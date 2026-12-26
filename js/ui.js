/* Screens and overlays: title, build / rework, clash HUD, countdown, replay, results, pause.
 * Reads the game state G and never changes it. Everything is laid out on a 1600x900 canvas. */
(function (PP) {
  'use strict';
  const W = PP.VIEW.W, H = PP.VIEW.H, C = PP.COLORS, BP = PP.Blueprint, GRID = PP.GRID;
  const TAU = Math.PI * 2;
  const FONT = '"Arial Rounded MT Bold","SF Pro Rounded",ui-rounded,"Nunito","Varela Round","Quicksand","Comic Sans MS","Trebuchet MS",system-ui,sans-serif';
  const MUTED = '#75698f', DANGER = '#e0342f', OK = '#1f8a43';

  // ---------- small drawing helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const popIn = (t, d) => { // 0 to 1 with a little overshoot
    const k = clamp(t / d, 0, 1) - 1;
    return 1 + 2.7 * k * k * k + 1.7 * k * k;
  };

  function rr(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** Rounded card with a chunky solid lip under it. */
  function card(ctx, x, y, w, h, r, fill, edge, lip) {
    if (lip) { rr(ctx, x, y + lip, w, h, r); ctx.fillStyle = edge || C.ink; ctx.fill(); }
    rr(ctx, x, y, w, h, r);
    ctx.fillStyle = fill; ctx.fill();
    if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = 4; ctx.stroke(); }
  }

  /** Text that shrinks to fit o.max, so any fallback font stays inside its box. Returns its width. */
  function text(ctx, s, x, y, size, o) {
    o = o || {};
    s = String(s);
    ctx.font = (o.weight || 800) + ' ' + size + 'px ' + FONT;
    let w = ctx.measureText(s).width;
    if (o.max && w > o.max) {
      size = size * o.max / w;
      ctx.font = (o.weight || 800) + ' ' + size + 'px ' + FONT;
      w = o.max;
    }
    ctx.textAlign = o.align || 'center';
    ctx.textBaseline = 'middle';
    if (o.stroke) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = o.lw || size * 0.22;
      ctx.strokeStyle = o.stroke;
      ctx.strokeText(s, x, y);
      if (o.drop) ctx.strokeText(s, x, y + o.drop);
    }
    ctx.fillStyle = o.color || C.ink;
    ctx.fillText(s, x, y);
    return w;
  }
  function measure(ctx, s, size) {
    ctx.font = '800 ' + size + 'px ' + FONT;
    return ctx.measureText(s).width;
  }

  function star(ctx, x, y, r, fill, stroke) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.5 : r;
      ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5; ctx.strokeStyle = stroke; ctx.stroke();
    ctx.fillStyle = fill; ctx.fill();
  }
  function stars(ctx, owner, n, x, y, dir, r) {
    for (let i = 0; i < PP.RULES.WINS_NEEDED; i++) {
      star(ctx, x + dir * i * r * 2.5, y, r, i < n ? C.yellow : '#fff', i < n ? C.ink : C.team[owner].dark);
    }
  }

  // ---------- keycaps ----------
  const LABEL = { Comma: ['<', ','], Period: ['>', '.'], Slash: ['?', '/'], Space: 'SPACE', Escape: 'ESC' };
  const ARROW = { ArrowUp: -Math.PI / 2, ArrowDown: Math.PI / 2, ArrowLeft: Math.PI, ArrowRight: 0 };
  function keyW(code, s) {
    return code === 'Space' ? s * 2.9 : code === 'Enter' ? s * 1.75 : code === 'Escape' ? s * 1.4 : s;
  }
  function key(ctx, code, x, y, s, fill) { // top left corner; returns the width
    const w = keyW(code, s), lip = Math.max(3, s * 0.1), h = s - lip, cx = x + w / 2, cy = y + h / 2;
    rr(ctx, x, y + lip, w, h, s * 0.22); ctx.fillStyle = C.ink; ctx.fill();
    rr(ctx, x, y, w, h, s * 0.22); ctx.fillStyle = fill || '#fff'; ctx.fill();
    ctx.lineWidth = Math.max(2, s * 0.06); ctx.strokeStyle = C.ink; ctx.stroke();
    if (code in ARROW) {
      const q = s * 0.2;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ARROW[code]);
      ctx.beginPath(); ctx.moveTo(q * 1.1, 0); ctx.lineTo(-q * 0.8, -q); ctx.lineTo(-q * 0.8, q); ctx.closePath();
      ctx.fillStyle = C.ink; ctx.fill(); ctx.restore();
      return w;
    }
    const l = LABEL[code] || code.replace('Key', '');
    if (Array.isArray(l)) { // as printed on the real key, so "," and "." can be told apart
      text(ctx, l[0], cx, cy - h * 0.2, s * 0.36, { color: MUTED });
      text(ctx, l[1], cx, cy + h * (l[1] === '/' ? 0.2 : 0.1), s * 0.52);
    } else {
      text(ctx, l, cx, cy + s * 0.03, l.length > 1 ? s * 0.4 : s * 0.54, { max: w - s * 0.2 });
    }
    return w;
  }
  function moveKeys(ctx, k, x, y, s, fill) { // the inverted T; 3 keys wide, 2 high
    const g = s * 0.08;
    key(ctx, k.up, x + s + g, y, s, fill);
    [k.left, k.down, k.right].forEach((c, i) => key(ctx, c, x + i * (s + g), y + s + g, s, fill));
    return s * 3 + g * 2;
  }

  /** Centred "[KEY] words [KEY] words" line. items: strings starting with "@" are key codes. */
  function keyLine(ctx, items, cx, cy, size, color, fill) {
    const s = size * 1.65, gap = size * 0.5;
    let w = -gap;
    for (const it of items) w += gap + (it[0] === '@' ? keyW(it.slice(1), s) : measure(ctx, it, size));
    let x = cx - w / 2;
    for (const it of items) {
      if (it[0] === '@') x += key(ctx, it.slice(1), x, cy - s / 2, s, fill) + gap;
      else x += text(ctx, it, x, cy, size, { align: 'left', color }) + gap;
    }
  }

  // ---------- art in unit space ----------
  function partAt(ctx, x, y, s, facing, type, rot, owner, extra) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s * facing, s);
    PP.Art.part(ctx, Object.assign({
      id: 0, type, owner, facing, rot, x: 0, y: 0, a: 0, hurt: 0, loose: false, thrust: 0, ext: 0, glow: 0
    }, extra));
    ctx.restore();
  }
  function eggAt(ctx, x, y, s, facing, owner, egg, time) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s * facing, s);
    PP.Art.egg(ctx, Object.assign({
      owner, facing, x: 0, y: 0, a: 0, damage: 0, cracked: false, seated: true, fear: 0, vx: 0, vy: 0
    }, egg), time);
    ctx.restore();
  }
  /** Whole machine; x = its middle, y = the ground, spin = wheel angle. */
  function machine(ctx, bp, owner, x, y, s, facing, time, spin, egg) {
    const at = (c, r) => { const q = BP.cellPos(c, r); return [x + q.x * s * facing, y - q.y * s]; };
    const [bx, by] = at(3, 1);
    const ok = BP.connected(bp);
    ctx.save();
    ctx.translate(x, y); ctx.scale(s * facing, s);
    PP.Art.struts(ctx, [{ type: 'base', c: 3, r: 1 }].concat(bp).map((p, id) => Object.assign({
      id, owner, a: 0, type: p.type, loose: p.type !== 'base' && !ok.has(p.c + ',' + p.r)
    }, BP.cellPos(p.c, p.r))));
    ctx.restore();
    partAt(ctx, bx, by, s, facing, 'base', 0, owner);
    for (const p of bp) {
      const [px, py] = at(p.c, p.r);
      if (p.type === 'wheel' && spin) {
        ctx.save(); ctx.translate(px, py); ctx.rotate(spin); partAt(ctx, 0, 0, s, facing, 'wheel', 0, owner); ctx.restore();
      } else partAt(ctx, px, py, s, facing, p.type, p.rot, owner);
    }
    const [ex, ey] = at(GRID.EGG.c, GRID.EGG.r);
    eggAt(ctx, ex, ey + s * 0.07, s, facing, owner, egg, time);
  }

  /** "P1 RED" on one keyboard; "RED (YOU)" online, where each player needs to know which one is theirs. */
  const nameOf = (G, o) => (G.net ? C.team[o].name + (o === G.net.me ? ' (YOU)' : '') : 'P' + (o + 1) + ' ' + C.team[o].name);
  const eggOf = (G, o) => {
    const list = (G.snap && G.snap.eggs) || (G.sim && G.sim.eggs) || [];
    return Array.from(list).find((e) => e && e.owner === o) || list[o] || { damage: 0, cracked: false, fear: 0 };
  };
  /** Damage as shown everywhere: whole percent, and 100 only once the egg is really cracked. */
  const pct = (egg) => (egg.cracked ? 100 : clamp(Math.round(egg.damage), 0, 99));

  function halves(ctx) { // two-tone toy-box backdrop with soft dots
    for (const o of [0, 1]) {
      ctx.fillStyle = C.team[o].light; ctx.fillRect(o * W / 2, 0, W / 2, H);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath();
      for (let y = 25; y < H; y += 50) for (let x = 25; x < W / 2; x += 50) {
        ctx.moveTo(o * W / 2 + x + 7, y); ctx.arc(o * W / 2 + x, y, 7, 0, TAU);
      }
      ctx.fill();
    }
  }

  // ---------- title ----------
  const BLOCKS = [C.team[0].main, C.yellow, C.green, C.team[1].main, '#ff9f3f', '#b17bff'];
  function logo(ctx, word, cx, cy, s, time, seed) {
    const gap = s * 0.09, w = word.length * s + (word.length - 1) * gap;
    [...word].forEach((ch, i) => {
      const x = cx - w / 2 + s / 2 + i * (s + gap);
      const y = cy + Math.sin(time * 2.2 + (i + seed) * 0.7) * 4;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(Math.sin(i * 2.4 + seed) * 0.06 + Math.sin(time * 1.6 + i) * 0.015);
      card(ctx, -s / 2, -s / 2, s, s, s * 0.2, BLOCKS[(i + seed) % BLOCKS.length], C.ink, s * 0.09);
      rr(ctx, -s * 0.38, -s * 0.4, s * 0.76, s * 0.14, s * 0.07); ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fill();
      text(ctx, ch, 0, s * 0.05, s * 0.72, { color: '#fff', stroke: C.ink, lw: s * 0.13, max: s * 0.72 });
      ctx.restore();
    });
  }

  function title(ctx, G) {
    const t = G.time || 0;
    halves(ctx);
    ctx.save(); // slow sunburst behind the logo
    ctx.translate(W / 2, 190); ctx.rotate(t * 0.05); ctx.fillStyle = 'rgba(255,255,255,0.13)';
    for (let i = 0; i < 14; i++) {
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.arc(0, 0, 1100, i * TAU / 14, (i + 0.5) * TAU / 14); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    logo(ctx, 'PHYSICS', W / 2, 88, 104, t, 0);
    logo(ctx, 'PLAYGROUND', W / 2, 208, 92, t, 3);

    const top = 520;
    // starter machines squaring up on top of the control cards
    const bp = BP.starter(), nudge = Math.sin(t * 1.3) * 26;
    const fear = clamp(Math.sin(t * 0.7) * 1.6, 0, 1);
    machine(ctx, bp, 0, 290 + nudge, top - 2, 64, 1, t, nudge / 31, { fear });
    machine(ctx, bp, 1, W - 290 - nudge, top - 2, 64, -1, t, -nudge / 31, { fear: 1 - fear });

    ctx.save();
    ctx.translate(W / 2, 396); ctx.rotate(-0.04); const vs = 1 + Math.sin(t * 3) * 0.03; ctx.scale(vs, vs);
    text(ctx, 'CRACK THEIR EGG', 0, -38, 48, { color: C.yellow, stroke: C.ink, lw: 12, max: 480 });
    text(ctx, 'before they crack yours!', 0, 18, 34, { color: '#fff', stroke: C.ink, lw: 10, max: 460 });
    ctx.restore();

    // control cards
    for (const o of [0, 1]) {
      const T = C.team[o], k = PP.KEYS[o], x = o ? W - 540 : 40, w = 500, h = 296;
      card(ctx, x, top, w, h, 26, C.cream, C.ink, 8);
      ctx.save(); rr(ctx, x + 2, top + 2, w - 4, h - 4, 24); ctx.clip();
      ctx.fillStyle = T.main; ctx.fillRect(x, top, w, 54); ctx.restore();
      text(ctx, 'PLAYER ' + (o + 1) + '  ' + T.name, x + w / 2, top + 30, 29, { color: '#fff', max: w - 60 });
      const mw = moveKeys(ctx, k, x + 26, top + 100, 50, T.pale);
      text(ctx, 'Move cursor', x + 26 + mw / 2, top + 236, 22, { max: 170 });
      [['part', 'Change part'], ['place', 'Place / remove'], ['rotate', 'Rotate'], ['fire', 'Test / FIRE!']].forEach(([a, label], i) => {
        const y = top + 72 + i * 54, kw = keyW(k[a], 46);
        key(ctx, k[a], x + 252 - (kw - 46) / 2, y, 46, a === 'fire' ? C.yellow : T.pale);
        text(ctx, label, x + 326, y + 21, 22, { align: 'left', max: w - 326 - 16 });
      });
    }

    // how to play
    const hx = 572, hw = 456;
    card(ctx, hx, top, hw, 296, 26, '#fff', C.ink, 8);
    text(ctx, 'HOW TO PLAY', W / 2, top + 31, 27);
    const R = PP.RULES;
    [['1', 'BUILD', R.BUILD_TIME + 's: snap on up to ' + R.MAX_PARTS + ' parts', C.green],
      ['2', 'CLASH', 'Machines drive. You fire once!', C.team[0].main],
      ['3', 'REWORK', 'Swap up to ' + R.MAX_SWAPS + ' parts, go again', C.team[1].main],
      ['', 'WIN', 'First to ' + R.WINS_NEEDED + ' rounds', C.yellow]].forEach(([n, head, body, col], i) => {
      const y = top + 80 + i * 56;
      ctx.beginPath(); ctx.arc(hx + 46, y, 21, 0, TAU); ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = C.ink; ctx.stroke();
      if (n) text(ctx, n, hx + 46, y + 1, 24, { color: '#fff' });
      else star(ctx, hx + 46, y, 11, '#fff', C.ink);
      text(ctx, head, hx + 82, y - 11, 22, { align: 'left', max: 150 });
      text(ctx, body, hx + 82, y + 13, 19, { align: 'left', color: MUTED, weight: 700, max: hw - 82 - 20 });
    });

    const p = 1 + Math.sin(t * 4) * 0.02;
    ctx.save(); ctx.translate(250, 860); ctx.scale(p, p);
    card(ctx, -210, -26, 420, 52, 26, C.yellow, C.ink, 5);
    keyLine(ctx, ['@Space', 'Play on one keyboard'], 0, 0, 22);
    ctx.restore();
    [['KeyO', 'Host online', 612, 250], ['KeyJ', 'Join with a code', 908, 290],
      ['KeyL', G.lan ? 'LAN game ready!' : 'LAN game', 1210, 262]].forEach(([k, label, x, w]) => {
      card(ctx, x - w / 2, 834, w, 52, 26, k === 'KeyL' && G.lan ? C.green : '#fff', C.ink, 5);
      keyLine(ctx, ['@' + k, label], x, 860, 20);
    });
    keyLine(ctx, ['@KeyM', PP.Audio && PP.Audio.muted ? 'Sound: off' : 'Sound: on'], 1468, 860, 19);
  }

  // ---------- build and rework ----------
  const BOARD = { x: 28, y: 112, w: 744, h: 496 };
  const CELL = 70, STRIP = 38; // STRIP: status line above the grid
  const boardX = (o) => o * W / 2 + BOARD.x;
  const GROUND = BOARD.y + STRIP + GRID.ROWS * CELL;
  const cellXY = (o, c, r) => {
    const q = BP.cellPos(c, r);
    return { x: boardX(o) + BOARD.w / 2 + q.x * CELL * (o ? -1 : 1), y: GROUND - q.y * CELL };
  };

  function yardView(o) {
    const x = boardX(o);
    return { ox: x + BOARD.w / 2, oy: BOARD.y + BOARD.h - 46, ppu: 46.5, clip: { x, y: BOARD.y, w: BOARD.w, h: BOARD.h } };
  }

  /** What the machine stands on: the span between its lowest contact points, in machine space. */
  function support(bp) {
    const ok = BP.connected(bp);
    const parts = bp.filter((p) => ok.has(p.c + ',' + p.r));
    const low = Math.min(GRID.BASE[0].r, ...parts.map((p) => p.r));
    let min = Infinity, max = -Infinity;
    const add = (x, half) => { min = Math.min(min, x - half); max = Math.max(max, x + half); };
    for (const p of parts) if (p.r === low) {
      const half = p.type === 'wheel' ? 0.04 : p.type === 'plank' && p.rot % 4 === 2 ? 0.18 : 0.45;
      add(BP.cellPos(p.c, p.r).x, half);
    }
    if (low === GRID.BASE[0].r) for (const b of GRID.BASE) add(BP.cellPos(b.c, b.r).x, 0.5);
    return { min, max };
  }

  function arrow(ctx, x, y, len, ang, color) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, -4); ctx.lineTo(len - 11, -4); ctx.lineTo(len - 11, -11); ctx.lineTo(len + 3, 0);
    ctx.lineTo(len - 11, 11); ctx.lineTo(len - 11, 4); ctx.lineTo(0, 4); ctx.closePath();
    ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = color; ctx.fill(); ctx.restore();
  }

  function pill(ctx, s, cx, cy, size, fill, color, max) {
    const w = Math.min(max || 1e9, measure(ctx, s, size) + size * 1.4), h = size * 1.5;
    rr(ctx, cx - w / 2, cy - h / 2, w, h, h / 2); ctx.fillStyle = fill; ctx.fill();
    text(ctx, s, cx, cy + 1, size, { color, max: w - size });
  }

  function sideColumns(ctx, G, P, rework) {
    const o = P.owner, T = C.team[o], f = o ? -1 : 1, mid = boardX(o) + BOARD.w / 2;
    const off = (BOARD.w / 2 + GRID.COLS * CELL / 2) / 2; // middle of the space beside the grid
    const back = mid - f * off, front = mid + f * off, t = G.time || 0;
    const count = (label, n, max, y, warn) => {
      text(ctx, n, back, y, 50, { color: warn ? DANGER : C.ink, max: 100 });
      text(ctx, 'of ' + max, back, y + 36, 20, { color: MUTED });
      text(ctx, label, back, y + 60, 20, { color: T.dark, max: 112 });
    };
    if (rework) {
      const n = BP.swapCost(P.baseline || P.blueprint, P.blueprint);
      count('SWAPS', n, PP.RULES.MAX_SWAPS, 200, n >= PP.RULES.MAX_SWAPS);
      count('PARTS', P.blueprint.length, PP.RULES.MAX_PARTS, 330, false);
    } else count('PARTS', P.blueprint.length, PP.RULES.MAX_PARTS, 200, P.blueprint.length >= PP.RULES.MAX_PARTS);

    text(ctx, 'RIVAL', front, 190, 24, { color: C.team[1 - o].dark, max: 112 });
    text(ctx, 'this way', front, 215, 18, { color: MUTED, max: 112 });
    for (let i = 0; i < 3; i++) {
      const x = front + f * ((i - 1) * 25), on = (t * 2.5) % 3;
      ctx.globalAlpha = 0.3 + 0.7 * clamp(1 - Math.abs(on - i), 0, 1);
      ctx.beginPath(); ctx.moveTo(x - f * 8, 240); ctx.lineTo(x + f * 8, 256); ctx.lineTo(x - f * 8, 272);
      ctx.lineWidth = 8; ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = C.team[1 - o].main; ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.lineCap = 'butt';
  }

  function board(ctx, G, P, rework) {
    const o = P.owner, T = C.team[o], f = o ? -1 : 1, bp = P.blueprint, t = G.time || 0;
    const bx = boardX(o), mid = bx + BOARD.w / 2, S = CELL;
    card(ctx, bx, BOARD.y, BOARD.w, BOARD.h, 22, C.cream, C.ink, 0);
    ctx.save(); rr(ctx, bx + 2, BOARD.y + 2, BOARD.w - 4, BOARD.h - 4, 20); ctx.clip();
    ctx.fillStyle = C.green; ctx.fillRect(bx, GROUND, BOARD.w, 60);
    ctx.fillStyle = 'rgba(43,35,66,0.25)'; ctx.fillRect(bx, GROUND, BOARD.w, 5);
    ctx.restore();

    // pegboard cells
    const base = rework && P.baseline ? P.baseline : null;
    for (let r = 0; r < GRID.ROWS; r++) for (let c = 0; c < GRID.COLS; c++) {
      const q = cellXY(o, c, r);
      rr(ctx, q.x - S / 2 + 2, q.y - S / 2 + 2, S - 4, S - 4, 10); ctx.fillStyle = T.pale; ctx.fill();
      if (!BP.at(bp, c, r)) { ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, TAU); ctx.fillStyle = T.light; ctx.fill(); }
      if (base) {
        const a = BP.at(base, c, r), b = BP.at(bp, c, r);
        if ((a || b) && !(a && b && a.type === b.type && a.rot === b.rot)) {
          rr(ctx, q.x - S / 2 + 3, q.y - S / 2 + 3, S - 6, S - 6, 10); ctx.fillStyle = '#ffe27a'; ctx.fill();
          ctx.lineWidth = 3; ctx.strokeStyle = '#d99300'; ctx.setLineDash([8, 5]); ctx.stroke(); ctx.setLineDash([]);
          if (!b) { ctx.save(); ctx.globalAlpha = 0.25; partAt(ctx, q.x, q.y, S, f, a.type, a.rot, o); ctx.restore(); }
        }
      }
    }

    // machine
    const loose = new Set(BP.loose(bp).map((p) => p.c + ',' + p.r));
    const cur = P.cursor, fixed = BP.isBase(cur.c, cur.r) || BP.isEgg(cur.c, cur.r);
    const here = BP.at(bp, cur.c, cur.r), type = PP.PARTS[P.part];
    const limit = rework && P.baseline ? { baseline: P.baseline, max: PP.RULES.MAX_SWAPS } : null;
    const can = BP.edit(bp, 'place', cur.c, cur.r, type, P.rot, limit);
    const b0 = cellXY(o, 3, 1);
    partAt(ctx, b0.x, b0.y, S, f, 'base', 0, o);
    for (const p of bp) {
      const q = cellXY(o, p.c, p.r), bad = loose.has(p.c + ',' + p.r);
      ctx.save();
      if (p === here && type !== p.type && can.ok) ctx.globalAlpha = 0.3; // about to be replaced
      if (bad) ctx.translate(Math.sin(t * 24 + p.c) * 1.5, 0);
      partAt(ctx, q.x, q.y, S, f, p.type, p.rot, o);
      ctx.restore();
      if (bad) {
        rr(ctx, q.x - S / 2 + 3, q.y - S / 2 + 3, S - 6, S - 6, 10);
        ctx.lineWidth = 4; ctx.strokeStyle = DANGER; ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(q.x + S / 2 - 13, q.y - S / 2 + 13, 11, 0, TAU); ctx.fillStyle = DANGER; ctx.fill();
        text(ctx, '!', q.x + S / 2 - 13, q.y - S / 2 + 14, 17, { color: '#fff' });
      }
    }
    const e = cellXY(o, GRID.EGG.c, GRID.EGG.r), sup = support(bp), bal = BP.balance(bp);
    const tipF = bal.x > sup.max, tipB = bal.x < sup.min, tips = tipF || tipB;
    eggAt(ctx, e.x, e.y + S * 0.07, S, f, o, { fear: tips ? 0.75 : 0 }, t + o * 1.7);

    // balance point, its drop line and what the machine stands on
    const wx = (x) => mid + x * S * f, mx = wx(bal.x), my = GROUND - bal.y * S, bc = tips ? DANGER : OK;
    ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.strokeStyle = '#fff';
    const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
    line(wx(sup.min), GROUND + 11, wx(sup.max), GROUND + 11);
    ctx.lineWidth = 5; ctx.strokeStyle = bc; line(wx(sup.min), GROUND + 11, wx(sup.max), GROUND + 11);
    ctx.lineCap = 'butt';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 7; ctx.strokeStyle = '#fff'; line(mx, my, mx, GROUND + 6);
    ctx.lineWidth = 3; ctx.strokeStyle = bc; line(mx, my, mx, GROUND + 6);
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(mx, GROUND + 4); ctx.lineTo(mx - 9, GROUND + 20); ctx.lineTo(mx + 9, GROUND + 20); ctx.closePath();
    ctx.fillStyle = bc; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    const pr = 13 + (tips ? Math.sin(t * 10) * 2 : 0); // classic quartered marker
    ctx.beginPath(); ctx.arc(mx, my, pr + 3, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.arc(mx, my, pr, i * TAU / 4, (i + 1) * TAU / 4); ctx.closePath();
      ctx.fillStyle = i % 2 ? '#fff' : bc; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(mx, my, pr, 0, TAU); ctx.lineWidth = 3; ctx.strokeStyle = bc; ctx.stroke();

    // cursor with a ghost of the selected part
    const q = cellXY(o, cur.c, cur.r), g = 2 + Math.sin(t * 6) * 2;
    const removing = here && here.type === type;
    if (!fixed && !removing && (can.ok || !here)) {
      ctx.save(); ctx.globalAlpha = can.ok ? 0.65 : 0.3;
      partAt(ctx, q.x, q.y, S, f, type, P.rot % PP.PART_INFO[type].rots, o); ctx.restore();
    }
    const aim = removing ? here : { type, rot: P.rot };
    if (!fixed && (can.ok || removing) && (aim.type === 'glove' || aim.type === 'rocket')) { // which way it pushes
      const an = aim.rot % 4 * Math.PI / 2, dx = Math.cos(an) * f, dy = -Math.sin(an);
      arrow(ctx, q.x + dx * S * 0.5, q.y + dy * S * 0.5, 26, Math.atan2(dy, dx), C.ink);
    }
    const cc = can.ok ? C.ink : DANGER;
    rr(ctx, q.x - S / 2 - g, q.y - S / 2 - g, S + g * 2, S + g * 2, 13);
    ctx.lineWidth = 9; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.lineWidth = 5; ctx.strokeStyle = cc; ctx.stroke();
    const badge = !can.ok ? 'x' : removing ? '-' : '+';
    const gx = q.x - f * (S / 2 - 2), gy = q.y - S / 2 + 2;
    ctx.beginPath(); ctx.arc(gx, gy, 13, 0, TAU);
    ctx.fillStyle = badge === '+' ? OK : badge === '-' ? '#d97a00' : DANGER; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.save(); ctx.translate(gx, gy); if (badge === 'x') ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#fff'; ctx.fillRect(-7, -2, 14, 4); if (badge !== '-') ctx.fillRect(-2, -7, 4, 14); ctx.restore();

    // status line: a message if there is one, otherwise the most useful fact about the machine
    const sy = BOARD.y + 21;
    if (P.msg && P.msg.text) pill(ctx, P.msg.text, mid, sy, 20, C.ink, '#fff', 480);
    else if (loose.size) pill(ctx, loose.size + (loose.size > 1 ? ' parts are' : ' part is') + ' not attached!', mid, sy, 20, DANGER, '#fff', 480);
    else if (tips) pill(ctx, tipF ? 'Will tip forward!' : 'Will tip backward!', mid, sy, 20, DANGER, '#fff', 480);
    else text(ctx, 'Balanced', mid, sy + 1, 20, { color: OK });
    sideColumns(ctx, G, P, rework);
  }

  function palette(ctx, P) {
    const o = P.owner, T = C.team[o], x0 = boardX(o), gap = 12, w = (BOARD.w - gap * 3) / 4, y = 622, h = 112;
    PP.PARTS.forEach((type, i) => {
      const on = i === P.part, x = x0 + i * (w + gap), yy = y - (on ? 3 : 0), info = PP.PART_INFO[type];
      card(ctx, x, yy, w, h, 18, on ? C.yellow : C.cream, on ? C.ink : T.dark, on ? 7 : 4);
      partAt(ctx, x + w / 2, yy + 45, type === 'plank' ? 62 : 58, o ? -1 : 1, type, on ? P.rot % info.rots : 0, o);
      text(ctx, info.name, x + w / 2, yy + 94, 20, { max: w - 20 });
    });
  }

  /** Replaces the part cards while a test runs. */
  function testPanel(ctx, P) {
    const o = P.owner, k = PP.KEYS[o], x = boardX(o), mid = x + BOARD.w / 2, fired = P.test.fired;
    card(ctx, x, 628, BOARD.w, 128, 22, C.cream, C.ink, 6);
    if (fired) keyLine(ctx, ['@' + k.fire, 'Reset and keep building'], mid, 676, 30, C.ink, C.yellow);
    else keyLine(ctx, ['@' + k.fire, 'Fire!', ' ', '@' + k.place, 'Back to building'], mid, 676, 30, C.ink, '#fff');
    text(ctx, 'Practice only. Your machine comes back good as new.', mid, 728, 20, { color: MUTED, weight: 700, max: BOARD.w - 40 });
  }

  function hints(ctx, G, P) {
    const o = P.owner, k = PP.KEYS[o], x0 = boardX(o), y = 776;
    const here = BP.at(P.blueprint, P.cursor.c, P.cursor.r), type = PP.PARTS[P.part];
    const act = !here ? 'Place' : here.type === type ? 'Remove' : 'Replace';
    const items = [['part', 'Part'], ['place', act], ['rotate', 'Rotate'], ['fire', 'Test']];
    const s = 42, size = 20, lab = 8;
    let x = x0 + 4;
    x += moveKeys(ctx, k, x, y, 30, '#fff') + lab;
    x += text(ctx, 'Move', x, y + 46, size, { align: 'left' });
    const used = items.reduce((a, [n, l]) => a + keyW(k[n], s) + lab + measure(ctx, n === 'place' ? 'Replace' : l, size), 0);
    const gap = Math.max(8, (x0 + BOARD.w - 4 - x - used) / items.length);
    for (const [n, l] of items) {
      x += gap;
      x += key(ctx, k[n], x, y + 10, s, n === 'fire' ? C.yellow : '#fff') + lab;
      text(ctx, l, x, y + 30, size, { align: 'left' });
      x += measure(ctx, n === 'place' ? 'Replace' : l, size);
    }
    text(ctx, PP.PART_INFO[type].hint, x0 + BOARD.w / 2, 758, 18, { color: C.ink, weight: 700, max: BOARD.w });
  }

  function timer(ctx, G, cx, cy, r) {
    const left = G.phase === 'ready' ? PP.RULES.CLASH_TIME : Math.max(0, G.timeLeft || 0), n = Math.ceil(left), hot = n <= 10, frac = left % 1;
    const total = G.phase === 'build' ? PP.RULES.BUILD_TIME : G.phase === 'rework' ? PP.RULES.REWORK_TIME : PP.RULES.CLASH_TIME;
    ctx.save(); ctx.translate(cx, cy);
    if (hot && n > 0) {
      const s = 1 + 0.12 * Math.max(0, frac - 0.6) / 0.4; ctx.scale(s, s);
      ctx.rotate(Math.sin((G.time || 0) * 30) * 0.02);
    }
    ctx.beginPath(); ctx.arc(0, 4, r + 3, 0, TAU); ctx.fillStyle = C.ink; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fillStyle = hot ? '#ffe1da' : '#fff'; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r - 8, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(left / total, 0, 1));
    ctx.lineWidth = 9; ctx.strokeStyle = hot ? DANGER : C.green; ctx.stroke();
    text(ctx, n, 0, 2, r * 0.86, { color: hot ? DANGER : C.ink, max: r * 1.35 });
    ctx.restore();
  }

  function build(ctx, G) {
    const rework = G.phase === 'rework';
    // Background, leaving a hole over any yard that game.js has already drawn.
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H);
    const hole = new Path2D(); hole.rect(0, 0, W, H);
    for (const P of G.players) if (P.test) {
      const x = boardX(P.owner), y = BOARD.y, w = BOARD.w, h = BOARD.h, r = 22;
      hole.moveTo(x + r, y); hole.arcTo(x + w, y, x + w, y + h, r); hole.arcTo(x + w, y + h, x, y + h, r);
      hole.arcTo(x, y + h, x, y, r); hole.arcTo(x, y, x + w, y, r); hole.closePath();
    }
    ctx.clip(hole, 'evenodd');
    halves(ctx);
    ctx.restore();
    ctx.fillStyle = C.ink; ctx.fillRect(W / 2 - 3, 0, 6, H);

    for (const P of G.players) {
      const o = P.owner, x = boardX(o), w = BOARD.w - 74, hx = o ? x + 74 : x;
      card(ctx, hx, 16, w, 72, 20, C.team[o].main, C.ink, 5);
      const at = (d) => (o ? hx + w - d : hx + d); // distance from the outer edge
      text(ctx, nameOf(G, o), at(24), 54, 34, { align: o ? 'right' : 'left', color: '#fff', stroke: C.ink, lw: 7, max: 180 });
      stars(ctx, o, G.score[o], at(240), 53, o ? -1 : 1, 17);
      text(ctx, o ? 'ROUND ' + (G.round || 1) : rework ? 'REWORK!' : 'BUILD!', o ? hx + 128 : hx + w - 128, 54, 34,
        { color: C.yellow, stroke: C.ink, lw: 7, max: 200 });
      if (P.test) {
        rr(ctx, x, BOARD.y, BOARD.w, BOARD.h, 22);
        ctx.lineWidth = 9; ctx.strokeStyle = C.ink; ctx.stroke();
        ctx.lineWidth = 5; ctx.strokeStyle = C.yellow; ctx.stroke();
        pill(ctx, P.test.fired ? 'TEST DRIVE: fired!' : 'TEST DRIVE', x + BOARD.w / 2, BOARD.y + 30, 24, C.ink, C.yellow);
        if (P.msg && P.msg.text) pill(ctx, P.msg.text, x + BOARD.w / 2, BOARD.y + 72, 20, '#fff', C.ink, 480);
      } else board(ctx, G, P, rework);
      if (P.test) testPanel(ctx, P);
      else { palette(ctx, P); hints(ctx, G, P); }
    }
    timer(ctx, G, W / 2, 54, 49);

    // shared "we are both done" bar
    const w = 500, y = 848, h = 42, hold = clamp(G.hold || 0, 0, 1);
    card(ctx, W / 2 - w / 2, y, w, h, h / 2, '#fff', C.ink, 4);
    if (hold > 0) {
      ctx.save(); rr(ctx, W / 2 - w / 2 + 2, y + 2, w - 4, h - 4, h / 2); ctx.clip();
      ctx.fillStyle = C.green; ctx.fillRect(W / 2 - w / 2, y, w * hold, h); ctx.restore();
    }
    const mine = G.net && G.net.ready[G.net.me], theirs = G.net && G.net.ready[G.net.rival];
    const line = hold > 0 ? ['Keep holding', '@Space', 'to clash!']
      : mine ? ['Waiting for your rival to hold', '@Space'] : theirs ? ['Rival is ready! Hold', '@Space', 'to clash'] : ['Both ready? Hold', '@Space', 'to clash'];
    keyLine(ctx, line, W / 2, y + h / 2, 20);
  }

  // ---------- clash ----------
  function hud(ctx, G) {
    const t = G.time || 0;
    for (const o of [0, 1]) {
      const T = C.team[o], egg = eggOf(G, o), d = pct(egg), w = 650, h = 84, y = 16;
      const x = o ? W - 24 - w : 24, dir = o ? -1 : 1;
      const at = (q) => (o ? x + w - q : x + q);
      const scared = !egg.cracked && (d >= 60 || egg.fear > 0.6);
      card(ctx, x, y, w, h, 24, T.main, C.ink, 6);

      // face
      ctx.beginPath(); ctx.arc(at(46), y + 42, 33, 0, TAU); ctx.fillStyle = T.pale; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = C.ink; ctx.stroke();
      const jx = scared ? Math.sin(t * 40) * 1.5 : 0;
      eggAt(ctx, at(46) + jx, y + 43, 58, dir, o, { damage: egg.damage, cracked: egg.cracked, fear: egg.fear || 0 }, t);

      // damage bar, fills from the outside in
      text(ctx, nameOf(G, o), at(92), y + 22, 24, { align: o ? 'right' : 'left', color: '#fff', stroke: C.ink, lw: 6, max: 130 });
      stars(ctx, o, G.score[o], at(w - 118), y + 23, dir, 13);
      const bw = 420, bx = o ? at(92) - bw : at(92), by = y + 42, bh = 30;
      rr(ctx, bx, by, bw, bh, 15); ctx.fillStyle = C.ink; ctx.fill();
      const iw = bw - 8, fw = iw * d / 100;
      if (fw > 0) {
        ctx.save(); rr(ctx, bx + 4, by + 4, iw, bh - 8, 11); ctx.clip();
        ctx.fillStyle = d < 35 ? C.yellow : d < 70 ? '#ff9f3f' : (Math.sin(t * 14) > 0 ? '#ff7a6b' : DANGER);
        ctx.fillRect(o ? bx + 4 + iw - fw : bx + 4, by + 4, fw, bh - 8);
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(o ? bx + 4 + iw - fw : bx + 4, by + 7, fw, 5);
        ctx.restore();
      }
      text(ctx, 'EGG DAMAGE', bx + bw / 2, by + bh / 2 + 1, 15, { color: '#fff', stroke: C.ink, lw: 4 });
      text(ctx, d + '%', at(w - 68), by + bh / 2 + 1, 34, { color: '#fff', stroke: C.ink, lw: 7, max: 112 });

      // fire button
      const fired = !!(G.sim && G.sim.fired && G.sim.fired[o]), live = G.phase === 'clash';
      if (G.phase === 'clash' || G.phase === 'ready') {
        const k = PP.KEYS[o].fire, fw2 = 240, fx = o ? x + w - fw2 : x, fy = y + h + 18;
        const bob = !fired && live ? Math.sin(t * 8) * 2 : 0;
        card(ctx, fx, fy + bob, fw2, 48, 24, fired ? '#cfc8dc' : live ? C.yellow : '#fff', C.ink, 4);
        if (fired) text(ctx, 'FIRED!', fx + fw2 / 2, fy + 25, 24, { color: MUTED });
        else keyLine(ctx, ['@' + k, live ? 'FIRE!' : 'Get ready'], fx + fw2 / 2, fy + 24 + bob, 22);
      }
    }
    if (G.phase !== 'result') timer(ctx, G, W / 2, 68, 58);
    text(ctx, 'ROUND ' + (G.round || 1), W / 2, G.phase === 'result' ? 58 : 149, G.phase === 'result' ? 36 : 23, { color: '#fff', stroke: C.ink, lw: 7 });
    if (G.phase === 'clash' && G.phaseT < 0.8) bigWord(ctx, 'GO!', G.phaseT, C.green, 1 - clamp((G.phaseT - 0.5) / 0.3, 0, 1));
  }

  function bigWord(ctx, s, age, color, alpha) {
    const k = 0.3 + 0.7 * popIn(age, 0.22);
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(W / 2, 370); ctx.scale(k, k);
    text(ctx, s, 0, 0, 230, { color, stroke: C.ink, lw: 38, drop: 12 });
    ctx.restore();
  }

  function ready(ctx, G) {
    const step = PP.RULES.READY_TIME / 3, pt = clamp(G.phaseT || 0, 0, PP.RULES.READY_TIME - 1e-6);
    const i = Math.floor(pt / step);
    bigWord(ctx, 3 - i, pt - i * step, [C.team[0].main, C.yellow, C.team[1].main][i], 1);
    text(ctx, 'One shot each. Make it count!', W / 2, 545, 36, { color: '#fff', stroke: C.ink, lw: 10 });
  }

  function replay(ctx, G) {
    const t = G.time || 0, k = clamp((G.phaseT || 0) / 0.25, 0, 1), h = 84 * k;
    ctx.fillStyle = C.ink; ctx.fillRect(0, 0, W, h); ctx.fillRect(0, H - h, W, h);
    ctx.save(); ctx.globalAlpha = k;
    if (Math.sin(t * 6) > -0.4) { ctx.beginPath(); ctx.arc(52, 42, 13, 0, TAU); ctx.fillStyle = '#ff4d4d'; ctx.fill(); }
    text(ctx, 'REPLAY', 80, 44, 42, { align: 'left', color: '#fff' });
    text(ctx, G.result && G.result.reason === 'damage' ? 'THE DECIDING HIT' : 'THE WINNING HIT', W / 2, 44, 30, { color: C.yellow });
    text(ctx, 'SLOW MOTION', W - 40, 44, 24, { align: 'right', color: '#fff' });
    const mine = G.net && G.net.ready[G.net.me], theirs = G.net && G.net.ready[G.net.rival];
    keyLine(ctx, mine ? ['Waiting for your rival to skip too'] : ['@Space', theirs ? 'Skip (your rival wants to)' : 'Skip'], W / 2, H - 42, 24, '#fff');
    ctx.restore();
  }

  // ---------- results ----------
  const cap = (o) => (o ? 'Blue' : 'Red');
  function why(res) {
    const w = res.winner, l = 1 - w, d = (res.damage || [0, 0]).map(Math.round);
    if (res.reason === 'double') return ['Both eggs cracked at the same moment!', 'Replay the round'];
    if (w < 0) return ['Both eggs took ' + d[0] + '% damage.', 'Dead even! Replay the round'];
    if (res.reason === 'crack') return [cap(l) + "'s egg cracked!", cap(w) + "'s egg survived with " + d[w] + '% damage'];
    return ['Time! Both eggs survived.', cap(w) + ' took less damage: ' + d[w] + '% against ' + d[l] + '%'];
  }

  function result(ctx, G) {
    const res = G.result; if (!res) return;
    const w = res.winner, t = G.time || 0, k = 0.6 + 0.4 * popIn(G.phaseT || 0, 0.3), draw = w < 0;
    ctx.fillStyle = 'rgba(43,35,66,0.35)'; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.translate(W / 2, 400); ctx.scale(k, k);
    card(ctx, -480, -170, 960, 340, 36, draw ? C.yellow : C.team[w].main, C.ink, 12);
    rr(ctx, -460, -40, 920, 190, 24); ctx.fillStyle = '#fff'; ctx.fill();
    text(ctx, draw ? "IT'S A DRAW!" : C.team[w].name + ' WINS THE ROUND!', 0, -102, 68,
      { color: '#fff', stroke: C.ink, lw: 15, max: 860 });
    const [a, b] = why(res);
    text(ctx, a, 0, 2, 38, { max: 620 });
    text(ctx, b, 0, 48, 26, { color: MUTED, max: 620 });
    const n = G.score || [0, 0];
    stars(ctx, 0, n[0], -80 - 100, 108, 1, 19);
    text(ctx, n[0] + ' : ' + n[1], 0, 109, 40);
    stars(ctx, 1, n[1], 180, 108, -1, 19);
    for (const o of [0, 1]) {
      const lost = !draw && w !== o, cracked = res.reason === 'double' || (res.reason === 'crack' && lost);
      const hop = w === o ? Math.abs(Math.sin(t * 6)) * 14 : 0;
      eggAt(ctx, (o ? 1 : -1) * 385, 62 - hop, 125, o ? -1 : 1, o,
        { damage: cracked ? 100 : (res.damage || [0, 0])[o], cracked, fear: w === o ? 0 : 0.6 }, t);
    }
    ctx.restore();
  }

  function confetti(ctx, t) {
    for (let i = 0; i < 110; i++) {
      const s = (i * 7919) % 1000 / 1000, x = (i * 0.6180339) % 1 * W + Math.sin(t * 2 + i) * 24;
      const y = ((s * 1000 + t * (110 + s * 130)) % (H + 40)) - 20;
      ctx.save(); ctx.translate(x, y); ctx.rotate(t * (1 + s * 3) + i); ctx.scale(1, Math.cos(t * 5 + i));
      ctx.fillStyle = BLOCKS[i % BLOCKS.length]; ctx.fillRect(-8, -5, 16, 10); ctx.restore();
    }
  }

  function over(ctx, G) {
    const t = G.time || 0, w = G.score[1] > G.score[0] ? 1 : 0, l = 1 - w, k = 0.7 + 0.3 * popIn(G.phaseT || 0, 0.35);
    ctx.fillStyle = 'rgba(43,35,66,0.55)'; ctx.fillRect(0, 0, W, H);
    confetti(ctx, t);
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(k, k); ctx.translate(-W / 2, -H / 2);
    card(ctx, 300, 110, 1000, 620, 44, C.cream, C.ink, 14);
    ctx.save(); rr(ctx, 302, 112, 996, 616, 42); ctx.clip();
    ctx.fillStyle = C.team[w].main; ctx.fillRect(300, 110, 1000, 170); ctx.restore();
    text(ctx, C.team[w].name + ' WINS!', W / 2, 200, 118, { color: '#fff', stroke: C.ink, lw: 24, max: 900 });

    // podium with the champion and the omelette
    const cx = 770, ly = 1090;
    card(ctx, cx - 130, 560, 260, 110, 14, C.yellow, C.ink, 0);
    text(ctx, '1', cx, 618, 72, { color: '#fff', stroke: C.ink, lw: 14 });
    card(ctx, ly - 100, 615, 200, 55, 14, '#d9d3e6', C.ink, 0);
    text(ctx, '2', ly, 644, 38, { color: '#fff', stroke: C.ink, lw: 9 });
    const hop = Math.abs(Math.sin(t * 5)) * 20;
    eggAt(ctx, cx, 458 - hop, 210, 1, w, {}, t);
    ctx.beginPath(); // crown
    const cy = 374 - hop;
    [[-46, 8], [-54, -44], [-24, -18], [0, -56], [24, -18], [54, -44], [46, 8]].forEach(([a, b]) => ctx.lineTo(cx + a, cy + b));
    ctx.closePath(); ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke(); ctx.fillStyle = C.yellow; ctx.fill();
    eggAt(ctx, ly, 541, 135, -1, l, { damage: 100, cracked: true, fear: 1 }, t);

    text(ctx, 'FINAL SCORE', 470, 400, 24, { color: MUTED, max: 200 });
    text(ctx, G.score[0], 420, 462, 84, { color: C.team[0].main });
    text(ctx, ':', 470, 456, 60);
    text(ctx, G.score[1], 520, 462, 84, { color: C.team[1].main });
    text(ctx, G.round ? 'in ' + G.round + ' rounds' : '', 470, 524, 22, { color: MUTED, max: 200 });
    ctx.restore();

    const p = 1 + Math.sin(t * 4) * 0.02;
    ctx.save(); ctx.translate(W / 2, 800); ctx.scale(p, p);
    card(ctx, -190, -34, 380, 68, 34, C.yellow, C.ink, 7);
    keyLine(ctx, ['@KeyR', 'REMATCH!'], 0, 0, 34); ctx.restore();
    keyLine(ctx, ['@Escape', 'Title screen'], W / 2, 866, 19, '#fff');
  }

  function pause(ctx, G) {
    ctx.fillStyle = 'rgba(43,35,66,0.6)'; ctx.fillRect(0, 0, W, H);
    card(ctx, W / 2 - 280, 270, 560, 340, 36, C.cream, C.ink, 12);
    text(ctx, 'PAUSED', W / 2, 345, 78, { color: C.yellow, stroke: C.ink, lw: 17 });
    if (G.net) pill(ctx, (G.net.by === G.net.me ? 'You' : 'Your rival') + ' paused the game', W / 2, 640, 24, '#fff', C.ink);
    keyLine(ctx, ['@KeyP', 'Keep playing'], W / 2, 430, 26);
    keyLine(ctx, ['@KeyM', PP.Audio && PP.Audio.muted ? 'Sound: off' : 'Sound: on'], W / 2, 490, 26);
    keyLine(ctx, ['@Escape', G.net ? 'Leave the match' : 'Quit to title'], W / 2, 550, 26);
  }

  // ---------- online ----------
  /** Break words into lines no wider than max. */
  function wrapped(ctx, s, cx, cy, size, max, gap) {
    const lines = [''];
    for (const word of s.split(' ')) {
      const next = (lines[lines.length - 1] + ' ' + word).trim();
      if (measure(ctx, next, size) > max && lines[lines.length - 1]) lines.push(word); else lines[lines.length - 1] = next;
    }
    lines.forEach((l, i) => text(ctx, l, cx, cy + (i - (lines.length - 1) / 2) * gap, size, { max }));
  }

  function codeTiles(ctx, code, cy, t, typing) {
    const n = PP.Net.N.CODE_LENGTH, s = 104, gap = 14, x0 = W / 2 - (n * s + (n - 1) * gap) / 2;
    for (let i = 0; i < n; i++) {
      const ch = code[i], x = x0 + i * (s + gap), next = typing && i === code.length;
      card(ctx, x, cy - s / 2, s, s, 20, ch ? BLOCKS[i % BLOCKS.length] : '#fff', C.ink, ch ? 9 : 4);
      if (ch) text(ctx, ch, x + s / 2, cy + 4, 74, { color: '#fff', stroke: C.ink, lw: 14 });
      else if (next && Math.sin(t * 7) > -0.2) { ctx.fillStyle = C.ink; ctx.fillRect(x + s / 2 - 3, cy - 28, 6, 56); }
    }
  }

  function waitingDots(ctx, cx, cy, t) {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.arc(cx + (i - 1) * 34, cy - Math.max(0, Math.sin(t * 5 - i * 0.7)) * 16, 11, 0, TAU);
      ctx.fillStyle = [C.team[0].main, C.yellow, C.team[1].main][i]; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = C.ink; ctx.stroke();
    }
  }

  /** The online menu, a card over the title screen. */
  function lobby(ctx, G) {
    const L = G.lobby, t = G.time || 0, bad = L.state === 'error';
    ctx.fillStyle = 'rgba(43,35,66,0.6)'; ctx.fillRect(0, 0, W, H);
    card(ctx, W / 2 - 440, 190, 880, 500, 40, C.cream, C.ink, 13);
    ctx.save(); rr(ctx, W / 2 - 438, 192, 876, 496, 38); ctx.clip();
    ctx.fillStyle = bad ? C.yellow : L.mode === 'join' ? C.team[1].main : L.mode === 'host' ? C.team[0].main : C.green;
    ctx.fillRect(W / 2 - 440, 190, 880, 108); ctx.restore();
    const head = bad ? 'NOT CONNECTED' : { host: 'HOST ONLINE', join: 'JOIN A GAME', lan: 'LAN GAME' }[L.mode];
    text(ctx, head, W / 2, 247, 60, { color: '#fff', stroke: C.ink, lw: 14, max: 800 });

    const both = 'Online, both sets of keys control your own machine.';
    if (bad || L.state === 'help') {
      wrapped(ctx, L.text, W / 2, 445, 34, 760, 48);
      keyLine(ctx, ['@Space', 'OK'], W / 2, 635, 28);
      return;
    }
    if (L.state === 'typing') {
      text(ctx, "Type your rival's code", W / 2, 350, 34);
      codeTiles(ctx, L.code, 446, t, true);
      const full = L.code.length === PP.Net.N.CODE_LENGTH;
      keyLine(ctx, full ? ['@Enter', 'Join!'] : ['or paste an invite'], W / 2, 552, 28, full ? C.ink : MUTED, full ? C.yellow : '#fff');
    } else if (L.state === 'waiting' && L.mode === 'host') {
      text(ctx, 'Your rival presses J on the title screen and types', W / 2, 348, 28, { max: 800 });
      codeTiles(ctx, L.code, 442, t, false);
      keyLine(ctx, L.copied ? ['Copied the ' + L.copied + '. Send it to your rival!'] : ['@KeyC', 'Copy an invite'], W / 2, 548, 25);
    } else {
      const words = L.state === 'waiting' ? 'Waiting for the other computer to press L'
        : L.state === 'joining' ? 'Found your rival. Starting...' : L.mode === 'join' ? 'Looking for game ' + L.code + '...' : 'Connecting...';
      text(ctx, words, W / 2, 400, 34, { max: 800 });
      waitingDots(ctx, W / 2, 485, t);
      if (L.mode === 'lan' && L.state === 'waiting' && G.lan && G.lan.address) {
        text(ctx, 'No app over there? Open http://' + G.lan.address + ' in a browser.', W / 2, 550, 24, { color: MUTED, weight: 700, max: 800 });
      }
    }
    text(ctx, both, W / 2, 598, 20, { color: MUTED, weight: 700, max: 800 });
    keyLine(ctx, ['@Escape', 'Cancel'], W / 2, 645, 22);
  }

  /** The rival's computer went quiet or their tab is hidden: the match waits. */
  function away(ctx, G) {
    ctx.fillStyle = 'rgba(43,35,66,0.5)'; ctx.fillRect(0, 0, W, H);
    card(ctx, W / 2 - 330, 320, 660, 230, 36, C.cream, C.ink, 12);
    text(ctx, 'RIVAL IS AWAY', W / 2, 390, 58, { color: C.team[G.net.rival].main, stroke: C.ink, lw: 13, max: 600 });
    text(ctx, 'The match waits for them to come back.', W / 2, 452, 26, { max: 600 });
    keyLine(ctx, ['@Escape', 'Leave the match'], W / 2, 508, 22);
  }

  PP.UI = { title, build, yardView, hud, ready, replay, result, over, pause, pct, lobby, away };
})(globalThis.PP = globalThis.PP || {});
