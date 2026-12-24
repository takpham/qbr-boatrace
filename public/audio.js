"use strict";

// QBR shared sound: synthesized background music + tap sound effects.
// Everything is generated with the Web Audio API, so there are no audio files.
(function () {
  const MUTE_KEY = "qbr-sound-muted";
  const AC = window.AudioContext || window.webkitAudioContext;

  let ctx = null;
  let master = null;
  let musicBus = null;
  let sfxBus = null;
  let noiseBuf = null;
  let unlocked = false;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch { muted = false; }

  let musicMode = "off"; // off | lobby | race | score
  let schedulerId = null;
  let nextStepTime = 0;
  let step = 0;
  const listeners = new Set();

  function ensureCtx() {
    if (!AC) return null;
    if (!ctx) {
      try { ctx = new AC(); } catch { return null; }
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      master.connect(comp);
      comp.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = 0.55;
      musicBus.connect(master);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.9;
      sfxBus.connect(master);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return ctx;
  }

  // Must be called synchronously from a user gesture (iOS Safari requirement).
  function unlock() {
    const c = ensureCtx();
    if (!c) return;
    if (c.state !== "running") {
      try {
        const p = c.resume();
        if (p && p.catch) p.catch(() => {});
      } catch { /* ignore */ }
    }
    // Play a silent buffer so iOS marks the context as user-activated.
    try {
      const b = c.createBuffer(1, 1, 22050);
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    } catch { /* ignore */ }
    unlocked = true;
    if (musicMode !== "off") startScheduler();
  }

  ["pointerdown", "touchstart", "touchend", "mousedown", "keydown", "click"].forEach((type) => {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  });

  function midi(n) {
    return 440 * Math.pow(2, (n - 69) / 12);
  }

  function tone(opts) {
    const c = ctx;
    if (!c || muted) return;
    const t0 = opts.at ?? c.currentTime;
    const dur = opts.dur ?? 0.15;
    const osc = c.createOscillator();
    osc.type = opts.type || "sine";
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
    const g = c.createGain();
    const vol = opts.vol ?? 0.2;
    const attack = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = osc;
    if (opts.filter) {
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = opts.filter;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(opts.bus || sfxBus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noise(opts) {
    const c = ctx;
    if (!c || muted) return;
    const t0 = opts.at ?? c.currentTime;
    const dur = opts.dur ?? 0.2;
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    const f = c.createBiquadFilter();
    f.type = opts.filterType || "bandpass";
    f.frequency.setValueAtTime(opts.freq ?? 1200, t0);
    if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
    f.Q.value = opts.q ?? 0.9;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(opts.vol ?? 0.2, t0 + (opts.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(opts.bus || sfxBus);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  // ---------- Sound effects ----------
  let lastShipTap = 0;
  let combo = 0;
  const sfx = {
    ship() {
      if (!ensureCtx() || muted) return;
      const now = performance.now();
      combo = now - lastShipTap < 650 ? Math.min(combo + 1, 8) : 0;
      lastShipTap = now;
      const base = 520 * Math.pow(2, combo / 12);
      const t = ctx.currentTime;
      tone({ freq: base, to: base * 1.5, type: "triangle", dur: 0.09, vol: 0.28, at: t });
      tone({ freq: base * 2, to: base * 2.6, type: "sine", dur: 0.07, vol: 0.1, at: t + 0.03 });
    },
    patch() {
      if (!ensureCtx() || muted) return;
      const t = ctx.currentTime;
      // hammer thump
      tone({ freq: 190, to: 70, type: "sine", dur: 0.16, vol: 0.45, at: t });
      // wooden snap
      noise({ freq: 2600, dur: 0.05, vol: 0.28, at: t, q: 1.4 });
      tone({ freq: 880, to: 620, type: "square", dur: 0.05, vol: 0.06, at: t + 0.01, filter: 1800 });
    },
    bail() {
      if (!ensureCtx() || muted) return;
      const t = ctx.currentTime;
      tone({ freq: 320, to: 760, type: "sine", dur: 0.13, vol: 0.26, at: t });
      noise({ freq: 900, to: 2600, dur: 0.22, vol: 0.16, at: t + 0.02 });
    },
    turbo() {
      if (!ensureCtx() || muted) return;
      const t = ctx.currentTime;
      noise({ freq: 400, to: 4200, dur: 0.38, vol: 0.22, at: t, attack: 0.12 });
      [72, 76, 79, 84].forEach((n, i) => {
        tone({ freq: midi(n), type: "triangle", dur: 0.16, vol: 0.16, at: t + 0.08 + i * 0.055 });
      });
    },
    click() {
      if (!ensureCtx() || muted) return;
      const t = ctx.currentTime;
      tone({ freq: 640, to: 380, type: "triangle", dur: 0.06, vol: 0.22, at: t, filter: 2200 });
      noise({ freq: 1800, dur: 0.035, vol: 0.12, at: t });
    },
    horn() {
      if (!ensureCtx() || muted) return;
      const t = ctx.currentTime;
      // ship's horn: two detuned low saws, then a short whistle
      [0, 7].forEach((d, i) => {
        tone({ freq: midi(45 + d), type: "sawtooth", dur: 0.9, vol: 0.13, at: t + i * 0.0, attack: 0.08, filter: 900 });
      });
      tone({ freq: 2100, to: 2500, type: "sine", dur: 0.22, vol: 0.08, at: t + 0.95 });
      tone({ freq: 2500, to: 1900, type: "sine", dur: 0.26, vol: 0.08, at: t + 1.18 });
    },
    fanfare() {
      if (!ensureCtx() || muted) return;
      const t = ctx.currentTime + 0.05;
      const notes = [72, 76, 79, 84, 79, 84];
      notes.forEach((n, i) => {
        const at = t + i * 0.13;
        const last = i === notes.length - 1;
        tone({ freq: midi(n), type: "triangle", dur: last ? 0.7 : 0.16, vol: 0.2, at, bus: musicBus });
        tone({ freq: midi(n - 12), type: "sine", dur: last ? 0.7 : 0.16, vol: 0.12, at, bus: musicBus });
      });
    },
  };

  // ---------- Background music ----------
  // Bouncy sea-shanty-ish loop in C: I - vi - IV - V, 8 eighth-notes per bar.
  const PROG = [
    { bass: 36, chord: [60, 64, 67] },
    { bass: 33, chord: [57, 60, 64] },
    { bass: 41, chord: [60, 65, 69] },
    { bass: 43, chord: [59, 62, 67] },
  ];
  const MELODY = [
    72, 76, 79, 76, 72, 76, 79, 84,
    81, 79, 76, 79, 81, 84, 81, 76,
    77, 81, 84, 81, 77, 81, 79, 77,
    79, 83, 86, 83, 79, 74, 79, 83,
  ];

  function tempoFor(mode) {
    if (mode === "race") return 150;
    if (mode === "lobby") return 104;
    return 96;
  }

  function scheduleStep(i, at, mode) {
    const bar = Math.floor(i / 8) % 4;
    const inBar = i % 8;
    const prog = PROG[bar];
    const gentle = mode !== "race";
    const stepDur = 60 / tempoFor(mode) / 2;

    // bass: root on beats, fifth on off-beats in race mode
    if (inBar % 2 === 0 || !gentle) {
      const note = inBar % 4 === 2 ? prog.bass + 7 : prog.bass;
      tone({ freq: midi(note), type: inBar % 2 === 0 ? "triangle" : "sine", dur: stepDur * 0.9, vol: gentle ? 0.13 : 0.17, at, bus: musicBus, filter: 700 });
    }
    // marimba / pluck melody
    const m = MELODY[i % MELODY.length];
    if (!gentle || inBar % 2 === 0) {
      tone({ freq: midi(m), type: "triangle", dur: stepDur * (gentle ? 1.4 : 0.8), vol: gentle ? 0.07 : 0.11, at, bus: musicBus, filter: 3200 });
      if (!gentle) tone({ freq: midi(m + 12), type: "sine", dur: stepDur * 0.4, vol: 0.025, at, bus: musicBus });
    }
    // chord stab on backbeat in race mode
    if (!gentle && (inBar === 2 || inBar === 6)) {
      prog.chord.forEach((n) => tone({ freq: midi(n), type: "sine", dur: stepDur * 0.6, vol: 0.025, at, bus: musicBus }));
    }
    // shaker / hi-hat pulse
    if (!gentle || inBar % 2 === 1) {
      noise({ freq: 7500, filterType: "highpass", dur: inBar % 2 === 0 ? 0.03 : 0.05, vol: gentle ? 0.025 : 0.045, at, bus: musicBus });
    }
  }

  function scheduler() {
    if (!ctx || musicMode === "off") return;
    const stepDur = 60 / tempoFor(musicMode) / 2;
    while (nextStepTime < ctx.currentTime + 0.18) {
      if (nextStepTime < ctx.currentTime - 0.05) nextStepTime = ctx.currentTime + 0.02;
      if (!muted && ctx.state === "running") scheduleStep(step, nextStepTime, musicMode);
      nextStepTime += stepDur;
      step += 1;
    }
  }

  function startScheduler() {
    if (!ctx || schedulerId) return;
    nextStepTime = ctx.currentTime + 0.05;
    schedulerId = setInterval(scheduler, 40);
  }

  function stopScheduler() {
    if (schedulerId) clearInterval(schedulerId);
    schedulerId = null;
  }

  function setMusic(mode) {
    if (mode === musicMode) return;
    musicMode = mode;
    if (mode === "off") stopScheduler();
    else if (unlocked) startScheduler();
  }

  function setMuted(value) {
    muted = Boolean(value);
    try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* ignore */ }
    if (master && ctx) {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.03);
    }
    listeners.forEach((fn) => { try { fn(muted); } catch { /* ignore */ } });
  }

  function bindToggle(button, opts = {}) {
    if (!button) return;
    const paint = () => {
      button.setAttribute("aria-pressed", muted ? "false" : "true");
      button.classList.toggle("is-muted", muted);
      if (opts.compact) {
        button.textContent = muted ? "🔇" : "🔊";
        button.setAttribute("aria-label", muted ? "Sound muted, tap to turn sound on" : "Sound on, tap to mute");
        button.title = muted ? "Sound muted" : "Sound on";
      } else {
        button.textContent = muted ? "🔇 Muted" : "🔊 Sound On";
      }
    };
    paint();
    listeners.add(paint);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      unlock();
      setMuted(!muted);
      if (!muted) sfx.click();
    });
  }

  window.QBRAudio = {
    unlock,
    sfx,
    setMusic,
    setMuted,
    isMuted: () => muted,
    bindToggle,
    supported: Boolean(AC),
  };
})();
