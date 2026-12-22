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
const noLp = { from: null, to: null, rank: null, next: null, fill: null };

test("first run remembers the newest game and stays quiet", () => {
  const games = [
    game(3, { at: now - hour, ended_at: now - hour }),
    game(2, { at: now - 2 * hour, ended_at: now - 2 * hour }),
    game(1, { at: now - 3 * hour, ended_at: now - 3 * hour }),
  ];
  assert.deepEqual(nextFinishGame(games, null, now), {
    game: null,
    seen: { id: 3, at: now - hour },
    persist: true,
  });
});

test("first run with no games keeps an empty baseline so the first game can play", () => {
  assert.deepEqual(nextFinishGame([], null, now), { game: null, seen: { id: null, at: null }, persist: true });
  const first = game(10, { at: now - 60_000, ended_at: now - 60_000 });
  const choice = nextFinishGame([first], { id: null, at: null }, now);
  assert.equal(choice.game?.id, 10);
  assert.deepEqual(choice.seen, { id: 10, at: now - 60_000 });
  assert.equal(choice.persist, false);
});

test("a new local game plays once, and remote games never play", () => {
  const seen = { id: 100, at: now - 2 * hour };
  const old = game(100, { at: now - 2 * hour, ended_at: now - 2 * hour });
  const remote = game(101, { local: false, at: now - hour, ended_at: now - hour });
  assert.deepEqual(nextFinishGame([remote, old], seen, now), { game: null, seen, persist: false });
  const local = game(102, { at: now - 10 * 60_000, ended_at: now - 10 * 60_000 });
  const choice = nextFinishGame([local, remote, old], seen, now);
  assert.equal(choice.game?.id, 102);
  assert.deepEqual(choice.seen, { id: 102, at: now - 10 * 60_000 });
  assert.equal(choice.persist, false);
  assert.equal(nextFinishGame([local, remote, old], choice.seen, now).game, null);
});

test("an old local game is marked seen and stays quiet", () => {
  const old = game(200, { at: now - 13 * hour, ended_at: now - 13 * hour });
  const choice = nextFinishGame([old], { id: 100, at: now - 20 * hour }, now);
  assert.equal(choice.game, null);
  assert.deepEqual(choice.seen, { id: 200, at: now - 13 * hour });
  assert.equal(choice.persist, true);
});

test("the newest of several unseen local games plays and older ones stay quiet", () => {
  const newest = game(302, { at: now - 5 * 60_000, ended_at: now - 5 * 60_000 });
  const older = game(301, { at: now - hour, ended_at: now - hour });
  const seen = { id: 300, at: now - 2 * hour };
  const choice = nextFinishGame([newest, older, game(300, { at: now - 2 * hour, ended_at: now - 2 * hour })], seen, now);
  assert.equal(choice.game?.id, 302);
  assert.equal(choice.persist, false);
  assert.equal(nextFinishGame([newest, older], choice.seen, now).game, null);
});

test("a missing timestamp is not invented into a playable finish", () => {
  const undated = game(400, { at: null, ended_at: null });
  const seen = { id: 300, at: now - hour };
  const choice = nextFinishGame([undated], seen, now);
  assert.equal(choice.game, null);
  assert.deepEqual(choice.seen, seen);
  assert.equal(choice.persist, false);
});

test("a local game with only the saved file time still plays", () => {
  const local = game(50, { at: now - 10 * 60_000, ended_at: null, local: true });
  const choice = nextFinishGame([local], { id: 49, at: now - 2 * hour }, now);
  assert.equal(choice.game?.id, 50);
  assert.deepEqual(choice.seen, { id: 50, at: now - 10 * 60_000 });
  assert.equal(choice.persist, false);
});

test("autoplay needs a visible focused page and no finish on screen", async () => {
  const { finishAutoplay } = await import("./tftFinish.ts");
  const choice = {
    game: game(10, { local: true, at: now - 60_000, ended_at: now - 60_000 }),
    seen: { id: 10, at: now - 60_000 },
    persist: false,
  };
  assert.equal(finishAutoplay(choice, { visible: false, focused: true, busy: false }), "wait");
  assert.equal(finishAutoplay(choice, { visible: true, focused: false, busy: false }), "wait");
  assert.equal(finishAutoplay(choice, { visible: true, focused: true, busy: true }), "wait");
  assert.equal(finishAutoplay(choice, { visible: true, focused: true, busy: false }), "play");
  assert.equal(finishAutoplay({ game: null, seen: choice.seen, persist: true }, { visible: false, focused: false, busy: true }), "store");
  assert.equal(finishAutoplay({ game: null, seen: choice.seen, persist: false }, { visible: true, focused: true, busy: false }), "idle");
});

test("a save during a running refresh queues one fetch after it settles", async () => {
  const { savedFetchAction } = await import("./tftFinish.ts");
  assert.equal(savedFetchAction({ visible: true, inFlight: true }), "later");
  assert.equal(savedFetchAction({ visible: true, inFlight: false }), "refetch");
  assert.equal(savedFetchAction({ visible: false, inFlight: true }), "wait");
  assert.equal(savedFetchAction({ visible: false, inFlight: false }), "wait");
});

test("Double Up games whose places are not team places never autoplay or replay", async () => {
  const { finishPlayable } = await import("./tftFinish.ts");
  const broken = game(1, {
    at: now - 10 * 60_000, ended_at: now - 10 * 60_000, queue: "double", placement: 2,
    lobby: lobbyFor([1, 2, 3, 4, 5, 6, 7, 8]),
  });
  assert.equal(finishPlayable(broken), false);
  const valid = game(1, {
    at: now - 10 * 60_000, ended_at: now - 10 * 60_000, queue: "double", placement: 2,
    lobby: lobbyFor([1, 1, 2, 2, 3, 3, 4, 4]),
  });
  assert.equal(finishPlayable(valid), true);
  assert.equal(finishPlayable(game(1, { placement: 6 })), true);
  const seen = { id: 99, at: now - 2 * hour };
  const choice = nextFinishGame([broken], seen, now);
  assert.equal(choice.game, null);
  assert.deepEqual(choice.seen, { id: 1, at: now - 10 * 60_000 });
  assert.equal(choice.persist, true);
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

const minute = 60_000;
/** LP history is newest first, like the dashboard payload. */
const history = rows => [...rows].map(([at, tier, division, lp]) => ({ at, tier, division, lp })).reverse();
const lpGame = (id, delta, ended_at, extra = {}) => game(id, {
  at: ended_at, ended_at, lp_delta: delta, ...extra,
});

test("LP counts from A to B only when history matches this one game inside one division", () => {
  const ended = now - 3 * minute;
  const g = lpGame(1, 34, ended);
  const lp = history([
    [now - 10 * minute, "DIAMOND", "IV", 7],
    [now - 2 * minute, "DIAMOND", "IV", 41],
  ]);
  assert.deepEqual(finishLp(g, lp, [g]), {
    delta: 34, change: "+34 LP", from: 7, to: 41,
    rank: "Diamond IV", next: "59 LP to Diamond III", fill: 0.41,
  });
  const loss = lpGame(2, -24, ended);
  const losing = history([
    [now - 10 * minute, "DIAMOND", "IV", 41],
    [now - 2 * minute, "DIAMOND", "IV", 17],
  ]);
  assert.deepEqual(finishLp(loss, losing, [loss]), {
    delta: -24, change: "-24 LP", from: 41, to: 17,
    rank: "Diamond IV", next: "83 LP to Diamond III", fill: 0.17,
  });
});

test("a stale current rank cannot change the counted LP", () => {
  const g = lpGame(1, 34, now - 3 * minute);
  const lp = history([
    [now - 10 * minute, "DIAMOND", "IV", 5],
    [now - 2 * minute, "DIAMOND", "IV", 39],
  ]);
  const lpResult = finishLp(g, lp, [g]);
  assert.equal(lpResult.to, 39);
  assert.equal(lpResult.from, 5);
  assert.equal(lpResult.next, "61 LP to Diamond III");
  // The dashboard's own rank (say Diamond IV 41 LP) is never an input here.
  assert.equal(finishLp(g, lp, [g]).to, 39);
});

test("promotion and demotion show only the change, never a total or bar", () => {
  const ended = now - 3 * minute;
  const promoted = lpGame(4, 34, ended);
  const promotion = history([
    [now - 10 * minute, "EMERALD", "I", 95],
    [now - 2 * minute, "DIAMOND", "IV", 29],
  ]);
  assert.deepEqual(finishLp(promoted, promotion, [promoted]), { delta: 34, change: "+34 LP", ...noLp });
  const demoted = lpGame(5, -24, ended);
  const demotion = history([
    [now - 10 * minute, "DIAMOND", "IV", 18],
    [now - 2 * minute, "PLATINUM", "I", 94],
  ]);
  assert.deepEqual(finishLp(demoted, demotion, [demoted]), { delta: -24, change: "-24 LP", ...noLp });
});

test("two games in one snapshot cannot prove either game's total", () => {
  const first = lpGame(6, 34, now - 4 * minute);
  const second = lpGame(7, 34, now - 3 * minute);
  const lp = history([
    [now - 10 * minute, "DIAMOND", "IV", 7],
    [now - 2 * minute, "DIAMOND", "IV", 75],
  ]);
  const games = [first, second];
  assert.deepEqual(finishLp(first, lp, games), { delta: 34, change: "+34 LP", ...noLp });
  assert.deepEqual(finishLp(second, lp, games), { delta: 34, change: "+34 LP", ...noLp });
});

test("a game that ended after the snapshot, or beside an undated game, proves no total", () => {
  const lp = history([
    [now - 10 * minute, "DIAMOND", "IV", 7],
    [now - 4 * minute, "DIAMOND", "IV", 41],
  ]);
  const late = lpGame(1, 34, now - 3 * minute);
  assert.deepEqual(finishLp(late, lp, [late]), { delta: 34, change: "+34 LP", ...noLp });
  const inside = lpGame(2, 34, now - 5 * minute);
  assert.equal(finishLp(inside, lp, [inside]).to, 41);
  const undated = lpGame(3, null, null, { at: now - 6 * minute });
  assert.deepEqual(finishLp(inside, lp, [inside, undated]), { delta: 34, change: "+34 LP", ...noLp });
  const old = lpGame(4, null, null, { at: now - 60 * minute });
  assert.equal(finishLp(inside, lp, [inside, old]).to, 41);
});

test("Double Up never counts LP, even when the history would otherwise match", () => {
  const g = lpGame(8, 34, now - 3 * minute, { queue: "double", placement: 2 });
  const lp = history([
    [now - 10 * minute, "DIAMOND", "IV", 7],
    [now - 2 * minute, "DIAMOND", "IV", 41],
  ]);
  assert.deepEqual(finishLp(g, lp, [g]), { delta: 34, change: "+34 LP", ...noLp });
});

test("Master counts LP from history without a division progress bar", () => {
  const g = lpGame(9, 34, now - 3 * minute);
  const lp = history([
    [now - 10 * minute, "MASTER", "", 120],
    [now - 2 * minute, "MASTER", "", 154],
  ]);
  assert.deepEqual(finishLp(g, lp, [g]), {
    delta: 34, change: "+34 LP", from: 120, to: 154,
    rank: "Master", next: null, fill: null,
  });
});

test("no LP change or no proof shows nothing invented", () => {
  const g = game(1, { lp_delta: null });
  assert.equal(finishLp(g, [], [g]), null);
  const onlyDelta = lpGame(1, 34, now - 3 * minute);
  assert.deepEqual(finishLp(onlyDelta, [], [onlyDelta]), { delta: 34, change: "+34 LP", ...noLp });
});
