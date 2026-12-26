"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createGame, SHIP_NAMES } = require("../game");

function harness(overrides = {}) {
  let t = 1_000_000;
  let n = 0;
  const game = createGame({
    now: () => t,
    random: overrides.random || (() => 0.99),
    roundMs: overrides.roundMs || 90_000,
    idFactory: () => `id-${++n}`,
  });
  return {
    game,
    advance(ms) {
      t += ms;
    },
    now: () => t,
  };
}

describe("boarding", () => {
  it("fills ship 1 to 4 and spawns ship 2 for player 5", () => {
    const { game } = harness();
    const joined = [];
    for (let i = 0; i < 5; i++) joined.push(game.join({ name: `P${i + 1}` }));
    const state = game.snapshot();
    assert.equal(state.ships.length, 2);
    assert.equal(state.ships[0].crew.length, 4);
    assert.equal(state.ships[1].crew.length, 1);
    assert.ok(SHIP_NAMES.includes(state.ships[0].name));
    assert.ok(SHIP_NAMES.includes(state.ships[1].name));
    assert.notEqual(state.ships[0].name, state.ships[1].name);
    assert.equal(joined[4].player.shipId, state.ships[1].id);
    assert.equal(joined[0].player.character.title, "Captain Prod");
  });

  it("reconnects the same token to the same ship and character", () => {
    const { game } = harness();
    const first = game.join({ name: "Mina" });
    game.setConnected(first.player.id, false);
    const again = game.join({ token: first.player.token });
    assert.equal(again.reconnected, true);
    assert.equal(again.player.id, first.player.id);
    assert.equal(again.player.shipId, first.player.shipId);
    assert.equal(again.player.character.title, first.player.character.title);
    assert.equal(game.snapshot().playerCount, 1);
  });

  it("starts with any joined crew, including a solo tester", () => {
    const { game } = harness();
    assert.equal(game.start().ok, false);
    game.addTestCrew();
    assert.equal(game.start().ok, true);
    assert.equal(game.snapshot().phase, "racing");
  });
});

describe("race actions", () => {
  it("shipping moves the ship and can spring a leak", () => {
    const { game, advance } = harness({ random: () => 0.01 });
    const joined = game.join({ name: "Ada" });
    game.start();
    const result = game.act(joined.player.id, "ship");
    assert.equal(result.ok, true);
    assert.equal(result.leaked, true);
    const ship = game.snapshot().ships[0];
    assert.ok(ship.distance > 0);
    assert.equal(ship.leakCount, 1);
    advance(1000);
    game.tick(1000);
    assert.ok(game.snapshot().ships[0].water > 0);
  });

  it("patching plugs a leak and bails water", () => {
    const { game, advance } = harness({ random: () => 0.01 });
    const joined = game.join({ name: "Ada" });
    game.start();
    game.act(joined.player.id, "ship");
    advance(800);
    game.tick(800);
    const wet = game.snapshot().ships[0].water;
    advance(500);
    const patched = game.act(joined.player.id, "patch");
    assert.equal(patched.ok, true);
    const ship = game.snapshot().ships[0];
    assert.equal(ship.leakCount, 0);
    assert.ok(ship.water < wet);
    assert.equal(ship.stats.patches, 1);
  });

  it("AI Turbo is crew-shared, doubles distance, and is limited to 2 uses", () => {
    const { game, advance } = harness({ random: () => 0.99 });
    const a = game.join({ name: "A" });
    const b = game.join({ name: "B" });
    game.start();
    assert.equal(game.act(a.player.id, "turbo").ok, true);
    assert.equal(game.snapshot().ships[0].turbo, true);
    assert.equal(game.act(b.player.id, "turbo").ok, false);
    game.act(a.player.id, "ship");
    const boosted = game.snapshot().ships[0].distance;
    advance(11_000);
    game.tick(100);
    assert.equal(game.snapshot().ships[0].turbo, false);
    advance(600);
    game.act(b.player.id, "ship");
    const normalGain = game.snapshot().ships[0].distance - boosted;
    assert.ok(boosted > normalGain * 1.5);
    assert.equal(game.act(a.player.id, "turbo").ok, true);
    advance(11_000);
    assert.equal(game.act(b.player.id, "turbo").ok, false);
  });

  it("sinks a ship at 100% water and can crown a finisher", () => {
    const { game, advance } = harness({ random: () => 0.0, roundMs: 90_000 });
    const joined = game.join({ name: "Ada" });
    game.start();
    for (let i = 0; i < 8; i++) {
      game.act(joined.player.id, "ship");
      advance(530);
    }
    for (let i = 0; i < 120; i++) {
      game.tick(500);
      advance(500);
    }
    const sunk = game.snapshot().ships[0];
    assert.equal(sunk.sunk, true);
    assert.equal(sunk.water, 100);

    const race = harness({ random: () => 0.99 });
    const pilot = race.game.join({ name: "Bea" });
    race.game.start();
    for (let i = 0; i < 200; i++) {
      race.game.act(pilot.player.id, "ship");
      race.advance(530);
      if (race.game.snapshot().phase === "finished") break;
    }
    const done = race.game.snapshot();
    assert.equal(done.phase, "finished");
    assert.equal(done.ships[0].status, "Winner");
    assert.ok(done.ships[0].distance >= 100);
    assert.match(done.takeaway, /Golive|quality|Turbo|patch|won|afloat/i);
  });

  it("ends on the timer with the furthest afloat ship", () => {
    const { game, advance } = harness({ random: () => 0.99, roundMs: 5_000 });
    const a = game.join({ name: "A" });
    game.join({ name: "B" });
    game.join({ name: "C" });
    game.join({ name: "D" });
    const e = game.join({ name: "E" });
    game.start();
    game.act(a.player.id, "ship");
    advance(530);
    game.act(e.player.id, "ship");
    advance(530);
    game.act(e.player.id, "ship");
    advance(5_000);
    game.tick(5_000);
    const state = game.snapshot();
    assert.equal(state.phase, "finished");
    assert.equal(state.winnerId, state.ships[1].id);
    assert.equal(state.ships[1].status, "Winner");
  });

  it("play again keeps crews and clear room empties the harbor", () => {
    const { game } = harness();
    game.join({ name: "A" });
    game.start();
    game.playAgain();
    let state = game.snapshot();
    assert.equal(state.phase, "lobby");
    assert.equal(state.playerCount, 1);
    assert.equal(state.ships[0].distance, 0);
    game.clearRoom();
    state = game.snapshot();
    assert.equal(state.playerCount, 0);
    assert.equal(state.ships.length, 0);
  });

  it("tracks both AI Turbo charges, exposes remaining duration, and resets on play again", () => {
    const { game, advance } = harness({ random: () => 0.99 });
    const a = game.join({ name: "A" });
    const b = game.join({ name: "B" });
    game.start();

    let state = game.snapshot();
    assert.equal(state.turboUses, 2);
    assert.equal(state.turboMs, 10_000);
    assert.equal(state.ships[0].turboUsesLeft, 2);
    assert.equal(state.ships[0].turbo, false);
    assert.equal(state.ships[0].turboMsLeft, 0);

    // Charge 1
    assert.equal(game.act(a.player.id, "turbo").ok, true);
    state = game.snapshot();
    assert.equal(state.ships[0].turbo, true);
    assert.equal(state.ships[0].turboUsesLeft, 1);
    assert.equal(state.ships[0].turboMsLeft, 10_000);
    assert.equal(state.ships[0].stats.turbos, 1);

    // Cannot overlap during active window
    advance(4_000);
    game.tick(4_000);
    assert.equal(game.snapshot().ships[0].turboMsLeft, 6_000);
    const overlap = game.act(b.player.id, "turbo");
    assert.equal(overlap.ok, false);
    assert.match(overlap.error, /already running/i);

    // Charge 2 registers reliably once window expires
    advance(6_000);
    game.tick(6_000);
    assert.equal(game.snapshot().ships[0].turbo, false);
    assert.equal(game.snapshot().ships[0].turboMsLeft, 0);
    assert.equal(game.act(b.player.id, "turbo").ok, true);
    state = game.snapshot();
    assert.equal(state.ships[0].turbo, true);
    assert.equal(state.ships[0].turboUsesLeft, 0);
    assert.equal(state.ships[0].stats.turbos, 2);

    // 3rd attempt rejected
    advance(10_500);
    game.tick(500);
    const exhausted = game.act(a.player.id, "turbo");
    assert.equal(exhausted.ok, false);
    assert.match(exhausted.error, /no ai turbo charges/i);

    // Play again restores both charges
    game.playAgain();
    game.start();
    assert.equal(game.snapshot().ships[0].turboUsesLeft, 2);
    assert.equal(game.snapshot().ships[0].turbo, false);
  });
});

describe("autonomous test crew", () => {
  it("stays idle in lobby and autonomously ships features across multiple ships while racing", () => {
    const { game, advance } = harness({ random: () => 0.99 });
    for (let i = 0; i < 6; i++) game.addTestCrew();

    // Ticking in lobby does nothing
    advance(5_000);
    game.tick(5_000);
    assert.equal(game.snapshot().ships.length, 2);
    assert.equal(game.snapshot().ships[0].distance, 0);
    assert.equal(game.snapshot().ships[1].distance, 0);

    game.start();
    for (let i = 0; i < 40; i++) {
      advance(250);
      game.tick(250);
    }

    const state = game.snapshot();
    assert.ok(state.ships[0].distance > 0, "ship 1 test crew should move forward");
    assert.ok(state.ships[1].distance > 0, "ship 2 test crew should move forward");
    assert.ok(state.ships[0].stats.features > 0);
    assert.ok(state.ships[1].stats.features > 0);
  });

  it("patches leaks when water rises and occasionally triggers AI Turbo", () => {
    const { game, advance } = harness({ random: () => 0.01 });
    for (let i = 0; i < 4; i++) game.addTestCrew();
    game.start();

    for (let i = 0; i < 160; i++) {
      advance(250);
      game.tick(250);
      if (game.snapshot().phase === "finished") break;
    }

    const ship = game.snapshot().ships[0];
    assert.ok(ship.stats.features > 0, "test crew should ship features");
    assert.ok(ship.stats.patches > 0, "test crew should patch leaks when water rises");
    assert.ok(ship.stats.turbos > 0, "test crew should occasionally trigger AI Turbo");
    assert.ok(ship.stats.turbos <= 2, "test crew should respect 2 turbo charges max");
  });

  it("does not autonomously act for non-test human players", () => {
    const { game, advance } = harness({ random: () => 0.01 });
    game.join({ name: "Human Captain" });
    game.start();

    for (let i = 0; i < 40; i++) {
      advance(250);
      game.tick(250);
    }

    const ship = game.snapshot().ships[0];
    assert.equal(ship.distance, 0);
    assert.equal(ship.stats.features, 0);
    assert.equal(ship.stats.patches, 0);
    assert.equal(ship.stats.turbos, 0);
  });

  it("continues autonomous test-crew ticking across exportState/importState round-trips", () => {
    let t = 2_000_000;
    const make = () => createGame({ now: () => t, random: () => 0.02, roundMs: 90_000 });
    let game = make();
    game.addTestCrew();
    game.addTestCrew();
    game.start();

    for (let i = 0; i < 30; i++) {
      const saved = JSON.parse(JSON.stringify(game.exportState()));
      game = make();
      game.importState(saved);
      t += 250;
      game.tick(250);
    }

    const ship = game.snapshot().ships[0];
    assert.ok(ship.distance > 0);
    assert.ok(ship.stats.features > 0);
  });
});
