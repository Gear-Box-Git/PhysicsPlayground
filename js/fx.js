/* Particles, comic bursts and screen shake. Positions are in world metres. */
(function (PP) {
  'use strict';

  const C = PP.COLORS, TAU = Math.PI * 2;
  const MAX_BITS = 420;       // oldest particles go first
  const SHAKE_PIXELS = 24, SHAKE_ANGLE = 0.014, SHAKE_DECAY = 1.9;
  const WORD_GAP = 0.4;       // seconds between comic words
  const WORDS = { hit: ['POW!', 'BAM!', 'BONK!', 'WHAM!'], snap: ['SNAP!'], detach: ['CLUNK!', 'BOING!'], egg: ['OW!', 'EEK!', 'OOF!'] };
  const WOOD = [C.wood, C.woodDark, '#ffd596'];

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const team = (owner) => C.team[owner] || { main: C.yellow, dark: C.woodDark, light: C.cream };

  PP.createFX = function () {
    let bits = [], words = [], smokeDebt = 0, trauma = 0, clock = 0, lastWord = -9, eggs = [];
    const shake = { x: 0, y: 0, a: 0 };

    function add(kind, x, y, o) {
      if (bits.length >= MAX_BITS) bits.splice(0, 20);
      bits.push(Object.assign({ kind, x, y, vx: 0, vy: 0, a: rand(0, TAU), spin: 0, r: 0.1, life: 0.6, t: 0, g: 0, drag: 0, color: '#fff' }, o));
    }
    function burst(kind, n, x, y, speed, o) {
      for (let i = 0; i < n; i++) {
        const a = rand(0, TAU), v = speed * rand(0.35, 1);
        add(kind, x, y, Object.assign({ vx: Math.cos(a) * v, vy: Math.sin(a) * v, spin: rand(-14, 14) }, typeof o === 'function' ? o(i) : o));
      }
    }
    function word(text, x, y, size, color, force) {
      if (!force && clock - lastWord < WORD_GAP) return;
      lastWord = clock;
      let top = Math.max(y, 0.6) + 2.1 + size * 0.6;
      // Faces matter more than words: float above any egg this would cover.
      for (const e of eggs) if (Math.abs(e.x - x) < 2.4 && top - e.y > -1.6) top = Math.max(top, e.y + 1.7 + size * 0.6);
      words = words.filter((w) => Math.abs(w.x - x) > 3.6 || Math.abs(w.y - top) > 1.6).slice(-3); // no unreadable piles
      words.push({ text, x, y: top, size: size * 0.75, color, t: 0, life: 0.55 + size * 0.25, a: rand(-0.22, 0.22) });
    }
    const kick = (v) => { trauma = Math.min(1, Math.max(trauma, v) + v * 0.15); };
    const dust = (n, x, y, speed) => burst('puff', n, x, Math.max(y, 0.12), speed, () => ({
      vy: rand(0.2, 1.4), r: rand(0.12, 0.26), life: rand(0.35, 0.7), drag: 3, color: '#fff3da'
    }));
    const stars = (n, x, y, speed) => burst('star', n, x, y, speed, () => ({
      r: rand(0.13, 0.26), life: rand(0.35, 0.65), drag: 2.5, color: pick([C.yellow, '#ffffff', '#ffe58c'])
    }));

    function onEvent(e) {
      const { x, y } = e;
      switch (e.type) {
        case 'hit': {
          const s = clamp(e.strength || 0, 0, 1);
          if (s < 0.08) return;
          kick(s * 0.62);
          if (y < 0.7 || s < 0.25) dust(2 + Math.round(s * 7), x, y, 1.5 + 3 * s);
          if (s > 0.25) {
            stars(Math.round(2 + s * 8), x, y, 3 + 6 * s);
            add('ring', x, y, { r: 0.3 + s * 0.9, life: 0.22 });
          }
          if (s > 0.6) word(pick(WORDS.hit), x, y, 0.65 + s * 0.4, C.yellow);
          break;
        }
        case 'snap':
          kick(0.45);
          burst('splinter', 13, x, y, 7, () => ({ vy: rand(1, 8), r: rand(0.1, 0.24), life: rand(0.7, 1.4), g: 14, color: pick(WOOD) }));
          dust(4, x, y, 2);
          word(pick(WORDS.snap), x, y, 0.65, '#ffb35c');
          break;
        case 'detach':
          kick(0.42);
          burst('chip', 7, x, y, 5.5, () => ({ vy: rand(1, 6), r: rand(0.07, 0.13), life: rand(0.6, 1.1), g: 14, color: pick([team(e.owner).main, C.yellow, '#aeb6cf']) }));
          dust(3, x, y, 2);
          word(pick(WORDS.detach), x, y, 0.6, '#ffffff');
          break;
        case 'punch':
          kick(0.22);
          add('ring', x, y, { r: 0.65, life: 0.2 });
          for (let i = 0; i < 5; i++) {
            add('streak', x + rand(-0.2, 0.2), y + rand(-0.35, 0.35), { vx: (e.dx || 0) * rand(7, 13), vy: (e.dy || 0) * rand(7, 13), r: rand(0.3, 0.6), life: 0.18, color: '#ffffff' });
          }
          break;
        case 'rocket':
          kick(0.3);
          dust(6, x, y, 3);
          burst('spark', 9, x, y, 6, () => ({ r: rand(0.05, 0.1), life: rand(0.2, 0.45), g: 6, color: pick(['#ffc93c', '#ff7a2f', '#fffbe6']) }));
          break;
        case 'rocketEnd':
          burst('puff', 5, x, y, 1.2, () => ({ vy: rand(0.4, 1.4), r: rand(0.14, 0.24), life: rand(0.5, 0.9), drag: 2, color: '#b9b4c8' }));
          break;
        case 'eggHit': {
          const s = clamp((e.amount || 0) / 35, 0.1, 1);
          kick(0.25 + s * 0.45);
          burst('shell', Math.round(2 + s * 7), x, y, 3 + 3 * s, () => ({ vy: rand(1, 5), r: rand(0.05, 0.1), life: rand(0.5, 1), g: 13, color: '#fff3dc' }));
          stars(Math.round(2 + s * 5), x, y, 4 + 3 * s);
          if ((e.amount || 0) >= 6) word(pick(WORDS.egg), x, y, 0.55 + s * 0.35, '#ffffff');
          break;
        }
        case 'eggLoose':
          word('YIKES!', x, y, 0.75, team(e.owner).light, true);
          break;
        case 'eggCrack':
          kick(1);
          add('flash', x, y, { r: 2.6, life: 0.2 });
          add('ring', x, y, { r: 2.4, life: 0.35 });
          add('ring', x, y, { r: 1.5, life: 0.25 });
          burst('yolk', 24, x, y, 8, (i) => ({ vy: rand(0, 9), r: rand(0.07, 0.22), life: rand(2.4, 4), g: 15, color: i % 4 ? '#ffb52e' : '#fffdf2' }));
          burst('shell', 18, x, y, 9, () => ({ vy: rand(1, 9), r: rand(0.08, 0.19), life: rand(1.2, 2.4), g: 14, color: '#fff3dc' }));
          for (let i = 0; i < 12; i++) { // from around the egg, so the crack itself stays in view
            const a = i * TAU / 12;
            add('star', x + Math.cos(a) * 0.8, y + Math.sin(a) * 0.8, { vx: Math.cos(a) * 7, vy: Math.sin(a) * 7, spin: rand(-14, 14), r: rand(0.13, 0.26), life: rand(0.35, 0.65), drag: 2.5, color: C.yellow });
          }
          word('CRACK!', x, y + 0.4, 1.3, C.yellow, true);
          break;
      }
    }

    /** Rocket exhaust comes from the picture itself, so replays smoke too. */
    function exhaust(dt, snap) {
      const rockets = snap && snap.ents ? snap.ents.filter((e) => e.type === 'rocket' && e.thrust > 0.05) : [];
      if (!rockets.length) { smokeDebt = 0; return; }
      smokeDebt = Math.min(3, smokeDebt + dt * 38);
      while (smokeDebt >= 1) {
        smokeDebt -= 1;
        for (const e of rockets) {
          const q = PP.Blueprint.angle('rocket', e.rot || 0), f = e.facing < 0 ? -1 : 1;
          const a = (e.a || 0), lx = Math.cos(q) * f, ly = Math.sin(q);
          const dx = lx * Math.cos(a) - ly * Math.sin(a), dy = lx * Math.sin(a) + ly * Math.cos(a);
          add('puff', e.x - dx * 1.15, Math.max(0.1, e.y - dy * 1.15), {
            vx: -dx * rand(3, 6) + rand(-0.8, 0.8), vy: -dy * rand(3, 6) + rand(-0.3, 1.1),
            r: rand(0.13, 0.27), life: rand(0.45, 0.95), drag: 3, color: pick(['#ffffff', '#ece6f4', '#ffe9c9'])
          });
          if (Math.random() < 0.4) add('spark', e.x - dx * 0.7, e.y - dy * 0.7, { vx: -dx * rand(6, 11) + rand(-2, 2), vy: -dy * rand(6, 11) + rand(-2, 2), r: 0.06, life: 0.3, g: 6, color: '#ffc93c' });
        }
      }
    }

    function update(dt, snap) {
      clock += dt;
      if (snap && snap.eggs) eggs = snap.eggs;
      exhaust(dt, snap);
      let n = 0;
      for (const p of bits) {
        p.t += dt;
        if (p.t >= p.life) continue;
        if (!p.stuck) {
          p.vy -= p.g * dt;
          const k = Math.exp(-p.drag * dt);
          p.vx *= k; p.vy *= k;
          p.x += p.vx * dt; p.y += p.vy * dt;
          p.a += p.spin * dt;
          if (p.g > 6 && p.y < 0.05) {
            p.y = 0.05;
            if (p.kind === 'yolk') p.stuck = true; // splat!
            else { p.vy = Math.abs(p.vy) * 0.35; p.vx *= 0.6; p.spin *= 0.5; }
          }
        }
        bits[n++] = p;
      }
      bits.length = n;
      for (const w of words) w.t += dt;
      words = words.filter((w) => w.t < w.life);
      trauma = Math.max(0, trauma - SHAKE_DECAY * dt * (0.35 + trauma));
      const s = trauma * trauma, t = clock * 60;
      shake.x = SHAKE_PIXELS * s * (Math.sin(t * 0.93) + Math.sin(t * 1.71 + 1)) * 0.55;
      shake.y = SHAKE_PIXELS * s * (Math.sin(t * 1.13 + 2) + Math.sin(t * 1.57 + 4)) * 0.55;
      shake.a = SHAKE_ANGLE * s * Math.sin(t * 0.77 + 5);
    }

    function starPath(ctx, R, r, n) {
      ctx.beginPath();
      for (let i = 0; i < n * 2; i++) {
        const a = i * Math.PI / n - Math.PI / 2, q = i % 2 ? r : R;
        ctx.lineTo(Math.cos(a) * q, Math.sin(a) * q);
      }
      ctx.closePath();
    }

    function drawBit(ctx, p) {
      const k = p.t / p.life, fade = Math.min(1, (1 - k) * 3);
      ctx.save();
      ctx.translate(p.x, -p.y);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 0.035;
      switch (p.kind) {
        case 'puff':
          ctx.globalAlpha = 0.8 * (1 - k);
          ctx.beginPath(); ctx.arc(0, 0, p.r * (0.7 + 1.5 * k), 0, TAU); ctx.fill();
          break;
        case 'ring':
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 0.16 * (1 - k) + 0.02;
          ctx.beginPath(); ctx.arc(0, 0, p.r * (0.3 + 0.7 * Math.sqrt(k)), 0, TAU); ctx.stroke();
          break;
        case 'flash': {
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.r);
          g.addColorStop(0, 'rgba(255,255,240,0.95)'); g.addColorStop(1, 'rgba(255,240,170,0)');
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = g;
          ctx.fillRect(-p.r, -p.r, 2 * p.r, 2 * p.r);
          break;
        }
        case 'streak':
          ctx.globalAlpha = fade;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 0.07; ctx.lineCap = 'round';
          ctx.rotate(-Math.atan2(p.vy, p.vx));
          ctx.beginPath(); ctx.moveTo(-p.r, 0); ctx.lineTo(0, 0); ctx.stroke();
          break;
        case 'spark':
          ctx.globalAlpha = fade;
          ctx.beginPath(); ctx.arc(0, 0, p.r, 0, TAU); ctx.fill();
          break;
        case 'star':
          ctx.rotate(p.a);
          starPath(ctx, p.r * (1 - k * k), p.r * 0.45 * (1 - k * k), 5);
          ctx.fill(); ctx.stroke();
          break;
        case 'splinter':
          ctx.globalAlpha = fade;
          ctx.rotate(p.a);
          ctx.beginPath(); ctx.moveTo(-p.r, -0.045); ctx.lineTo(p.r * 0.7, -0.035); ctx.lineTo(p.r, 0.02); ctx.lineTo(-p.r * 0.8, 0.055);
          ctx.closePath(); ctx.fill(); ctx.stroke();
          break;
        case 'chip':
          ctx.globalAlpha = fade;
          ctx.rotate(p.a);
          ctx.fillRect(-p.r, -p.r, 2 * p.r, 2 * p.r); ctx.strokeRect(-p.r, -p.r, 2 * p.r, 2 * p.r);
          break;
        case 'shell':
          ctx.globalAlpha = fade;
          ctx.rotate(p.a);
          ctx.beginPath(); ctx.moveTo(-p.r, 0.2 * p.r); ctx.quadraticCurveTo(0, -1.3 * p.r, p.r, 0.1 * p.r);
          ctx.lineTo(0.4 * p.r, 0.5 * p.r); ctx.lineTo(0, 0.1 * p.r); ctx.lineTo(-0.5 * p.r, 0.6 * p.r);
          ctx.closePath(); ctx.fill(); ctx.stroke();
          break;
        case 'yolk':
          ctx.globalAlpha = fade;
          ctx.beginPath();
          if (p.stuck) ctx.ellipse(0, 0.02, p.r * 1.9, p.r * 0.45, 0, 0, TAU);
          else {
            const v = Math.hypot(p.vx, p.vy), st = 1 + Math.min(0.7, v * 0.06);
            ctx.ellipse(0, 0, p.r * st, p.r / st, -Math.atan2(p.vy, p.vx), 0, TAU);
          }
          ctx.fill(); ctx.stroke();
          break;
      }
      ctx.restore();
    }

    function drawWord(ctx, w, view) {
      const k = w.t / w.life, pop = k < 0.18 ? 0.4 + 0.8 * (k / 0.18) : 1.2 - 0.2 * Math.min(1, (k - 0.18) / 0.15);
      // Words never shrink below readable in the small yards, and never leave the picture.
      const ppu = Math.max(view.ppu, 40), cl = view.clip || { x: 0, y: 0, w: PP.VIEW.W, h: PP.VIEW.H };
      const half = w.size * ppu * (0.36 * w.text.length + 0.5);
      const px = clamp(view.ox + w.x * view.ppu, cl.x + half, cl.x + cl.w - half);
      const py = Math.max(view.oy - (w.y + k * 0.5) * view.ppu, cl.y + w.size * ppu * 1.1);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(w.a);
      ctx.scale(pop * w.size * ppu / 100, pop * w.size * ppu / 100);
      ctx.globalAlpha = Math.min(1, (1 - k) * 4);
      ctx.lineJoin = 'round';
      ctx.font = '900 100px ' + (PP.Art ? PP.Art.FONT : 'sans-serif');
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const wide = ctx.measureText(w.text).width / 2;
      ctx.save(); // spiky balloon
      ctx.scale((wide + 45) / 100, 1);
      ctx.beginPath();
      for (let i = 0; i < 28; i++) {
        const a = i * TAU / 28, q = i % 2 ? 84 : 106 + 8 * Math.sin(i * 2.4);
        ctx.lineTo(Math.cos(a) * q, Math.sin(a) * q);
      }
      ctx.closePath();
      ctx.restore();
      ctx.fillStyle = w.color; ctx.fill();
      ctx.lineWidth = 9; ctx.strokeStyle = C.ink; ctx.stroke();
      ctx.lineWidth = 20; ctx.strokeText(w.text, 0, 5);
      ctx.fillStyle = w.color === '#ffffff' ? C.yellow : '#ffffff';
      ctx.fillText(w.text, 0, 5);
      ctx.restore();
    }

    function draw(ctx, view) {
      if (!bits.length && !words.length) return;
      ctx.save();
      const cl = view.clip;
      if (cl && (cl.w < PP.VIEW.W || cl.h < PP.VIEW.H)) { ctx.beginPath(); ctx.rect(cl.x, cl.y, cl.w, cl.h); ctx.clip(); }
      ctx.save();
      ctx.translate(view.ox, view.oy);
      ctx.scale(view.ppu, view.ppu);
      ctx.lineJoin = 'round';
      for (const p of bits) drawBit(ctx, p);
      ctx.restore();
      for (const w of words) drawWord(ctx, w, view);
      ctx.restore();
    }

    return {
      shake, update, draw,
      events: (list) => { for (const e of list) onEvent(e); },
      clear() { bits = []; words = []; trauma = smokeDebt = 0; lastWord = clock - 9; shake.x = shake.y = shake.a = 0; }
    };
  };
})(globalThis.PP = globalThis.PP || {});
