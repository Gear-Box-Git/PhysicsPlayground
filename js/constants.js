/* Physics Playground - every physics and rules value lives here, first file loaded.
 * Units: metres, kilograms, seconds, newtons. One grid cell = 1 metre.
 * World axes: +x right, +y up, ground surface at y = 0. */
(function (PP) {
  'use strict';

  PP.RULES = {
    BUILD_TIME: 60,
    CLASH_TIME: 20,
    REWORK_TIME: 20,
    WINS_NEEDED: 3,
    MAX_PARTS: 12,
    MAX_SWAPS: 3,
    READY_TIME: 2.4,        // "3-2-1" pause; machines settle on their wheels
    AFTERMATH_TIME: 1.3,    // the world keeps moving after an egg cracks
    REPLAY_LEAD: 1.3,       // seconds of action before the winning hit
    REPLAY_TAIL: 0.6,       // ...and after it
    REPLAY_SPEED: 0.35,     // general replay speed
    REPLAY_HIT_SPEED: 0.12, // speed right around the hit
    RESULT_TIME: 3.2
  };

  PP.GRID = {
    COLS: 7, ROWS: 6,
    BASE: [{ c: 2, r: 1 }, { c: 3, r: 1 }, { c: 4, r: 1 }], // fixed base, three cells
    EGG: { c: 3, r: 2 }                                      // fixed seat above it
  };

  PP.PHYS = {
    DT: 1 / 120,            // fixed physics step
    STEPS_PER_FRAME: 2,     // one snapshot per 1/60 s
    VEL_ITERS: 10,
    POS_ITERS: 6,
    GRAVITY: -14,
    MAX_SPEED: 26,          // hard cap so nothing tunnels or explodes
    MAX_SPIN: 16,

    ARENA_HALF_W: 15.5,     // inner face of each wall
    ARENA_CEIL: 14.5,       // invisible lid
    WALL_H: 5,              // drawn height; collision goes to the lid
    SPAWN_X: 8.5,           // machine centre distance from the middle
    GROUND_FRICTION: 0.9,
    YARD_HALF_W: 7.7,       // each player's private test yard

    MASS: { base: 3.0, egg: 1.0, plank: 1.0, wheel: 1.2, glove: 1.6, rocket: 1.4, fist: 1.0 },
    FRICTION: 0.45,
    RESTITUTION: 0.12,
    LINEAR_DAMPING: 0.05,
    ANGULAR_DAMPING: 0.6,

    PLANK_LEN: 1.0, PLANK_DIAG_LEN: 1.3, PLANK_THICK: 0.36,
    PLANK_SNAP: 15,         // contact impulse (N*s) that snaps a fresh plank
    PART_DETACH: 16,        // impulse that knocks a glove or rocket off: no tougher than a plank
    WHEEL_DETACH: 26,       // wheels hold on longer
    HURT_FRACTION: 0.45,    // hits above this fraction of the limit leave damage
    HIT_SPREAD: 0.45,       // share of a hit felt by neighbouring parts

    WHEEL_R: 0.48,
    WHEEL_SPEED: 5.5,       // rad/s, slow and steady (about 2.6 m/s)
    WHEEL_TORQUE: 26,
    WHEEL_FRICTION: 1.3,
    STUCK_SPEED: 0.35,      // a machine slower than this...
    STUCK_TIME: 1.5,        // ...for this long backs off...
    BACKUP_TIME: 0.9,       // ...for this long, then rams again

    GLOVE_REACH: 1.7,       // how far the fist travels
    GLOVE_FORCE: 900,       // spring force while extending
    GLOVE_SPEED: 17,        // top fist speed relative to the machine
    GLOVE_RECOIL: 9,        // impulse kicked back into the machine
    GLOVE_HOLD: 0.25,       // seconds fully out before reeling back in
    GLOVE_RETURN_SPEED: 2.5,
    FIST_R: 0.36,

    ROCKET_THRUST: 150,     // newtons
    ROCKET_TIME: 2.0,       // seconds

    EGG_RX: 0.34, EGG_RY: 0.43,
    EGG_HIT_MIN: 1.6,       // impulses below this never hurt the egg
    EGG_DMG_PER_IMPULSE: 9, // damage % per N*s above the minimum
    EGG_SEAT_MIN: 1.0,      // same for jolts felt through the seat: hard rams rattle the egg
    EGG_STRAP_BREAK: 420,   // seat force that rips the egg out (3.5 N*s in one step)
    EGG_HIT_COOLDOWN: 0.06
  };

  PP.PARTS = ['plank', 'wheel', 'glove', 'rocket'];
  PP.PART_INFO = {
    plank:  { name: 'Plank',        hint: 'Structure. Snaps under heavy hits.', rots: 4 },
    wheel:  { name: 'Wheel',        hint: 'Rolls slowly toward the rival.',     rots: 1 },
    glove:  { name: 'Spring glove', hint: 'Punches on fire. Kicks back.',       rots: 4 },
    rocket: { name: 'Rocket',       hint: '2 seconds of thrust on fire.',       rots: 4 }
  };

  PP.KEYS = [
    { up: 'KeyW', left: 'KeyA', down: 'KeyS', right: 'KeyD', part: 'KeyQ', place: 'KeyE', rotate: 'KeyR', fire: 'KeyF' },
    { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight', part: 'Comma', place: 'Period', rotate: 'Slash', fire: 'Enter' }
  ];

  PP.VIEW = { W: 1600, H: 900, PPU: 50, GROUND_Y: 790 }; // logical canvas size

  PP.COLORS = {
    team: [
      { main: '#ff4d4d', dark: '#c22a35', light: '#ff9a8f', pale: '#ffe1da', name: 'RED' },
      { main: '#3d8bff', dark: '#1f5bc4', light: '#94c3ff', pale: '#dcebff', name: 'BLUE' }
    ],
    ink: '#2b2342', cream: '#fff6e3', yellow: '#ffcf3f', green: '#58c96b',
    wood: '#e8b06a', woodDark: '#b97a3c', sky: '#8fdcff'
  };
})(globalThis.PP = globalThis.PP || {});
