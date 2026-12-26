"use strict";

const STORE = "qbr-tv-room";
const qr = document.getElementById("qr");
const joinUrlEl = document.getElementById("join-url");

const els = {
  stage: document.getElementById("stage"),
  score: document.getElementById("score"),
  ocean: document.getElementById("ocean"),
  crewCount: document.getElementById("crew-count"),
  phase: document.getElementById("phase-pill"),
  timer: document.getElementById("timer"),
  banner: document.getElementById("banner"),
  winner: document.getElementById("winner-line"),
  takeaway: document.getElementById("takeaway"),
  scoreBody: document.getElementById("score-body"),
  start: document.getElementById("start-btn"),
  again: document.getElementById("again-btn"),
  clear: document.getElementById("clear-btn"),
  newRoom: document.getElementById("new-room-btn"),
  test: document.getElementById("test-btn"),
  conn: document.getElementById("conn"),
};

let lastAlertId = 0;
let bannerTimer = null;
let state = null;
let net = null;
let hostSession = null;
const audio = window.QBRAudio || null;
audio?.bindToggle(document.getElementById("sound-btn"));
let lastPhaseForSound = null;
let lastAlertSoundId = 0;
let lastHornAt = 0;

function showBanner(text) {
  els.banner.hidden = false;
  els.banner.textContent = text;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    els.banner.hidden = true;
  }, 3200);
}

function shipProgress(ship) {
  return Math.max(0, Math.min(100, Number(ship.distance) || 0));
}

function shipProgress(ship) {
  return Math.max(0, Math.min(100, Number(ship.distance) || 0));
}

// Action callouts: when a ship's golive (features) or patching count goes up
// during a race, surge/bounce its boat and flash "Golive!" / "Patching!".
const TV_FX_MS = 700;
const tvFx = new Map(); // shipId -> { kind, at }
const tvPrevStats = new Map(); // shipId -> { features, patches }
let tvPrevPhase = null;
let tvPrevRound = null;

function trackTvActions() {
  const racing = state.phase === "racing";
  const fresh = tvPrevPhase !== "racing" || tvPrevRound !== state.round || !racing;
  for (const ship of state.ships) {
    const features = Number(ship.stats?.features) || 0;
    const patches = Number(ship.stats?.patches) || 0;
    const prev = tvPrevStats.get(ship.id);
    if (!fresh && prev && !ship.sunk) {
      if (features > prev.features) tvFx.set(ship.id, { kind: "golive", at: performance.now() });
      else if (patches > prev.patches) tvFx.set(ship.id, { kind: "patching", at: performance.now() });
    }
    tvPrevStats.set(ship.id, { features, patches });
  }
  tvPrevPhase = state.phase;
  tvPrevRound = state.round;
}

function applyTvFx(ship, boatWrap) {
  const fx = tvFx.get(ship.id);
  if (!fx) return;
  const elapsed = performance.now() - fx.at;
  if (elapsed >= TV_FX_MS || ship.sunk) {
    if (elapsed >= TV_FX_MS) tvFx.delete(ship.id);
    return;
  }
  const delay = (-elapsed).toFixed(0) + "ms";
  const motion = document.createElement("div");
  motion.className = "boat-motion fx-" + fx.kind;
  motion.style.setProperty("--fx-delay", delay);
  while (boatWrap.firstChild) motion.append(boatWrap.firstChild);
  const burst = document.createElement("span");
  burst.className = "action-burst " + fx.kind;
  burst.style.setProperty("--fx-delay", delay);
  motion.append(burst);
  boatWrap.append(motion);
  const flash = document.createElement("span");
  flash.className = "action-flash tv " + fx.kind;
  flash.textContent = fx.kind === "golive" ? "Golive!" : "Patching!";
  flash.style.setProperty("--fx-delay", delay);
  boatWrap.append(flash);
  setTimeout(() => {
    const cur = tvFx.get(ship.id);
    if (cur === fx && performance.now() - fx.at >= TV_FX_MS - 5) {
      tvFx.delete(ship.id);
      if (state) render();
    }
  }, TV_FX_MS - elapsed + 10);
}

function renderOcean() {
  trackTvActions();
  els.ocean.dataset.ships = String(state.ships.length);
  const arch = els.ocean.querySelector(".finish-arch");
  els.ocean.querySelectorAll(".wave-row, .ocean-empty").forEach((node) => node.remove());

  if (!state.ships.length) {
    const empty = document.createElement("p");
    empty.className = "ocean-empty";
    empty.textContent = "Ships pop up here as soon as the first phone boards.";
    els.ocean.append(empty);
    if (arch) els.ocean.append(arch);
    els.crewCount.textContent = "Waiting for the first scan…";
    return;
  }

  for (const ship of state.ships) {
    const row = document.createElement("div");
    row.className = "wave-row";

    const laneMeta = document.createElement("div");
    laneMeta.className = "lane-meta";

    const sticker = document.createElement("div");
    sticker.className = "sticker" + (ship.sunk ? " is-sunk" : ship.turbo ? " is-turbo" : "");
    const head = document.createElement("div");
    head.className = "sticker-head";
    const dot = document.createElement("span");
    dot.className = "ship-dot";
    dot.style.background = safeColor(ship.sail || ship.color, "#e24b3b");
    const name = document.createElement("b");
    name.textContent = state.phase === "lobby"
      ? `${ship.name} · ${ship.crew.length}/${state.crewSize}`
      : ship.name;
    head.append(dot, name);
    sticker.append(head);

    if (state.phase !== "lobby") {
      const prog = document.createElement("div");
      prog.className = "lane-progress" + (ship.finished ? " is-finished" : ship.sunk ? " is-sunk" : "");
      const progNum = document.createElement("b");
      progNum.textContent = ship.finished ? "100%" : Math.round(shipProgress(ship)) + "%";
      const progLabel = document.createElement("span");
      progLabel.textContent = ship.sunk ? "sunk" : "progress";
      prog.append(progNum, progLabel);
      sticker.append(prog);
    }

    if (state.phase === "lobby") {
      const dots = document.createElement("div");
      dots.className = "crew-dots";
      dots.title = ship.crew.map((member) => member.name).join(", ");
      for (const member of ship.crew) {
        const hat = document.createElement("span");
        hat.innerHTML = hatSvg();
        hat.title = member.name;
        dots.append(hat);
      }
      sticker.append(dots);
    } else {
      const bar = document.createElement("span");
      bar.className = "waterbar";
      const fill = document.createElement("span");
      fill.style.width = `${Math.max(0, Math.min(100, ship.water))}%`;
      const pct = document.createElement("em");
      pct.textContent = `${Math.round(ship.water)}%`;
      bar.append(fill, pct);
      sticker.append(bar);
    }

    laneMeta.append(sticker);

    const track = document.createElement("div");
    track.className = "lane-track";

    const progress = shipProgress(ship);
    const racer = document.createElement("div");
    racer.className = "racer" + (ship.sunk ? " sunk" : ship.finished ? " finished" : "") + (progress > 60 ? " badges-left" : " badges-right");
    racer.style.left = `${progress}%`;
    racer.style.transform = `translateX(-${progress}%)`;

    const boatWrap = document.createElement("div");
    boatWrap.className = "boat-wrap";
    boatWrap.innerHTML = boatSvg(ship);
    applyTvFx(ship, boatWrap);

    if (ship.leakCount > 0 && !ship.sunk) {
      for (let i = 0; i < Math.min(3, ship.leakCount); i++) {
        const splash = document.createElement("span");
        splash.className = "splash";
        splash.style.left = `${28 + i * 16}%`;
        splash.style.top = `${52 + (i % 2) * 10}%`;
        boatWrap.append(splash);
      }
    }

    const badges = document.createElement("div");
    badges.className = "racer-badges";
    if (ship.turbo && !ship.sunk) {
      const turbo = document.createElement("div");
      turbo.className = "popup turbo";
      turbo.textContent = "AI TURBO!";
      badges.append(turbo);
    }
    if (ship.leakCount > 0 && !ship.sunk) {
      const leak = document.createElement("div");
      leak.className = "popup leak";
      leak.textContent = ship.leakCount > 1 ? `LEAK ×${ship.leakCount}` : "LEAK!";
      badges.append(leak);
    }
    if (ship.sunk) {
      const sunk = document.createElement("div");
      sunk.className = "popup sunk";
      sunk.textContent = "SUNK!";
      badges.append(sunk);
    } else if (ship.finished) {
      const done = document.createElement("div");
      done.className = "popup finished";
      done.textContent = finishBadge(ship.finishPlace);
      badges.append(done);
    }

    racer.append(boatWrap);
    if (badges.childElementCount > 0) racer.append(badges);

    track.append(racer);
    row.append(laneMeta, track);
    els.ocean.append(row);
  }
  if (arch) els.ocean.append(arch);

  const n = state.playerCount;
  els.crewCount.textContent = n === 0
    ? "Waiting for the first scan…"
    : `${n} crew aboard · ${state.ships.length} ship${state.ships.length === 1 ? "" : "s"}`;
}

function finishBadge(place) {
  if (!place) return "FINISHED!";
  const mod100 = place % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? "TH"
    : place % 10 === 1 ? "ST"
    : place % 10 === 2 ? "ND"
    : place % 10 === 3 ? "RD"
    : "TH";
  return `${place}${suffix}!`;
}

function renderScore() {
  const winner = shipById(state, state.winnerId);
  els.winner.textContent = winner
    ? `${winner.name} wins the retro race!`
    : "The fleet is in!";
  els.takeaway.textContent = state.takeaway || "";
  els.scoreBody.replaceChildren();
  const order = state.ranking.length ? state.ranking : state.ships.map((ship) => ship.id);
  for (const id of order) {
    const ship = shipById(state, id);
    if (!ship) continue;
    const tr = document.createElement("tr");
    const cells = [
      ship.name,
      `${Math.round(ship.distance)}%`,
      String(ship.stats.features),
      String(ship.stats.patches),
      String(ship.stats.turbos),
      ship.status,
    ];
    cells.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (index === 5) td.className = `status-${ship.status}`;
      tr.append(td);
    });
    els.scoreBody.append(tr);
  }
}

function updateSound() {
  if (!audio || !state) return;
  const phase = state.phase;
  audio.setMusic(phase === "racing" ? "race" : phase === "lobby" ? "lobby" : "score");
  if (lastPhaseForSound && lastPhaseForSound !== phase) {
    if (phase === "racing" && Date.now() - lastHornAt > 2000) {
      lastHornAt = Date.now();
      audio.sfx.horn();
    }
    if (phase === "finished" && lastPhaseForSound === "racing") audio.sfx.fanfare();
  }
  lastPhaseForSound = phase;
  const latest = state.alerts?.[state.alerts.length - 1];
  if (latest && latest.id > lastAlertSoundId) {
    if (lastAlertSoundId > 0 && latest.kind === "finish" && phase === "racing") audio.sfx.fanfare();
    lastAlertSoundId = latest.id;
  } else if (!latest) {
    lastAlertSoundId = 0;
  }
}

function render() {
  if (!state) return;
  updateSound();
  els.timer.textContent = formatTime(state.phase === "lobby" ? state.roundMs : state.timeLeft);
  els.phase.textContent = state.phase === "lobby"
    ? `Harbor open · Round ${state.round}`
    : state.phase === "racing"
      ? "Race underway"
      : "Scorecard";
  const racingOrLobby = state.phase !== "finished";
  els.stage.hidden = !racingOrLobby;
  els.score.hidden = racingOrLobby;
  els.start.disabled = state.phase === "racing" || state.playerCount === 0;
  els.again.disabled = state.phase === "lobby" || state.ships.length === 0;
  if (racingOrLobby) renderOcean();
  if (state.phase === "finished") renderScore();

  const latest = state.alerts?.[state.alerts.length - 1];
  if (!latest) {
    els.banner.hidden = true;
    clearTimeout(bannerTimer);
  } else if (latest.id > lastAlertId) {
    lastAlertId = latest.id;
    if (latest.kind !== "start" || state.phase === "racing") showBanner(latest.text);
  }
}

function readHost() {
  try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch { return null; }
}

function writeHost(session) {
  localStorage.setItem(STORE, JSON.stringify(session));
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function showJoin(roomId) {
  const joinUrl = `${window.location.origin}/play?room=${encodeURIComponent(roomId)}`;
  qr.src = `/api/qr.svg?data=${encodeURIComponent(joinUrl)}`;
  joinUrlEl.textContent = "Scan to board";
  joinUrlEl.title = joinUrl;
}

let recoveringRoom = false;

function connectHost(session, initialState) {
  net?.close();
  hostSession = session;
  showJoin(session.roomId);
  lastAlertId = 0;
  state = initialState || null;
  els.banner.hidden = true;
  clearTimeout(bannerTimer);
  if (state) render();
  net = createNet({
    role: "admin",
    roomId: session.roomId,
    hostToken: session.hostToken,
    onStatus: (text) => { els.conn.textContent = text; },
    onState: (next) => {
      recoveringRoom = false;
      state = next;
      render();
    },
    onError: async (text) => {
      if (/room not found/i.test(text || "") && !recoveringRoom) {
        recoveringRoom = true;
        try {
          const fresh = await ensureRoom(true);
          connectHost(fresh.session, fresh.state);
          return;
        } catch (err) {
          showBanner(err.message);
          return;
        }
      }
      showBanner(text);
    },
  });
}

async function ensureRoom(forceNew) {
  const saved = forceNew ? null : readHost();
  if (saved?.roomId && saved?.hostToken) {
    const resumed = await postJson("/api/rooms/resume", saved);
    if (resumed.res.ok && resumed.data.ok) {
      return { session: saved, state: resumed.data.state || null };
    }
  }
  const created = await postJson("/api/rooms", {});
  if (!created.res.ok || !created.data.ok) {
    throw new Error(created.data.error || "Could not open a room.");
  }
  const session = { roomId: created.data.roomId, hostToken: created.data.hostToken };
  writeHost(session);
  return { session, state: created.data.state || null };
}

els.start.addEventListener("click", () => {
  audio?.unlock();
  audio?.setMusic("race");
  lastHornAt = Date.now();
  audio?.sfx.horn();
  net?.admin("start");
});
els.again.addEventListener("click", () => { audio?.unlock(); audio?.sfx.click(); net?.admin("again"); });
els.clear.addEventListener("click", () => { audio?.unlock(); audio?.sfx.click(); net?.admin("clear"); });
els.test.addEventListener("click", () => { audio?.unlock(); audio?.sfx.click(); net?.admin("testCrew"); });
els.newRoom.addEventListener("click", async () => {
  audio?.unlock();
  audio?.sfx.click();
  try {
    const fresh = await ensureRoom(true);
    connectHost(fresh.session, fresh.state);
  } catch (err) {
    showBanner(err.message);
  }
});

ensureRoom(false).then(({ session, state: initialState }) => connectHost(session, initialState)).catch((err) => {
  els.conn.textContent = "Offline";
  showBanner(err.message);
});

// ---- Fullscreen mode (native Fullscreen API, with a CSS theater fallback for iPad/iOS Safari) ----
(() => {
  const btn = document.getElementById("fullscreen-btn");
  if (!btn) return;
  const root = document.documentElement;
  let cssFullscreen = false; // fallback when native fullscreen is unavailable or rejected

  const nativeElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const isFullscreen = () => !!nativeElement() || cssFullscreen;

  function sync() {
    const on = isFullscreen();
    btn.textContent = on ? "✕ Exit Fullscreen" : "⛶ Fullscreen";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    root.classList.toggle("is-fullscreen", cssFullscreen);
    document.body.classList.toggle("is-fullscreen", cssFullscreen);
  }

  function setCssFullscreen(on) {
    cssFullscreen = on;
    sync();
  }

  async function enter() {
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (request) {
      try {
        const result = request.call(root, { navigationUI: "hide" });
        if (result && typeof result.then === "function") await result;
        // Some browsers resolve without actually entering fullscreen.
        await new Promise((r) => setTimeout(r, 60));
        if (nativeElement()) { sync(); return; }
      } catch (err) {
        // fall through to CSS fallback
      }
    }
    setCssFullscreen(true);
  }

  async function exit() {
    if (nativeElement()) {
      const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
      try {
        const result = exitFn && exitFn.call(document);
        if (result && typeof result.then === "function") await result;
      } catch (err) {}
    }
    setCssFullscreen(false);
  }

  function toggle() {
    return isFullscreen() ? exit() : enter();
  }

  btn.addEventListener("click", () => { toggle(); });
  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("webkitfullscreenchange", sync);

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      toggle();
    } else if (event.key === "Escape" && cssFullscreen) {
      setCssFullscreen(false);
    }
  });

  sync();
})();
