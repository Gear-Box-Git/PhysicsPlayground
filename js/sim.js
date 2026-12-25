/* The physics world: two machines, their eggs, and everything that can break.
 *
 * Each connected chunk of a machine is ONE rigid body ("frag") with a fixture per part, so structures
 * never wobble or sag. Wheels and fists are separate bodies on joints. When a part breaks, the grid is
 * searched again and chunks that lost the base become bodies of their own, still rolling and burning. */
(function (PP) {
  'use strict';
  const pl = PP.planck || globalThis.planck || (typeof require === 'function' ? require('../vendor/planck.min.js') : null);
  const P = PP.PHYS, GR = PP.GRID, BP = PP.Blueprint;
  const Vec2 = pl.Vec2;

  const FIST_REST = 0.22;       // fist centre ahead of its housing when tucked in
  const PUNCH_TIMEOUT = 0.35;   // a blocked punch gives up after this long
  const SPLIT_GRACE = 0.2;      // fresh pieces ignore their own machine while they separate
  const BASE_HALF_H = 0.42;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  PP.createSim = function (opts) {
    const halfW = opts.halfW || P.ARENA_HALF_W;
    const world = new pl.World({ gravity: Vec2(0, P.GRAVITY), allowSleep: false });
    let nextId = 0, events = [], seed = 7;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const machines = [], byOwner = {}, extras = [], pending = new Map(), quietPairs = new Map(), ghosts = new Set();

    const sim = {
      world, time: 0, drive: false, armed: false, eggs: {}, fired: {},
      step, fire, snapshot,
      drainEvents() { const e = events; events = []; return e; }
    };
    const emit = (type, x, y, more) => events.push(Object.assign({ type, t: sim.time, x, y }, more));

    // -------------------------------------------------------------- arena
    const ground = world.createBody();
    ground.setUserData({ kind: 'arena' });
    const wall = (x, y, hx, hy) => ground.createFixture(pl.Box(hx, hy, Vec2(x, y), 0), { friction: P.GROUND_FRICTION, restitution: 0.05, userData: { type: 'arena', owner: -2 } });
    wall(0, -2, halfW + 6, 2);
    wall(-halfW - 2, 8, 2, 14);
    wall(halfW + 2, 8, 2, 14);
    wall(0, P.ARENA_CEIL + 2, halfW + 6, 2);

    // -------------------------------------------------------------- machines
    const newBody = (x, y, a, bullet) => world.createBody({
      type: 'dynamic', position: Vec2(x, y), angle: a || 0, bullet: !!bullet,
      linearDamping: P.LINEAR_DAMPING, angularDamping: P.ANGULAR_DAMPING
    });

    const localAngle = (p) => p.facing * BP.angle(p.type, p.rot);
    const forward = (p) => { const a = BP.angle(p.type, p.rot); return Vec2(p.facing * Math.cos(a), Math.sin(a)); };

    /** Give a part its fixtures on a body whose frame is the machine's own. */
    function addFixture(body, p) {
      let shape, area;
      const at = Vec2(p.lx, p.ly), a = localAngle(p);
      const box = (hx, hy) => { area = 4 * hx * hy; return pl.Box(hx, hy, at, a); };
      if (p.type === 'base') shape = box(GR.BASE.length / 2 - 0.03, BASE_HALF_H);
      else if (p.type === 'plank') shape = box((p.rot % 2 ? P.PLANK_DIAG_LEN : P.PLANK_LEN) / 2, P.PLANK_THICK / 2);
      else if (p.type === 'glove') shape = box(0.4, 0.38);
      else shape = box(0.46, 0.27);
      p.fixture = body.createFixture(shape, {
        density: P.MASS[p.type] / area, friction: P.FRICTION, restitution: P.RESTITUTION, userData: p
      });
      p.body = body;
    }

    function newFrag(m, x, y, a, attached) {
      const f = { m, body: newBody(x, y, a), parts: [], attached };
      f.body.setUserData({ frag: f });
      m.frags.push(f);
      return f;
    }

    function hangWheel(f, w) {
      w.frag = f;
      w.joint = world.createJoint(new pl.RevoluteJoint({
        bodyA: f.body, bodyB: w.body, localAnchorA: Vec2(w.lx, w.ly), localAnchorB: Vec2(0, 0),
        referenceAngle: 0, enableMotor: true, maxMotorTorque: P.WHEEL_TORQUE, motorSpeed: 0
      }));
    }

    function mountFist(f, g) {
      const ax = forward(g);
      g.fist.frag = f;
      g.joint = world.createJoint(new pl.PrismaticJoint({
        bodyA: f.body, bodyB: g.fist.body, localAnchorA: Vec2(g.lx + ax.x * FIST_REST, g.ly + ax.y * FIST_REST),
        localAnchorB: Vec2(0, 0), localAxisA: ax, referenceAngle: 0, enableLimit: true, lowerTranslation: 0,
        upperTranslation: P.GLOVE_REACH, enableMotor: true, maxMotorForce: 300, motorSpeed: -P.GLOVE_RETURN_SPEED
      }));
    }

    function buildMachine(spec) {
      const { owner, facing } = spec;
      const m = { owner, facing, frags: [], parts: [], dir: facing, grace: -1, stuck: 0, backUntil: -1 };
      const rows = spec.blueprint.map((p) => p.r).concat(GR.BASE.map((b) => b.r));
      const y0 = -Math.min(...rows) + 0.02;
      const part = (type, c, r, rot) => {
        const q = BP.cellPos(c, r);
        const p = { id: nextId++, type, owner, facing, rot, c, r, lx: facing * q.x, ly: q.y, hurt: 0, lastHurt: -1, m };
        m.parts.push(p);
        return p;
      };
      const main = newFrag(m, spec.x, y0, 0, true);
      const mid = GR.BASE[(GR.BASE.length - 1) / 2];
      const base = m.base = part('base', mid.c, mid.r, 0);
      for (const b of spec.blueprint) part(b.type, b.c, b.r, b.rot);

      const ok = BP.connected(spec.blueprint);
      const put = (f, p) => {
        p.frag = f;
        f.parts.push(p);
        const wp = f.body.getWorldPoint(Vec2(p.lx, p.ly));
        if (p.type === 'wheel') {
          p.body = newBody(wp.x, wp.y, 0);
          p.body.createFixture(pl.Circle(P.WHEEL_R), {
            density: P.MASS.wheel / (Math.PI * P.WHEEL_R * P.WHEEL_R), friction: P.WHEEL_FRICTION, restitution: 0.15, userData: p
          });
          return;
        }
        addFixture(f.body, p);
        if (p.type === 'glove') {
          const ax = forward(p);
          const fist = p.fist = { id: nextId++, type: 'fist', owner, facing, rot: p.rot, glove: p, hurt: 0, m };
          fist.body = newBody(wp.x + ax.x * FIST_REST, wp.y + ax.y * FIST_REST, 0, true);
          fist.body.createFixture(pl.Circle(P.FIST_R), {
            density: P.MASS.fist / (Math.PI * P.FIST_R * P.FIST_R), friction: 0.3, restitution: 0.2, userData: fist
          });
          p.phase = 'rest';
          mountFist(f, p);
        }
      };
      put(main, base);
      for (const p of m.parts) {
        if (p === base) continue;
        if (ok.has(p.c + ',' + p.r)) put(main, p);
        else {
          const f = newFrag(m, spec.x, y0, 0, false); // never attached: simply falls off
          put(f, p);
          if (p.type === 'wheel') { freeWheel(f, p); dropFrag(f); }
        }
      }
      for (const p of m.parts) if (p.type === 'wheel' && p.frag.attached) hangWheel(main, p);

      // The egg, strapped into its seat.
      const pos = BP.cellPos(GR.EGG.c, GR.EGG.r);
      const seat = Vec2(facing * pos.x, base.ly + BASE_HALF_H + P.EGG_RY);
      const e = m.egg = { type: 'egg', owner, facing, m, seated: true, lastHurt: -1, lastAmount: 0, id: -1 };
      const wp = main.body.getWorldPoint(seat);
      e.body = newBody(wp.x, wp.y, 0, true);
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const t = (i + 0.5) / 10 * Math.PI * 2;
        pts.push(Vec2(P.EGG_RX * Math.cos(t), P.EGG_RY * Math.sin(t)));
      }
      e.body.createFixture(pl.Polygon(pts), {
        density: P.MASS.egg / (Math.PI * P.EGG_RX * P.EGG_RY * 0.935), friction: 0.5, restitution: 0.15, userData: e
      });
      e.joint = world.createJoint(new pl.WeldJoint({
        bodyA: main.body, bodyB: e.body, localAnchorA: seat, localAnchorB: Vec2(0, 0), referenceAngle: 0
      }));
      sim.eggs[owner] = { damage: 0, cracked: false, crackTime: null, bestHit: null };
      sim.fired[owner] = false;
      machines.push(m);
      byOwner[owner] = m;
    }

    for (const spec of opts.machines) buildMachine(spec);

    if (opts.dummy) {
      const f = opts.machines[0].facing;
      const d = { id: nextId++, type: 'dummy', owner: -1, facing: f, rot: 0, hurt: 0, m: null };
      d.body = newBody(f * (halfW - 1.6), 1.1, 0);
      d.body.createFixture(pl.Box(0.6, 1.1), { density: 6 / (1.2 * 2.2), friction: 0.7, restitution: 0.1, userData: d });
      extras.push(d);
    }

    // -------------------------------------------------------------- contacts
    const rootOf = (o) => o.frag || (o.type === 'egg' && o.seated ? o.m.base.frag : null);

    world.on('pre-solve', (contact) => {
      const a = contact.getFixtureA().getUserData(), b = contact.getFixtureB().getUserData();
      const m = a.m || a.kin;
      if (!m || m !== (b.m || b.kin)) return;
      if (ghosts.has(contact) || passesThrough(a, b, m)) {
        ghosts.add(contact);
        contact.setEnabled(false);
      }
    });
    world.on('end-contact', (contact) => ghosts.delete(contact));

    /** Pieces of one machine that may overlap. Once they do, they stay ghosts to each other until they part:
     *  turning solid while deep inside each other would fling the whole machine across the arena. */
    function passesThrough(a, b, m) {
      const ra = rootOf(a), rb = rootOf(b);
      if (ra && ra === rb) return true;
      if (sim.time >= m.grace) return false;
      const egg = a.type === 'egg' ? a : b.type === 'egg' ? b : null;
      return !egg || (egg === a ? rb : ra) !== m.base.frag; // a loose egg still lands on its own machine
    }

    world.on('post-solve', (contact, imp) => {
      const j = Math.max(0, imp.normalImpulses[0] || 0) + Math.max(0, imp.normalImpulses[1] || 0);
      if (j < 1.2) return;
      const a = contact.getFixtureA().getUserData(), b = contact.getFixtureB().getUserData();
      const wm = contact.getWorldManifold(null);
      const at = wm && wm.points[0] ? wm.points[0] : contact.getFixtureB().getBody().getPosition();
      feel(a, j, at.x, at.y);
      feel(b, j, at.x, at.y);
      if (j > 3) {
        const key = Math.min(a.id === undefined ? -5 : a.id, b.id === undefined ? -5 : b.id) + ':' + Math.max(a.id || 0, b.id || 0) + (a.owner + b.owner);
        if (sim.time - (quietPairs.has(key) ? quietPairs.get(key) : -1) > 0.09) {
          quietPairs.set(key, sim.time);
          emit('hit', at.x, at.y, { strength: clamp((j - 2) / 24, 0.05, 1), a: a.type, b: b.type });
        }
      }
    });

    /** Remember the biggest knock each thing took this step; acted on after the solver is done. */
    function feel(o, j, x, y) {
      if (!o.m && o.type !== 'dummy') return;
      const old = pending.get(o);
      if (!old || old.j < j) pending.set(o, { j, x, y });
    }

    // -------------------------------------------------------------- damage
    function hurtEgg(e, amount, x, y) {
      const s = sim.eggs[e.owner];
      if (!sim.armed || s.cracked) return;
      // One blow lasts several steps: only its peak counts, so a light touch never shields the egg from a big hit.
      const same = sim.time - e.lastHurt < P.EGG_HIT_COOLDOWN, before = same ? e.lastAmount : 0;
      if (amount - before < 0.5) return;
      if (!same) e.lastHurt = sim.time;
      e.lastAmount = amount;
      amount -= before;
      amount = Math.min(amount, 100 - s.damage);
      s.damage += amount;
      if (!s.bestHit || amount > s.bestHit.amount) s.bestHit = { t: sim.time, amount, x, y };
      emit('eggHit', x, y, { owner: e.owner, amount, damage: s.damage });
      if (s.damage >= 100 - 1e-6) {
        s.damage = 100;
        s.cracked = true;
        s.crackTime = sim.time;
        emit('eggCrack', x, y, { owner: e.owner });
      }
    }

    function unseat(e) {
      if (!e.seated) return;
      world.destroyJoint(e.joint);
      e.seated = false;
      e.joint = null;
      const p = e.body.getPosition();
      emit('eggLoose', p.x, p.y, { owner: e.owner });
    }

    function hurtPart(p, j) {
      if (p.dead || p.type === 'base' || !sim.armed) return false;
      const loose = !p.frag || !p.frag.attached;
      if (loose && p.type !== 'plank') return false;     // already knocked off
      const limit = (p.type === 'plank' ? P.PLANK_SNAP : p.type === 'wheel' ? P.WHEEL_DETACH : P.PART_DETACH) * (1 - 0.5 * p.hurt);
      if (j >= limit) return true;
      if (j > limit * P.HURT_FRACTION && sim.time - p.lastHurt > 0.08) {
        p.lastHurt = sim.time;
        p.hurt = Math.min(1, p.hurt + 0.5 * (j / limit) * (j / limit));
      }
      return false;
    }

    function applyDamage() {
      const knocks = new Map();
      const add = (p, j, x, y) => { const o = knocks.get(p); if (!o || o.j < j) knocks.set(p, { j, x, y }); };
      for (const [o, k] of pending) {
        if (o.type === 'egg') { hurtEgg(o, (k.j - P.EGG_HIT_MIN) * P.EGG_DMG_PER_IMPULSE, k.x, k.y); continue; }
        if (o.type === 'dummy') { o.hurt = Math.min(1, o.hurt + (k.j > 8 ? k.j / 120 : 0)); continue; }
        const p = o.type === 'fist' ? o.glove : o;
        add(p, o.type === 'fist' ? k.j * 0.5 : k.j, k.x, k.y);
        if (p.frag) for (const q of p.frag.parts) {
          if (q !== p && touching(p, q)) add(q, k.j * P.HIT_SPREAD, k.x, k.y);
        }
      }
      pending.clear();
      // Jolts passed up through the seat: hard rams rattle the egg, very hard ones throw it out.
      for (const m of machines) {
        const e = m.egg;
        if (!e.seated) continue;
        const force = e.joint.getReactionForce(1 / P.DT).length();
        const p = e.body.getPosition();
        hurtEgg(e, (force * P.DT - P.EGG_SEAT_MIN) * P.EGG_DMG_PER_IMPULSE, p.x, p.y);
        if (sim.armed && force > P.EGG_STRAP_BREAK) unseat(e);
      }
      const broken = [];
      for (const [p, k] of knocks) if (hurtPart(p, k.j)) broken.push(p);
      if (broken.length) breakParts(broken);
    }

    function cells(p) { return p.type === 'base' ? GR.BASE : [p]; }
    function touching(p, q) {
      return cells(p).some((a) => cells(q).some((b) => Math.abs(a.c - b.c) + Math.abs(a.r - b.r) === 1));
    }

    function breakParts(list) {
      const touched = new Set();
      for (const p of list) {
        if (p.dead) continue;
        const f = p.frag, m = p.m;
        const at = p.type === 'wheel' ? p.body.getPosition() : f.body.getWorldPoint(Vec2(p.lx, p.ly));
        m.grace = sim.time + SPLIT_GRACE;
        if (p.type === 'plank') {
          snapPlank(p, at);
          emit('snap', at.x, at.y, { owner: p.owner });
        } else {
          p.cutOff = true; // off the machine, but whole: it becomes its own chunk
          emit('detach', at.x, at.y, { owner: p.owner, part: p.type });
        }
        touched.add(f);
      }
      for (const f of touched) resplit(f);
    }

    function snapPlank(p, at) {
      const body = p.frag.body, len = p.rot % 2 ? P.PLANK_DIAG_LEN : P.PLANK_LEN;
      const ax = forward(p), a = body.getAngle();
      const v = body.getLinearVelocityFromWorldPoint(at), w = body.getAngularVelocity();
      for (const side of [-1, 1]) {
        const c = body.getWorldPoint(Vec2(p.lx + ax.x * side * len / 4, p.ly + ax.y * side * len / 4));
        const h = { id: nextId++, type: 'plankHalf', side, owner: p.owner, facing: p.facing, rot: p.rot, hurt: 1, loose: true, m: null, kin: p.m };
        h.body = newBody(c.x, c.y, a);
        h.body.createFixture(pl.Box(len / 4 - 0.02, P.PLANK_THICK / 2, Vec2(0, 0), localAngle(p)), {
          density: P.MASS.plank / (len * P.PLANK_THICK), friction: P.FRICTION, restitution: 0.25, userData: h
        });
        h.body.setLinearVelocity(Vec2(v.x + (rand() - 0.5) * 5, v.y + 2 + rand() * 4));
        h.body.setAngularVelocity(w + (rand() - 0.5) * 22);
        extras.push(h);
      }
      p.dead = true;
      body.destroyFixture(p.fixture);
      p.frag.parts.splice(p.frag.parts.indexOf(p), 1);
      p.m.parts.splice(p.m.parts.indexOf(p), 1);
    }

    /** Re-search the grid inside one chunk and give every separate piece its own body. */
    function resplit(f) {
      const m = f.m, left = new Set(f.parts), groups = [];
      const order = f.parts.slice().sort((a, b) => (b.type === 'base') - (a.type === 'base') || (a.type === 'wheel') - (b.type === 'wheel'));
      for (const start of order) {
        if (!left.has(start)) continue;
        left.delete(start);
        const group = [start], queue = [start];
        while (queue.length) {
          const p = queue.pop();
          if (p.cutOff || p.type === 'wheel') continue;
          for (const q of left) {
            if (q.cutOff || !touching(p, q)) continue;
            left.delete(q);
            group.push(q);
            queue.push(q);
          }
        }
        groups.push(group);
      }
      groups.forEach((group, i) => {
        if (i === 0 && !(group.length === 1 && group[0].type === 'wheel')) return void (f.parts = group);
        const lone = group.length === 1 && group[0].type === 'wheel';
        for (const p of group) p.cutOff = false;
        if (lone) {
          freeWheel(f, group[0]);
          if (i === 0) f.parts = [];
          return;
        }
        const old = f.body, v = old.getLinearVelocity().clone(), w = old.getAngularVelocity(), c0 = old.getWorldCenter().clone();
        const n = newFrag(m, old.getPosition().x, old.getPosition().y, old.getAngle(), false);
        n.parts = group;
        for (const p of group) {
          p.frag = n;
          if (p.type === 'wheel') {
            world.destroyJoint(p.joint);
            hangWheel(n, p);
            continue;
          }
          old.destroyFixture(p.fixture);
          addFixture(n.body, p);
          if (p.type === 'glove') {
            world.destroyJoint(p.joint);
            mountFist(n, p);
          }
        }
        const c = n.body.getWorldCenter();
        n.body.setLinearVelocity(Vec2(v.x - w * (c.y - c0.y) + (rand() - 0.5) * 3, v.y + w * (c.x - c0.x) + 1 + rand() * 2.5));
        n.body.setAngularVelocity(w + (rand() - 0.5) * 6);
      });
      if (!f.parts.length) dropFrag(f);
    }

    function dropFrag(f) {
      world.destroyBody(f.body);
      f.m.frags.splice(f.m.frags.indexOf(f), 1);
    }

    /** A runaway wheel is its own chunk: no joint, and no second body. */
    function freeWheel(f, w) {
      if (w.joint) world.destroyJoint(w.joint);
      w.joint = null;
      w.frag = { m: f.m, body: w.body, parts: [w], attached: false };
    }

    // -------------------------------------------------------------- motors, gloves, rockets
    function fire(owner) {
      const m = byOwner[owner];
      if (!m || sim.fired[owner]) return false;
      sim.fired[owner] = true;
      for (const p of m.parts) {
        const at = p.body.getWorldPoint(p.type === 'wheel' ? Vec2(0, 0) : Vec2(p.lx, p.ly));
        if (p.type === 'glove') {
          p.phase = 'punch';
          p.phaseEnd = sim.time + PUNCH_TIMEOUT;
          const d = p.body.getWorldVector(forward(p));
          p.body.applyLinearImpulse(Vec2(-d.x * P.GLOVE_RECOIL, -d.y * P.GLOVE_RECOIL), at, true);
          emit('punch', at.x, at.y, { owner, dx: d.x, dy: d.y });
        } else if (p.type === 'rocket') {
          p.burnUntil = sim.time + P.ROCKET_TIME;
          emit('rocket', at.x, at.y, { owner });
        }
      }
      return true;
    }

    function driveDirection(m) {
      const rival = machines.find((o) => o !== m);
      if (!rival) return m.facing;
      const gap = rival.egg.body.getPosition().x - m.egg.body.getPosition().x;
      if (Math.abs(gap) > 0.8) m.dir = Math.sign(gap); // no dithering when they overlap
      return m.dir;
    }

    /** Two machines leaning on each other would sit there all day: a stuck one backs off and rams again. */
    function reversing(m) {
      if (!sim.drive) { m.stuck = 0; return false; }
      if (sim.time < m.backUntil) return true;
      const slow = Math.abs(m.base.body.getLinearVelocity().x) < P.STUCK_SPEED;
      m.stuck = slow ? m.stuck + P.DT : 0;
      if (m.stuck < P.STUCK_TIME) return false;
      m.stuck = 0;
      m.backUntil = sim.time + P.BACKUP_TIME;
      return true;
    }

    function runParts(m) {
      const dir = driveDirection(m) * (reversing(m) ? -1 : 1);
      for (const p of m.parts) {
        if (p.type === 'wheel' && p.joint) p.joint.setMotorSpeed(sim.drive ? -dir * P.WHEEL_SPEED : 0);
        else if (p.type === 'glove') {
          const j = p.joint;
          if (p.phase === 'punch') {
            j.setMaxMotorForce(P.GLOVE_FORCE);
            j.setMotorSpeed(P.GLOVE_SPEED);
            if (j.getJointTranslation() > P.GLOVE_REACH - 0.05 || sim.time > p.phaseEnd) {
              p.phase = 'hold';
              p.phaseEnd = sim.time + P.GLOVE_HOLD;
            }
          } else if (p.phase === 'hold') {
            j.setMaxMotorForce(120);
            j.setMotorSpeed(1);
            if (sim.time > p.phaseEnd) p.phase = 'rest';
          } else {
            j.setMaxMotorForce(j.getJointTranslation() > 0.05 ? 60 : 300);
            j.setMotorSpeed(-P.GLOVE_RETURN_SPEED);
          }
        } else if (p.type === 'rocket' && p.burnUntil !== undefined && !p.spent) {
          const at = p.body.getWorldPoint(Vec2(p.lx, p.ly));
          if (sim.time >= p.burnUntil) {
            p.spent = true;
            emit('rocketEnd', at.x, at.y, { owner: p.owner });
          } else {
            const d = p.body.getWorldVector(forward(p));
            p.body.applyForce(Vec2(d.x * P.ROCKET_THRUST, d.y * P.ROCKET_THRUST), at, true);
          }
        }
      }
    }

    function capSpeeds() {
      for (let b = world.getBodyList(); b; b = b.getNext()) {
        if (!b.isDynamic()) continue;
        const v = b.getLinearVelocity(), s = v.length();
        if (s > P.MAX_SPEED) b.setLinearVelocity(Vec2(v.x * P.MAX_SPEED / s, v.y * P.MAX_SPEED / s));
        const w = b.getAngularVelocity();
        if (Math.abs(w) > P.MAX_SPIN) b.setAngularVelocity(Math.sign(w) * P.MAX_SPIN);
      }
    }

    function step() {
      for (const m of machines) runParts(m);
      capSpeeds();
      world.step(P.DT, P.VEL_ITERS, P.POS_ITERS);
      sim.time += P.DT;
      applyDamage();
    }

    // -------------------------------------------------------------- pictures
    function fearOf(e) {
      if (sim.eggs[e.owner].cracked) return 1;
      const p = e.body.getPosition();
      let near = 99;
      for (const m of machines) if (m !== e.m) {
        for (const q of m.parts) {
          const at = q.type === 'glove' ? q.fist.body.getPosition() : q.type === 'wheel' ? q.body.getPosition() : q.body.getWorldPoint(Vec2(q.lx, q.ly));
          near = Math.min(near, Math.hypot(at.x - p.x, at.y - p.y));
        }
      }
      const tilt = clamp((Math.abs(Math.atan2(Math.sin(e.body.getAngle()), Math.cos(e.body.getAngle()))) - 0.35) / 1.2, 0, 1);
      const speed = clamp((e.body.getLinearVelocity().length() - 5) / 8, 0, 1);
      return clamp(Math.max(clamp((6 - near) / 4.5, 0, 1), tilt, speed, e.seated ? 0 : 0.8), 0, 1);
    }

    function snapshot() {
      const ents = [];
      for (const m of machines) for (const p of m.parts) {
        const wheel = p.type === 'wheel';
        const at = wheel ? p.body.getPosition() : p.body.getWorldPoint(Vec2(p.lx, p.ly));
        const ent = {
          id: p.id, type: p.type, owner: p.owner, facing: p.facing, rot: p.rot, x: at.x, y: at.y, a: p.body.getAngle(),
          hurt: p.hurt, loose: !p.frag.attached
        };
        if (p.type === 'rocket') {
          ent.thrust = p.burnUntil !== undefined && !p.spent ? clamp((p.burnUntil - sim.time) * 5, 0.3, 1) : 0;
          ent.spent = !!p.spent;
        }
        if (p.type === 'glove') ent.ext = clamp(p.joint.getJointTranslation() / P.GLOVE_REACH, 0, 1);
        ents.push(ent);
        if (p.fist) {
          const fp = p.fist.body.getPosition();
          ents.push({ id: p.fist.id, type: 'fist', owner: p.owner, facing: p.facing, rot: p.rot, x: fp.x, y: fp.y, a: p.fist.body.getAngle(), ax: at.x, ay: at.y, hurt: p.hurt, loose: !p.frag.attached, cut: false });
        }
      }
      for (const d of extras) {
        const at = d.body.getPosition();
        ents.push({ id: d.id, type: d.type, side: d.side, owner: d.owner, facing: d.facing, rot: d.rot, x: at.x, y: at.y, a: d.body.getAngle(), hurt: d.hurt, loose: !!d.loose });
      }
      const eggs = machines.map((m) => {
        const e = m.egg, s = sim.eggs[e.owner], at = e.body.getPosition(), v = e.body.getLinearVelocity();
        return { owner: e.owner, facing: e.facing, x: at.x, y: at.y, a: e.body.getAngle(), damage: s.damage, cracked: s.cracked, seated: e.seated, fear: fearOf(e), vx: v.x, vy: v.y };
      });
      return { t: sim.time, ents, eggs };
    }

    return sim;
  };
})(globalThis.PP = globalThis.PP || {});
