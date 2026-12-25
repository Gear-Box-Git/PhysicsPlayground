/* Tiny WebAudio synth: every sound is made from oscillators and one noise buffer.
 * Safe to call at any time; it stays silent until unlock() runs from a key press. */
(function (PP) {
  'use strict';

  const MAX_VOICES = 18;
  const VOLUME = 0.55;
  let ac = null, out = null, noise = null, thrustGain = null, thrustFilter = null;
  let voices = 0;
  let lastThrust = 0;
  const last = {}; // sound name -> time it last played

  function build() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    out = ac.createGain();
    out.gain.value = A.muted ? 0 : VOLUME;
    out.connect(comp);
    comp.connect(ac.destination);

    noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // One rocket noise loop runs forever; only its volume changes.
    const src = ac.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    thrustFilter = ac.createBiquadFilter();
    thrustFilter.type = 'lowpass';
    thrustFilter.frequency.value = 500;
    thrustGain = ac.createGain();
    thrustGain.gain.value = 0;
    src.connect(thrustFilter);
    thrustFilter.connect(thrustGain);
    thrustGain.connect(out);
    src.start();
  }

  /** Volume envelope: quick attack, exponential fall. */
  function env(t, dur, vol) {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.02, dur));
    g.connect(out);
    return g;
  }

  function play(node, tail, t, dur) {
    voices++;
    node.onended = () => { voices--; tail.disconnect(); };
    node.start(t);
    node.stop(t + dur + 0.03);
  }

  /** Pitched voice sliding from f0 to f1. wobble adds a springy vibrato. */
  function tone(type, f0, f1, dur, vol, delay, wobble) {
    if (voices >= MAX_VOICES) return;
    const t = ac.currentTime + (delay || 0);
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = env(t, dur, vol);
    o.connect(g);
    if (wobble) {
      const lfo = ac.createOscillator(), depth = ac.createGain();
      lfo.frequency.value = wobble;
      depth.gain.setValueAtTime(f0 * 0.35, t);
      depth.gain.linearRampToValueAtTime(1, t + dur);
      lfo.connect(depth);
      depth.connect(o.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.03);
    }
    play(o, g, t, dur);
  }

  /** Filtered noise burst. */
  function burst(filter, freq, dur, vol, delay) {
    if (voices >= MAX_VOICES) return;
    const t = ac.currentTime + (delay || 0);
    const s = ac.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    s.loopStart = Math.random() * 0.5;
    const f = ac.createBiquadFilter();
    f.type = filter;
    f.frequency.value = freq;
    const g = env(t, dur, vol);
    s.connect(f);
    f.connect(g);
    play(s, g, t, dur);
  }

  /** p = pitch multiplier, s = stretch; slow motion is lower and longer. */
  const EVENTS = {
    hit(e, p, s) {
      const k = Math.min(1, e.strength || 0);
      if (k < 0.06) return;
      tone('sine', (110 + 70 * k) * p, 42 * p, (0.09 + 0.16 * k) * s, 0.15 + 0.75 * k);
      burst('lowpass', (500 + 1300 * k) * p, (0.04 + 0.06 * k) * s, 0.08 + 0.4 * k);
    },
    snap(e, p, s) {
      burst('highpass', 1700 * p, 0.05 * s, 0.7);
      burst('bandpass', 850 * p, 0.12 * s, 0.6, 0.025 * s);
      tone('square', 330 * p, 90 * p, 0.07 * s, 0.22);
    },
    detach(e, p, s) {
      tone('square', 520 * p, 240 * p, 0.06 * s, 0.16);
      tone('triangle', 900 * p, 500 * p, 0.16 * s, 0.2, 0.03 * s);
    },
    punch(e, p, s) {
      tone('triangle', 150 * p, 420 * p, 0.42 * s, 0.5, 0, 17 / s);
      burst('bandpass', 1200 * p, 0.09 * s, 0.35);
    },
    rocket(e, p, s) {
      burst('lowpass', 900 * p, 0.5 * s, 0.6);
      tone('sawtooth', 70 * p, 190 * p, 0.35 * s, 0.2);
    },
    rocketEnd(e, p, s) { tone('triangle', 260 * p, 60 * p, 0.35 * s, 0.16, 0, 24); },
    eggHit(e, p, s) {
      const k = Math.min(1, (e.amount || 0) / 40);
      tone('sine', (700 + 250 * k) * p, 330 * p, 0.12 * s, 0.2 + 0.3 * k);
      burst('bandpass', 2600 * p, 0.04 * s, 0.2 + 0.4 * k);
    },
    eggLoose(e, p, s) { tone('sine', 480 * p, 1050 * p, 0.28 * s, 0.35); },
    eggCrack(e, p, s) {
      for (let i = 0; i < 4; i++) burst('highpass', (2200 + 700 * i) * p, 0.04 * s, 0.75 - i * 0.12, i * 0.045 * s);
      tone('sine', 190 * p, 38 * p, 0.45 * s, 0.9);
      burst('lowpass', 420 * p, 0.35 * s, 0.6, 0.12 * s); // splat
      tone('triangle', 620 * p, 130 * p, 0.7 * s, 0.25, 0.22 * s, 9);
    }
  };
  const MIN_GAP = { hit: 0.045, eggHit: 0.06, snap: 0.03, detach: 0.04, punch: 0.04, rocket: 0.05, rocketEnd: 0.05 };

  const tune = (type, notes, gap, dur, vol) => notes.forEach((f, i) => tone(type, f, f * 0.995, dur, vol, i * gap));
  const UI = {
    move: () => tone('sine', 520, 560, 0.035, 0.1),
    pick: () => tone('triangle', 560, 760, 0.06, 0.2),
    place: () => { tone('sine', 210, 95, 0.09, 0.5); tone('triangle', 640, 700, 0.05, 0.16, 0.01); },
    remove: () => tone('triangle', 460, 190, 0.1, 0.24),
    rotate: () => tone('square', 380, 520, 0.045, 0.08),
    deny: () => { tone('square', 150, 130, 0.08, 0.13); tone('square', 120, 105, 0.1, 0.13, 0.09); },
    test: () => tune('triangle', [390, 585], 0.07, 0.1, 0.24),
    reset: () => tune('triangle', [585, 390], 0.07, 0.1, 0.22),
    tick: () => tone('square', 880, 860, 0.05, 0.13),
    go: () => { tone('square', 660, 1320, 0.32, 0.18); tone('triangle', 330, 660, 0.32, 0.3); },
    start: () => tune('triangle', [392, 523, 659, 784], 0.07, 0.14, 0.28),
    win: () => tune('square', [523, 659, 784, 1047], 0.1, 0.2, 0.13),
    draw: () => tune('triangle', [440, 415, 392, 370], 0.14, 0.2, 0.26),
    match: () => {
      tune('square', [523, 523, 659, 784, 659, 784, 1047], 0.13, 0.24, 0.13);
      tune('triangle', [131, 165, 196, 262], 0.23, 0.3, 0.3);
    }
  };

  /** Run a sound if audio is ready, and never let it break the game. */
  function safe(name, gap, fn) {
    if (!ac || A.muted || ac.state !== 'running') return;
    try {
      const t = ac.currentTime;
      if (t - (last[name] === undefined ? -9 : last[name]) < gap) return;
      last[name] = t;
      fn();
    } catch (err) { /* sound is optional */ }
  }

  const A = PP.Audio = {
    muted: false,

    /** Browsers only allow sound after a key press or click. */
    unlock() {
      try {
        if (!ac) build();
        if (ac && ac.state === 'suspended') {
          const p = ac.resume();
          if (p && p.catch) p.catch(() => {});
        }
      } catch (err) { ac = null; }
    },

    toggleMute() {
      A.muted = !A.muted;
      try { if (ac) out.gain.setTargetAtTime(A.muted ? 0 : VOLUME, ac.currentTime, 0.02); } catch (err) { /* optional */ }
      return A.muted;
    },

    /** Play a list of sim events. rate < 1 means slow motion. */
    events(list, rate) {
      if (!list || !list.length) return;
      const r = rate === undefined ? 1 : Math.max(0.05, Math.min(1, rate));
      const pitch = 0.45 + 0.55 * r, stretch = 1 + (1 - r) * 1.4;
      // Loudest hit first, so the gap limiter never keeps a tap and drops a crash.
      const sorted = list.slice().sort((a, b) => (b.strength || b.amount || 0) - (a.strength || a.amount || 0));
      for (const e of sorted) {
        const fn = EVENTS[e.type];
        if (fn) safe(e.type, MIN_GAP[e.type] || 0, () => fn(e, pitch, stretch));
      }
    },

    ui(name) { if (UI[name]) safe('ui-' + name, 0.02, UI[name]); },

    /** Continuous rocket roar, 0 = silent. */
    thrust(level) {
      const v = Math.max(0, Math.min(1, level || 0));
      if (!ac || v === lastThrust) return;
      lastThrust = v;
      try {
        thrustGain.gain.setTargetAtTime(v * 0.42, ac.currentTime, 0.04);
        thrustFilter.frequency.setTargetAtTime(350 + 750 * v, ac.currentTime, 0.06);
      } catch (err) { /* optional */ }
    }
  };
})(globalThis.PP = globalThis.PP || {});
