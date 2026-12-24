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
let stateReceivedAt = 0;
let turboPending = false;
let turboPendingUses = null;
let turboPendingTimer = null;
let feedbackText = "";
let feedbackTimer = null;
const lastTapByAction = { ship: 0, patch: 0, turbo: 0 };
const audio = window.QBRAudio || null;
audio?.bindToggle(document.getElementById("sound-btn"), { compact: true });
let lastPhonePhase = null;

function updatePhoneSound() {
  if (!audio || !state) return;
  // Phones stay quiet on music (20 phones playing the loop would clash);
  // they play tap sounds, the start horn and the finish fanfare.
  if (lastPhonePhase && lastPhonePhase !== state.phase && me) {
    if (state.phase === "racing") audio.sfx.horn();
    if (state.phase === "finished" && lastPhonePhase === "racing") audio.sfx.fanfare();
  }
  lastPhonePhase = state.phase;
}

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

function clearTurboPending() {
  turboPending = false;
  turboPendingUses = null;
  clearTimeout(turboPendingTimer);
  turboPendingTimer = null;
}

function showFeedback(text) {
  if (!text) return;
  feedbackText = text;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    feedbackText = "";
    render();
  }, 2400);
  render();
}

function liveTurboMs(ship) {
  if (!ship || !ship.turbo) return 0;
  const elapsed = Math.max(0, Date.now() - stateReceivedAt);
  const serverMs = Number(ship.turboMsLeft) || 0;
  if (serverMs <= 0) return 0;
  // Small buffer avoids re-enabling milliseconds before the server window ends
  return Math.max(0, serverMs + 120 - elapsed);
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

function renderTurboControls(ship, locked) {
  const raceScreen = screens.race;
  const shipBtn = document.getElementById("ship-btn");
  const shipBadge = document.getElementById("ship-badge");
  const shipMeta = document.getElementById("ship-meta");
  const turboBtn = document.getElementById("turbo-btn");
  const turboTitle = document.getElementById("turbo-title");
  const turboMeta = document.getElementById("turbo-meta");
  const turboPips = document.getElementById("turbo-pips");
  const turboUses = document.getElementById("turbo-uses");
  const turboBar = document.getElementById("turbo-bar");
  const turboBarFill = document.getElementById("turbo-bar-fill");

  const totalUses = state?.turboUses || 2;
  const totalTurboMs = state?.turboMs || 10_000;
  const usesLeft = ship ? ship.turboUsesLeft : totalUses;
  const msLeft = liveTurboMs(ship);
  const turboLive = Boolean(ship && !ship.sunk && ship.turbo && msLeft > 0);
  const secsLeft = Math.max(1, Math.ceil(msLeft / 1000));

  raceScreen.classList.toggle("turbo-live", turboLive);
  shipBtn.classList.toggle("is-boosted", turboLive);
  if (shipBadge) shipBadge.hidden = !turboLive;
  setText(
    shipMeta,
    turboLive ? `2x speed active (${secsLeft}s) · 2x leak risk!` : "Move forward · may spring a leak",
  );

  if (turboPips) {
    turboPips.replaceChildren();
    for (let i = 0; i < totalUses; i++) {
      const pip = document.createElement("span");
      const isFilled = i < usesLeft;
      const isBurning = turboLive && i === usesLeft;
      pip.className = "pip" + (isFilled ? " filled" : isBurning ? " burning" : "");
      turboPips.append(pip);
    }
    turboPips.setAttribute("aria-label", `${usesLeft} of ${totalUses} AI Turbo charges remaining`);
  }

  turboBtn.classList.remove("is-pending", "is-active", "is-ready", "is-empty");

  if (turboPending && !turboLive && !locked) {
    turboBtn.classList.add("is-pending");
    turboBtn.disabled = true;
    setText(turboTitle, "AI TURBO");
    if (turboUses) setText(turboUses, "…");
    setText(turboMeta, "Engaging 2x boost for the crew…");
    if (turboBar) turboBar.hidden = true;
    return { turboLive, secsLeft, usesLeft };
  }

  if (turboLive) {
    turboBtn.classList.add("is-active");
    turboBtn.disabled = true;
    setText(turboTitle, "AI TURBO");
    if (turboUses) setText(turboUses, secsLeft + "s");
    setText(
      turboMeta,
      usesLeft > 0
        ? `2x speed & leaks · Next charge ready in ${secsLeft}s (${usesLeft} left)`
        : "2x speed & leaks · Final charge running",
    );
    if (turboBar && turboBarFill) {
      turboBar.hidden = false;
      const pct = Math.max(0, Math.min(100, (msLeft / totalTurboMs) * 100));
      turboBarFill.style.width = `${pct.toFixed(1)}%`;
    }
    return { turboLive, secsLeft, usesLeft };
  }

  if (turboBar) turboBar.hidden = true;

  if (usesLeft <= 0) {
    turboBtn.classList.add("is-empty");
    turboBtn.disabled = true;
    setText(turboTitle, "AI TURBO");
    if (turboUses) setText(turboUses, "×0");
    setText(turboMeta, `All ${totalUses} crew charges used`);
    return { turboLive, secsLeft, usesLeft };
  }

  turboBtn.classList.add("is-ready");
  turboBtn.disabled = locked;
  setText(turboTitle, "AI TURBO");
  if (turboUses) setText(turboUses, "×" + usesLeft);
  setText(
    turboMeta,
    `${usesLeft} of ${totalUses} crew charge${usesLeft === 1 ? "" : "s"} left · 10s · 2x speed & leaks`,
  );
  return { turboLive, secsLeft, usesLeft };
}

function render() {
  const conn = document.getElementById("conn");
  if (!state) return;
  updatePhoneSound();

  if (me && !playerStillAboard(state, me)) {
    me = null;
    clearTurboPending();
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
  if (turboPending && ship) {
    if (ship.turbo || (turboPendingUses !== null && ship.turboUsesLeft < turboPendingUses) || ship.sunk || state.phase !== "racing") {
      clearTurboPending();
    }
  }

  if (state.phase === "lobby") {
    clearTurboPending();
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
    clearTurboPending();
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
  const progressPct = document.getElementById("phone-progress-pct");
  if (progressPct) {
    const pct = ship?.finished ? 100 : Math.round(Math.max(0, Math.min(100, Number(distance) || 0)));
    setText(progressPct, pct + "%");
    document.getElementById("phone-progress")?.classList.toggle("is-finished", Boolean(ship?.finished));
  }
  document.getElementById("hud-distance-bar").innerHTML = `<span style="width:${Number(distance) || 0}%"></span>`;
  document.getElementById("hud-water-bar").innerHTML = `<span style="width:${Number(water) || 0}%"></span>`;

  const locked = !ship || ship.sunk || ship.finished;
  document.getElementById("ship-btn").disabled = locked;
  document.getElementById("patch-btn").disabled = locked;
  const { turboLive, secsLeft, usesLeft } = renderTurboControls(ship, locked);

  const connected = ship ? ship.crew.filter((member) => member.connected).length : 0;
  const crewStatus = document.getElementById("hud-crew");
  crewStatus.classList.toggle("is-turbo", turboLive);
  setText(
    crewStatus,
    feedbackText
      ? feedbackText
      : ship?.sunk
        ? "SUNK! The hull took 100% water."
        : ship?.finished
          ? `Finished${ship.finishPlace ? ` #${ship.finishPlace}` : ""}! Cheering on the rest of the fleet…`
        : turboLive
          ? `AI TURBO ACTIVE (${secsLeft}s) · ${usesLeft} charge${usesLeft === 1 ? "" : "s"} left`
          : `${connected}/${ship?.crew.length || 0} crew connected · ${usesLeft} turbo charge${usesLeft === 1 ? "" : "s"} left`,
  );

  document.getElementById("sunk-stamp").hidden = !ship?.sunk;
  const finishedRacing = Boolean(ship?.finished && !ship?.sunk);
  const finishStamp = document.getElementById("finish-stamp");
  if (finishStamp) {
    finishStamp.hidden = !finishedRacing;
    if (finishedRacing) {
      setText(
        document.getElementById("finish-stamp-title"),
        ship.finishPlace ? `Crossed the finish line! (#${ship.finishPlace})` : "Crossed the finish line!",
      );
    }
  }
  document.getElementById("controls").style.visibility = ship?.sunk || finishedRacing ? "hidden" : "visible";
  renderPhoneStage(ship, me);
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
    onState: (next) => {
      state = next;
      stateReceivedAt = Date.now();
      render();
    },
    onYou: (player) => {
      me = player;
      save(player);
      render();
    },
    onError: (text) => {
      clearTurboPending();
      const hint = document.getElementById("join-hint");
      if (hint && !screens.join.hidden) hint.textContent = text;
      else if (!screens.race.hidden && text) showFeedback(text);
    },
  });
}

boardBtn.addEventListener("click", async () => {
  audio?.unlock();
  audio?.sfx.click();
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

var phoneStageKey = "";
function renderPhoneStage(ship, me) {
  const stage = document.getElementById("phone-stage");
  if (!stage) return;
  stage.hidden = !ship;
  if (!ship) return;
  const boat = document.getElementById("phone-boat");
  const crew = ship.crew || [];
  const key = JSON.stringify([
    ship.id, ship.sail, ship.color, Math.round(ship.water || 0), ship.leakCount, Boolean(ship.turbo),
    ship.sunk, ship.finished, crew.map((m) => [m.id, m.name, m.connected]), me?.id,
  ]);
  if (key === phoneStageKey) return;
  phoneStageKey = key;

  boat.className = "phone-boat" + (ship.sunk ? " is-sunk" : "") + (ship.turbo && !ship.sunk ? " is-turbo" : "") + (ship.finished ? " is-finished" : "");
  boat.innerHTML = boatSvg(ship);
  if (ship.leakCount > 0 && !ship.sunk) {
    for (let i = 0; i < Math.min(3, ship.leakCount); i++) {
      const splash = document.createElement("span");
      splash.className = "splash";
      splash.style.left = `${28 + i * 16}%`;
      splash.style.top = `${52 + (i % 2) * 10}%`;
      boat.append(splash);
    }
  }
  if (ship.turbo && !ship.sunk) {
    const glow = document.createElement("span");
    glow.className = "phone-boat-turbo";
    glow.textContent = "AI TURBO!";
    boat.append(glow);
  }

  const list = document.getElementById("phone-crew");
  list.replaceChildren();
  for (const member of crew) {
    const li = document.createElement("li");
    const isYou = member.id === me?.id;
    li.className = "phone-crew-chip" + (isYou ? " is-you" : "") + (member.connected ? "" : " is-away");
    li.innerHTML = hatSvg();
    const label = document.createElement("span");
    label.textContent = isYou ? `${member.name} (You)` : member.name;
    li.append(label);
    list.append(li);
  }
  if (phoneFx) applyPhoneFx();
}

function pulseButton(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove("just-tapped");
  void el.offsetWidth;
  el.classList.add("just-tapped");
}

function playTapSound(action) {
  if (!audio) return;
  audio.unlock();
  if (action === "ship") audio.sfx.ship();
  else if (action === "patch") {
    audio.sfx.patch();
    const ship = myShip();
    if (ship && ship.water > 0) setTimeout(() => audio.sfx.bail(), 70);
  } else if (action === "turbo") audio.sfx.turbo();
}

// Instant local feedback on tap (no waiting for the server round-trip).
let phoneFx = null; // { kind, at }
const PHONE_FX_MS = 650;
function phoneActionFx(kind) {
  phoneFx = { kind, at: performance.now() };
  applyPhoneFx();
}
function applyPhoneFx() {
  const stage = document.getElementById("phone-stage");
  const boat = document.getElementById("phone-boat");
  if (!stage || !boat || !phoneFx) return;
  const elapsed = performance.now() - phoneFx.at;
  if (elapsed >= PHONE_FX_MS) { phoneFx = null; return; }
  const kind = phoneFx.kind;
  boat.classList.remove("fx-golive", "fx-patching");
  void boat.offsetWidth;
  boat.classList.add(kind === "ship" ? "fx-golive" : "fx-patching");
  boat.style.setProperty("--fx-delay", (-elapsed).toFixed(0) + "ms");
  stage.querySelectorAll(".action-flash").forEach((n) => n.remove());
  const flash = document.createElement("span");
  flash.className = "action-flash " + (kind === "ship" ? "golive" : "patching");
  flash.textContent = kind === "ship" ? "Golive!" : "Patching!";
  flash.style.setProperty("--fx-delay", (-elapsed).toFixed(0) + "ms");
  flash.style.setProperty("--fx-jitter", (Math.round(Math.random() * 36) - 18) + "px");
  stage.append(flash);
  // Sit the callout right above the boat (not at the top of the stage).
  const sr = stage.getBoundingClientRect();
  const br = boat.getBoundingClientRect();
  const flashH = flash.offsetHeight || 40;
  flash.style.top = Math.max(2, br.top - sr.top - flashH - 4) + "px";
  flash.style.left = (br.left - sr.left + br.width / 2) + "px";
  const burst = document.createElement("span");
  burst.className = "action-burst " + (kind === "ship" ? "golive" : "patching");
  burst.style.setProperty("--fx-delay", (-elapsed).toFixed(0) + "ms");
  boat.append(burst);
  setTimeout(() => {
    if (phoneFx && performance.now() - phoneFx.at >= PHONE_FX_MS - 5) {
      stage.querySelectorAll(".action-flash").forEach((n) => n.remove());
      boat.querySelectorAll(".action-burst").forEach((n) => n.remove());
      boat.classList.remove("fx-golive", "fx-patching");
      phoneFx = null;
    }
  }, PHONE_FX_MS - elapsed + 10);
}

function tap(action) {
  if (!net || !state || state.phase !== "racing") return;
  const ship = myShip();
  if (!ship || ship.sunk || ship.finished) return;

  const t = Date.now();
  const minGap = action === "turbo" ? 240 : 160;
  if (t - (lastTapByAction[action] || 0) < minGap) return;
  playTapSound(action);
  lastTapByAction[action] = t;

  if (action === "turbo") {
    if (turboPending || ship.turboUsesLeft <= 0 || liveTurboMs(ship) > 0) return;
    turboPending = true;
    turboPendingUses = ship.turboUsesLeft;
    clearTimeout(turboPendingTimer);
    turboPendingTimer = setTimeout(() => {
      clearTurboPending();
      render();
    }, 1800);
    render();
    net.action("turbo").then((res) => {
      if (res && res.transport !== "ws") {
        clearTurboPending();
        render();
      }
    });
    return;
  }

  pulseButton(action === "ship" ? "ship-btn" : "patch-btn");
  if (action === "ship" || action === "patch") phoneActionFx(action);
  net.action(action);
}

document.getElementById("ship-btn").addEventListener("click", () => tap("ship"));
document.getElementById("patch-btn").addEventListener("click", () => tap("patch"));
document.getElementById("turbo-btn").addEventListener("click", () => tap("turbo"));

setInterval(() => {
  if (state?.phase !== "racing" || !me) return;
  const ship = myShip();
  if (ship?.turbo) render();
}, 150);

document.addEventListener("gesturestart", (event) => event.preventDefault());
