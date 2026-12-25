/* World drawing: machine parts, eggs with faces, and the playground itself.
 * Parts are drawn in unit space (1 unit = 1 grid cell, canvas y down, forward = +x). */
(function (PP) {
  'use strict';

  const C = PP.COLORS;
  const INK = C.ink;
  const TAU = Math.PI * 2;
  const LINE = 0.06; // outline width, in cells
  const NEUTRAL = { main: '#ffb03a', dark: '#c97a1c', light: '#ffd48a', pale: '#fff0d0', name: '' };
  const RUBBER = '#51486b', RUBBER_LIGHT = '#7a7098', METAL = '#aeb6cf', METAL_LIGHT = '#e3e8f6', METAL_DARK = '#7780a0';
  const FONT = '"Arial Black", "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif';

  let now = 0; // animation clock, set by the world/egg/arena calls

  // ---------------------------------------------------------------- helpers
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const team = (owner) => C.team[owner] || NEUTRAL;

  function mix(a, b, t) {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const x = p(a), y = p(b);
    return '#' + x.map((v, i) => Math.round(lerp(v, y[i], t)).toString(16).padStart(2, '0')).join('');
  }

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  /** Rounded box path; r may be a number or [tl, tr, br, bl]. */
  function box(ctx, x, y, w, h, r) {
    const q = typeof r === 'number' ? [r, r, r, r] : r;
    ctx.beginPath();
    ctx.moveTo(x + q[0], y);
    ctx.arcTo(x + w, y, x + w, y + h, q[1]);
    ctx.arcTo(x + w, y + h, x, y + h, q[2]);
    ctx.arcTo(x, y + h, x, y, q[3]);
    ctx.arcTo(x, y, x + w, y, q[0]);
    ctx.closePath();
  }
  const oval = (ctx, x, y, rx, ry) => { ctx.beginPath(); ctx.ellipse(x, y, rx, ry === undefined ? rx : ry, 0, 0, TAU); };
  function poly(ctx, pts, close) {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (close !== false) ctx.closePath();
  }
  function fill(ctx, color) { ctx.fillStyle = color; ctx.fill(); }
  function ink(ctx, w, color) { ctx.lineWidth = w || LINE; ctx.strokeStyle = color || INK; ctx.stroke(); }
  function starPath(ctx, x, y, R, r, n, rot) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = (rot || 0) - Math.PI / 2 + i * Math.PI / n, q = i % 2 ? r : R;
      ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    ctx.closePath();
  }
  /** Text in unit space: drawn large and scaled down so tiny font sizes never get rounded. */
  function text(ctx, str, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 100, size / 100);
    ctx.font = '900 100px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, 0, 6);
    ctx.restore();
  }
  /** Reveal a set of polylines, each growing over its own [from, to] slice of `amount`. */
  function crackLines(ctx, set, amount, width, color) {
    ctx.beginPath();
    for (const [from, to, pts] of set) {
      const k = clamp((amount - from) / (to - from), 0, 1) * (pts.length - 1);
      if (k <= 0) continue;
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        const f = clamp(k - (i - 1), 0, 1);
        if (f <= 0) break;
        ctx.lineTo(lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f));
      }
    }
    ink(ctx, width, color);
  }

  // ---------------------------------------------------------------- parts
  const PLANK_CRACKS = [
    [0.05, 0.4, [[0.02, -0.18], [-0.03, -0.07], [0.05, 0.0], [-0.01, 0.1]]],
    [0.25, 0.6, [[-0.26, 0.18], [-0.2, 0.08], [-0.25, 0.0], [-0.16, -0.07]]],
    [0.4, 0.8, [[0.25, -0.18], [0.2, -0.08], [0.28, 0.0], [0.21, 0.09]]],
    [0.65, 1.0, [[-0.01, 0.1], [0.05, 0.18]]],
    [0.7, 1.0, [[0.05, 0.0], [0.14, 0.03], [0.21, 0.09]]]
  ];
  const BOX_CRACKS = [
    [0.1, 0.5, [[-0.38, -0.4], [-0.3, -0.28], [-0.34, -0.2], [-0.24, -0.14]]],
    [0.35, 0.8, [[0.06, 0.4], [0.02, 0.29], [0.08, 0.22], [0.02, 0.13]]],
    [0.6, 1.0, [[0.1, -0.4], [0.03, -0.27], [0.09, -0.18]]]
  ];
  const WHEEL_CRACKS = [
    [0.1, 0.5, [[-0.2, -0.22], [-0.13, -0.17], [-0.16, -0.08], [-0.06, -0.06]]],
    [0.4, 0.9, [[0.27, 0.08], [0.18, 0.08], [0.18, 0.16], [0.07, 0.14]]]
  ];
  const ROCKET_CRACKS = [
    [0.1, 0.5, [[-0.16, -0.26], [-0.1, -0.17], [-0.16, -0.1], [-0.1, -0.03]]],
    [0.4, 0.9, [[0.2, 0.2], [0.17, 0.11], [0.25, 0.06], [0.22, -0.03]]]
  ];

  function plank(ctx, e) {
    const P = PP.PHYS, th = P.PLANK_THICK, t = team(e.owner);
    const len = (e.rot || 0) % 2 ? P.PLANK_DIAG_LEN : P.PLANK_LEN;
    const L = len / 2 - 0.015, h = th / 2 - 0.01;
    const half = e.type === 'plankHalf', s = e.side < 0 ? -1 : 1;
    const outline = () => {
      if (!half) return box(ctx, -L, -h, 2 * L, 2 * h, 0.08);
      // Half a plank, centred on itself: the outer end is neat, the inner end is all splinters.
      const o = s * L / 2, i = -s * L / 2;
      poly(ctx, [[o, -h], [o, h], [i + s * 0.05, h], [i - s * 0.1, h * 0.55], [i + s * 0.07, h * 0.2],
        [i - s * 0.13, -h * 0.15], [i + s * 0.04, -h * 0.5], [i - s * 0.05, -h]]);
    };
    outline();
    fill(ctx, C.wood);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#d49a55';
    ctx.fillRect(-1, h * 0.35, 2, h);
    ctx.fillStyle = '#ffd596';
    ctx.fillRect(-1, -h, 2, h * 0.42);
    ctx.beginPath();
    ctx.moveTo(-L, -0.02); ctx.quadraticCurveTo(-L * 0.4, -0.07, 0, -0.01); ctx.quadraticCurveTo(L * 0.5, 0.05, L, -0.01);
    ctx.moveTo(-L * 0.7, 0.09); ctx.quadraticCurveTo(0, 0.05, L * 0.8, 0.1);
    ink(ctx, 0.022, C.woodDark);
    if (half) { // fresh pale wood on the broken end
      ctx.fillStyle = 'rgba(255,240,205,0.8)';
      ctx.fillRect(s > 0 ? -L / 2 - 0.15 : L / 2 - 0.02, -h, 0.17, 2 * h);
    }
    // Team-coloured end cap keeps ownership readable in a pile of wreckage.
    ctx.fillStyle = t.main;
    if (half) ctx.fillRect(s > 0 ? L / 2 - 0.13 : -L / 2, -h, 0.13, 2 * h);
    else { ctx.fillRect(-L, -h, 0.13, 2 * h); ctx.fillRect(L - 0.13, -h, 0.13, 2 * h); }
    ctx.restore();
    if (!half && e.hurt > 0.03) crackLines(ctx, PLANK_CRACKS, e.hurt, 0.045, '#6b3d1a');
    outline();
    ink(ctx);
  }

  function wheel(ctx, e) {
    const r = PP.PHYS.WHEEL_R, t = team(e.owner);
    oval(ctx, 0, 0, r - 0.03);
    fill(ctx, RUBBER);
    ink(ctx);
    ctx.save();
    for (let i = 0; i < 8; i++) { // chunky tread
      ctx.rotate(TAU / 8);
      ctx.fillStyle = RUBBER_LIGHT;
      ctx.fillRect(r - 0.13, -0.045, 0.065, 0.09);
    }
    ctx.restore();
    oval(ctx, 0, 0, r * 0.62);
    fill(ctx, t.main);
    ink(ctx, 0.05);
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3 - Math.PI / 2;
      ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5);
    }
    ctx.lineCap = 'round';
    ink(ctx, 0.1, C.cream);
    oval(ctx, 0, 0, 0.095);
    fill(ctx, C.yellow);
    ink(ctx, 0.04);
    if (e.hurt > 0.05) crackLines(ctx, WHEEL_CRACKS, e.hurt, 0.04, INK);
  }

  function housing(ctx, e) {
    const t = team(e.owner);
    box(ctx, -0.45, -0.4, 0.66, 0.8, 0.13);
    fill(ctx, C.yellow);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#ffe58c'; ctx.fillRect(-0.5, -0.45, 1, 0.2);
    ctx.fillStyle = '#e9a92a'; ctx.fillRect(-0.5, 0.22, 1, 0.3);
    ctx.restore();
    box(ctx, -0.45, -0.4, 0.66, 0.8, 0.13);
    ink(ctx);
    // Team lightning badge on the side, launcher ring at the front.
    oval(ctx, -0.15, 0, 0.2);
    fill(ctx, t.main);
    ink(ctx, 0.045);
    poly(ctx, [[-0.11, -0.14], [-0.24, 0.03], [-0.16, 0.03], [-0.19, 0.14], [-0.06, -0.04], [-0.14, -0.04]]);
    fill(ctx, C.cream);
    box(ctx, 0.17, -0.31, 0.14, 0.62, 0.05);
    fill(ctx, METAL);
    ink(ctx, 0.05);
    if (e.hurt > 0.05) crackLines(ctx, BOX_CRACKS, e.hurt, 0.045, INK);
  }

  /** Boxing glove centred on the fist body, punching toward +x. */
  function fist(ctx, e) {
    const t = team(e.owner), r = PP.PHYS.FIST_R;
    if (e.cut) coil(ctx, -0.62, 0.12, -0.3, 0, 3, 0.1);
    box(ctx, -r - 0.05, -0.2, 0.2, 0.4, 0.06); // cuff
    fill(ctx, C.cream);
    ink(ctx, 0.05);
    const mitt = () => {
      ctx.beginPath();
      ctx.moveTo(-0.23, -0.2);
      ctx.bezierCurveTo(-0.12, -0.42, 0.18, -0.42, 0.3, -0.26);
      ctx.bezierCurveTo(0.42, -0.12, 0.42, 0.16, 0.28, 0.27);
      ctx.bezierCurveTo(0.14, 0.38, -0.12, 0.36, -0.23, 0.2);
      ctx.closePath();
    };
    mitt();
    fill(ctx, t.main);
    ctx.save();
    ctx.clip();
    oval(ctx, 0.02, 0.36, 0.42, 0.2);
    fill(ctx, t.dark);
    oval(ctx, 0.12, -0.25, 0.15, 0.065);
    fill(ctx, t.light);
    ctx.restore();
    mitt();
    ink(ctx);
    ctx.beginPath(); // thumb
    ctx.moveTo(-0.16, -0.06);
    ctx.bezierCurveTo(-0.06, -0.2, 0.16, -0.14, 0.15, -0.01);
    ctx.bezierCurveTo(0.14, 0.09, -0.02, 0.09, -0.1, 0.05);
    ctx.lineCap = 'round';
    fill(ctx, t.main);
    ink(ctx, 0.05);
  }

  /** Spring from (x0,y0) to (x1,y1), drawn as fat round coils. */
  function coil(ctx, x0, y0, x1, y1, turns, width) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    if (len < 0.02) return;
    ctx.save();
    ctx.translate(x0, y0);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.lineCap = ctx.lineJoin = 'round';
    const step = len / turns;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let i = 0; i < turns; i++) {
      const x = i * step;
      ctx.bezierCurveTo(x + step * 0.1, -width * 1.35, x + step * 0.6, -width * 1.35, x + step * 0.5, 0);
      ctx.bezierCurveTo(x + step * 0.4, width * 1.35, x + step * 0.9, width * 1.35, x + step, 0);
    }
    ink(ctx, 0.15);
    ink(ctx, 0.075, METAL_LIGHT);
    ctx.restore();
  }

  function flame(ctx, power, seed) {
    const f = 0.82 + 0.18 * Math.sin(now * 47 + seed * 9) + 0.1 * Math.sin(now * 83 + seed);
    const tongue = (len, w, color, line) => {
      const tip = -0.4 - len * power * f, sway = 0.06 * Math.sin(now * 39 + seed * 5);
      ctx.beginPath();
      ctx.moveTo(-0.36, -w);
      ctx.bezierCurveTo(-0.55, -w * 1.7, lerp(-0.4, tip, 0.6), -w * 0.9, tip, sway);
      ctx.bezierCurveTo(lerp(-0.4, tip, 0.6), w * 0.9, -0.55, w * 1.7, -0.36, w);
      ctx.closePath();
      fill(ctx, color);
      if (line) ink(ctx, 0.05);
    };
    tongue(1.15, 0.2, '#ff7a2f', true);
    tongue(0.8, 0.14, '#ffc93c');
    tongue(0.45, 0.08, '#fffbe6');
  }

  function rocket(ctx, e) {
    const t = team(e.owner);
    if (e.thrust > 0.02) flame(ctx, e.thrust, (e.id || 0) + 1);
    for (const s of [-1, 1]) { // fins
      poly(ctx, [[-0.12, s * 0.2], [-0.4, s * 0.43], [-0.45, s * 0.38], [-0.36, s * 0.14]]);
      fill(ctx, t.dark);
      ink(ctx, 0.05);
    }
    poly(ctx, [[-0.32, -0.13], [-0.46, -0.19], [-0.46, 0.19], [-0.32, 0.13]]);
    fill(ctx, e.spent ? '#4a4460' : METAL);
    ink(ctx, 0.05);
    const hull = () => {
      ctx.beginPath();
      ctx.moveTo(-0.34, -0.2);
      ctx.bezierCurveTo(-0.1, -0.31, 0.2, -0.29, 0.46, 0);
      ctx.bezierCurveTo(0.2, 0.29, -0.1, 0.31, -0.34, 0.2);
      ctx.closePath();
    };
    hull();
    fill(ctx, C.cream);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#e6d6bd'; ctx.fillRect(-0.5, 0.09, 1, 0.3);
    ctx.fillStyle = t.main; ctx.fillRect(0.17, -0.4, 0.4, 0.8);
    ctx.fillStyle = t.light; ctx.fillRect(0.17, -0.2, 0.2, 0.09);
    ctx.fillStyle = t.main; ctx.fillRect(-0.27, -0.4, 0.09, 0.8);
    if (e.spent) { ctx.fillStyle = 'rgba(43,35,66,0.45)'; oval(ctx, -0.36, 0, 0.16, 0.3); ctx.fill(); }
    ctx.restore();
    hull();
    ink(ctx);
    oval(ctx, 0.0, -0.01, 0.105);
    fill(ctx, C.sky);
    ink(ctx, 0.045);
    oval(ctx, -0.03, -0.04, 0.032);
    fill(ctx, '#ffffff');
    if (e.hurt > 0.05) crackLines(ctx, ROCKET_CRACKS, e.hurt, 0.035, INK);
  }

  function base(ctx, e) {
    const t = team(e.owner);
    // Padded seat back, behind the egg.
    box(ctx, -0.4, -0.86, 0.8, 0.5, 0.16);
    fill(ctx, t.dark);
    ink(ctx);
    const body = () => box(ctx, -1.47, -0.42, 2.94, 0.84, 0.2);
    body();
    fill(ctx, t.main);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = t.light; ctx.fillRect(-1.5, -0.42, 3, 0.15);
    ctx.fillStyle = t.dark; ctx.fillRect(-1.5, 0.22, 3, 0.25);
    ctx.restore();
    body();
    ink(ctx, 0.07);
    box(ctx, -0.98, -0.18, 1.96, 0.34, 0.17);
    fill(ctx, C.cream);
    ink(ctx, 0.045);
    starPath(ctx, 0, 0.0, 0.17, 0.08, 5);
    fill(ctx, C.yellow);
    ink(ctx, 0.035);
    for (const x of [-0.62, 0.62]) { oval(ctx, x, -0.01, 0.07); fill(ctx, t.main); ink(ctx, 0.03); }
    for (const x of [-1.24, 1.24]) { // big toy bolts
      oval(ctx, x, 0, 0.12);
      fill(ctx, C.yellow);
      ink(ctx, 0.045);
      ctx.beginPath(); ctx.moveTo(x - 0.06, 0); ctx.lineTo(x + 0.06, 0); ink(ctx, 0.04);
    }
  }

  function dummy(ctx, e) {
    const w = 0.6, h = 1.1;
    const shape = () => box(ctx, -w + 0.03, -h + 0.03, 2 * w - 0.06, 2 * h - 0.06, [0.4, 0.4, 0.22, 0.22]);
    shape();
    fill(ctx, '#e9c48f');
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#d3a566'; ctx.fillRect(0.26, -h, 0.5, 2 * h);
    ctx.fillStyle = '#f7dcae'; ctx.fillRect(-w, -h, 0.16, 2 * h);
    ctx.fillStyle = '#9b6bd6'; ctx.fillRect(-w, 0.72, 2 * w, 0.4);
    ctx.fillStyle = '#b98be8'; ctx.fillRect(-w, 0.72, 2 * w, 0.09);
    ctx.restore();
    shape();
    ink(ctx, 0.07);
    const target = [[0.36, '#ffffff'], [0.25, '#ff6b5e'], [0.13, '#ffffff']];
    for (const [r, c] of target) { oval(ctx, 0, 0.22, r); fill(ctx, c); }
    oval(ctx, 0, 0.22, 0.36);
    ink(ctx, 0.05);
    // Button eyes and a stitched, unbothered mouth.
    for (const x of [-0.22, 0.22]) {
      oval(ctx, x, -0.6, 0.11); fill(ctx, INK);
      oval(ctx, x - 0.03, -0.64, 0.035); fill(ctx, '#ffffff');
    }
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-0.2, -0.32); ctx.lineTo(0.2, -0.32);
    for (const x of [-0.12, 0, 0.12]) { ctx.moveTo(x, -0.38); ctx.lineTo(x, -0.26); }
    ink(ctx, 0.045);
    if (e.hurt > 0.05) crackLines(ctx, [[0, 1, [[-0.55, -0.1], [-0.4, 0.0], [-0.45, 0.12]]]], e.hurt, 0.05, '#8a5a2a');
  }

  const DRAW = { plank, plankHalf: plank, wheel, glove: housing, fist, rocket, base, dummy };

  function drawEnt(ctx, e) {
    const fn = DRAW[e.type];
    if (!fn) return;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    const kind = e.type === 'plankHalf' ? 'plank' : e.type === 'fist' ? 'glove' : e.type;
    if (kind === 'plank' || kind === 'glove' || kind === 'rocket') ctx.rotate(-PP.Blueprint.angle(kind, e.rot || 0));
    if (e.glow > 0.02 && !e.spent) { // about to go off
      const g = ctx.createRadialGradient(0, 0, 0.2, 0, 0, 0.8);
      g.addColorStop(0, 'rgba(255,240,140,' + 0.85 * clamp(e.glow, 0, 1) + ')');
      g.addColorStop(1, 'rgba(255,220,90,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-0.8, -0.8, 1.6, 1.6);
    }
    fn(ctx, e);
    ctx.restore();
  }

  /** Public part drawing. A glove is shown complete, with its fist tucked in at rest. */
  function part(ctx, e) {
    drawEnt(ctx, e);
    if (e.type !== 'glove') return;
    ctx.save();
    ctx.rotate(-PP.Blueprint.angle('glove', e.rot || 0));
    ctx.translate(0.27, 0);
    ctx.scale(0.72, 0.72);
    drawEnt(ctx, { type: 'fist', owner: e.owner, rot: 0 });
    ctx.restore();
  }

  // ---------------------------------------------------------------- eggs
  const SHELL = '#fff3dc', SHELL_SHADE = '#efd3ab', YOLK = '#ffb52e';
  const EGG_CRACKS = [
    [0.04, 0.3, [[0.13, -0.45], [0.07, -0.35], [0.15, -0.28], [0.1, -0.21]]],
    [0.2, 0.5, [[-0.35, 0.0], [-0.25, -0.04], [-0.27, 0.05], [-0.18, 0.07]]],
    [0.35, 0.65, [[0.1, -0.21], [0.2, -0.17], [0.23, -0.07], [0.35, -0.04]]],
    [0.5, 0.8, [[-0.13, -0.42], [-0.18, -0.32], [-0.1, -0.29], [-0.16, -0.2], [-0.25, -0.18]]],
    [0.6, 0.9, [[0.33, 0.12], [0.24, 0.13], [0.26, 0.22], [0.14, 0.25], [0.15, 0.33]]],
    [0.75, 1.0, [[-0.18, 0.07], [-0.22, 0.17], [-0.12, 0.2], [-0.15, 0.31], [-0.06, 0.4]]]
  ];

  function eggPath(ctx) {
    const x = PP.PHYS.EGG_RX, y = PP.PHYS.EGG_RY;
    ctx.beginPath();
    ctx.moveTo(0, -y);
    ctx.bezierCurveTo(x * 0.62, -y, x, -y * 0.3, x, y * 0.2);
    ctx.bezierCurveTo(x, y * 0.7, x * 0.58, y, 0, y);
    ctx.bezierCurveTo(-x * 0.58, y, -x, y * 0.7, -x, y * 0.2);
    ctx.bezierCurveTo(-x, -y * 0.3, -x * 0.62, -y, 0, -y);
    ctx.closePath();
  }

  /** Easter-egg zigzag in the team colour, so eggs stay tellable-apart once they fly. */
  function shellPaint(ctx, t) {
    ctx.fillStyle = SHELL_SHADE;
    oval(ctx, -0.1, 0.5, 0.5, 0.2);
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) ctx.lineTo(-0.4 + i * 0.1, i % 2 ? 0.23 : 0.29);
    ctx.lineTo(0.4, 0.37);
    for (let i = 8; i >= 0; i--) ctx.lineTo(-0.4 + i * 0.1, i % 2 ? 0.31 : 0.37);
    ctx.closePath();
    fill(ctx, t.main);
  }

  function face(ctx, f, damage, look, seed) {
    const eyeR = lerp(0.098, 0.135, smooth(0.25, 0.9, f)), eyeH = eyeR * lerp(1.15, 1.25, f);
    const pupil = lerp(0.062, 0.034, smooth(0.3, 0.85, f));
    const blinkT = (now + seed * 1.7) % 3.4;
    const open = f < 0.7 && blinkT < 0.12 ? 0.12 : 1;
    const y = -0.1;
    for (const s of [-1, 1]) {
      const x = 0.035 + s * lerp(0.115, 0.135, f);
      oval(ctx, x, y, eyeR, eyeH * open);
      fill(ctx, '#ffffff');
      ink(ctx, 0.035);
      if (open === 1) {
        const px = x + look.x * (eyeR - pupil) * 0.75, py = y + look.y * (eyeH - pupil) * 0.75;
        oval(ctx, px, py, pupil);
        fill(ctx, INK);
        oval(ctx, px - pupil * 0.3, py - pupil * 0.4, pupil * 0.36);
        fill(ctx, '#ffffff');
      }
      // Brows: flat and determined when calm, inner ends shoot up when scared.
      const by = y - eyeH - lerp(0.035, 0.05, f), tilt = lerp(0.035, -0.06, smooth(0.15, 0.6, f));
      ctx.beginPath();
      ctx.moveTo(x - s * 0.075, by + tilt);
      ctx.lineTo(x + s * 0.075, by - tilt * 0.8);
      ctx.lineCap = 'round';
      ink(ctx, 0.045);
    }
    const my = 0.135, mx = 0.035;
    if (f > 0.66) { // full scream
      const k = smooth(0.66, 0.9, f), wob = 0.012 * Math.sin(now * 31 + seed);
      oval(ctx, mx, my, 0.085 + wob, lerp(0.045, 0.095, k) - wob);
      fill(ctx, '#7a1f3a');
      ctx.save();
      ctx.clip();
      oval(ctx, mx, my + 0.08, 0.07, 0.05);
      fill(ctx, '#ff7f8a');
      ctx.restore();
      oval(ctx, mx, my, 0.085 + wob, lerp(0.045, 0.095, k) - wob);
      ink(ctx, 0.035);
    } else {
      const bend = lerp(0.075, -0.07, smooth(0.12, 0.6, f)), wav = 0.03 * smooth(0.3, 0.6, f);
      ctx.beginPath();
      ctx.moveTo(mx - 0.095, my - bend * 0.35);
      ctx.bezierCurveTo(mx - 0.04, my + bend + wav, mx + 0.04, my + bend - wav, mx + 0.095, my - bend * 0.35);
      ctx.lineCap = 'round';
      ink(ctx, 0.042);
    }
    if (f < 0.5) { // rosy cheeks
      ctx.fillStyle = 'rgba(255,120,120,' + 0.4 * (1 - f * 2) + ')';
      oval(ctx, -0.205, 0.075, 0.05, 0.034); ctx.fill();
      oval(ctx, 0.26, 0.075, 0.045, 0.034); ctx.fill();
    }
  }

  function sweat(ctx, f, seed) {
    const n = f > 0.75 ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const p = (now * 1.6 + i / n + seed * 0.3) % 1, s = i % 2 ? 1 : -1;
      const x = s * (0.3 + p * 0.24), y = -0.28 - Math.sin(p * Math.PI * 0.8) * 0.2 + p * 0.16;
      const r = 0.055 * Math.sin(Math.PI * Math.min(1, p * 1.15 + 0.1)) + 0.012;
      ctx.beginPath();
      ctx.moveTo(x - s * r * 0.6, y - r * 2);
      ctx.quadraticCurveTo(x + r * 1.5, y, x, y + r);
      ctx.quadraticCurveTo(x - r * 1.5, y, x - s * r * 0.6, y - r * 2);
      fill(ctx, '#7fd8ff');
      ink(ctx, 0.022, '#2f7fb8');
    }
  }

  function splat(ctx, t) {
    // Yolk with the KO face, slumped in the lower half of its shell.
    ctx.beginPath();
    ctx.moveTo(-0.33, 0.02);
    ctx.bezierCurveTo(-0.37, -0.42, 0.37, -0.42, 0.33, 0.02);
    ctx.closePath();
    fill(ctx, YOLK);
    ink(ctx);
    oval(ctx, -0.13, -0.24, 0.075, 0.035);
    fill(ctx, '#ffe48a');
    ctx.beginPath();
    for (const x of [-0.11, 0.15]) {
      ctx.moveTo(x - 0.055, -0.185); ctx.lineTo(x + 0.055, -0.075);
      ctx.moveTo(x + 0.055, -0.185); ctx.lineTo(x - 0.055, -0.075);
    }
    ctx.lineCap = 'round';
    ink(ctx, 0.05);
    const rim = [[-0.35, 0.03], [-0.25, -0.05], [-0.17, 0.05], [-0.07, -0.03], [0.03, 0.06], [0.13, -0.03], [0.23, 0.05], [0.35, -0.02]];
    const cup = () => {
      const x = PP.PHYS.EGG_RX, y = PP.PHYS.EGG_RY;
      ctx.beginPath();
      rim.forEach((p) => ctx.lineTo(p[0], p[1]));
      ctx.bezierCurveTo(x * 1.04, y * 0.7, x * 0.6, y, 0, y);
      ctx.bezierCurveTo(-x * 0.6, y, -x * 1.04, y * 0.7, rim[0][0], rim[0][1]);
      ctx.closePath();
    };
    cup();
    fill(ctx, SHELL);
    ctx.save(); ctx.clip(); shellPaint(ctx, t); ctx.restore();
    cup();
    ink(ctx);
    ctx.beginPath(); // yolk dribbling over the rim
    ctx.moveTo(0.05, -0.04);
    ctx.bezierCurveTo(0.03, 0.1, 0.06, 0.2, 0.1, 0.2);
    ctx.bezierCurveTo(0.15, 0.2, 0.13, 0.1, 0.17, 0.1);
    ctx.bezierCurveTo(0.21, 0.1, 0.22, 0.04, 0.21, -0.04);
    fill(ctx, YOLK);
    ink(ctx, 0.04);
    ctx.fillStyle = YOLK;
    ctx.fillRect(0.08, -0.08, 0.11, 0.07);
    for (let i = 0; i < 3; i++) { // dizzy stars
      const a = now * 3.2 + i * TAU / 3;
      starPath(ctx, Math.cos(a) * 0.42, -0.5 + Math.sin(a) * 0.09, 0.09, 0.04, 5, a);
      fill(ctx, C.yellow);
      ink(ctx, 0.03);
    }
  }

  /** Egg at the origin. `egg.look` = {x,y} unit vector, y down, forward = +x (optional). */
  function egg(ctx, e, time) {
    if (time !== undefined) now = time;
    const t = team(e.owner), dmg = clamp((e.damage || 0) / 100, 0, 1), seed = (e.owner || 0) + 1;
    const f = clamp(Math.max(e.fear || 0, dmg * 0.65), 0, 1);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    ctx.save();
    if (e.cracked) splat(ctx, t);
    else {
      const k = smooth(0.55, 1, f);
      const breathe = 0.014 * Math.sin(now * 3 + seed);
      ctx.translate(Math.sin(now * 57 + seed) * 0.014 * k, PP.PHYS.EGG_RY);
      ctx.scale(1.06 - breathe, 1.06 + breathe);
      ctx.translate(0, -PP.PHYS.EGG_RY);
      eggPath(ctx);
      fill(ctx, SHELL);
      ctx.save();
      ctx.clip();
      shellPaint(ctx, t);
      ctx.rotate(-0.5);
      oval(ctx, 0.02, -0.34, 0.11, 0.045);
      fill(ctx, '#ffffff');
      ctx.restore();
      ctx.save();
      eggPath(ctx);
      ctx.clip();
      if (dmg > 0.03) crackLines(ctx, EGG_CRACKS, dmg, 0.036, '#64432f');
      ctx.restore();
      eggPath(ctx);
      ink(ctx);
      const look = e.look || { x: 0.75 + 0.25 * Math.sin(now * 0.9 + seed), y: 0.15 * Math.sin(now * 1.3) };
      face(ctx, f, dmg, look, seed);
      if (f > 0.5) sweat(ctx, f, seed);
    }
    ctx.restore();
    if (e.seated !== false) { // front lip of the seat, holding the egg in
      ctx.beginPath();
      ctx.moveTo(-0.43, 0.26);
      ctx.quadraticCurveTo(0, 0.46, 0.43, 0.26);
      ctx.lineTo(0.38, 0.5);
      ctx.quadraticCurveTo(0, 0.56, -0.38, 0.5);
      ctx.closePath();
      fill(ctx, t.main);
      ink(ctx);
      ctx.beginPath();
      ctx.moveTo(-0.32, 0.37); ctx.quadraticCurveTo(0, 0.5, 0.32, 0.37);
      ctx.lineCap = 'round';
      ink(ctx, 0.04, t.light);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- playground
  const HAZE = '#dff2f7', EDGE = '#8f93b8';
  const hz = (color, k) => mix(color, HAZE, k === undefined ? 0.38 : k);
  const FULL = (cl) => cl.x <= 0 && cl.y <= 0 && cl.w >= PP.VIEW.W && cl.h >= PP.VIEW.H;
  const clipOf = (view) => view.clip || { x: 0, y: 0, w: PP.VIEW.W, h: PP.VIEW.H };
  const LAWN = 1.15; // how far up the lawn reaches behind the play line

  /** Clip small yards to their panel. The main arena is left open so shake never shows an edge. */
  function clipView(ctx, view) {
    const cl = clipOf(view);
    if (FULL(cl)) return;
    ctx.beginPath();
    ctx.rect(cl.x, cl.y, cl.w, cl.h);
    ctx.clip();
  }

  /** Move into world units with y pointing down (multiply world y by -1 when drawing). */
  function toWorld(ctx, view) {
    ctx.translate(view.ox, view.oy);
    ctx.scale(view.ppu, view.ppu);
    ctx.lineJoin = 'round';
  }

  function toyBlock(ctx, x, y, s, color, letter, line, w) {
    w = w || s;
    const side = mix(color, INK, 0.16), light = mix(color, '#ffffff', 0.35);
    box(ctx, x, y, w, s, s * 0.09);
    fill(ctx, color);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = light; ctx.fillRect(x, y, w, s * 0.1);
    ctx.fillStyle = side; ctx.fillRect(x, y + s * 0.88, w, s * 0.2);
    ctx.restore();
    const m = Math.min(w, s);
    box(ctx, x + w * 0.16, y + s * 0.17, w * 0.68, s * 0.64, m * 0.09);
    fill(ctx, light);
    if (letter) text(ctx, letter, x + w / 2, y + s * 0.49, m * 0.6, mix(color, INK, 0.3));
    box(ctx, x, y, w, s, s * 0.09);
    ink(ctx, 0.07, line);
  }

  function tree(ctx, x, y, s, color) {
    ctx.fillStyle = hz('#a8744a', 0.5);
    ctx.fillRect(x - 0.12 * s, y - 1.2 * s, 0.24 * s, 1.3 * s);
    ctx.beginPath();
    for (const [a, b, r] of [[0, -2.1, 0.85], [-0.6, -1.6, 0.62], [0.6, -1.6, 0.62]]) {
      ctx.moveTo(x + a * s + r * s, y + b * s);
      ctx.arc(x + a * s, y + b * s, r * s, 0, TAU);
    }
    fill(ctx, color);
    oval(ctx, x - 0.25 * s, y - 2.35 * s, 0.32 * s, 0.22 * s);
    fill(ctx, mix(color, '#ffffff', 0.3));
  }

  function slide(ctx, x, y, dir) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    ctx.lineCap = 'round';
    const post = (x0, y0, x1, y1, w, c) => {
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      ink(ctx, w + 0.14, EDGE); ink(ctx, w, c);
    };
    for (let i = 1; i < 7; i++) post(-2.2 + i * 0.083, -i * 0.58, -1.1 + i * 0.083, -i * 0.58, 0.12, hz('#ffffff', 0.1)); // rungs
    post(-2.2, 0, -1.5, -4.9, 0.2, hz(C.team[1].main));
    post(-1.1, 0, -0.4, -4.9, 0.2, hz(C.team[1].main));
    const chute = () => {
      ctx.beginPath();
      ctx.moveTo(-0.5, -4.0);
      ctx.bezierCurveTo(1.2, -4.0, 1.7, -0.7, 4.2, -0.5);
    };
    post(1.35, 0, 1.35, -2.2, 0.18, hz(C.team[1].main));
    chute(); ink(ctx, 0.74, EDGE);
    chute(); ink(ctx, 0.6, hz('#ffc42e', 0.3));
    chute(); ink(ctx, 0.22, hz('#ffe48a', 0.2));
    box(ctx, -1.75, -4.15, 1.5, 0.24, 0.08); fill(ctx, hz(C.team[0].main)); ink(ctx, 0.07, EDGE);
    poly(ctx, [[-1.95, -5.0], [-1.0, -6.1], [-0.05, -5.0]]);
    fill(ctx, hz(C.team[0].main)); ink(ctx, 0.08, EDGE);
    ctx.restore();
  }

  function swingFrame(ctx, x, y) {
    ctx.lineCap = 'round';
    const legs = [[-2.4, 0, -1.9, -4.6], [-1.4, 0, -1.9, -4.6], [2.4, 0, 1.9, -4.6], [1.4, 0, 1.9, -4.6], [-2.1, -4.6, 2.1, -4.6]];
    for (const pass of [[0.34, EDGE], [0.2, hz('#58c96b')]]) {
      for (const [a, b, c, d] of legs) {
        ctx.beginPath(); ctx.moveTo(x + a, y + b); ctx.lineTo(x + c, y + d);
        ink(ctx, pass[0], pass[1]);
      }
    }
  }

  function swingSeats(ctx, x, y) {
    ctx.lineCap = 'round';
    [-0.85, 0.85].forEach((dx, i) => {
      ctx.save();
      ctx.translate(x + dx, y - 4.5);
      ctx.rotate(0.2 * Math.sin(now * 1.5 + i * 1.9));
      ctx.beginPath(); ctx.moveTo(-0.32, 0); ctx.lineTo(-0.32, 3.3); ctx.moveTo(0.32, 0); ctx.lineTo(0.32, 3.3);
      ink(ctx, 0.07, EDGE);
      box(ctx, -0.48, 3.25, 0.96, 0.2, 0.08);
      fill(ctx, hz(C.team[i].main, 0.3));
      ink(ctx, 0.07, EDGE);
      ctx.restore();
    });
  }

  function scene(halfW) { // where the furniture goes, in world x
    return halfW > 11
      ? { slide: [-9.4, 1], swing: 9.2, blocks: [1.6, -4.4], trees: [-14, -5.2, 4.9, 13.8] }
      : { slide: [-halfW * 0.5, 1], swing: null, blocks: [halfW * 0.42], trees: [-halfW * 0.92, halfW * 0.86] };
  }

  /** Everything that never moves, painted once per view size. */
  function paintStatic(ctx, view, halfW, W, H, M) {
    const cl = clipOf(view), left = (cl.x - M - view.ox) / view.ppu, right = left + W / view.ppu;
    const top = (cl.y - M - view.oy) / view.ppu, bottom = top + H / view.ppu;
    const s = scene(halfW), r = rng(7);
    ctx.save();
    ctx.translate(-cl.x + M, -cl.y + M);
    toWorld(ctx, view);

    let g = ctx.createLinearGradient(0, top, 0, 0);
    g.addColorStop(0, '#63c4ff'); g.addColorStop(0.55, '#aee6ff'); g.addColorStop(1, '#fff3d4');
    ctx.fillStyle = g;
    ctx.fillRect(left, top, right - left, bottom - top);

    // Sun, tucked under the scoreboard and off to one side.
    const sx = halfW * 0.42, sy = Math.max(top * 0.62, -10.2), sr = Math.min(1.1, -top * 0.1);
    g = ctx.createRadialGradient(sx, sy, sr * 0.5, sx, sy, sr * 4);
    g.addColorStop(0, 'rgba(255,246,190,0.95)'); g.addColorStop(1, 'rgba(255,246,190,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - sr * 4, sy - sr * 4, sr * 8, sr * 8);
    starPath(ctx, sx, sy, sr * 1.55, sr * 1.15, 14); fill(ctx, '#ffe27a');
    oval(ctx, sx, sy, sr); fill(ctx, '#fff3b0');

    const hill = (x, w, h, color) => {
      ctx.beginPath(); ctx.moveTo(x - w, 0);
      ctx.bezierCurveTo(x - w * 0.5, -h * 1.33, x + w * 0.5, -h * 1.33, x + w, 0);
      fill(ctx, color);
    };
    const k = halfW / 15.5;
    hill(-12 * k, 11, 4.6, '#c3ebd0'); hill(3 * k, 13, 3.9, '#c9eecf'); hill(15 * k, 9, 5.0, '#bfe9cd');
    hill(-5 * k, 9, 3.0, '#a6e0b0'); hill(10 * k, 10, 3.1, '#a9e2b0');
    s.trees.forEach((x, i) => tree(ctx, x, -LAWN, 1.0 + 0.25 * (i % 2), i % 2 ? '#93d6a0' : '#84cf9c'));

    // Picket fence along the back of the lawn.
    ctx.fillStyle = '#f4fbf7';
    for (let x = Math.floor(left); x < right; x += 0.62) {
      poly(ctx, [[x, -LAWN + 0.1], [x, -LAWN - 0.75], [x + 0.17, -LAWN - 0.98], [x + 0.34, -LAWN - 0.75], [x + 0.34, -LAWN + 0.1]]);
      fill(ctx, '#f6fcfa'); ink(ctx, 0.035, '#c4d8d8');
    }
    for (const y of [-LAWN - 0.62, -LAWN - 0.22]) { ctx.fillStyle = '#e6f2f0'; ctx.fillRect(left, y, right - left, 0.12); }

    g = ctx.createLinearGradient(0, -LAWN, 0, 0);
    g.addColorStop(0, '#a9e58c'); g.addColorStop(1, '#7fd276');
    ctx.fillStyle = g;
    ctx.fillRect(left, -LAWN, right - left, LAWN + 0.05);
    for (let i = 0; i < halfW * 5; i++) {
      const x = left + r() * (right - left), y = -0.15 - r() * (LAWN - 0.3);
      if (i % 4) { ctx.beginPath(); ctx.moveTo(x - 0.07, y - 0.12); ctx.lineTo(x, y); ctx.lineTo(x + 0.07, y - 0.13); ink(ctx, 0.035, '#5fb862'); }
      else { oval(ctx, x, y, 0.065); fill(ctx, i % 8 ? '#fff6c8' : '#ffc4d6'); }
    }

    slide(ctx, s.slide[0], -0.65, s.slide[1]);
    if (s.swing !== null) swingFrame(ctx, s.swing, -0.65);
    const palette = ['#ff8a7a', '#ffd257', '#7fd98c', '#79b6ff', '#c79bf0'];
    s.blocks.forEach((x, i) => {
      const n = (j) => hz(palette[(i * 3 + j) % 5], 0.3), y = -0.5 - i * 0.12, b = 1.25;
      toyBlock(ctx, x - b, y - b, b, n(0), 'EP'[i], EDGE);
      toyBlock(ctx, x + 0.04, y - b, b, n(1), 'GL'[i], EDGE);
      if (!i) toyBlock(ctx, x - b * 0.45, y - 2 * b, b, n(2), 'G', EDGE);
    });
    const ball = halfW > 11 ? 5.0 : halfW * 0.8; // beach ball
    oval(ctx, ball, -0.95, 0.55); fill(ctx, '#fffaf0');
    ctx.save(); ctx.clip();
    palette.slice(0, 3).forEach((c, i) => {
      ctx.beginPath(); ctx.moveTo(ball, -1.1); ctx.arc(ball, -1.1, 1, i * TAU / 3, i * TAU / 3 + TAU / 6); fill(ctx, hz(c, 0.25));
    });
    ctx.restore();
    oval(ctx, ball, -0.95, 0.55); ink(ctx, 0.07, EDGE);

    // Foam-mat floor, tinted by whose side it is.
    const own = view.owner;
    const tile = (x) => {
      const t = C.team[own === 0 || own === 1 ? own : x < 0 ? 0 : 1];
      return x & 1 ? mix(t.pale, t.light, 0.35) : t.pale;
    };
    for (let x = -Math.ceil(halfW + 2); x < halfW + 2; x += 1) {
      ctx.fillStyle = tile(x);
      ctx.fillRect(x, 0, 1.02, bottom + 1);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(x, 0.02, 1.02, 0.16);
    }
    for (let x = -Math.ceil(halfW + 2); x < halfW + 2; x += 1) { // interlocking puzzle tabs
      for (let y = 0.62; y < bottom; y += 0.9) { oval(ctx, x + 1.07, y, 0.13); fill(ctx, tile(x)); }
    }
    g = ctx.createLinearGradient(0, 0.2, 0, Math.max(1, bottom));
    g.addColorStop(0, 'rgba(43,35,66,0)'); g.addColorStop(1, 'rgba(43,35,66,0.2)');
    ctx.fillStyle = g;
    ctx.fillRect(left, 0.2, right - left, bottom);
    if (own === undefined && halfW > 11) {
      starPath(ctx, 0, 1.05, 0.62, 0.3, 5); fill(ctx, C.yellow); ink(ctx, 0.08);
    }
    ctx.beginPath(); ctx.moveTo(left, 0.035); ctx.lineTo(right, 0.035); ink(ctx, 0.08);

    // Walls: alphabet blocks. Only a sliver may be on screen, so size them to what shows.
    const n = PP.PHYS.WALL_H, word = ['CRACK', 'SMASH'];
    for (const side of [-1, 1]) {
      const edge = side < 0 ? (cl.x - view.ox) / view.ppu : (cl.x + cl.w - view.ox) / view.ppu;
      const w = clamp(Math.abs(edge) - halfW, 0.4, 1);
      for (let i = 0; i < n; i++) {
        const c = palette[(i * 2 + (side > 0 ? 3 : 0)) % 5], x = side < 0 ? -halfW - w : halfW;
        for (let q = 2; q >= 1; q--) toyBlock(ctx, x + side * q * w, -i - 1, 1, palette[(i + q) % 5], '', INK, w);
        toyBlock(ctx, x, -i - 1, 1, c, word[side < 0 ? 0 : 1][n - 1 - i], INK, w);
      }
    }
    ctx.restore();
  }

  const cache = new Map();
  function staticLayer(ctx, view, halfW) {
    const cl = clipOf(view), m = ctx.getTransform();
    const scale = clamp(Math.round(Math.hypot(m.a, m.b) * 100) / 100, 0.25, 3);
    const M = FULL(cl) ? 70 : 0;
    const key = [cl.x, cl.y, cl.w, cl.h, view.ox, view.oy, view.ppu, view.owner, halfW, scale].join();
    let hit = cache.get(key);
    if (!hit) {
      if (cache.size >= 6) cache.delete(cache.keys().next().value);
      const canvas = document.createElement('canvas'), W = cl.w + 2 * M, H = cl.h + 2 * M;
      canvas.width = Math.ceil(W * scale);
      canvas.height = Math.ceil(H * scale);
      const c = canvas.getContext('2d');
      c.scale(scale, scale);
      paintStatic(c, view, halfW, W, H, M);
      hit = { canvas, x: cl.x - M, y: cl.y - M, w: canvas.width / scale, h: canvas.height / scale };
      cache.set(key, hit);
    }
    return hit;
  }

  function cloud(ctx, x, y, s) {
    ctx.beginPath();
    for (const [a, b, r] of [[-1.1, 0, 0.55], [-0.4, -0.35, 0.75], [0.5, -0.2, 0.65], [1.15, 0.05, 0.48]]) {
      ctx.moveTo(x + (a + r) * s, y + b * s);
      ctx.arc(x + a * s, y + b * s, r * s, 0, TAU);
    }
    ctx.rect(x - 1.1 * s, y, 2.25 * s, 0.53 * s);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fill();
  }

  function arena(ctx, view, halfW, time) {
    if (time !== undefined) now = time;
    const layer = staticLayer(ctx, view, halfW), cl = clipOf(view);
    ctx.save();
    clipView(ctx, view);
    ctx.drawImage(layer.canvas, layer.x, layer.y, layer.w, layer.h);
    toWorld(ctx, view);
    const top = (cl.y - view.oy) / view.ppu, span = halfW * 2 + 8;
    if (top < -7) {
      const n = halfW > 11 ? 4 : 2;
      for (let i = 0; i < n; i++) {
        const x = ((i * span / n + now * (0.22 + 0.07 * (i % 3))) % span) - span / 2;
        cloud(ctx, x, top * (0.6 + 0.13 * ((i * 2) % 3)), 0.75 + 0.25 * (i % 2));
      }
    }
    const s = scene(halfW);
    if (s.swing !== null) swingSeats(ctx, s.swing, -0.65);
    ctx.restore();
  }

  // ---------------------------------------------------------------- whole snapshot
  const ORDER = { dummy: 0, base: 1, plankHalf: 2, plank: 3, rocket: 4, wheel: 5, glove: 6, fist: 7 };
  const WIDTH = { dummy: 0.65, base: 1.5, plank: 0.5, plankHalf: 0.3, rocket: 0.45, wheel: 0.45, glove: 0.45, fist: 0.35 };

  function place(ctx, e) {
    ctx.translate(e.x, -e.y);
    ctx.rotate(-(e.a || 0));
    ctx.scale(e.facing < 0 ? -1 : 1, 1);
  }

  /** Eggs stare at whatever enemy thing is closest. */
  function lookAt(e, ents) {
    let best = null, bd = 1e9;
    for (const o of ents) {
      if (o.owner === e.owner) continue;
      const d = (o.x - e.x) * (o.x - e.x) + (o.y - e.y) * (o.y - e.y);
      if (d < bd) { bd = d; best = o; }
    }
    if (!best) return undefined;
    const d = Math.sqrt(bd) || 1, wx = (best.x - e.x) / d, wy = (best.y - e.y) / d;
    const c = Math.cos(e.a || 0), s = Math.sin(e.a || 0); // into the egg's own turned frame
    return { x: (wx * c + wy * s) * (e.facing < 0 ? -1 : 1), y: -(-wx * s + wy * c) };
  }

  const RIGID = { base: 1, plank: 1, glove: 1, rocket: 1 };

  /** Metal struts showing which neighbours are bolted together. Rigid parts of one chunk share an
   *  angle and sit exactly one cell apart, so this works from positions alone (replays, online). */
  function struts(ctx, ents) {
    const parts = ents.filter((e) => RIGID[e.type] || e.type === 'wheel');
    const rigid = parts.filter((e) => RIGID[e.type]);
    const pts = (e) => (e.type === 'base' ? [-1, 0, 1] : [0]).map((d) => [e.x + d * Math.cos(e.a), e.y + d * Math.sin(e.a)]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const p of rigid) {
      const c = Math.cos(p.a), s = Math.sin(p.a);
      for (const q of parts) {
        if (p === q || q.owner !== p.owner || !!q.loose !== !!p.loose || (q.type === 'base')) continue;
        if (q.type !== 'wheel' && (q.id < p.id && p.type !== 'base' || Math.abs(Math.sin(q.a - p.a)) > 0.02)) continue;
        for (const [x, y] of pts(p)) {
          const dx = q.x - x, dy = q.y - y, u = Math.abs(dx * c + dy * s), v = Math.abs(dy * c - dx * s);
          if ((Math.abs(u - 1) < 0.04 && v < 0.04) || (Math.abs(v - 1) < 0.04 && u < 0.04)) { ctx.moveTo(x, -y); ctx.lineTo(q.x, -q.y); }
        }
      }
    }
    ctx.lineWidth = 0.27; ctx.strokeStyle = PP.COLORS.ink; ctx.stroke();
    ctx.lineWidth = 0.15; ctx.strokeStyle = '#aeb6cf'; ctx.stroke();
  }

  function world(ctx, view, snap, time) {
    if (time !== undefined) now = time;
    if (!snap) return;
    ctx.save();
    clipView(ctx, view);
    toWorld(ctx, view);

    ctx.beginPath(); // one merged soft shadow
    for (const e of snap.ents.concat(snap.eggs)) {
      const k = 1 - e.y / 9, w = (WIDTH[e.type] || 0.3) * k * 1.15;
      if (k <= 0.1) continue;
      ctx.moveTo(e.x + w, 0.1);
      ctx.ellipse(e.x, 0.1, w, 0.1 * k + 0.02, 0, 0, TAU);
    }
    fill(ctx, 'rgba(43,35,66,0.24)');

    struts(ctx, snap.ents);
    const ents = snap.ents.slice().sort((a, b) => ORDER[a.type] - ORDER[b.type]);
    for (const e of ents) {
      if (e.type === 'fist' && !e.cut && e.ax !== undefined) {
        const dx = e.x - e.ax, dy = e.y - e.ay, len = Math.hypot(dx, dy);
        if (len > 0.45) coil(ctx, e.ax + dx / len * 0.25, -(e.ay + dy / len * 0.25), e.x - dx / len * 0.3, -(e.y - dy / len * 0.3), 6, 0.17);
      }
      ctx.save();
      place(ctx, e);
      drawEnt(ctx, e);
      ctx.restore();
    }
    for (const e of snap.eggs) {
      ctx.save();
      place(ctx, e);
      egg(ctx, e.look ? e : Object.assign({}, e, { look: lookAt(e, snap.ents) }));
      ctx.restore();
    }
    ctx.restore();
  }

  PP.Art = { part, egg, arena, world, struts, FONT };
})(globalThis.PP = globalThis.PP || {});
