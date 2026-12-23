"use strict";

const STORE = "ss-production-tv-room";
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

function showBanner(text) {
  els.banner.hidden = false;
  els.banner.textContent = text;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    els.banner.hidden = true;
  }, 3200);
}

function shipLeft(ship) {
  return Math.max(1, Math.min(76, (Number(ship.distance) || 0) * 0.76));
}

function renderOcean() {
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
    const racer = document.createElement("div");
    racer.className = "racer" + (ship.sunk ? " sunk" : "");
    racer.style.left = `${shipLeft(ship)}%`;
    racer.innerHTML = boatSvg(ship);

    const sticker = document.createElement("div");
    sticker.className = "sticker";
    const name = document.createElement("b");
    name.textContent = state.phase === "lobby"
      ? `${ship.name.toUpperCase()} · ${ship.crew.length}/${state.crewSize}`
      : ship.name.toUpperCase();
    const bar = document.createElement("span");
    bar.className = "waterbar";
    const fill = document.createElement("span");
    fill.style.width = `${Math.max(0, Math.min(100, ship.water))}%`;
    const pct = document.createElement("em");
    pct.textContent = `${Math.round(ship.water)}%`;
    bar.append(fill, pct);
    sticker.append(name, bar);
    racer.append(sticker);

    if (ship.turbo && !ship.sunk) {
      const turbo = document.createElement("div");
      turbo.className = "popup turbo";
      turbo.textContent = "AI TURBO!";
      racer.append(turbo);
    }
    if (ship.leakCount > 0 && !ship.sunk) {
      const leak = document.createElement("div");
      leak.className = "popup leak";
      leak.textContent = "LEAK!";
      racer.append(leak);
      for (let i = 0; i < Math.min(3, ship.leakCount); i++) {
        const splash = document.createElement("span");
        splash.className = "splash";
        splash.style.left = `${28 + i * 16}%`;
        splash.style.top = `${48 + (i % 2) * 10}%`;
        racer.append(splash);
      }
    }
    if (ship.sunk) {
      const sunk = document.createElement("div");
      sunk.className = "popup sunk";
      sunk.textContent = "SUNK!";
      racer.append(sunk);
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
      racer.append(dots);
    }

    row.append(racer);
    els.ocean.append(row);
  }
  if (arch) els.ocean.append(arch);

  const n = state.playerCount;
  els.crewCount.textContent = n === 0
    ? "Waiting for the first scan…"
    : `${n} crew aboard · ${state.ships.length} ship${state.ships.length === 1 ? "" : "s"}`;
}

function renderScore() {
  const winner = shipById(state, state.winnerId);
  els.winner.textContent = winner
    ? `${winner.name} wins the retro race!`
    : "The fleet is in.";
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

function render() {
  if (!state) return;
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
  joinUrlEl.textContent = joinUrl.replace(/^https?:\/\//, "");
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

els.start.addEventListener("click", () => net?.admin("start"));
els.again.addEventListener("click", () => net?.admin("again"));
els.clear.addEventListener("click", () => net?.admin("clear"));
els.test.addEventListener("click", () => net?.admin("testCrew"));
els.newRoom.addEventListener("click", async () => {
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
