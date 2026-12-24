"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createGame, RULES } = require("../game");

function seeded(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

// Runs one crew of 4 for durationMs. Ship Features taps come every shipEveryMs
// (round-robin across the crew). Nobody patches, so water/leaks show the raw
// effect of shipping speed.
function simulate({ shipEveryMs, durationMs = 12_000, seed = 7 }) {
  let t = 1_000_000;
  let n = 0;
  const game = createGame({ now: () => t, random: seeded(seed), idFactory: () => `id-${++n}` });
  const crew = [];
  for (let i = 0; i < 4; i++) crew.push(game.join({ name: `P${i + 1}` }).player.id);
  game.start();
  let nextShip = 0;
  let k = 0;
  let maxHeat = 0;
  for (let elapsed = 0; elapsed < durationMs; elapsed += 100) {
    while (nextShip <= elapsed) {
      game.act(crew[k % crew.length], "ship");
      k += 1;
      nextShip += shipEveryMs;
    }
    t += 100;
    game.tick(100);
    const ship = game.snapshot().ships[0];
    if (ship.sunk) break;
    maxHeat = Math.max(maxHeat, ship.shipHeat || 0);
  }
  const ship = game.snapshot().ships[0];
  const raw = game.exportState().ships[0];
  return { water: ship.water, leaks: raw.stats.leaks, sunk: ship.sunk, maxHeat, features: raw.stats.features };
}

describe("faster Ship Features tapping means faster leaks", () => {
  it("rapid tapping springs more leaks and floods faster than slow tapping", () => {
    let slowWater = 0, fastWater = 0, slowLeaks = 0, fastLeaks = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const slow = simulate({ shipEveryMs: 1800, durationMs: 6_000, seed }); // gentle pace
      const fast = simulate({ shipEveryMs: 300, durationMs: 6_000, seed }); // frantic tapping
      slowWater += slow.water; fastWater += fast.water;
      slowLeaks += slow.leaks; fastLeaks += fast.leaks;
      assert.ok(fast.maxHeat > slow.maxHeat, "rapid crew builds more shipping heat");
    }
    assert.ok(fastLeaks > slowLeaks * 1.5, `rapid leaks ${fastLeaks} vs slow ${slowLeaks}`);
    assert.ok(fastWater > slowWater * 1.5, `rapid water ${fastWater} vs slow ${slowWater}`);
  });

  it("water from the same leak rises faster while the crew is hot", () => {
    function rise(taps) {
      let t = 1_000_000;
      let n = 0;
      // random 0.99: no leak springs from taps or heat, so we plant one leak by hand.
      const game = createGame({ now: () => t, random: () => 0.99, idFactory: () => `id-${++n}` });
      const crew = [];
      for (let i = 0; i < 4; i++) crew.push(game.join({ name: `P${i + 1}` }).player.id);
      game.start();
      for (let i = 0; i < taps; i++) {
        game.act(crew[i % 4], "ship");
        if (i % 4 === 3) t += 550; // respect each player's 520ms cooldown
      }
      game.exportState().ships[0].leaks.push({ id: "planted", x: 40, y: 50 });
      t += 1000;
      game.tick(1000);
      return game.snapshot().ships[0].water;
    }
    const cool = rise(2);
    const hot = rise(16);
    assert.ok(cool > 0);
    assert.ok(hot > cool * 1.5, `hot rise ${hot} vs cool rise ${cool}`);
  });

  it("steady, gentle tapping within heatFreeTaps keeps base leak odds", () => {
    let t = 1_000_000;
    const game = createGame({ now: () => t, random: () => RULES.leakChance + 0.001 });
    const p = game.join({ name: "Calm" }).player.id;
    game.start();
    for (let i = 0; i < RULES.heatFreeTaps; i++) {
      assert.equal(game.act(p, "ship").leaked, false);
      t += 1500;
      game.tick(1500);
    }
    assert.equal(game.snapshot().ships[0].leakCount, 0);
  });

  it("rapid unpatched tapping pushes water well past 40% in a few seconds", () => {
    let waterSum = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const res = simulate({ shipEveryMs: 350, durationMs: 8_000, seed });
      waterSum += res.water;
    }
    const avgWater = waterSum / 5;
    assert.ok(avgWater >= 45, `expected rapid unpatched water >= 45%, got ${avgWater.toFixed(1)}%`);
  });

  it("exportState/importState keeps shipping heat across serverless requests", () => {
    let t = 1_000_000;
    let n = 0;
    const game = createGame({ now: () => t, random: () => 0.99, idFactory: () => `id-${++n}` });
    const crew = [];
    for (let i = 0; i < 4; i++) crew.push(game.join({ name: `P${i + 1}` }).player.id);
    game.start();
    for (let i = 0; i < 10; i++) {
      assert.equal(game.act(crew[i % 4], "ship").ok, true);
      if (i % 4 === 3) t += 550;
    }
    const heatBefore = game.snapshot().ships[0].shipHeat;
    assert.equal(heatBefore, 10);

    const stored = JSON.parse(JSON.stringify(game.exportState()));
    assert.equal(stored.ships[0].shipTaps.length, 10);
    const restored = createGame({ now: () => t, random: () => 0.99 });
    restored.importState(stored);
    assert.equal(restored.snapshot().ships[0].shipHeat, 10);

    // Old saved rooms without the new field still load and play.
    for (const ship of stored.ships) delete ship.shipTaps;
    const legacy = createGame({ now: () => t, random: () => 0.99 });
    legacy.importState(stored);
    assert.equal(legacy.snapshot().ships[0].shipHeat, 0);
    t += 600; assert.equal(legacy.act(crew[0], "ship").ok, true);
  });
});
