"use strict";

const { spawn } = require("node:child_process");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const WebSocket = require("ws");

function waitForHealth(port, child) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (child.exitCode !== null) {
        reject(new Error("server exited before it became healthy"));
        return;
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) {
          resolve();
          return;
        }
      } catch {
        // still starting
      }
      if (Date.now() - started > 5000) {
        reject(new Error("server did not start"));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

async function withServer(fn) {
  const port = 3400 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await waitForHealth(port, child);
    await fn(port);
  } finally {
    child.kill("SIGTERM");
  }
}

async function createRoom(port) {
  const created = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: "POST" }).then((res) => res.json());
  assert.equal(created.ok, true);
  assert.match(created.roomId, /^[a-f0-9]{32}$/);
  assert.match(created.hostToken, /^[a-f0-9]{64}$/);
  return created;
}

test("TV host session controls one room, and players cannot run host actions", async () => {
  await withServer(async (port) => {
    const adminHtml = await fetch(`http://127.0.0.1:${port}/`).then((res) => res.text());
    assert.match(adminHtml, /id="start-btn"/);
    assert.match(adminHtml, /id="again-btn"/);
    assert.match(adminHtml, /id="clear-btn"/);
    assert.match(adminHtml, /id="test-btn"/);
    assert.match(adminHtml, /id="new-room-btn"/);
    assert.doesNotMatch(adminHtml, /host-code|Host code|SS_PRODUCTION_HOST_KEY/);

    const playHtml = await fetch(`http://127.0.0.1:${port}/play`).then((res) => res.text());
    assert.match(playHtml, /Board Ship/);
    assert.match(playHtml, /GOLIVE FEATURE/);
    assert.doesNotMatch(playHtml, /start-btn|again-btn|clear-btn|test-btn|new-room-btn|host-code|Host code/);
    assert.doesNotMatch(playHtml, /href=["']\/["']/);

    const room = await createRoom(port);
    const other = await createRoom(port);

    const denied = await fetch(`http://127.0.0.1:${port}/api/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "testCrew", roomId: room.roomId }),
    });
    assert.equal(denied.status, 401);

    const wrong = await fetch(`http://127.0.0.1:${port}/api/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "testCrew", roomId: room.roomId, hostToken: other.hostToken }),
    });
    assert.equal(wrong.status, 401);

    const joined = await fetch(`http://127.0.0.1:${port}/api/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Lan", roomId: room.roomId }),
    }).then((res) => res.json());
    assert.equal(joined.ok, true);
    assert.equal(joined.player.name, "Lan");

    const crewed = await fetch(`http://127.0.0.1:${port}/api/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "testCrew", roomId: room.roomId, hostToken: room.hostToken }),
    }).then((res) => res.json());
    assert.equal(crewed.ok, true);
    assert.equal(crewed.state.playerCount, 2);

    const otherState = await fetch(`http://127.0.0.1:${port}/api/state?room=${other.roomId}`).then((res) => res.json());
    assert.equal(otherState.playerCount, 0);

    const started = await fetch(`http://127.0.0.1:${port}/api/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start", roomId: room.roomId, hostToken: room.hostToken }),
    }).then((res) => res.json());
    assert.equal(started.ok, true);
    assert.equal(started.state.phase, "racing");

    const qr = await fetch(`http://127.0.0.1:${port}/api/qr.svg?data=${encodeURIComponent(`http://127.0.0.1:${port}/play?room=${room.roomId}`)}`);
    assert.equal(qr.status, 200);
    const leaked = await fetch(`http://127.0.0.1:${port}/api/qr.svg?data=${encodeURIComponent(`http://127.0.0.1:${port}/play?room=${room.roomId}&hostToken=${room.hostToken}`)}`);
    assert.equal(leaked.status, 400);

    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("socket admin check timed out"));
      }, 3000);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "hello", role: "admin", roomId: room.roomId }));
        ws.send(JSON.stringify({ type: "admin", action: "clear", roomId: room.roomId }));
      });
      ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "error" && /host session/i.test(msg.error || "")) {
          ws.send(JSON.stringify({
            type: "hello",
            role: "admin",
            roomId: room.roomId,
            hostToken: room.hostToken,
          }));
          ws.send(JSON.stringify({
            type: "admin",
            action: "clear",
            roomId: room.roomId,
            hostToken: room.hostToken,
          }));
        }
        if (msg.type === "state" && msg.state.playerCount === 0 && msg.state.phase === "lobby") {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      });
      ws.on("error", reject);
    });
  });
});
