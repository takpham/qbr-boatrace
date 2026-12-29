"use strict";

const { spawn } = require("node:child_process");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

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

test("Vercel polling mode registers AI Turbo, syncs state on 400, and ticks test crew", async () => {
  const port = 3800 + Math.floor(Math.random() * 150);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      VERCEL: "1",
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForHealth(port, child);
    const base = `http://127.0.0.1:${port}`;

    const cfg = await fetch(`${base}/api/config`).then((r) => r.json());
    assert.equal(cfg.realtime, "poll");

    const room = await fetch(`${base}/api/rooms`, { method: "POST" }).then((r) => r.json());
    assert.equal(room.ok, true);

    const joined = await fetch(`${base}/api/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Mina", roomId: room.roomId }),
    }).then((r) => r.json());
    assert.equal(joined.ok, true);

    // Add 4 test crew so Ship 1 fills and Ship 2 has a test crew member
    for (let i = 0; i < 4; i++) {
      const added = await fetch(`${base}/api/admin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "testCrew", roomId: room.roomId, hostToken: room.hostToken }),
      }).then((r) => r.json());
      assert.equal(added.ok, true);
    }

    const started = await fetch(`${base}/api/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start", roomId: room.roomId, hostToken: room.hostToken }),
    }).then((r) => r.json());
    assert.equal(started.ok, true);

    // Activate AI Turbo via HTTP POST /api/action
    const turboRes = await fetch(`${base}/api/action`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ roomId: room.roomId, token: joined.player.token, action: "turbo" }),
    });
    assert.equal(turboRes.status, 200);
    const turboData = await turboRes.json();
    assert.equal(turboData.ok, true);
    assert.equal(turboData.state.ships[0].turbo, true);
    assert.equal(turboData.state.ships[0].turboUsesLeft, 1);
    assert.ok(turboData.state.ships[0].turboMsLeft > 0);

    // Duplicate turbo tap returns 400 with authoritative state attached
    const dupRes = await fetch(`${base}/api/action`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ roomId: room.roomId, token: joined.player.token, action: "turbo" }),
    });
    assert.equal(dupRes.status, 400);
    const dupData = await dupRes.json();
    assert.equal(dupData.ok, false);
    assert.equal(dupData.state.ships[0].turbo, true);
    assert.equal(dupData.state.ships[0].turboUsesLeft, 1);

    // Poll /api/state over ~1.6s and confirm autonomous test crew on Ship 2 moves forward
    let ship2Distance = 0;
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 220));
      const polled = await fetch(`${base}/api/state?room=${room.roomId}`).then((r) => r.json());
      ship2Distance = polled.ships[1].distance;
      if (ship2Distance > 0) break;
    }
    assert.ok(ship2Distance > 0, "Ship 2 test crew should move autonomously during polling");
  } finally {
    child.kill("SIGTERM");
  }
});
