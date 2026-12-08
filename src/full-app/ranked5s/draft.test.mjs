import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { frameTier, canBanRow, chanceText, draftFacts, enemyCards, enemyChampions, enemyRoles, formatMastery, heroChampion, isScoutQueue, isSecondPhase, masteryTier, matrixMiniCards, matrixRows, percent, rankText, sharePercent, shownRows, sourceNote, unavailableIds } from "./draft.ts";
import { playedThere } from "./history.ts";
import { NO_SCOUT, onAnswer, onCall, onEvent } from "./scoutState.ts";
import { enemy, freeze, games, NOW, ROLES } from "./fixtures.mjs";

const turn = (id, kind, extra = {}) => ({ id, cellId: id % 10, ally: id % 10 >= 5, kind, championId: 0, completed: false, inProgress: false, ...extra });
const member = (cellId, extra = {}) => ({ cellId, championId: 0, hoverId: 0, position: "", local: false, locked: false, ...extra });
const draft = (extra = {}) => freeze({ queueId: 710, allies: [], enemies: [], bans: [], turns: [], timer: null, ...extra });
const row = championId => ({ championId, contributors: [], games: 0, winRate: null, strong: false, comfort: false, chance: 0 });
const ids = rows => rows.map(entry => entry.championId);
const odds = (top, jungle, mid, adc, support) => ({ top, jungle, mid, adc, support });

test("Ranked 5s, Clash, and scoutable custom/tournament drafts are scouted", () => {
  assert.deepEqual([710, 700, 420, 440, 450, 0].map(queueId => isScoutQueue(draft({ queueId }))), [true, true, false, false, false, false]);
  assert.equal(isScoutQueue(draft({ queueId: 0, scoutable: true })), true);
  assert.equal(isScoutQueue(draft({ queueId: 3130, scoutable: true })), true);
  assert.equal(isScoutQueue(null), false);
});

test("rank labels distinguish an incomplete lookup from a confirmed unranked player", () => {
  assert.equal(rankText(enemy("a", [], { rankChecked: null })), "Loading rank…");
  assert.equal(rankText(enemy("a", [], { rankChecked: false })), "Rank unavailable");
  assert.equal(rankText(enemy("a", [], { rankChecked: true })), "Unranked");
  assert.equal(rankText(enemy("a", [], { rankChecked: false, flex: { tier: "DIAMOND", division: "II", lp: 22 } })), "Diamond II");
});

test("enemy locks and hovers follow the seat, not the order the players arrived in", () => {
  const facts = draftFacts(draft({ enemies: [member(0, { championId: 11, locked: true }), member(1, { championId: 12, hoverId: 12 }), member(2)] }));
  const { locks, hovers } = enemyChampions(facts, [enemy("c", [], { cellId: 2 }), enemy("b", [], { cellId: 1 }), enemy("a", [], { cellId: 0 })]);
  assert.deepEqual(locks, { c: 0, b: 0, a: 11 });
  assert.deepEqual(hovers, { c: 0, b: 12, a: 0 });
});

test("bans and locks are unavailable; hovers of either team stay listed, your team's cannot be your ban", () => {
  const facts = draftFacts(draft({
    bans: [1], allies: [member(5, { championId: 2, locked: true, hoverId: 0 }), member(6, { championId: 3, hoverId: 3, local: true }), member(7, { hoverId: 4 })],
    enemies: [member(0, { championId: 5, locked: true }), member(1, { championId: 6, hoverId: 6 })],
  }));
  assert.deepEqual(unavailableIds(facts).sort(), [1, 2, 5]);
  assert.deepEqual(facts.allyHovers, [3, 4]);
  assert.deepEqual([3, 4, 6].map(id => canBanRow(id, new Set(facts.allyHovers))), [false, false, true]);
});

test("the second ban phase starts at six completed bans, and the list stops counting picks", () => {
  const facts = done => draftFacts(draft({ turns: [...Array.from({ length: 10 }, (_, i) => turn(i, "ban", { completed: i < done })), turn(10, "pick", { completed: true })] }));
  assert.deepEqual([0, 5, 6, 10].map(done => isSecondPhase(facts(done))), [false, false, true, true]);
  assert.equal(facts(10).bansDone, 10);
});

test("a draft event that only moves the timer leaves the facts unchanged", () => {
  const at = remainingMs => JSON.stringify(draftFacts(draft({ enemies: [member(0)], timer: { phase: "BAN_PICK", remainingMs } })));
  assert.equal(at(30_000), at(29_000));
});

test("cards run from top to support; seats without a known player take the places left", () => {
  const seats = [member(3), member(1), member(0), member(4), member(2)], team = ["a", "b", "c", "d", "e"].map((id, cellId) => enemy(id, [], { cellId }));
  const card = list => list.map(({ seat, enemy: player, role }) => [seat.cellId, player?.puuid, role]);
  assert.deepEqual(card(enemyCards(seats, team, { a: "support", b: "top", c: "adc", d: "mid", e: "jungle" })),
    [[1, "b", "top"], [4, "e", "jungle"], [3, "d", "mid"], [2, "c", "adc"], [0, "a", "support"]]);
  assert.deepEqual(card(enemyCards(seats, team.slice(0, 2), { a: "support", b: "jungle" })),
    [[3, undefined, undefined], [1, "b", "jungle"], [4, undefined, undefined], [2, undefined, undefined], [0, "a", "support"]]);
  assert.deepEqual(card(enemyCards(seats, [], {})).map(([cell]) => cell), [3, 1, 0, 4, 2]);
});

const matrix = team => matrixRows(freeze(team), Object.fromEntries(team.map(e => [e.puuid, Object.fromEntries(ROLES.map(role => [role, playedThere(e, role)]))])), NOW);

test("a matrix row has the player's own shares and the most played champion in each role", () => {
  const [row] = matrix([enemy("a", [...games(2, "mid", 1, { at: 0 }), ...games(4, "mid", 2, { at: 0 }), ...games(2, "adc", 115, { at: 0 })], { positionGames: { top: 90 } })]);
  assert.deepEqual(row.shares, { top: 0, jungle: 0, mid: 0.75, adc: 0.25, support: 0 });
  assert.deepEqual(row.champions, { top: 0, jungle: 0, mid: 2, adc: 115, support: 0 });
  assert.equal(row.main, "mid");
});

test("a player without games has five empty cells, and goes last", () => {
  const rows = matrix([enemy("none"), enemy("sup", games(1, "support")), enemy("top", games(1, "top"))]);
  assert.deepEqual(rows.map(row => row.enemy.puuid), ["top", "sup", "none"]);
  assert.deepEqual([rows[2].shares, rows[2].champions, rows[2].main], [odds(0, 0, 0, 0, 0), odds(0, 0, 0, 0, 0), null]);
  assert.deepEqual([0, 0.001, 0.005, 0.625, 1].map(sharePercent), ["0%", "<1%", "1%", "63%", "100%"]);
});

const poolsOf = team => Object.fromEntries(team.map(e => [e.puuid, Object.fromEntries(ROLES.map(role => [role, playedThere(e, role)]))]));
const minis = player => { const pools = poolsOf([player]); const [row] = matrixRows(freeze([player]), pools, NOW); return [heroChampion(row), matrixMiniCards(row, pools).map(c => [c.kind, c.role, c.championId, c.kind === "off-role" ? Math.round(c.share * 100) : c.games])]; };

test("a one-role player fills all four small cards with their next champions in that role, never the hero's", () => {
  const [hero, cards] = minis(enemy("a", [...games(6, "mid", 1), ...games(4, "mid", 2), ...games(3, "mid", 3), ...games(2, "mid", 4), ...games(1, "mid", 5), ...games(1, "mid", 6)]));
  assert.equal(hero, 1);
  assert.deepEqual(cards, [["main-pool", "mid", 2, 4], ["main-pool", "mid", 3, 3], ["main-pool", "mid", 4, 2], ["main-pool", "mid", 5, 1]]);
});

test("off-roles come first by share, then the main role fills the rest up to four", () => {
  const [hero, cards] = minis(enemy("a", [...games(6, "mid", 1), ...games(2, "mid", 2), ...games(1, "mid", 3), ...games(3, "top", 9), ...games(1, "adc", 2)]));
  assert.equal(hero, 1);
  assert.deepEqual(cards, [["off-role", "top", 9, 23], ["off-role", "adc", 2, 8], ["main-pool", "mid", 3, 1]], "champion 2 already shows on its off-role card");
  const [, four] = minis(enemy("b", ROLES.flatMap((role, i) => games(5 - i, role, 10 + i))));
  assert.deepEqual(four.map(([kind, role]) => [kind, role]), [["off-role", "jungle"], ["off-role", "mid"], ["off-role", "adc"], ["off-role", "support"]]);
});

test("small cards fall back to the card's top champions, then mastery, without duplicates", () => {
  const player = enemy("a", games(3, "mid", 1), { topChampions: [{ championId: 1, games: 30, wins: 15 }, { championId: 7, games: 12, wins: 6 }], masteries: [{ championId: 8, points: 60_000 }, { championId: 7, points: 900_000 }, { championId: 9, points: 420_000 }] });
  assert.deepEqual(minis(player)[1], [["main-pool", "mid", 7, 12], ["main-pool", "mid", 9, 0], ["main-pool", "mid", 8, 0]]);
  const pools = poolsOf([player]), [row] = matrixRows(freeze([player]), pools, NOW);
  assert.equal(matrixMiniCards(row, pools).find(card => card.championId === 9).mastery, 420_000);
  const none = { top: 0, jungle: 0, mid: 0, adc: 0, support: 0 };
  assert.deepEqual(matrixMiniCards({ enemy: enemy("x"), shares: none, champions: none, main: null }, {}), [], "no role history, no cards");
  assert.equal(heroChampion({ enemy: enemy("y", [], { masteries: [{ championId: 4, points: 10 }, { championId: 5, points: 99 }] }), shares: none, champions: none, main: "mid" }), 5, "the highest mastery when nothing was played");
});

test("mastery reads compact, rounded down, hidden below 50k, and steps up at 100k, 500k and 1M", () => {
  assert.deepEqual([0, 49_999, 50_000, 420_400, 999_999, 1_000_000, 1_250_000, NaN].map(points => formatMastery(points)), ["", "", "50k", "420k", "999k", "1M", "1.2M", ""]);
  assert.deepEqual([12_345, 800].map(points => formatMastery(points, 1)), ["12k", "800"]);
  assert.deepEqual([99_999, 100_000, 500_000, 1_000_000].map(masteryTier), ["", "is-mastery-mid", "is-mastery-high", "is-mastery-apex"]);
});

test("a chance is never 0% or 100%", () => {
  assert.deepEqual([.001, .006, .48, .999].map(chanceText), ["<1%", "1%", "48%", "99%"]);
});

test("the list keeps its order on your own ban turn, minus what became unavailable", () => {
  const facts = extra => draftFacts(draft({ bans: [2], ...extra }));
  const before = [row(1), row(2), row(3)], fresh = [row(3), row(4), row(1)];
  assert.deepEqual(ids(shownRows(before, fresh, facts({ banTurn: 0 }))), [1, 3, 4]);
  assert.deepEqual(ids(shownRows(before, fresh, facts({}))), [3, 4, 1]);
  assert.deepEqual(ids(shownRows([], fresh, facts({ banTurn: 0 }))), [3, 4, 1], "nothing to keep yet");
});

test("nothing solved shows 100%", () => {
  assert.deepEqual([percent(0.999), percent(1), percent(0.046)], [99, 99, 5]);
});

test("the pick suggestions get the cards' roles", () => {
  const team = [enemy("a", [], { cellId: 0 }), enemy("b", [], { cellId: 1 })];
  const facts = draftFacts(draft({ enemies: [member(0, { championId: 11, locked: true }), member(1)] }));
  assert.deepEqual(enemyRoles(facts, team, { a: odds(0, .04, .36, .6, 0), b: odds(1, 0, 0, 0, 0) }, { a: "adc", b: "top" }),
    [{ championId: 11, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: .6 }, { role: "mid", weight: .36 }] }]);
});

test("one line names the sources that failed, and nothing is said while all is well", () => {
  const note = sources => sourceNote({ gameId: 1, enemies: [], sources: { card: "ok", opgg: "ok", ugg: "ok", client: "ok", ...sources } });
  assert.equal(note({}), "");
  assert.equal(note({ opgg: "pending" }), "");
  assert.match(note({ opgg: "failed", client: "partial" }), /OP\.GG, match history/);
  assert.match(note({ opgg: "off", ugg: "off" }), /off in Settings/);
});

const scout = (gameId, count, label) => ({ gameId, label, enemies: Array.from({ length: count }, (_, i) => enemy(`p${i}`)), sources: {} });

test("scout events of another game are ignored", () => {
  const state = onAnswer(NO_SCOUT, scout(1, 5, "answer"));
  assert.equal(onEvent(state, scout(2, 5, "other")), state);
  assert.equal(onEvent(state, scout(1, 5, "update")).scout.label, "update");
});

test("an event before the first answer waits for it, and only counts for the same game", () => {
  const early = game => onEvent(onCall(NO_SCOUT), scout(game, 5, "event"));
  assert.equal(early(1).scout, null);
  assert.equal(onAnswer(early(1), scout(1, 5, "answer")).scout.label, "event");
  assert.equal(onAnswer(early(2), scout(1, 5, "answer")).scout.label, "answer");
});

test("an answer that knows more players beats an older update, and a new call forgets earlier ones", () => {
  const state = onEvent(onCall(onAnswer(NO_SCOUT, scout(1, 3, "first"))), scout(1, 3, "old"));
  assert.equal(onAnswer(state, scout(1, 5, "more")).scout.label, "more");
  assert.equal(onAnswer(onCall(state), scout(1, 3, "again")).scout.label, "again");
});

test("the frame follows the solo rank, then flex, for every tier; unranked has none", () => {
  const rank = tier => tier && { tier, division: "I", lp: 0 };
  const frame = (solo, flex) => frameTier(enemy("a", [], { solo: rank(solo), flex: rank(flex) }));
  for (const tier of ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]) {
    assert.equal(frame(tier, "WOOD"), tier.toLowerCase());
    assert.equal(frame(null, tier), tier.toLowerCase());
    assert.ok(existsSync(new URL(`./frames/${tier.toLowerCase()}.webp`, import.meta.url)), tier);
  }
  assert.equal(frame(null, null), "");
  assert.equal(frame("WOOD", null), "");
});
