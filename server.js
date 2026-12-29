"use strict";

const crypto = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const express = require("express");
const QRCode = require("qrcode");
const { WebSocketServer } = require("ws");
const { createGame } = require("./game");

const IS_VERCEL = Boolean(process.env.VERCEL);
const PORT = Number(process.env.PORT) || 3000;
const ROUND_SECONDS = Number(process.env.ROUND_SECONDS);
const roundMs = Number.isFinite(ROUND_SECONDS) && ROUND_SECONDS >= 8 && ROUND_SECONDS <= 180
  ? Math.round(ROUND_SECONDS * 1000)
  : 90_000;
const ROOM_IDLE_MS = Number(process.env.ROOM_IDLE_MS) > 0
  ? Number(process.env.ROOM_IDLE_MS)
  : 2 * 60 * 60 * 1000;
const MAX_ROOMS = 32;

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.SS_PROD_SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.SS_PROD_SUPABASE_ANON_KEY || "";
const SUPABASE_DB_SECRET = process.env.SUPABASE_DB_SECRET || process.env.SS_PROD_DB_SECRET || "";
const HAS_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_DB_SECRET);

const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").replace(/\/$/, "");
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const HAS_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);
const HAS_SHARED_STORE = HAS_SUPABASE || HAS_REDIS;
const PERSISTENCE = HAS_SUPABASE ? "supabase" : HAS_REDIS ? "redis" : "memory";
const ROOM_TTL_SECONDS = Math.max(300, Math.ceil(ROOM_IDLE_MS / 1000));

const rooms = new Map();
const app = express();
const server = http.createServer(app);
const wss = IS_VERCEL ? null : new WebSocketServer({ server, path: "/ws", maxPayload: 8 * 1024 });

app.disable("x-powered-by");
app.use(express.json({ limit: "8kb" }));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

const clients = new Set();
const sseClients = new Set();
const actionHits = new Map();
const MAX_SOCKETS = 160;
const MAX_STREAMS = 160;
const MAX_LINKS_PER_ADDRESS = 96;
const ROOM_ID_RE = /^[a-f0-9]{32}$/;

function clientIp(req) {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim().slice(0, 80);
  }
  return String(req.socket?.remoteAddress || "unknown").slice(0, 80);
}

function socketIp(ws) {
  return String(ws._socket?.remoteAddress || "unknown").slice(0, 80);
}

function linksFor(ip) {
  let count = 0;
  for (const client of clients) if (client.ip === ip) count += 1;
  for (const res of sseClients) if (res.ip === ip) count += 1;
  return count;
}

function rateLimit(key, max, windowMs) {
  const t = Date.now();
  const bucket = actionHits.get(key) || [];
  const recent = bucket.filter((stamp) => t - stamp < windowMs);
  if (recent.length >= max) {
    actionHits.set(key, recent);
    return false;
  }
  recent.push(t);
  actionHits.set(key, recent);
  return true;
}

function pruneRateLimits() {
  const t = Date.now();
  for (const [key, bucket] of actionHits) {
    const recent = bucket.filter((stamp) => t - stamp < 60_000);
    if (recent.length) actionHits.set(key, recent);
    else actionHits.delete(key);
  }
}

function digest(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest();
}

function hostTokenMatches(room, given) {
  if (!room) return false;
  return crypto.timingSafeEqual(digest(room.hostToken), digest(given));
}

function roomIdOf(value) {
  const roomId = String(value || "").trim().toLowerCase();
  return ROOM_ID_RE.test(roomId) ? roomId : "";
}

async function supabaseRpc(fn, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase RPC ${fn} failed (${res.status}): ${text.slice(0, 120)}`);
  }
  return res.json();
}

async function redisCommand(args) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Redis error ${res.status}`);
  const data = await res.json();
  return data.result;
}

function serializeRoomObject(room) {
  return {
    id: room.id,
    hostToken: room.hostToken,
    lastActive: room.lastActive,
    lastTickAt: room.lastTickAt,
    game: room.game.exportState(),
  };
}

function serializeRoom(room) {
  return JSON.stringify(serializeRoomObject(room));
}

function deserializeRoom(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  const game = createGame({ roundMs });
  game.importState(data.game);
  return {
    id: data.id,
    hostToken: data.hostToken,
    game,
    lastActive: Number(data.lastActive) || Date.now(),
    lastTickAt: Number(data.lastTickAt) || Date.now(),
  };
}

function syncRoom(room) {
  if (!room) return { dt: 0, acted: false, ended: false, sank: false };
  const t = Date.now();
  const dt = Math.max(0, t - (room.lastTickAt || t));
  room.lastTickAt = t;
  if (dt > 0) {
    const res = room.game.tick(dt) || {};
    const summary = {
      dt,
      acted: Boolean(res.acted),
      ended: Boolean(res.ended),
      sank: Boolean(res.sank),
    };
    room.lastTickResult = summary;
    return summary;
  }
  const summary = { dt: 0, acted: false, ended: false, sank: false };
  room.lastTickResult = summary;
  return summary;
}

function getRoomSync(roomId) {
  const id = roomIdOf(roomId);
  return id ? rooms.get(id) || null : null;
}

async function loadRoom(roomId) {
  const id = roomIdOf(roomId);
  if (!id) return null;
  if (HAS_SUPABASE) {
    try {
      const data = await supabaseRpc("ss_room_get", { p_id: id, p_secret: SUPABASE_DB_SECRET });
      if (!data) return null;
      const room = deserializeRoom(data);
      rooms.set(id, room);
      syncRoom(room);
      return room;
    } catch {
      const fallback = rooms.get(id) || null;
      syncRoom(fallback);
      return fallback;
    }
  }
  if (HAS_REDIS) {
    try {
      const raw = await redisCommand(["GET", `qbr:room:${id}`]);
      if (!raw) return null;
      const room = deserializeRoom(raw);
      rooms.set(id, room);
      syncRoom(room);
      return room;
    } catch {
      const fallback = rooms.get(id) || null;
      syncRoom(fallback);
      return fallback;
    }
  }
  const room = rooms.get(id) || null;
  syncRoom(room);
  return room;
}

async function saveRoom(room) {
  if (!room) return;
  rooms.set(room.id, room);
  if (HAS_SUPABASE) {
    await supabaseRpc("ss_room_set", {
      p_id: room.id,
      p_data: serializeRoomObject(room),
      p_secret: SUPABASE_DB_SECRET,
    });
    return;
  }
  if (HAS_REDIS) {
    try {
      await redisCommand(["SET", `qbr:room:${room.id}`, serializeRoom(room), "EX", String(ROOM_TTL_SECONDS)]);
    } catch {
      /* keep in-memory copy */
    }
  }
}

function touch(room) {
  if (room) room.lastActive = Date.now();
}

function roomHasClients(roomId) {
  for (const client of clients) if (client.roomId === roomId) return true;
  for (const res of sseClients) if (res.roomId === roomId) return true;
  return false;
}

function pruneRooms() {
  const t = Date.now();
  for (const [id, room] of rooms) {
    if (!roomHasClients(id) && t - room.lastActive > ROOM_IDLE_MS) rooms.delete(id);
  }
}

async function createRoom() {
  pruneRooms();
  if (!HAS_SHARED_STORE && rooms.size >= MAX_ROOMS) return null;
  const t = Date.now();
  const room = {
    id: crypto.randomBytes(16).toString("hex"),
    hostToken: crypto.randomBytes(32).toString("hex"),
    game: createGame({ roundMs }),
    lastActive: t,
    lastTickAt: t,
  };
  await saveRoom(room);
  return room;
}

function publicState(room) {
  return room.game.snapshot();
}

function send(ws, payload) {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function broadcast(room) {
  if (!room) return;
  const state = publicState(room);
  const message = JSON.stringify({ type: "state", state });
  for (const client of clients) {
    if (client.roomId !== room.id || client.ws.readyState !== 1) continue;
    client.ws.send(message);
    if (client.playerId) {
      const player = room.game.getPlayer(client.playerId);
      if (player) send(client.ws, { type: "you", player: room.game.privatePlayer(player) });
    }
  }
  for (const res of sseClients) {
    if (res.roomId !== room.id) continue;
    res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
    if (res.playerId) {
      const player = room.game.getPlayer(res.playerId);
      if (player) {
        res.write(`event: you\ndata: ${JSON.stringify(room.game.privatePlayer(player))}\n\n`);
      }
    }
  }
}

function attachPlayer(client, room, player) {
  if (client.playerId && client.playerId !== player.id && client.roomId) {
    const previous = rooms.get(client.roomId);
    previous?.game.setConnected(client.playerId, false);
  }
  client.roomId = room.id;
  client.playerId = player.id;
  room.game.setConnected(player.id, true);
  touch(room);
}

function handleJoin(client, room, name, token) {
  const result = room.game.join({ name, token });
  if (!result.ok) return result;
  if (client) attachPlayer(client, room, result.player);
  else {
    room.game.setConnected(result.player.id, true);
    touch(room);
  }
  return result;
}

function handleAdmin(room, action) {
  if (action === "start") return room.game.start();
  if (action === "again") return room.game.playAgain();
  if (action === "clear") return room.game.clearRoom();
  if (action === "testCrew") return room.game.addTestCrew();
  return { ok: false, error: "Unknown admin action." };
}

async function requireHost(roomId, hostToken) {
  const room = await loadRoom(roomId);
  if (!room || !hostTokenMatches(room, hostToken)) return null;
  touch(room);
  return room;
}

app.get("/play", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "play.html"));
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    rooms: rooms.size,
    runtime: IS_VERCEL ? "vercel" : "node",
    persistence: PERSISTENCE,
  });
});

app.get("/api/config", (_req, res) => {
  res.json({
    realtime: IS_VERCEL ? "poll" : "ws",
    pollMs: { lobby: 900, racing: 250, finished: 1500 },
    persistence: PERSISTENCE,
  });
});

app.post("/api/rooms", async (req, res) => {
  if (!rateLimit(`rooms:${clientIp(req)}`, 12, 10 * 60_000)) {
    res.status(429).json({ ok: false, error: "Too many rooms from this connection." });
    return;
  }
  const room = await createRoom();
  if (!room) {
    res.status(503).json({ ok: false, error: "The harbor is full of rooms. Try again later." });
    return;
  }
  res.json({ ok: true, roomId: room.id, hostToken: room.hostToken, state: publicState(room) });
});

app.post("/api/rooms/resume", async (req, res) => {
  const room = await requireHost(req.body?.roomId, req.body?.hostToken);
  if (!room) {
    res.status(401).json({ ok: false, error: "Host session required." });
    return;
  }
  await saveRoom(room);
  res.json({ ok: true, roomId: room.id, state: publicState(room) });
});

app.get("/api/state", async (req, res) => {
  const room = await loadRoom(req.query.room);
  if (!room) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  touch(room);
  const token = String(req.query.token || "");
  const player = token ? room.game.getPlayerByToken(token) : null;
  if (player) room.game.setConnected(player.id, true);
  const tick = room.lastTickResult || {};
  const state = publicState(room);
  const isHostPoll = !token;
  const shouldPersistTick =
    HAS_SHARED_STORE &&
    (tick.ended ||
      tick.sank ||
      (state.phase === "racing" && (
        (tick.acted && (isHostPoll || tick.dt >= 900)) ||
        (isHostPoll && tick.dt >= 1000) ||
        tick.dt >= 1500
      )));
  if (shouldPersistTick) {
    await saveRoom(room);
  }
  if (player) {
    res.json({ ...state, you: room.game.privatePlayer(player) });
    return;
  }
  res.json(state);
});

app.get("/api/qr.svg", async (req, res) => {
  const data = String(req.query.data || "");
  let parsed;
  try {
    parsed = new URL(data);
  } catch {
    res.status(400).json({ error: "Invalid join URL." });
    return;
  }
  const pathName = parsed.pathname.replace(/\/$/, "") || "/";
  const roomId = roomIdOf(parsed.searchParams.get("room"));
  const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
  if (
    data.length > 240 ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    pathName !== "/play" ||
    !roomId ||
    parsed.searchParams.has("hostToken") ||
    parsed.searchParams.has("token") ||
    (reqHost && parsed.host.toLowerCase() !== reqHost)
  ) {
    res.status(400).json({ error: "QR data must be the player join URL." });
    return;
  }
  try {
    const svg = await QRCode.toString(data, {
      type: "svg",
      margin: 1,
      width: 512,
      color: { dark: "#4A2E1B", light: "#FFF8E7" },
      errorCorrectionLevel: "M",
    });
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.send(svg);
  } catch {
    res.status(500).json({ error: "Could not draw QR code." });
  }
});

app.get("/api/stream", async (req, res) => {
  const ip = clientIp(req);
  if (
    sseClients.size >= MAX_STREAMS ||
    linksFor(ip) >= MAX_LINKS_PER_ADDRESS ||
    !rateLimit(`stream:${ip}`, 80, 60_000)
  ) {
    res.status(429).json({ error: "Too many live connections." });
    return;
  }
  const room = await loadRoom(req.query.room);
  if (!room) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  const token = String(req.query.token || "");
  const player = room.game.getPlayerByToken(token);
  res.playerId = player ? player.id : null;
  res.roomId = room.id;
  res.ip = ip;
  if (player) room.game.setConnected(player.id, true);
  touch(room);
  sseClients.add(res);
  res.write(`event: state\ndata: ${JSON.stringify(publicState(room))}\n\n`);
  if (player) res.write(`event: you\ndata: ${JSON.stringify(room.game.privatePlayer(player))}\n\n`);
  const keep = setInterval(() => {
    res.write(`event: ping\ndata: ${Date.now()}\n\n`);
  }, 15000);
  req.on("close", () => {
    clearInterval(keep);
    sseClients.delete(res);
    if (res.playerId) {
      const stillHere = [...clients].some((client) => client.roomId === room.id && client.playerId === res.playerId)
        || [...sseClients].some((item) => item.roomId === room.id && item.playerId === res.playerId);
      if (!stillHere) room.game.setConnected(res.playerId, false);
    }
  });
});

app.post("/api/join", async (req, res) => {
  if (!rateLimit(`join:${clientIp(req)}`, 80, 60_000)) {
    res.status(429).json({ ok: false, error: "Too many boarding attempts." });
    return;
  }
  const room = await loadRoom(req.body?.roomId);
  if (!room) {
    res.status(404).json({ ok: false, error: "Room not found." });
    return;
  }
  const result = handleJoin(null, room, req.body?.name, req.body?.token);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  for (const sse of sseClients) {
    if (sse.roomId === room.id && sse.playerId === result.player.id) sse.playerId = result.player.id;
  }
  await saveRoom(room);
  broadcast(room);
  res.json({ ok: true, player: room.game.privatePlayer(result.player), state: publicState(room) });
});

app.post("/api/action", async (req, res) => {
  const room = await loadRoom(req.body?.roomId);
  const token = String(req.body?.token || "");
  const player = room ? room.game.getPlayerByToken(token) : null;
  if (!room || !player) {
    res.status(401).json({ ok: false, error: "Board a ship first." });
    return;
  }
  if (!rateLimit(`act:${player.id}`, 12, 1000)) {
    res.status(429).json({ ok: false, error: "Easy, sailor." });
    return;
  }
  const result = room.game.act(player.id, String(req.body?.action || ""));
  if (result.ok) {
    touch(room);
    await saveRoom(room);
    broadcast(room);
  }
  // A tap that lands inside the per-player cooldown is a normal game outcome,
  // not an HTTP error: answer 200 with ok:false so rapid tapping doesn't spam
  // the browser console with "Failed to load resource: 400" on polling mode.
  const cooldown = !result.ok && result.error === "cooldown";
  res.status(result.ok || cooldown ? 200 : 400).json({ ...result, state: publicState(room) });
});

app.post("/api/admin", async (req, res) => {
  if (!rateLimit(`admin:${clientIp(req)}`, 8, 1000)) {
    res.status(429).json({ ok: false, error: "Slow down." });
    return;
  }
  const room = await requireHost(req.body?.roomId, req.body?.hostToken);
  if (!room) {
    res.status(401).json({ ok: false, error: "Host session required." });
    return;
  }
  const result = handleAdmin(room, String(req.body?.action || ""));
  if (result.ok || result.player) {
    room.lastTickAt = Date.now();
    await saveRoom(room);
    broadcast(room);
  }
  res.status(result.ok ? 200 : 400).json({
    ok: Boolean(result.ok),
    error: result.error || null,
    state: publicState(room),
  });
});

if (wss) {
  wss.on("connection", (ws) => {
    const ip = socketIp(ws);
    if (
      clients.size >= MAX_SOCKETS ||
      linksFor(ip) >= MAX_LINKS_PER_ADDRESS ||
      !rateLimit(`ws:${ip}`, 80, 60_000)
    ) {
      ws.close(1013, "Too many connections");
      return;
    }
    const client = {
      ws,
      ip,
      role: "spectator",
      roomId: null,
      playerId: null,
      host: false,
      alive: true,
      connId: crypto.randomBytes(12).toString("hex"),
    };
    clients.add(client);

    ws.on("pong", () => {
      client.alive = true;
    });

    ws.on("message", (raw) => {
      if (String(raw).length > 4096) {
        send(ws, { type: "error", error: "Message too large." });
        return;
      }
      if (!rateLimit(`msg:${client.connId}`, 25, 1000)) return;
      if (!rateLimit(`msg-ip:${client.ip}`, 240, 1000)) return;
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        send(ws, { type: "error", error: "Bad message." });
        return;
      }
      if (!msg || typeof msg.type !== "string") return;

      if (msg.type === "hello") {
        const room = getRoomSync(msg.roomId);
        if (!room) {
          send(ws, { type: "error", error: "Room not found." });
          return;
        }
        client.roomId = room.id;
        client.host = hostTokenMatches(room, msg.hostToken);
        client.role = client.host ? "admin" : "player";
        touch(room);
        if (msg.token) {
          const player = room.game.getPlayerByToken(String(msg.token));
          if (player) {
            attachPlayer(client, room, player);
            send(ws, { type: "you", player: room.game.privatePlayer(player) });
            broadcast(room);
            return;
          }
        }
        send(ws, { type: "state", state: publicState(room) });
        return;
      }

      const room = client.roomId ? rooms.get(client.roomId) : null;
      if (!room) {
        send(ws, { type: "error", error: "Join a room first." });
        return;
      }

      if (msg.type === "ping") {
        send(ws, { type: "pong", at: Date.now() });
        return;
      }

      if (msg.type === "join") {
        if (!rateLimit(`join-ws:${client.ip}`, 80, 60_000)) {
          send(ws, { type: "error", error: "Too many boarding attempts." });
          return;
        }
        const result = handleJoin(client, room, msg.name, msg.token);
        if (!result.ok) {
          send(ws, { type: "error", error: result.error });
          return;
        }
        send(ws, { type: "you", player: room.game.privatePlayer(result.player) });
        broadcast(room);
        return;
      }

      if (msg.type === "action") {
        if (!client.playerId) {
          send(ws, { type: "error", error: "Board a ship first." });
          return;
        }
        if (!rateLimit(`act:${client.playerId}`, 12, 1000)) return;
        const result = room.game.act(client.playerId, String(msg.action || ""));
        if (!result.ok && result.error !== "cooldown") {
          send(ws, { type: "error", error: result.error });
          send(ws, { type: "state", state: publicState(room) });
        }
        if (result.ok) {
          touch(room);
          broadcast(room);
        }
        return;
      }

      if (msg.type === "admin") {
        if (!rateLimit(`admin-ws:${client.ip}`, 10, 1000)) return;
        if (!client.host || !hostTokenMatches(room, msg.hostToken)) {
          send(ws, { type: "error", error: "Host session required." });
          return;
        }
        const result = handleAdmin(room, String(msg.action || ""));
        if (!result.ok) send(ws, { type: "error", error: result.error || "Could not do that." });
        touch(room);
        broadcast(room);
      }
    });

    ws.on("close", () => {
      clients.delete(client);
      if (client.playerId && client.roomId) {
        const room = rooms.get(client.roomId);
        const stillHere = [...clients].some((item) => item.roomId === client.roomId && item.playerId === client.playerId)
          || [...sseClients].some((item) => item.roomId === client.roomId && item.playerId === client.playerId);
        if (room && !stillHere) room.game.setConnected(client.playerId, false);
        if (room) broadcast(room);
      }
    });
  });
}

if (require.main === module) {
  setInterval(() => {
    for (const room of rooms.values()) {
      const before = room.game.snapshot();
      syncRoom(room);
      const after = room.game.snapshot();
      if (before.phase === "racing" || after.phase !== before.phase) broadcast(room);
    }
  }, 100);

  setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      if (client.ws.readyState === 1) client.ws.ping();
    }
    pruneRateLimits();
    pruneRooms();
  }, 20000);

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`QBR · Quarterly Boat Race listening on ${PORT}`);
  });
}

app.app = app;
app.server = server;
module.exports = app;
