import { test } from "node:test";
import { strict as assert } from "node:assert";
import { finishLadder, finishLp, finishSeenKey, nextFinishGame, parseFinishSeen } from "./tftFinish.ts";

const now = 1_800_000_000_000;
const hour = 3_600_000;
const game = (id, extra = {}) => ({
  id, at: now - hour, ended_at: now - hour, queue: "ranked", placement: 2,
  lp_delta: null, lobby: [], local: true, ...extra,
});
const lobbyFor = places => places.map((placement, index) => ({
  name: `Player ${index + 1}#DEMO`, placement, me: index === 0, units: [], traits: [], augments: [],
}));

test("first run remembers the newest game and stays quiet", () => {
  const games = [
    game(3, { at: now - hour, ended_at: now - hour }),
    game(2, { at: now - 2 * hour, ended_at: now - 2 * hour }),
    game(1, { at: now - 3 * hour, ended_at: now - 3 * hour }),
  ];
  assert.deepEqual(nextFinishGame(games, null, now), {
    game: null,
    seen: { id: 3, at: now - hour },
  });
});

test("first run with no games keeps an empty baseline so the first game can play", () => {
  assert.deepEqual(nextFinishGame([], null, now), { game: null, seen: { id: null, at: null } });
  const first = game(10, { at: now - 60_000, ended_at: now - 60_000 });
  const choice = nextFinishGame([first], { id: null, at: null }, now);
  assert.equal(choice.game?.id, 10);
  assert.deepEqual(choice.seen, { id: 10, at: now - 60_000 });
});

test("a new local game plays once, and remote games never play", () => {
  const seen = { id: 100, at: now - 2 * hour };
  const old = game(100, { at: now - 2 * hour, ended_at: now - 2 * hour });
  const remote = game(101, { local: false, at: now - hour, ended_at: now - hour });
  assert.deepEqual(nextFinishGame([remote, old], seen, now), { game: null, seen });
  const local = game(102, { at: now - 10 * 60_000, ended_at: now - 10 * 60_000 });
  const choice = nextFinishGame([local, remote, old], seen, now);
  assert.equal(choice.game?.id, 102);
  assert.deepEqual(choice.seen, { id: 102, at: now - 10 * 60_000 });
  assert.equal(nextFinishGame([local, remote, old], choice.seen, now).game, null);
});

test("an old local game is marked seen and stays quiet", () => {
  const old = game(200, { at: now - 13 * hour, ended_at: now - 13 * hour });
  const choice = nextFinishGame([old], { id: 100, at: now - 20 * hour }, now);
  assert.equal(choice.game, null);
  assert.deepEqual(choice.seen, { id: 200, at: now - 13 * hour });
});

test("the newest of several unseen local games plays and older ones stay quiet", () => {
  const newest = game(302, { at: now - 5 * 60_000, ended_at: now - 5 * 60_000 });
  const older = game(301, { at: now - hour, ended_at: now - hour });
  const seen = { id: 300, at: now - 2 * hour };
  const choice = nextFinishGame([newest, older, game(300, { at: now - 2 * hour, ended_at: now - 2 * hour })], seen, now);
  assert.equal(choice.game?.id, 302);
  assert.equal(nextFinishGame([newest, older], choice.seen, now).game, null);
});

test("a missing timestamp is not invented into a playable finish", () => {
  const undated = game(400, { at: null, ended_at: null });
  const seen = { id: 300, at: now - hour };
  const choice = nextFinishGame([undated], seen, now);
  assert.equal(choice.game, null);
  assert.deepEqual(choice.seen, seen);
});

test("seen state parses back and keys per account", () => {
  assert.deepEqual(parseFinishSeen('{"id":7,"at":12}'), { id: 7, at: 12 });
  assert.deepEqual(parseFinishSeen('{"id":null,"at":null}'), { id: null, at: null });
  assert.equal(parseFinishSeen("broken"), null);
  assert.equal(parseFinishSeen("null"), null);
  assert.notEqual(finishSeenKey("a"), finishSeenKey("b"));
});

test("ranked ladder falls from last place up to the player's own bar", () => {
  const ladder = finishLadder(game(1, { placement: 2, lobby: lobbyFor([2, 3, 4, 1, 8, 7, 6, 5]) }));
  assert.deepEqual(ladder.bars.map(bar => bar.place), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(ladder.fall.map(bar => bar.place), [8, 7, 6, 5, 4, 3, 2]);
  assert.deepEqual(ladder.fall.map(bar => bar.me), [false, false, false, false, false, false, true]);
  assert.equal(ladder.bars.find(bar => bar.me)?.label, "You");
});

test("a fifth-place finish falls 8th to 6th then the player's own bar, leaving better bars standing", () => {
  const ladder = finishLadder(game(1, { placement: 5, lobby: lobbyFor([5, 1, 2, 3, 4, 6, 7, 8]) }));
  assert.deepEqual(ladder.fall.map(bar => bar.place), [8, 7, 6, 5]);
  assert.deepEqual(ladder.bars.map(bar => bar.place), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("a partial lobby only shows placements the data has, plus the player's own", () => {
  const ladder = finishLadder(game(1, { placement: 3, lobby: lobbyFor([3, 1, 6]) }));
  assert.deepEqual(ladder.bars.map(bar => bar.place), [1, 3, 6]);
  assert.deepEqual(ladder.fall.map(bar => bar.place), [6, 3]);
  const empty = finishLadder(game(1, { placement: 4, lobby: [] }));
  assert.deepEqual(empty.bars.map(bar => bar.place), [4]);
  assert.deepEqual(empty.fall.map(bar => bar.place), [4]);
});

test("Double Up falls as four teams of two, not eight players", () => {
  const lobby = [1, 2, 3, 4].flatMap(place => [
    { name: "You#DEMO", placement: place, me: place === 2 },
    { name: "Partner#DEMO", placement: place, partner: place === 2 },
  ]);
  const ladder = finishLadder(game(1, { queue: "double", placement: 2, lobby }));
  assert.deepEqual(ladder.bars.map(bar => bar.place), [1, 2, 3, 4]);
  assert.deepEqual(ladder.fall.map(bar => bar.place), [4, 3, 2]);
  assert.equal(ladder.bars.find(bar => bar.me)?.label, "Your team");
  assert.equal(ladder.bars.find(bar => bar.place === 4)?.label, "Team 4");
});

test("LP is only shown when the saved game already knows its change", () => {
  assert.equal(finishLp(game(1, { lp_delta: null }), { tier: "DIAMOND", division: "IV", lp: 41 }), null);
  const lp = finishLp(game(1, { lp_delta: 34 }), { tier: "DIAMOND", division: "IV", lp: 41 });
  assert.deepEqual(lp, { delta: 34, change: "+34 LP", from: 7, to: 41, rank: "Diamond IV", next: "59 LP to Diamond III", fill: 0.41 });
  const loss = finishLp(game(1, { lp_delta: -24 }), { tier: "DIAMOND", division: "IV", lp: 41 });
  assert.equal(loss?.from, 65);
  assert.equal(loss?.change, "-24 LP");
  assert.equal(finishLp(game(1, { lp_delta: 10 }), null)?.to, null);
});
