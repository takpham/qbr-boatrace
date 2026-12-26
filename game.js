"use strict";

const crypto = require("node:crypto");

// Fun English IT / boat names. Each room draws from a shuffled copy of this
// pool so ships get unique names; extra ships beyond the pool get a numbered suffix.
const SHIP_NAMES = [
  "S.S. Hotfix",
  "H.M.S. Agile",
  "M.V. Tech Debt",
  "S.S. Vibe Code",
  "U.S.S. Deploy Friday",
  "R.M.S. Scope Creep",
  "S.S. Standup",
  "H.M.S. Rollback",
  "M.V. On-Call",
  "S.S. Canary",
  "U.S.S. Blue Green",
  "R.M.S. Legacy",
  "S.S. Feature Flag",
  "H.M.S. Staging",
  "M.V. Merge Conflict",
  "S.S. Changelog",
];

const SHIP_COLORS = [
  { color: "#e24b3b", sail: "#e24b3b" },
  { color: "#f0c431", sail: "#f0c431" },
  { color: "#7dcea0", sail: "#7dcea0" },
  { color: "#a978e8", sail: "#a978e8" },
  { color: "#f08a4b", sail: "#f08a4b" },
  { color: "#5dade2", sail: "#5dade2" },
  { color: "#f28bb0", sail: "#f28bb0" },
  { color: "#8bc34a", sail: "#8bc34a" },
  { color: "#ef6b5a", sail: "#ef6b5a" },
  { color: "#f6d34a", sail: "#f6d34a" },
  { color: "#4ecdc4", sail: "#4ecdc4" },
  { color: "#d4a574", sail: "#d4a574" },
];

const SHIP_DEFS = SHIP_COLORS.map((c, i) => ({ name: SHIP_NAMES[i % SHIP_NAMES.length], ...c }));

const CHARACTERS = [
  { id: "captain", title: "Captain Prod", glyph: "⚓" },
  { id: "patcher", title: "Chief Patcher", glyph: "🔧" },
  { id: "vibe", title: "10x Vibe Coder", glyph: "✨" },
  { id: "sre", title: "SRE Bosun", glyph: "🛟" },
  { id: "ai", title: "AI First Mate", glyph: "🤖" },
  { id: "nav", title: "Principal Navigator", glyph: "🧭" },
  { id: "qa", title: "QA Lookout", glyph: "🔭" },
  { id: "gunner", title: "Hotfix Gunner", glyph: "💥" },
];

const DEFAULT_NAMES = [
  "Salty Commit",
  "Byte Buccaneer",
  "Patch Pirate",
  "Logbook Lou",
  "Kanban Kid",
  "Rollback Rita",
  "Standup Sam",
  "Cache Carl",
  "Proxy Pam",
  "Daemon Dan",
  "Sprint Sprite",
  "Null Pointer Ned",
  "Merge Morgan",
  "Cloud Casey",
  "Audit Avery",
  "Infra Indy",
  "Agile Alex",
  "Secure Sky",
  "Tester Tess",
  "Prompt Parker",
  "Hotfix Harper",
  "Data Drew",
  "Support Sage",
  "Shipwright Sid",
];

const LEAK_LINES = [
  "P1 leak: unreviewed PR already merged!",
  "Vibe-coded straight to prod!",
  "AI hallucinated a dependency!",
  "Friday 5pm hotfix!",
  "Merge conflict breached the hull!",
  "Skipped staging — again!",
  "The linter filed a complaint!",
  "Prod is the new staging!",
  "YOLO deploy sprung a seam!",
  "Feature flag left wide open!",
];

const TURBO_LINES = [
  "AI TURBO: confidently shipping, twice as fast!",
  "AI TURBO engaged — hold onto the changelog!",
  "The model says this is fine. It is not fine.",
  "AI TURBO: 2x speed, 2x leaks, zero regrets!",
];

const RULES = {
  crewSize: 4,
  roundMs: 90_000,
  shipCooldownMs: 520,
  patchCooldownMs: 460,
  shipDistance: 0.7,
  turboMultiplier: 2,
  leakChance: 0.34,
  turboLeakMultiplier: 2,
  maxLeaks: 6,
  waterPerLeakPerSec: 3.6,
  waterDrainPerSec: 0.6,
  patchWaterRelief: 7,
  turboMs: 10_000,
  turboUses: 2,
  sinkAt: 100,
  finishAt: 100,
  maxPlayers: 48,
  botMinIntervalMs: 850,
  botMaxIntervalMs: 1850,
  botTurboDelayMs: 4_000,
  // "Shipping heat": the faster a crew taps Golive Feature, the faster leaks
  // spring and the faster water pours in. Heat = accepted ship taps in the
  // last heatWindowMs. Up to heatFreeTaps the boat behaves at base leak odds.
  heatWindowMs: 4_000,
  heatFreeTaps: 2,
  heatLeakPerTap: 0.16, // leak chance multiplier +16% per extra tap
  heatMaxLeakMult: 3.5,
  heatWaterPerTap: 0.22, // water ingress multiplier +22% per extra tap
  heatMaxWaterMult: 3.6,
  heatSpringPerTapPerSec: 0.09, // chance per second per extra tap of a new leak while hot
  heatMaxSpringChance: 0.6,
};

function cleanName(raw) {
  const text = String(raw ?? "")
    .replace(/[<>&"'`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 18);
  return text;
}

function pick(list, random) {
  return list[Math.floor(random() * list.length) % list.length];
}

function shuffle(list, random) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1)) % (i + 1);
    const swap = copy[i];
    copy[i] = copy[j];
    copy[j] = swap;
  }
  return copy;
}

function cryptoRandomUnit() {
  return crypto.randomBytes(4).readUInt32BE(0) / 0x100000000;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function createGame(options = {}) {
  const now = options.now || (() => Date.now());
  const random = options.random || Math.random;
  // Name draws use their own RNG so shuffling ships does not disturb leak rolls.
  const nameRandom = options.nameRandom || cryptoRandomUnit;
  const shipNamePool = Array.isArray(options.shipNames) && options.shipNames.length
    ? options.shipNames.map((name) => String(name))
    : SHIP_NAMES;
  const roundMs = options.roundMs || RULES.roundMs;
  const idFactory = options.idFactory || (() => cryptoRandom());

  let phase = "lobby";
  let round = 1;
  let startedAt = 0;
  let endsAt = 0;
  let winnerId = null;
  let endReason = null;
  let ships = [];
  let players = new Map();
  let alerts = [];
  let alertSeq = 1;
  let nameSeq = 1;
  let nameDeck = shuffle(shipNamePool, nameRandom);
  let overflowSeq = 0;

  function resetNameDeck() {
    nameDeck = shuffle(shipNamePool, nameRandom);
    overflowSeq = 0;
  }

  function nextShipName() {
    if (nameDeck.length) return nameDeck.pop();
    const base = shipNamePool[overflowSeq % shipNamePool.length];
    const lap = Math.floor(overflowSeq / shipNamePool.length) + 2;
    overflowSeq += 1;
    return `${base} ${lap}`;
  }

  function restoreNameDeck(data) {
    if (Array.isArray(data?.nameDeck)) {
      nameDeck = data.nameDeck.map((name) => String(name));
      overflowSeq = Number(data.overflowSeq) || 0;
      return;
    }
    const used = new Set(ships.map((ship) => ship.name));
    nameDeck = shipNamePool.filter((name) => !used.has(name));
    overflowSeq = Math.max(0, ships.length - (shipNamePool.length - nameDeck.length));
  }

  function cryptoRandom() {
    return crypto.randomBytes(24).toString("hex");
  }

  function pushAlert(kind, text, shipId) {
    const alert = { id: alertSeq++, kind, text, shipId: shipId || null, at: now() };
    alerts.push(alert);
    if (alerts.length > 12) alerts.shift();
    return alert;
  }

  function shipById(id) {
    return ships.find((ship) => ship.id === id) || null;
  }

  function publicPlayer(player) {
    return {
      id: player.id,
      name: player.name,
      character: player.character,
      shipId: player.shipId,
      connected: player.connected,
      test: Boolean(player.test),
    };
  }

  function ensureShipForSeat() {
    const open = ships.find((ship) => ship.crew.length < RULES.crewSize);
    if (open) return open;
    const index = ships.length;
    const def = SHIP_COLORS[index % SHIP_COLORS.length];
    const ship = {
      id: `ship-${index + 1}`,
      number: index + 1,
      name: nextShipName(),
      color: def.color,
      sail: def.sail,
      crew: [],
      distance: 0,
      water: 0,
      leaks: [],
      turboUntil: 0,
      turboUsesLeft: RULES.turboUses,
      sunk: false,
      finished: false,
      finishedAt: 0,
      stats: { features: 0, patches: 0, turbos: 0, leaks: 0 },
      shipTaps: [],
    };
    ships.push(ship);
    return ship;
  }

  function assignCharacter() {
    return CHARACTERS[players.size % CHARACTERS.length];
  }

  function nextDefaultName() {
    const base = DEFAULT_NAMES[(nameSeq - 1) % DEFAULT_NAMES.length];
    const name = nameSeq <= DEFAULT_NAMES.length ? base : `${base} ${nameSeq}`;
    nameSeq += 1;
    return name;
  }

  function join({ name, token, test } = {}) {
    if (token) {
      const existing = [...players.values()].find((player) => player.token === token);
      if (existing) {
        existing.connected = true;
        return { ok: true, reconnected: true, player: existing };
      }
    }
    if (phase === "racing") {
      return { ok: false, error: "Race underway — wait for the next boarding call." };
    }
    if (players.size >= RULES.maxPlayers) {
      return { ok: false, error: "The harbor is full." };
    }
    const ship = ensureShipForSeat();
    const character = assignCharacter();
    const player = {
      id: idFactory(),
      token: idFactory() + idFactory(),
      name: cleanName(name) || nextDefaultName(),
      character,
      shipId: ship.id,
      connected: true,
      test: Boolean(test),
      lastShipAt: 0,
      lastPatchAt: 0,
      nextBotAt: 0,
    };
    players.set(player.id, player);
    ship.crew.push(player.id);
    return { ok: true, reconnected: false, player, spawnedShip: ship.crew.length === 1 };
  }

  function setConnected(playerId, connected) {
    const player = players.get(playerId);
    if (player) player.connected = connected;
  }

  function resetRaceStats() {
    winnerId = null;
    endReason = null;
    startedAt = 0;
    endsAt = 0;
    alerts = [];
    for (const ship of ships) {
      ship.distance = 0;
      ship.water = 0;
      ship.leaks = [];
      ship.turboUntil = 0;
      ship.turboUsesLeft = RULES.turboUses;
      ship.sunk = false;
      ship.finished = false;
      ship.finishedAt = 0;
      ship.stats = { features: 0, patches: 0, turbos: 0, leaks: 0 };
      ship.shipTaps = [];
    }
    for (const player of players.values()) {
      player.lastShipAt = 0;
      player.lastPatchAt = 0;
      player.nextBotAt = 0;
    }
  }

  function start() {
    if (phase === "racing") return { ok: false, error: "Already racing." };
    if (players.size === 0) return { ok: false, error: "Need at least one crew member." };
    resetRaceStats();
    phase = "racing";
    startedAt = now();
    endsAt = startedAt + roundMs;
    pushAlert("start", "Cast off! Golive fast, and keep patching those leaks!", null);
    return { ok: true };
  }

  function playAgain() {
    if (ships.length === 0) return { ok: false, error: "No crews to race again." };
    resetRaceStats();
    phase = "lobby";
    round += 1;
    return { ok: true };
  }

  function clearRoom() {
    ships = [];
    players = new Map();
    alerts = [];
    phase = "lobby";
    round = 1;
    winnerId = null;
    endReason = null;
    startedAt = 0;
    endsAt = 0;
    nameSeq = 1;
    resetNameDeck();
    return { ok: true };
  }

  function addTestCrew() {
    return join({ name: `Bot ${nextDefaultName()}`.slice(0, 18), test: true });
  }

  function recentShipTaps(ship, t = now()) {
    if (!Array.isArray(ship.shipTaps)) ship.shipTaps = [];
    const cutoff = t - RULES.heatWindowMs;
    ship.shipTaps = ship.shipTaps.filter((ts) => Number(ts) > cutoff && Number(ts) <= t + 1000);
    return ship.shipTaps.length;
  }

  function heatLevel(ship, t = now()) {
    return Math.max(0, recentShipTaps(ship, t) - RULES.heatFreeTaps);
  }

  function heatLeakMult(ship, t = now()) {
    return Math.min(RULES.heatMaxLeakMult, 1 + heatLevel(ship, t) * RULES.heatLeakPerTap);
  }

  function heatWaterMult(ship, t = now()) {
    return Math.min(RULES.heatMaxWaterMult, 1 + heatLevel(ship, t) * RULES.heatWaterPerTap);
  }

  function addLeak(ship) {
    ship.leaks.push({
      id: idFactory(),
      x: 18 + random() * 64,
      y: 42 + random() * 28,
    });
    ship.stats.leaks += 1;
  }

  function turboActive(ship, t = now()) {
    return ship.turboUntil > t;
  }

  function speedFactor(ship) {
    return clamp(1 - ship.water / 145, 0.32, 1);
  }

  function finishedInOrder() {
    return ships
      .filter((ship) => ship.finished)
      .sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0) || a.number - b.number);
  }

  function finishPlaceOf(ship) {
    if (!ship.finished) return null;
    const index = finishedInOrder().findIndex((item) => item.id === ship.id);
    return index >= 0 ? index + 1 : null;
  }

  function stillRacing() {
    return ships.some((ship) => !ship.sunk && !ship.finished);
  }

  function maybeFinish(ship) {
    if (ship.sunk || ship.finished) return;
    if (ship.distance >= RULES.finishAt) {
      ship.distance = RULES.finishAt;
      ship.finished = true;
      ship.finishedAt = now();
      // A finished boat is safely in port: no open leaks, no lingering turbo.
      ship.leaks = [];
      ship.turboUntil = 0;
      const place = finishPlaceOf(ship);
      if (!winnerId) winnerId = ship.id;
      pushAlert(
        "finish",
        place === 1
          ? `${ship.name} crossed the 2027 Finish Line first!`
          : `${ship.name} finished in #${place}!`,
        ship.id,
      );
      // Keep the race going for everyone still afloat and unfinished.
      if (!stillRacing() && phase === "racing") {
        phase = "finished";
        endReason = "finish";
      }
    }
  }

  function sinkShip(ship) {
    if (ship.sunk) return;
    ship.sunk = true;
    ship.water = 100;
    ship.leaks = [];
    ship.turboUntil = 0;
    pushAlert("sink", `${ship.name} took on too much water and sank!`, ship.id);
    if (!stillRacing() && phase === "racing") {
      finishByTimerOrWipe("wipe");
    }
  }

  function rankShips() {
    // Finishers first (earliest across the line wins), then afloat ships by
    // distance (driest first on a tie), then sunk ships by distance.
    const group = (ship) => (ship.finished ? 0 : ship.sunk ? 2 : 1);
    return [...ships].sort((a, b) => {
      const ga = group(a);
      const gb = group(b);
      if (ga !== gb) return ga - gb;
      if (ga === 0) {
        return (a.finishedAt || 0) - (b.finishedAt || 0) || a.number - b.number;
      }
      if (b.distance !== a.distance) return b.distance - a.distance;
      if (ga === 1 && a.water !== b.water) return a.water - b.water;
      return a.number - b.number;
    });
  }

  function finishByTimerOrWipe(reason = "timer") {
    if (phase !== "racing") return;
    phase = "finished";
    const firstFinisher = winnerId ? shipById(winnerId) : null;
    const hadFinisher = Boolean(firstFinisher && firstFinisher.finished);
    const allFinished = ships.length > 0 && ships.every((ship) => ship.finished);
    const afloat = ships.filter((ship) => !ship.sunk);
    if (hadFinisher) {
      // The first boat across the line stays the winner, whatever happens later.
      winnerId = firstFinisher.id;
    } else {
      const pool = afloat.length ? afloat : ships;
      const ranked = [...pool].sort((a, b) => b.distance - a.distance || a.water - b.water);
      winnerId = ranked[0] ? ranked[0].id : null;
    }
    if (allFinished) endReason = "finish";
    else if (reason === "timer") endReason = "timer";
    else endReason = "wipe";
    if (winnerId) {
      const winner = shipById(winnerId);
      let text;
      if (hadFinisher) {
        text = reason === "timer"
          ? `Time! ${winner.name} crossed the 2027 Finish Line first and wins.`
          : `${winner.name} crossed the 2027 Finish Line first and wins.`;
      } else {
        text = afloat.length
          ? `Time! ${winner.name} is furthest along and still afloat.`
          : `Every hull flooded. ${winner.name} got furthest before sinking.`;
      }
      pushAlert("finish", text, winnerId);
    }
  }

  function act(playerId, action) {
    const player = players.get(playerId);
    if (!player) return { ok: false, error: "Unknown crew member." };
    if (phase !== "racing") return { ok: false, error: "The race is not running." };
    const ship = shipById(player.shipId);
    if (!ship) return { ok: false, error: "No ship assigned." };
    if (ship.sunk) return { ok: false, error: "Your ship has sunk." };
    if (ship.finished) return { ok: false, error: "Your ship already finished." };

    const t = now();
    if (action === "ship") {
      if (t - player.lastShipAt < RULES.shipCooldownMs) return { ok: false, error: "cooldown" };
      player.lastShipAt = t;
      const turbo = turboActive(ship, t);
      const gain = RULES.shipDistance * (turbo ? RULES.turboMultiplier : 1) * speedFactor(ship);
      ship.distance = clamp(ship.distance + gain, 0, RULES.finishAt);
      ship.stats.features += 1;
      if (!Array.isArray(ship.shipTaps)) ship.shipTaps = [];
      ship.shipTaps.push(t);
      recentShipTaps(ship, t);
      let chance = RULES.leakChance * heatLeakMult(ship, t);
      if (turbo) chance *= RULES.turboLeakMultiplier;
      chance = clamp(chance, 0, 0.9);
      let leaked = false;
      if (ship.leaks.length < RULES.maxLeaks && random() < chance) {
        addLeak(ship);
        leaked = true;
        pushAlert("leak", `${pick(LEAK_LINES, random)} (${ship.name})`, ship.id);
      }
      maybeFinish(ship);
      return { ok: true, leaked, distance: ship.distance };
    }

    if (action === "patch") {
      if (t - player.lastPatchAt < RULES.patchCooldownMs) return { ok: false, error: "cooldown" };
      player.lastPatchAt = t;
      if (ship.leaks.length === 0 && ship.water <= 0) {
        return { ok: true, patched: false };
      }
      if (ship.leaks.length > 0) ship.leaks.shift();
      ship.water = clamp(ship.water - RULES.patchWaterRelief, 0, 100);
      ship.stats.patches += 1;
      return { ok: true, patched: true };
    }

    if (action === "turbo") {
      if (ship.turboUsesLeft <= 0) return { ok: false, error: "No AI Turbo charges left." };
      if (turboActive(ship, t)) return { ok: false, error: "AI Turbo already running." };
      ship.turboUsesLeft -= 1;
      ship.turboUntil = t + RULES.turboMs;
      ship.stats.turbos += 1;
      pushAlert("turbo", `${pick(TURBO_LINES, random)} ${ship.name}`, ship.id);
      return { ok: true };
    }

    return { ok: false, error: "Unknown action." };
  }

  function scheduleBot(baseTime, initial = false) {
    if (initial) {
      return baseTime + 400 + Math.floor(random() * 850);
    }
    const span = RULES.botMaxIntervalMs - RULES.botMinIntervalMs;
    return baseTime + RULES.botMinIntervalMs + Math.floor(random() * span);
  }

  function chooseBotAction(ship, player, t) {
    const canPatch = t - player.lastPatchAt >= RULES.patchCooldownMs;
    const canShip = t - player.lastShipAt >= RULES.shipCooldownMs;

    if (canPatch && (ship.leaks.length > 0 || ship.water >= 32)) {
      if (ship.water >= 55 || ship.leaks.length >= 4) {
        return "patch";
      }
      if (ship.leaks.length >= 3 && ship.water >= 28 && random() < 0.55) {
        return "patch";
      }
      if (ship.leaks.length > 0 && ship.water >= 32 && random() < 0.45) {
        return "patch";
      }
      if (ship.water >= 42 && random() < 0.4) {
        return "patch";
      }
    }

    if (
      ship.turboUsesLeft > 0 &&
      !turboActive(ship, t) &&
      ship.water < 45 &&
      ship.leaks.length <= 1 &&
      t - startedAt >= RULES.botTurboDelayMs &&
      random() < 0.06
    ) {
      return "turbo";
    }

    if (canShip) return "ship";
    if (canPatch && (ship.leaks.length > 0 || ship.water > 0)) return "patch";
    return null;
  }

  function tickTestCrew(t) {
    let acted = false;
    for (const player of players.values()) {
      if (phase !== "racing") break;
      if (!player.test) continue;
      const ship = shipById(player.shipId);
      if (!ship || ship.sunk || ship.finished) continue;

      if (!player.nextBotAt) {
        player.nextBotAt = scheduleBot(startedAt || t, true);
      }
      if (t < player.nextBotAt) continue;

      const action = chooseBotAction(ship, player, t);
      if (action) {
        const res = act(player.id, action);
        if (res.ok) acted = true;
      }
      player.nextBotAt = scheduleBot(t, false);
    }
    return acted;
  }

  function tick(dtMs) {
    if (phase !== "racing") return { acted: false, ended: false, sank: false };
    const t = now();
    const dt = Math.max(0, dtMs) / 1000;
    let sank = false;
    for (const ship of ships) {
      if (ship.sunk || ship.finished) continue;
      const hot = heatLevel(ship, t);
      if (hot > 0 && dt > 0 && ship.leaks.length < RULES.maxLeaks) {
        // A hot crew keeps springing seams even between taps.
        const springChance = Math.min(RULES.heatMaxSpringChance, hot * RULES.heatSpringPerTapPerSec * dt);
        if (random() < springChance) {
          addLeak(ship);
          pushAlert("leak", `${ship.name} golived too hard — the hull just split!`, ship.id);
        }
      }
      if (ship.leaks.length > 0) {
        ship.water = clamp(
          ship.water + ship.leaks.length * RULES.waterPerLeakPerSec * heatWaterMult(ship, t) * dt,
          0,
          100,
        );
      } else if (ship.water > 0) {
        ship.water = clamp(ship.water - RULES.waterDrainPerSec * dt, 0, 100);
      }
      if (ship.water >= RULES.sinkAt) {
        sinkShip(ship);
        sank = true;
      }
    }
    let acted = false;
    if (phase === "racing" && dt > 0) {
      acted = tickTestCrew(t);
    }
    if (phase === "racing" && t >= endsAt) finishByTimerOrWipe("timer");
    return { acted, ended: phase !== "racing", sank };
  }

  function statusFor(ship) {
    if (winnerId === ship.id) return "Winner";
    if (ship.sunk) return "Sunk";
    if (ship.finished || ship.distance >= RULES.finishAt) return "Finished";
    return "Afloat";
  }

  function takeaway() {
    if (!winnerId) return "No winner this round — scan in and race again.";
    const winner = shipById(winnerId);
    if (!winner) return "Golive fast, and keep someone on the pumps.";
    if (winner.sunk) return "Even the furthest ship sank. Next round, patch before you golive.";
    if (winner.stats.patches >= winner.stats.features && winner.stats.features > 0) {
      return "The winning crew treated quality like a speed boost.";
    }
    if (winner.stats.turbos > 0 && winner.stats.patches > 0) {
      return "AI Turbo helped, and the patch crew kept the hull dry.";
    }
    if (ships.some((ship) => ship.sunk)) {
      return "Speed without patches sinks ships. The crew that balanced both won.";
    }
    return "Golive fast, don't sink — features move you, patches keep you afloat.";
  }

  function snapshot() {
    const t = now();
    const timeLeft = phase === "racing" ? Math.max(0, endsAt - t) : phase === "lobby" ? roundMs : 0;
    return {
      phase,
      round,
      roundMs,
      timeLeft,
      winnerId,
      endReason,
      takeaway: phase === "finished" ? takeaway() : "",
      crewSize: RULES.crewSize,
      turboMs: RULES.turboMs,
      turboUses: RULES.turboUses,
      ships: ships.map((ship) => ({
        id: ship.id,
        number: ship.number,
        name: ship.name,
        color: ship.color,
        sail: ship.sail,
        distance: Math.round(ship.distance * 10) / 10,
        water: Math.round(ship.water * 10) / 10,
        leaks: ship.leaks.map((leak) => ({ id: leak.id, x: leak.x, y: leak.y })),
        leakCount: ship.leaks.length,
        shipHeat: recentShipTaps(ship, t),
        turbo: turboActive(ship, t),
        turboMsLeft: Math.max(0, ship.turboUntil - t),
        turboUsesLeft: ship.turboUsesLeft,
        sunk: ship.sunk,
        finished: ship.finished,
        finishPlace: finishPlaceOf(ship),
        status: phase === "finished" ? statusFor(ship) : ship.sunk ? "Sunk" : ship.finished ? "Finished" : "Racing",
        stats: { ...ship.stats },
        crew: ship.crew.map((id) => publicPlayer(players.get(id))).filter(Boolean),
      })),
      playerCount: players.size,
      alerts: alerts.slice(-6),
      ranking: phase === "finished" ? rankShips().map((ship) => ship.id) : [],
    };
  }

  function privatePlayer(player) {
    if (!player) return null;
    return {
      id: player.id,
      token: player.token,
      name: player.name,
      character: player.character,
      shipId: player.shipId,
      connected: player.connected,
    };
  }

  function getPlayerByToken(token) {
    if (!token) return null;
    return [...players.values()].find((player) => player.token === token) || null;
  }

  function getPlayer(id) {
    return players.get(id) || null;
  }

  function exportState() {
    return {
      phase,
      round,
      startedAt,
      endsAt,
      winnerId,
      endReason,
      ships,
      players: [...players.values()],
      alerts,
      alertSeq,
      nameSeq,
      nameDeck,
      overflowSeq,
    };
  }

  function importState(data) {
    if (!data || typeof data !== "object") return;
    phase = data.phase || "lobby";
    round = Number(data.round) || 1;
    startedAt = Number(data.startedAt) || 0;
    endsAt = Number(data.endsAt) || 0;
    winnerId = data.winnerId || null;
    endReason = data.endReason || null;
    ships = Array.isArray(data.ships) ? data.ships : [];
    for (const ship of ships) {
      if (ship && !Array.isArray(ship.shipTaps)) ship.shipTaps = [];
    }
    players = new Map();
    if (Array.isArray(data.players)) {
      for (const p of data.players) {
        if (p && p.id) players.set(p.id, p);
      }
    }
    alerts = Array.isArray(data.alerts) ? data.alerts : [];
    alertSeq = Number(data.alertSeq) || 1;
    nameSeq = Number(data.nameSeq) || 1;
    restoreNameDeck(data);
  }

  return {
    join,
    setConnected,
    start,
    playAgain,
    clearRoom,
    addTestCrew,
    act,
    tick,
    snapshot,
    privatePlayer,
    getPlayerByToken,
    getPlayer,
    exportState,
    importState,
    rules: RULES,
  };
}

module.exports = {
  createGame,
  SHIP_DEFS,
  SHIP_NAMES,
  CHARACTERS,
  RULES,
  cleanName,
};
