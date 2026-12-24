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

  // iOS 17+/iPadOS 17+: allow Web Audio to play even when the hardware Silent Mode switch is on.
  function setAudioSessionPlayback() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== "playback") {
        navigator.audioSession.type = "playback";
      }
    } catch { /* ignore */ }
  }
  setAudioSessionPlayback();

  function notify() {
    listeners.forEach((fn) => { try { fn(muted, unlocked); } catch { /* ignore */ } });
  }

  function ensureCtx() {
    if (!AC) return null;
    setAudioSessionPlayback();
    if (!ctx) {
      try { ctx = new AC(); } catch { return null; }
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.85;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.12;
      master.connect(comp);
      comp.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = 0.78;
      musicBus.connect(master);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = 1.0;
      sfxBus.connect(master);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      ctx.addEventListener?.("statechange", () => {
        if (ctx && ctx.state === "running" && !unlocked) {
          unlocked = true;
          notify();
          if (musicMode !== "off") startScheduler();
        }
      });
    }
    return ctx;
  }

  function resumeIfNeeded(c) {
    if (!c) return;
    // iOS Safari uses both "suspended" and "interrupted".
    if (c.state !== "running") {
      try {
        const p = c.resume();
        if (p && p.catch) p.catch(() => {});
      } catch { /* ignore */ }
    }
  }

  // Must be called synchronously from a user gesture (iOS Safari requirement).
  function unlock() {
    setAudioSessionPlayback();
    const c = ensureCtx();
    if (!c) return;
    resumeIfNeeded(c);
    // Play a 1-sample silent buffer so iOS marks the context as user-activated.
    try {
      const b = c.createBuffer(1, 1, 22050);
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    } catch { /* ignore */ }
    if (!unlocked) {
      unlocked = true;
      notify();
    }
    if (musicMode !== "off") startScheduler();
  }

  ["touchstart", "touchend", "pointerdown", "mousedown", "keydown", "click"].forEach((type) => {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ctx && !muted) {
      setAudioSessionPlayback();
      resumeIfNeeded(ctx);
    }
  });
  window.addEventListener("pageshow", () => {
    if (ctx && !muted) {
      setAudioSessionPlayback();
      resumeIfNeeded(ctx);
    }
  });

  function midi(n) {
    return 440 * Math.pow(2, (n - 69) / 12);
  }

  function tone(opts) {
    const c = ctx;
    if (!c || muted) return;
    resumeIfNeeded(c);
    const t0 = opts.at ?? c.currentTime;
    const dur = opts.dur ?? 0.15;
    const osc = c.createOscillator();
    osc.type = opts.type || "sine";
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
    const g = c.createGain();
    const vol = opts.vol ?? 0.3;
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
    resumeIfNeeded(c);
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
    g.gain.exponentialRampToValueAtTime(opts.vol ?? 0.28, t0 + (opts.attack ?? 0.004));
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
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const now = performance.now();
      combo = now - lastShipTap < 650 ? Math.min(combo + 1, 8) : 0;
      lastShipTap = now;
      const base = 520 * Math.pow(2, combo / 12);
      const t = c.currentTime;
      tone({ freq: base, to: base * 1.5, type: "triangle", dur: 0.1, vol: 0.46, at: t });
      tone({ freq: base * 2, to: base * 2.6, type: "sine", dur: 0.08, vol: 0.2, at: t + 0.025 });
    },
    patch() {
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const t = c.currentTime;
      tone({ freq: 210, to: 72, type: "sine", dur: 0.16, vol: 0.58, at: t });
      noise({ freq: 2400, dur: 0.055, vol: 0.38, at: t, q: 1.3 });
      tone({ freq: 900, to: 620, type: "square", dur: 0.055, vol: 0.12, at: t + 0.01, filter: 2000 });
    },
    bail() {
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const t = c.currentTime;
      tone({ freq: 340, to: 780, type: "sine", dur: 0.14, vol: 0.42, at: t });
      noise({ freq: 950, to: 2600, dur: 0.22, vol: 0.26, at: t + 0.02 });
    },
    turbo() {
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const t = c.currentTime;
      noise({ freq: 400, to: 4200, dur: 0.38, vol: 0.34, at: t, attack: 0.1 });
      [72, 76, 79, 84].forEach((n, i) => {
        tone({ freq: midi(n), type: "triangle", dur: 0.18, vol: 0.3, at: t + 0.06 + i * 0.055 });
      });
    },
    click() {
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const t = c.currentTime;
      tone({ freq: 680, to: 410, type: "triangle", dur: 0.07, vol: 0.38, at: t, filter: 2600 });
      noise({ freq: 1800, dur: 0.04, vol: 0.22, at: t });
    },
    horn() {
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const t = c.currentTime;
      [0, 7].forEach((d) => {
        tone({ freq: midi(45 + d), type: "sawtooth", dur: 0.85, vol: 0.28, at: t, attack: 0.06, filter: 1100 });
      });
      tone({ freq: 2100, to: 2500, type: "sine", dur: 0.2, vol: 0.2, at: t + 0.88 });
      tone({ freq: 2500, to: 1900, type: "sine", dur: 0.24, vol: 0.2, at: t + 1.1 });
    },
    fanfare() {
      const c = ensureCtx();
      if (!c || muted) return;
      resumeIfNeeded(c);
      const t = c.currentTime + 0.04;
      const notes = [72, 76, 79, 84, 79, 84];
      notes.forEach((n, i) => {
        const at = t + i * 0.13;
        const last = i === notes.length - 1;
        tone({ freq: midi(n), type: "triangle", dur: last ? 0.7 : 0.17, vol: 0.34, at, bus: sfxBus });
        tone({ freq: midi(n - 12), type: "sine", dur: last ? 0.7 : 0.17, vol: 0.22, at, bus: sfxBus });
      });
    },
  };

  // ---------- Background music ----------
  // Bouncy sea-shanty loop in C: I - vi - IV - V, 8 eighth-notes per bar.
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
    if (mode === "race") return 152;
    if (mode === "lobby") return 108;
    return 96;
  }

  function scheduleStep(i, at, mode) {
    const bar = Math.floor(i / 8) % 4;
    const inBar = i % 8;
    const prog = PROG[bar];
    const gentle = mode !== "race";
    const stepDur = 60 / tempoFor(mode) / 2;

    if (inBar % 2 === 0 || !gentle) {
      const note = inBar % 4 === 2 ? prog.bass + 7 : prog.bass;
      tone({ freq: midi(note), type: inBar % 2 === 0 ? "triangle" : "sine", dur: stepDur * 0.9, vol: gentle ? 0.24 : 0.3, at, bus: musicBus, filter: 850 });
    }
    const m = MELODY[i % MELODY.length];
    if (!gentle || inBar % 2 === 0) {
      tone({ freq: midi(m), type: "triangle", dur: stepDur * (gentle ? 1.35 : 0.8), vol: gentle ? 0.18 : 0.24, at, bus: musicBus, filter: 3600 });
      if (!gentle) tone({ freq: midi(m + 12), type: "sine", dur: stepDur * 0.4, vol: 0.07, at, bus: musicBus });
    }
    if (!gentle && (inBar === 2 || inBar === 6)) {
      prog.chord.forEach((n) => tone({ freq: midi(n), type: "sine", dur: stepDur * 0.6, vol: 0.07, at, bus: musicBus }));
    }
    if (!gentle || inBar % 2 === 1) {
      noise({ freq: 7200, filterType: "highpass", dur: inBar % 2 === 0 ? 0.03 : 0.05, vol: gentle ? 0.055 : 0.085, at, bus: musicBus });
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
    nextStepTime = ctx.currentTime + 0.04;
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
      master.gain.setTargetAtTime(muted ? 0 : 0.85, ctx.currentTime, 0.03);
    }
    notify();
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
      } else if (!muted && !unlocked) {
        button.textContent = "🔊 Tap for Sound";
      } else {
        button.textContent = muted ? "🔇 Muted" : "🔊 Sound On";
      }
    };
    paint();
    listeners.add(paint);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const wasUnlocked = unlocked;
      unlock();
      // If sound wasn't unlocked yet on iPad/desktop, first tap activates sound instead of muting it.
      if (!muted && !wasUnlocked) {
        sfx.click();
        return;
      }
      setMuted(!muted);
      if (!muted) sfx.click();
    });
  }

  function getDebugInfo() {
    return {
      state: ctx ? ctx.state : "uninitialized",
      unlocked,
      muted,
      musicMode,
      masterGain: master ? master.gain.value : 0,
      musicBusGain: musicBus ? musicBus.gain.value : 0,
      sfxBusGain: sfxBus ? sfxBus.gain.value : 0,
      audioSessionType: navigator.audioSession ? navigator.audioSession.type : null,
    };
  }

  window.QBRAudio = {
    unlock,
    sfx,
    setMusic,
    setMuted,
    isMuted: () => muted,
    isUnlocked: () => unlocked,
    bindToggle,
    getDebugInfo,
    supported: Boolean(AC),
  };
})();
