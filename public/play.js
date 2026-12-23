"use strict";

const roomId = new URLSearchParams(window.location.search).get("room") || "";
const STORE = roomId ? `ss-production-player:${roomId}` : "ss-production-player";
const screens = {
  join: document.getElementById("join-screen"),
  wait: document.getElementById("wait-screen"),
  race: document.getElementById("race-screen"),
  done: document.getElementById("done-screen"),
};

let state = null;
let me = null;
let lastTap = 0;

function saved() {
  try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch { return null; }
}
function save(player) {
  if (!player) localStorage.removeItem(STORE);
  else localStorage.setItem(STORE, JSON.stringify({ token: player.token, name: player.name, roomId }));
}

function show(name) {
  for (const [key, el] of Object.entries(screens)) el.hidden = key !== name;
}

function myShip() {
  return me ? shipById(state, me.shipId) : null;
}

function fillTicket(el, ship) {
  el.replaceChildren();
  if (!ship) return;
  el.style.borderTop = `8px solid ${ship.color}`;
  const title = document.createElement("h2");
  title.textContent = ship.name;
  const meta = document.createElement("p");
  meta.textContent = `${ship.crew.length}/4 crew · ${ship.crew.map((member) => member.character.title).join(" · ")}`;
  el.append(title, meta);
}

function render() {
  const conn = document.getElementById("conn");
  if (!state) return;

  if (me && !playerStillAboard(state, me)) {
    me = null;
    save(null);
  }

  if (!me) {
    show("join");
    document.getElementById("join-hint").textContent = state.phase === "racing"
      ? "Race underway — you can board when this round ends."
      : "Harbor is open. Board whenever you like.";
    return;
  }

  const ship = myShip();
  if (state.phase === "lobby") {
    show("wait");
    document.getElementById("wait-portrait").innerHTML = hatSvg();
    setText(document.getElementById("wait-character"), me.character.title);
    setText(document.getElementById("wait-name"), me.name);
    fillTicket(document.getElementById("wait-ticket"), ship);
    const list = document.getElementById("wait-crew");
    list.replaceChildren();
    for (const member of ship?.crew || []) {
      const li = document.createElement("li");
      li.innerHTML = hatSvg();
      const label = document.createElement("span");
      label.textContent = `${member.name} · ${member.character.title}`;
      li.append(label);
      list.append(li);
    }
    return;
  }

  if (state.phase === "finished") {
    show("done");
    const winner = shipById(state, state.winnerId);
    setText(document.getElementById("done-title"), ship?.status === "Winner" ? "Your crew won!" : `${winner ? winner.name : "The fleet"} takes it`);
    fillTicket(document.getElementById("done-ticket"), ship);
    setText(
      document.getElementById("done-copy"),
      ship
        ? `${ship.status} · ${Math.round(ship.distance)}% distance · ${ship.stats.features} features · ${ship.stats.patches} patches`
        : state.takeaway,
    );
    return;
  }

  show("race");
  setText(document.getElementById("hud-ship"), ship ? ship.name : "No ship");
  setText(document.getElementById("hud-character"), me.character.title);
  setText(document.getElementById("hud-timer"), formatTime(state.timeLeft));
  const distance = ship ? ship.distance : 0;
  const water = ship ? ship.water : 0;
  setText(document.getElementById("hud-distance"), `${Math.round(distance)}%`);
  setText(document.getElementById("hud-water"), `${Math.round(water)}%`);
  setText(document.getElementById("hud-leaks"), String(ship ? ship.leakCount : 0));
  document.getElementById("hud-distance-bar").innerHTML = `<span style="width:${Number(distance) || 0}%"></span>`;
  document.getElementById("hud-water-bar").innerHTML = `<span style="width:${Number(water) || 0}%"></span>`;
  const connected = ship ? ship.crew.filter((member) => member.connected).length : 0;
  setText(
    document.getElementById("hud-crew"),
    ship?.sunk
      ? "SUNK! The hull took 100% water."
      : ship?.turbo
        ? `AI TURBO live · ${connected}/${ship.crew.length} crew connected`
        : `${connected}/${ship?.crew.length || 0} crew connected · ${ship?.turboUsesLeft ?? 0} turbo left`,
  );
  const locked = !ship || ship.sunk || ship.finished;
  document.getElementById("ship-btn").disabled = locked;
  document.getElementById("patch-btn").disabled = locked;
  document.getElementById("turbo-btn").disabled = locked || !ship || ship.turboUsesLeft <= 0 || ship.turbo;
  setText(
    document.getElementById("turbo-meta"),
    ship ? `${ship.turboUsesLeft} crew charges · 10s · 2x leaks` : "2 crew charges · 10s · 2x leaks",
  );
  document.getElementById("sunk-stamp").hidden = !ship?.sunk;
  document.getElementById("controls").style.visibility = ship?.sunk ? "hidden" : "visible";
  conn.style.opacity = "0.8";
}

const existing = saved();
const boardBtn = document.getElementById("board-btn");
let net = null;

if (!roomId) {
  document.getElementById("conn").textContent = "Scan the big screen";
  document.getElementById("join-hint").textContent = "Scan the QR code on the big screen to board this room.";
  boardBtn.disabled = true;
} else {
  net = createNet({
    role: "player",
    roomId,
    token: existing?.token || "",
    onStatus: (text) => { document.getElementById("conn").textContent = text; },
    onState: (next) => { state = next; render(); },
    onYou: (player) => {
      me = player;
      save(player);
      render();
    },
    onError: (text) => {
      const hint = document.getElementById("join-hint");
      if (hint && !screens.join.hidden) hint.textContent = text;
    },
  });
}

boardBtn.addEventListener("click", async () => {
  const name = document.getElementById("name-input").value;
  if (!net) {
    document.getElementById("join-hint").textContent = "Scan the QR code on the big screen to board this room.";
    return;
  }
  try {
    await net.join(name);
  } catch (err) {
    document.getElementById("join-hint").textContent = err.message;
  }
});

function tap(action) {
  const t = Date.now();
  if (t - lastTap < 180) return;
  lastTap = t;
  net.action(action);
}

document.getElementById("ship-btn").addEventListener("click", () => tap("ship"));
document.getElementById("patch-btn").addEventListener("click", () => tap("patch"));
document.getElementById("turbo-btn").addEventListener("click", () => tap("turbo"));

document.addEventListener("gesturestart", (event) => event.preventDefault());
