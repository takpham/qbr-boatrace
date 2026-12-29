"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createGame, SHIP_NAMES } = require("../game");

function seeded(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

function fillShips(game, shipCount) {
  const players = shipCount * 4;
  for (let i = 0; i < players; i++) game.join({ name: `P${i + 1}` });
  return game.snapshot().ships;
}

describe("random English boat names", () => {
  it("assigns unique names from the English pool", () => {
    const game = createGame({ nameRandom: seeded(11) });
    const ships = fillShips(game, 4);
    const names = ships.map((ship) => ship.name);
    assert.equal(new Set(names).size, names.length);
    for (const name of names) {
      assert.ok(SHIP_NAMES.includes(name), `${name} should come from the English pool`);
    }
  });

  it("shuffles names so two rooms are not locked to the same order", () => {
    const a = createGame({ nameRandom: seeded(1) });
    const b = createGame({ nameRandom: seeded(99) });
    const namesA = fillShips(a, 6).map((ship) => ship.name);
    const namesB = fillShips(b, 6).map((ship) => ship.name);
    assert.notDeepEqual(namesA, namesB);
  });

  it("replays the same assignment when the name RNG is seeded the same way", () => {
    const a = createGame({ nameRandom: seeded(42) });
    const b = createGame({ nameRandom: seeded(42) });
    assert.deepEqual(
      fillShips(a, 5).map((ship) => ship.name),
      fillShips(b, 5).map((ship) => ship.name),
    );
  });

  it("falls back to numbered names when a room needs more boats than the pool", () => {
    const pool = ["Red Cutter", "Blue Cutter"];
    const game = createGame({ shipNames: pool, nameRandom: seeded(3) });
    const ships = fillShips(game, 5);
    const names = ships.map((ship) => ship.name);
    assert.equal(ships.length, 5);
    assert.equal(new Set(names).size, 5);
    assert.ok(names.includes("Red Cutter"));
    assert.ok(names.includes("Blue Cutter"));
    assert.ok(names.some((name) => / Cutter 2$/.test(name)));
    assert.ok(names.some((name) => / Cutter 3$/.test(name)));
  });

  it("keeps assigned names across export/import and does not reuse them for a new ship", () => {
    const game = createGame({ nameRandom: seeded(7) });
    fillShips(game, 2);
    const before = game.snapshot().ships.map((ship) => ship.name);
    const saved = JSON.parse(JSON.stringify(game.exportState()));
    const restored = createGame({ nameRandom: seeded(8) });
    restored.importState(saved);
    assert.deepEqual(restored.snapshot().ships.map((ship) => ship.name), before);
    for (let i = 0; i < 4; i++) restored.join({ name: `N${i + 1}` });
    const after = restored.snapshot().ships.map((ship) => ship.name);
    assert.equal(after.length, 3);
    assert.equal(new Set(after).size, 3);
    assert.deepEqual(after.slice(0, 2), before);
  });

  it("reshuffles the pool when the room is cleared", () => {
    const game = createGame({ nameRandom: seeded(5) });
    const first = fillShips(game, 3).map((ship) => ship.name);
    game.clearRoom();
    const second = fillShips(game, 3).map((ship) => ship.name);
    assert.equal(new Set(second).size, second.length);
    assert.notDeepEqual(first, second);
  });
});
