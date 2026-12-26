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

function openSocket(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

test("one visitor flooding messages does not stall another player's move", async () => {
  const port = 3600 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(port), NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let flood;
  let playerWs;
  try {
    await waitForHealth(port, child);

    const room = await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: "POST" }).then((res) => res.json());
    assert.equal(room.ok, true);

    const joined = await fetch(`http://127.0.0.1:${port}/api/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Mina", roomId: room.roomId }),
    }).then((res) => res.json());
    assert.equal(joined.ok, true);

    const started = await fetch(`http://127.0.0.1:${port}/api/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start", roomId: room.roomId, hostToken: room.hostToken }),
    }).then((res) => res.json());
    assert.equal(started.ok, true);

    flood = await openSocket(port);
    playerWs = await openSocket(port);
    playerWs.send(JSON.stringify({ type: "hello", role: "player", roomId: room.roomId, token: joined.player.token }));

    for (let i = 0; i < 400; i += 1) {
      flood.send(JSON.stringify({ type: "ping", n: i }));
    }

    const moved = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("player move was stalled")), 2500);
      playerWs.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
        const ship = msg.state?.ships?.[0];
        if (msg.type === "state" && ship && ship.distance > 0) {
          clearTimeout(timer);
          resolve(ship.distance);
        }
      });
      playerWs.send(JSON.stringify({ type: "action", action: "ship" }));
    });

    assert.ok(moved > 0);
  } finally {
    flood?.close();
    playerWs?.close();
    child.kill("SIGTERM");
  }
});
