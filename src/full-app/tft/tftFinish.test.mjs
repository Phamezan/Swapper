import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  FINISH_BURST_MS, FINISH_INTRO_MS, FINISH_LAND_MS, FINISH_LP_MS,
  FINISH_OWN_DELAY_MS, FINISH_OWN_DRAIN_MS, FINISH_SLAM_MS, FINISH_STEP_MS,
  finishAvgPlace, finishLobby, finishLp, finishOwnBoard, finishSeenKey, nextFinishGame, parseFinishSeen,
} from "./tftFinish.ts";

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

test("ranked lobby orders first place on top and falls from last place up to you", () => {
  const lobby = finishLobby(game(1, { placement: 2, lobby: lobbyFor([2, 3, 4, 1, 8, 7, 6, 5]) }));
  assert.equal(lobby.double, false);
  assert.deepEqual(lobby.rows.map(row => row.place), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(lobby.rows.map(row => row.fallStep), [null, 6, 5, 4, 3, 2, 1, 0]);
  assert.equal(lobby.steps, 7);
  assert.equal(lobby.rows.find(row => row.me)?.label, "You");
  assert.equal(lobby.rows.find(row => row.me)?.ownStep, true);
  assert.equal(lobby.rows.find(row => row.place === 1)?.fallStep, null);
});

test("first-place ranked fall stays at or under 4 seconds including result reveal", () => {
  const lobby = finishLobby(game(1, { placement: 1, lobby: lobbyFor([1, 2, 3, 4, 5, 6, 7, 8]) }));
  assert.equal(lobby.steps, 8);
  assert.equal(lobby.drainMs, FINISH_INTRO_MS + 7 * FINISH_STEP_MS + FINISH_OWN_DELAY_MS + FINISH_OWN_DRAIN_MS);
  const lpEnd = Math.max(FINISH_SLAM_MS + FINISH_LP_MS, FINISH_LAND_MS + FINISH_BURST_MS);
  assert.ok(lobby.drainMs + lpEnd <= 4000, `Expected <= 4000ms, got ${lobby.drainMs + lpEnd}ms`);
});

test("a fifth-place finish falls 8th to 6th then you, leaving better rows standing", () => {
  const lobby = finishLobby(game(1, { placement: 5, lobby: lobbyFor([5, 1, 2, 3, 4, 6, 7, 8]) }));
  assert.deepEqual(lobby.rows.map(row => [row.place, row.fallStep, row.ownStep]), [
    [1, null, false], [2, null, false], [3, null, false], [4, null, false],
    [5, 3, true], [6, 2, false], [7, 1, false], [8, 0, false],
  ]);
});

test("Double Up groups teams of two, falls both together, and labels You and Your partner", () => {
  const raw = [1, 2, 3, 4].flatMap(place => [
    { name: `Mate${place}#DEMO`, placement: place, partner: place === 2, units: [{ api_name: "U1", stars: 2, items: ["I1"] }] },
    { name: `Lead${place}#DEMO`, placement: place, me: place === 2, units: [{ api_name: "U2", stars: 1, items: [] }] },
  ]);
  const lobby = finishLobby(game(1, { queue: "double", placement: 2, lobby: raw }));
  assert.equal(lobby.double, true);
  assert.deepEqual(lobby.rows.map(row => row.place), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual(lobby.rows.map(row => row.fallStep), [null, null, 2, 2, 1, 1, 0, 0]);
  assert.deepEqual(lobby.rows.map(row => row.teamStart), [false, false, true, false, true, false, true, false]);
  assert.equal(lobby.rows[2].label, "You");
  assert.equal(lobby.rows[3].label, "Your partner");
  assert.equal(lobby.rows[2].team, true);
  assert.equal(lobby.rows[3].team, true);
  assert.equal(lobby.rows[0].team, false);
  // Lobby rows strip items so small portraits stay readable.
  assert.deepEqual(lobby.rows[3].units[0].items, []);
});

test("fewer players, missing you, and nameless rows keep only real data", () => {
  const partial = finishLobby(game(1, {
    placement: 2,
    lobby: [
      { placement: 1, level: null, units: [] },
      { name: "Three#DEMO", placement: 3, level: 7, me: false },
      { name: "Six#DEMO", placement: 6, me: false, units: [{ api_name: "U3", stars: 2, items: [] }] },
    ],
  }));
  assert.deepEqual(partial.rows.map(row => [row.place, row.label, row.level, row.units.length, row.me, row.fallStep]), [
    [1, "Player 1", null, 0, false, null],
    [3, "Three", 7, 0, false, 1],
    [6, "Six", null, 1, false, 0],
  ]);
  const empty = finishLobby(game(1, { placement: 4, lobby: [] }));
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.steps, 0);
  assert.equal(empty.drainMs, 0);
});

test("missing you at your placement with explicit me: false never labels a stranger as You", () => {
  const lobby = finishLobby(game(1, {
    placement: 2,
    lobby: [
      { name: "First#DEMO", placement: 1, me: false },
      { name: "Stranger#DEMO", placement: 2, me: false },
      { name: "Third#DEMO", placement: 3, me: false },
    ],
  }));
  assert.equal(lobby.rows.find(row => row.me), undefined);
  assert.equal(lobby.rows[1].label, "Stranger");
});

test("your board uses your lobby entry and falls back to game fields when missing", () => {
  const fallback = finishOwnBoard(game(1, {
    placement: 2,
    level: 8,
    units: [
      { api_name: "Support", stars: 1, items: [] },
      { api_name: "Carry", stars: 2, items: ["A", "B", "C"] },
      { api_name: "Tank", stars: 3, items: ["D"] },
    ],
    traits: [
      { api_name: "Inactive", count: 1, style: 0 },
      { api_name: "Gold", count: 6, style: 3 },
      { api_name: "Bronze", count: 2, style: 1 },
    ],
    lobby: [{ name: "Other#DEMO", placement: 1, me: false, units: [{ api_name: "Nope", stars: 3, items: [] }] }],
  }));
  assert.equal(fallback.level, 8);
  assert.deepEqual(fallback.units.map(u => u.api_name), ["Carry", "Tank", "Support"]);
  assert.deepEqual(fallback.traits.map(t => t.api_name), ["Gold", "Bronze"]);

  const emptyBoard = finishOwnBoard(game(1, { placement: 4, lobby: [], units: [], traits: [] }));
  assert.deepEqual(emptyBoard, { units: [], traits: [], level: null });
});

test("average place uses up to the last 20 games of the same queue", () => {
  const games = [
    ...Array.from({ length: 20 }, (_, i) => game(i + 1, { queue: "ranked", placement: i < 10 ? 2 : 4 })),
    game(99, { queue: "ranked", placement: 8 }),
    game(100, { queue: "double", placement: 1 }),
  ];
  assert.equal(finishAvgPlace(games, "ranked").avg, 3);
  assert.equal(finishAvgPlace(games, "double").avg, 1);
  assert.equal(finishAvgPlace(games, "normal"), null);
  assert.equal(finishAvgPlace([], "ranked"), null);
  const three = [2, 3, 7].map((placement, id) => game(id, { queue: "double", placement }));
  assert.deepEqual(finishAvgPlace(three, "double"), { avg: 2.5, games: 2 }, "7 is not a team place");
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

test("alive when you left rows stay on top and never fall", () => {
  const g = game(7, {
    placement: 5,
    lobby: [
      { name: "Cora#DEMO", placement: 1, still_playing: true, units: [] },
      { name: "Daan#DEMO", placement: 2, still_playing: true, units: [] },
      { name: "Ada#DEMO", placement: 5, me: true, units: [] },
      { name: "Bram#DEMO", placement: 6, units: [] },
    ],
  });
  const lobby = finishLobby(g);
  assert.deepEqual(lobby.rows.map(row => [row.label, row.stillPlaying, row.fallStep]), [
    ["Cora", true, null],
    ["Daan", true, null],
    ["You", false, 1],
    ["Bram", false, 0],
  ]);
});
