"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createGame } = require("../game");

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
  };
}

// 5 players => ship 1 (4 crew) and ship 2 (1 crew). 9 players => 3 ships.
function fleet(count, overrides = {}) {
  const h = harness({ roundMs: 300_000, ...overrides });
  const joined = [];
  for (let i = 0; i < count; i++) joined.push(h.game.join({ name: `P${i + 1}` }));
  h.game.start();
  return { ...h, joined };
}

function sailToFinish(h, playerId, maxTaps = 400) {
  for (let i = 0; i < maxTaps; i++) {
    const before = h.game.snapshot();
    const ship = before.ships.find((s) => s.id === h.game.getPlayer(playerId).shipId);
    if (ship.finished || before.phase !== "racing") return;
    h.game.act(playerId, "ship");
    h.advance(530);
    h.game.tick(530);
  }
}

describe("keep racing until the timer runs out", () => {
  it("first boat to finish keeps the race going and becomes the winner", () => {
    const h = fleet(5);
    const [ship1, ship2] = h.game.snapshot().ships;
    sailToFinish(h, h.joined[0].player.id);
    const state = h.game.snapshot();
    assert.equal(state.phase, "racing");
    assert.equal(state.winnerId, ship1.id);
    assert.equal(state.ships[0].finished, true);
    assert.equal(state.ships[0].finishPlace, 1);
    assert.equal(state.ships[0].leakCount, 0);
    assert.equal(state.ships[0].turbo, false);
    assert.equal(state.ships[1].finished, false);
    assert.equal(state.ships[1].finishPlace, null);
    assert.ok(state.timeLeft > 0);
    assert.ok(state.alerts.some((a) => a.text === `${ship1.name} crossed the 2027 Finish Line first!`));
    assert.equal(ship2.finished, false);

    // The other boat can still sail while the clock runs.
    const before = h.game.snapshot().ships[1].distance;
    assert.equal(h.game.act(h.joined[4].player.id, "ship").ok, true);
    assert.ok(h.game.snapshot().ships[1].distance > before);
  });

  it("second boat finishing ranks #2 behind #1 and ends the race when nobody is left", () => {
    const h = fleet(5);
    const [ship1, ship2] = h.game.snapshot().ships;
    sailToFinish(h, h.joined[0].player.id);
    h.advance(2_000);
    h.game.tick(2_000);
    sailToFinish(h, h.joined[4].player.id);
    const state = h.game.snapshot();
    assert.equal(state.phase, "finished");
    assert.equal(state.endReason, "finish");
    assert.equal(state.winnerId, ship1.id);
    assert.deepEqual(state.ranking, [ship1.id, ship2.id]);
    assert.equal(state.ships[0].finishPlace, 1);
    assert.equal(state.ships[1].finishPlace, 2);
    assert.equal(state.ships[0].status, "Winner");
    assert.equal(state.ships[1].status, "Finished");
    assert.ok(state.alerts.some((a) => a.text === `${ship2.name} finished in #2!`));
  });

  it("keeps racing while a third boat is still afloat, and ranks finishers by finish time", () => {
    const h = fleet(9);
    const [ship1, ship2, ship3] = h.game.snapshot().ships;
    assert.equal(h.game.snapshot().ships.length, 3);
    sailToFinish(h, h.joined[0].player.id);
    // Ship 3 moves a little so it ranks ahead of ship 2 later if ship 2 never finishes.
    h.game.act(h.joined[8].player.id, "ship");
    h.advance(1_000);
    h.game.tick(1_000);
    sailToFinish(h, h.joined[4].player.id);
    let state = h.game.snapshot();
    assert.equal(state.phase, "racing", "ship 3 is still racing");
    assert.equal(state.ships[1].finishPlace, 2);

    h.advance(300_000);
    h.game.tick(300_000);
    state = h.game.snapshot();
    assert.equal(state.phase, "finished");
    assert.equal(state.endReason, "timer");
    assert.equal(state.winnerId, ship1.id);
    assert.deepEqual(state.ranking, [ship1.id, ship2.id, ship3.id]);
  });

  it("timer expiry with one finisher and one still racing keeps the first finisher as winner", () => {
    const h = fleet(5, { roundMs: 120_000 });
    const [ship1, ship2] = h.game.snapshot().ships;
    sailToFinish(h, h.joined[0].player.id);
    assert.equal(h.game.snapshot().phase, "racing");
    for (let i = 0; i < 5; i++) {
      h.game.act(h.joined[4].player.id, "ship");
      h.advance(530);
    }
    h.advance(120_000);
    h.game.tick(120_000);
    const state = h.game.snapshot();
    assert.equal(state.phase, "finished");
    assert.equal(state.endReason, "timer");
    assert.equal(state.winnerId, ship1.id);
    assert.deepEqual(state.ranking, [ship1.id, ship2.id]);
    assert.equal(state.ships[0].status, "Winner");
    assert.equal(state.ships[1].finished, false);
    assert.ok(state.ships[1].distance > 0);
  });

  it("finished boats cannot take actions or sink", () => {
    const h = fleet(5);
    sailToFinish(h, h.joined[0].player.id);
    assert.equal(h.game.snapshot().ships[0].finished, true);
    for (const action of ["ship", "patch", "turbo"]) {
      const res = h.game.act(h.joined[1].player.id, action);
      assert.equal(res.ok, false);
      assert.match(res.error, /already finished/i);
    }
    const features = h.game.snapshot().ships[0].stats.features;
    h.advance(30_000);
    h.game.tick(30_000);
    const ship = h.game.snapshot().ships[0];
    assert.equal(ship.stats.features, features);
    assert.equal(ship.sunk, false);
    assert.equal(ship.water, 0);
    assert.equal(ship.distance, 100);
  });

  it("a finisher stays the winner when every remaining boat sinks", () => {
    const h = fleet(5);
    const [ship1, ship2] = h.game.snapshot().ships;
    sailToFinish(h, h.joined[0].player.id);
    assert.equal(h.game.snapshot().phase, "racing");
    // Put ship 2 on the brink: full of leaks and almost flooded.
    const saved = h.game.exportState();
    const target = saved.ships.find((s) => s.id === ship2.id);
    target.water = 99;
    target.leaks = [{ id: "leak-x", x: 40, y: 50 }];
    h.game.importState(saved);
    h.advance(2_000);
    h.game.tick(2_000);
    const state = h.game.snapshot();
    assert.equal(state.ships[1].sunk, true);
    assert.equal(state.phase, "finished");
    assert.equal(state.endReason, "wipe");
    assert.equal(state.winnerId, ship1.id);
    assert.deepEqual(state.ranking, [ship1.id, ship2.id]);
  });

  it("survives an exportState/importState round-trip mid-race after a finish", () => {
    const h = fleet(5);
    const [ship1] = h.game.snapshot().ships;
    sailToFinish(h, h.joined[0].player.id);
    const exported = JSON.parse(JSON.stringify(h.game.exportState()));
    const other = createGame({ now: () => 2_000_000, random: () => 0.99 });
    other.importState(exported);
    const state = other.snapshot();
    assert.equal(state.phase, "racing");
    assert.equal(state.winnerId, ship1.id);
    assert.equal(state.ships[0].finishPlace, 1);
  });
});
