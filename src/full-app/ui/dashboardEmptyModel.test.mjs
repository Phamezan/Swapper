import test from "node:test";
import assert from "node:assert/strict";
import {
  MISO_IDLE_CYCLE,
  MISO_SIT_CYCLE,
  MISO_STATES,
  advanceHeroMiso,
  buildFieldMotif,
  buildMisoTiming,
  isGameFoundPhase,
  startHeroMiso,
} from "./dashboardEmptyModel.ts";

test("buildMisoTiming produces linear stops summing to exact duration", () => {
  const { duration, last, timing } = buildMisoTiming(MISO_STATES["stretch-yawn"].times);
  assert.equal(duration, 3170);
  assert.equal(last, 7);
  assert.match(timing, /^linear\(0 0% /);
  assert.match(timing, /1 [0-9.]+% 100%\)$/);

  const sad = buildMisoTiming(MISO_STATES.sad.times);
  assert.equal(MISO_STATES.sad.row, 6);
  assert.equal(sad.duration, 2800);
  assert.equal(sad.last, 5);

  const busy = buildMisoTiming(MISO_STATES.busy.times);
  assert.equal(MISO_STATES.busy.row, 7);
  assert.equal(busy.duration, 900);
  assert.equal(busy.last, 5);

  assert.deepEqual(MISO_SIT_CYCLE.map(([state]) => state), ["sit", "lick-paw"]);
});

test("hero idle cycle wraps through loaf-asleep, sit, lick-paw and loaf", () => {
  let step = startHeroMiso(false);
  const visited = [step.state];
  for (let i = 0; i < MISO_IDLE_CYCLE.length; i++) {
    step = advanceHeroMiso(step, false);
    visited.push(step.state);
  }
  assert.equal(visited[0], "loaf-asleep");
  assert.equal(visited[visited.length - 1], "loaf-asleep");
  assert.ok(visited.includes("sit"));
  assert.ok(visited.includes("lick-paw"));
  assert.ok(visited.includes("loaf"));
});

test("gameFound plays stretch-yawn then perk-up once and settles into sit", () => {
  const first = startHeroMiso(true);
  assert.deepEqual({ state: first.state, iterations: first.iterations }, { state: "stretch-yawn", iterations: 1 });
  const second = advanceHeroMiso(first, true);
  assert.deepEqual({ state: second.state, iterations: second.iterations }, { state: "perk-up", iterations: 1 });
  const third = advanceHeroMiso(second, true);
  assert.deepEqual({ state: third.state, iterations: third.iterations }, { state: "sit", iterations: "infinite" });
  const resumed = advanceHeroMiso(third, false);
  assert.equal(resumed.state, "loaf-asleep");
  assert.equal(resumed.mode, "idle");
});

test("isGameFoundPhase detects ready check, draft, and in-game phases", () => {
  for (const phase of ["ReadyCheck", "ChampSelect", "GameStart", "InProgress", "Reconnect"]) {
    assert.equal(isGameFoundPhase(phase), true, phase);
  }
  for (const phase of ["", "None", "Lobby", "Matchmaking", "EndOfGame"]) {
    assert.equal(isGameFoundPhase(phase), false, phase);
  }
  assert.equal(isGameFoundPhase("None", true), true);
});

test("buildFieldMotif draws five TFT cost cards and five League role groups", () => {
  const tft = buildFieldMotif("tft", 120, 80);
  const tftTones = new Set([...tft.values()].map(d => d.tone));
  assert.deepEqual([...tftTones].sort(), ["cost1", "cost2", "cost3", "cost4", "cost5"]);

  const league = buildFieldMotif("league", 120, 80);
  const groups = new Set([...league.values()].map(d => d.group));
  assert.deepEqual([...groups].sort(), [0, 1, 2, 3, 4]);
  assert.ok([...league.values()].every(d => d.tone === "sage"));
});
