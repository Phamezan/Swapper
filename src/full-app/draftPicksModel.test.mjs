import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeDraftPicks,
  draftAllies,
  extractProCombos,
  extractProLaneCounters,
  fairAllyWinRate,
  fairPickWinRate,
  matchupTableKey,
  requiredMatchupKeys,
  shrunkEdge,
  splitCardBadges,
} from "./draftPicksModel.ts";
import { enemyLanerWeights, enemyRoleWeights } from "./champ-select-model.ts";
import { ANSWERS, CHAMPION_IDS, VARIATIONS } from "./compsData.ts";

const tierRow = (championId, winPct = 51.0, pickPct = 5.0, games = 20000) => ({
  championId, name: `Champ ${championId}`, tier: "A", winPct, pickPct, banPct: 1, games,
});

const namesOf = pairs => new Map(pairs);
const baseInput = overrides => ({
  role: "mid",
  allies: [],
  enemies: [],
  tables: new Map(),
  tierRows: [],
  curated: [],
  combos: [],
  proCounters: [],
  taken: new Set(),
  pickable: new Set(),
  names: new Map(),
  ...overrides,
});

test("fair win rate centres Emerald+ average win rate to 50%", () => {
  // Arrange
  const avgWr = 51.66;
  // Act & Assert: an even matchup (enemy vsWr = avgWr) is exactly 50% for both sides.
  assert.ok(Math.abs(fairPickWinRate(51.66, avgWr) - 50.0) < 1e-9);
  assert.ok(Math.abs(fairAllyWinRate(51.66, avgWr) - 50.0) < 1e-9);
  // Real Malphite top vs Sylas mid: Malphite vsWr 48.13 -> Sylas fair WR 53.53, Malphite fair WR 46.47.
  assert.ok(Math.abs(fairPickWinRate(48.13, avgWr) - 53.53) < 1e-9);
  assert.ok(Math.abs(fairAllyWinRate(48.13, avgWr) - 46.47) < 1e-9);
  // Real Yasuo mid vs Taliyah mid: Yasuo vsWr 46.72 -> Taliyah fair WR 54.94.
  assert.ok(Math.abs(fairPickWinRate(46.72, avgWr) - 54.94) < 1e-9);
});

test("own-lane counter badge triggers at and above n=500, fair WR=52, edge=1.5 and not just below", () => {
  // Arrange: enemy Yasuo (157) mid, avgWr 51.66.
  // For n=500, shrink factor = 500/1000 = 0.5 -> need delta = -3.0 for edge = 1.5; delta = -2.9 -> edge = 1.45.
  // Fair WR = 52.0 when vsWr = 100 - 52 + 1.66 = 49.66.
  const table = {
    championId: 157, role: "mid", vsRole: "mid", avgWinPct: 51.66,
    rows: [
      { championId: 1, winPct: 49.66, games: 500, delta: -3.0 },  // exact threshold: pass
      { championId: 2, winPct: 49.66, games: 499, delta: -4.0 },  // n < 500: fail
      { championId: 3, winPct: 49.70, games: 500, delta: -3.5 },  // fair WR 51.96 < 52: fail
      { championId: 4, winPct: 49.66, games: 500, delta: -2.9 },  // edge 1.45 < 1.5: fail
    ],
  };
  const input = baseInput({
    enemies: [{ championId: 157, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] }],
    tables: new Map([[matchupTableKey(157, "mid", "mid"), table]]),
    tierRows: [1, 2, 3, 4].map(id => tierRow(id, 51.0, 4.0)),
    curated: [1, 2, 3, 4].map(id => ({ championId: id, winRate: 51, games: 20000, flex: false })),
    names: namesOf([[1, "Pass"], [2, "LowGames"], [3, "LowWr"], [4, "LowEdge"], [157, "Yasuo"]]),
  });

  // Act
  const cards = computeDraftPicks(input);
  const byId = new Map(cards.map(c => [c.championId, c]));

  // Assert
  assert.equal(byId.get(1).enemyBadges.length, 1);
  assert.equal(byId.get(1).shortReason, "Beats Yasuo");
  assert.match(byId.get(1).enemyBadges[0].tooltip, /^Pass wins 52\.0% into Yasuo mid, 500 games\.$/);
  assert.equal(byId.get(2).enemyBadges.length, 0);
  assert.equal(byId.get(3).enemyBadges.length, 0);
  assert.equal(byId.get(4).enemyBadges.length, 0);
});

test("cross-lane counter badge requires n>=500 and shrunk edge>=4 only (without 52% WR gate)", () => {
  // Arrange: enemy Malphite (54) top vs mid.
  // Pick 517 (Sylas): n=5791, delta=-6.22 -> edge=5.726 >= 4 -> pass.
  // Pick 10: n=1000, delta=-6.0 -> edge=4.0 exactly, low fairWr 50.5 -> still passes (edge >= 4 only).
  // Pick 11: n=1000, delta=-5.9 -> edge=3.933 < 4 -> fail.
  // Pick 12: n=499, delta=-12.0 -> n < 500 -> fail.
  const table = {
    championId: 54, role: "top", vsRole: "mid", avgWinPct: 51.66,
    rows: [
      { championId: 517, winPct: 48.13, games: 5791, delta: -6.22 },
      { championId: 10, winPct: 51.16, games: 1000, delta: -6.0 },
      { championId: 11, winPct: 45.0, games: 1000, delta: -5.9 },
      { championId: 12, winPct: 40.0, games: 499, delta: -12.0 },
    ],
  };
  const input = baseInput({
    enemies: [{ championId: 54, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }],
    tables: new Map([[matchupTableKey(54, "top", "mid"), table]]),
    tierRows: [517, 10, 11, 12].map(id => tierRow(id, 50.5, 4.0)),
    curated: [11, 12].map(id => ({ championId: id, winRate: 50.5, games: 20000, flex: false })),
    names: namesOf([[517, "Sylas"], [10, "ExactEdge"], [11, "BelowEdge"], [12, "BelowGames"], [54, "Malphite"]]),
  });

  // Act
  const cards = computeDraftPicks(input);
  const byId = new Map(cards.map(c => [c.championId, c]));

  // Assert
  assert.equal(byId.get(517).enemyBadges.length, 1);
  assert.equal(byId.get(517).enemyBadges[0].isLane, false);
  assert.equal(byId.get(10).enemyBadges.length, 1);
  assert.equal(byId.get(11).enemyBadges.length, 0);
  assert.equal(byId.get(12).enemyBadges.length, 0);
});

test("weights with two possible laners normalize to <= 1 and follow assignRoles", () => {
  // Arrange: Yasuo (mid 60%, top 24%, adc 15%) and Galio (mid 74%, sup 19%, top 6%), unplaced.
  const draft = {
    allies: [], bans: [], timer: null,
    enemies: [
      { championId: 157, position: "", local: false, locked: true },
      { championId: 3, position: "", local: false, locked: true },
    ],
  };
  const lists = {
    top: [tierRow(157, 51, 2, 24000), tierRow(3, 51, 1, 6000)],
    jungle: [],
    mid: [tierRow(157, 51, 7, 60000), tierRow(3, 52, 5, 74000)],
    adc: [tierRow(157, 51, 1, 15000)],
    support: [tierRow(3, 52, 2, 19000)],
  };

  // Act
  const midLaners = enemyLanerWeights(draft, "mid", lists);
  const sum = midLaners.reduce((acc, x) => acc + x.weight, 0);

  // Assert
  assert.deepEqual(midLaners.map(x => x.championId), [3, 157]);
  assert.ok(sum > 0.7 && sum <= 1.0001, `expected sum <= 1, got ${sum}`);
  assert.ok(midLaners[0].weight > midLaners[1].weight);

  // When all 5 enemies are placed (Aatrox top, Lee jg, Kai'Sa bot), Yasuo is mid and Galio is support.
  const fullDraft = {
    ...draft,
    enemies: [
      ...draft.enemies,
      { championId: 266, position: "", local: false, locked: true },
      { championId: 64, position: "", local: false, locked: true },
      { championId: 145, position: "", local: false, locked: true },
    ],
  };
  const fullLists = {
    top: [...lists.top, tierRow(266, 51, 8, 85000)],
    jungle: [tierRow(64, 50, 9, 96000)],
    mid: lists.mid,
    adc: [...lists.adc, tierRow(145, 51, 10, 97000)],
    support: lists.support,
  };
  const resolved = enemyRoleWeights(fullDraft, fullLists);
  const yasuoMid = resolved.find(e => e.championId === 157).roles.find(r => r.role === "mid")?.weight ?? 0;
  const galioSup = resolved.find(e => e.championId === 3).roles.find(r => r.role === "support")?.weight ?? 0;
  assert.ok(yasuoMid > 0.9, `expected Yasuo mid > 0.9, got ${yasuoMid}`);
  assert.ok(galioSup > 0.9, `expected Galio support > 0.9, got ${galioSup}`);
});

test("bot and support treat both enemy bot laners as own lane with 0.6 weight on partner", () => {
  // Arrange: Support player vs locked Nautilus support (1.0) and Kai'Sa bot (1.0 -> 0.6 partner weight).
  const nautTable = {
    championId: 111, role: "support", vsRole: "support", avgWinPct: 51.66,
    rows: [{ championId: 497, winPct: 47.0, games: 2000, delta: -5.0 }],
  };
  const kaisaTable = {
    championId: 145, role: "adc", vsRole: "support", avgWinPct: 51.66,
    rows: [{ championId: 497, winPct: 48.0, games: 2000, delta: -5.0 }],
  };
  const input = baseInput({
    role: "support",
    enemies: [
      { championId: 111, locked: true, assignedRole: "support", roles: [{ role: "support", weight: 1 }] },
      { championId: 145, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: 1 }] },
    ],
    tables: new Map([
      [matchupTableKey(111, "support", "support"), nautTable],
      [matchupTableKey(145, "adc", "support"), kaisaTable],
    ]),
    tierRows: [tierRow(497, 52.0, 5.0)],
    names: namesOf([[497, "Rakan"], [111, "Nautilus"], [145, "Kai'Sa"]]),
  });

  // Act
  const [rakan] = computeDraftPicks(input);
  const edge = shrunkEdge(-5.0, 2000); // 4.0

  // Assert: both Nautilus and Kai'Sa count as in-lane, total lane score = 1.0 * 4.0 + 0.6 * 4.0 = 6.4, plus 1.5 for beating both.
  assert.equal(rakan.enemyBadges.length, 2);
  assert.ok(rakan.enemyBadges.every(b => b.isLane));
  assert.ok(Math.abs(rakan.score.lane - (edge * 1.6 + 1.5)) < 1e-9);
  assert.equal(rakan.shortReason, "Beats 2 likely laners");
});

test("combos support two and three core champions, check role match, and weight locked vs hovering", () => {
  // Arrange: extract real combos from compsData VARIATIONS.
  const combos = extractProCombos(VARIATIONS);
  // 1) Locked Jarvan IV jungle -> Orianna mid gets +3; hovering Jarvan IV -> +1.5.
  const makeMid = (allies) => computeDraftPicks(baseInput({
    role: "mid", allies, combos,
    tierRows: [tierRow(61, 50.5, 5.0), tierRow(103, 50.5, 5.0)],
    names: namesOf([[61, "Orianna"], [103, "Ahri"], [59, "Jarvan IV"], [254, "Vi"], [68, "Rumble"]]),
  }));

  // Act
  const lockedJ4 = makeMid([{ championId: 59, role: "jungle", locked: true }]);
  const hoverJ4 = makeMid([{ championId: 59, role: "jungle", locked: false }]);
  const wrongRoleJ4 = makeMid([{ championId: 59, role: "top", locked: true }]);
  // 3-core: Rumble (top) + Vi (jungle) + Ahri (mid)
  const oneCore = makeMid([{ championId: 254, role: "jungle", locked: true }]);
  const twoCores = makeMid([
    { championId: 254, role: "jungle", locked: true },
    { championId: 68, role: "top", locked: false },
  ]);

  // Assert
  assert.equal(lockedJ4[0].championId, 61);
  assert.equal(lockedJ4[0].score.combo, 3.0);
  assert.equal(lockedJ4[0].allyBadges[0].locked, true);
  assert.equal(lockedJ4[0].shortReason, "Combo with Jarvan IV");
  assert.equal(hoverJ4[0].score.combo, 1.5);
  assert.equal(hoverJ4[0].allyBadges[0].locked, false);
  assert.equal(wrongRoleJ4.length, 0, "Jarvan IV top must not trigger Orianna+J4 jungle combo");

  const ahriOne = oneCore.find(c => c.championId === 103);
  assert.equal(ahriOne.allyBadges.length, 1);
  assert.equal(ahriOne.score.combo, 3.0);

  const ahriTwo = twoCores.find(c => c.championId === 103);
  assert.equal(ahriTwo.allyBadges.length, 2, "shows one badge per matching core ally");
  assert.equal(ahriTwo.score.combo, 4.5, "locked Vi (+3) + hovering Rumble (+1.5)");
});

test("pro lane counters add a red badge when stats are thin and skip draft entries", () => {
  // Arrange
  const proCounters = extractProLaneCounters(ANSWERS, CHAMPION_IDS);
  assert.ok(proCounters.some(c => c.role === "top" && c.threatId === 126 && c.answerId === 897));
  const input = baseInput({
    role: "top",
    enemies: [{ championId: 126, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }],
    tables: new Map(), // no soloq stats loaded / thin stats
    tierRows: [tierRow(897, 50.0, 5.0)],
    proCounters,
    names: namesOf([[897, "K'Sante"], [126, "Jayce"]]),
  });

  // Act
  const [ksante] = computeDraftPicks(input);

  // Assert
  assert.equal(ksante.championId, 897);
  assert.equal(ksante.score.proCounter, 1.5);
  assert.equal(ksante.enemyBadges.length, 1);
  assert.equal(ksante.enemyBadges[0].tooltip, "K'Sante won 18 of 27 pro games into Jayce.");
});

test("deny badge fires for Malphite top / Sylas mid with real numbers and obeys rank, games, edge, and WR gates", () => {
  // Arrange: real Malphite top vs mid data (avgWr 51.66).
  // Sylas (517): vsWr 48.13, n 5791, d2 -6.22 -> edge 5.73 >= 4, allyFairWr 46.47 < 50, rank #1 -> DENY.
  // Pick 2: rank #2, edge 3.5 < 4, n 1000, allyFairWr 50.1 >= 50 -> fail WR gate.
  // Pick 3: rank #3, edge 2.9 < 3, n 3514, allyFairWr 47.6 -> fail edge gate.
  // Pick 4: rank #4 (below top 3), edge 3.1, n 2000, allyFairWr 46.0 -> fail top-3 gate.
  // Pick 5: n 999 (< 1000), d2 -9.0 -> excluded before top-3 so it cannot displace Sylas.
  const malphTable = {
    championId: 54, role: "top", vsRole: "mid", avgWinPct: 51.66,
    rows: [
      { championId: 5, winPct: 42.0, games: 999, delta: -9.0 },
      { championId: 517, winPct: 48.13, games: 5791, delta: -6.22 },
      { championId: 2, winPct: 51.76, games: 1000, delta: -5.25 },
      { championId: 3, winPct: 49.26, games: 3514, delta: -3.31 },
      { championId: 4, winPct: 47.66, games: 2000, delta: -3.2 },
    ],
  };
  const make = (locked) => computeDraftPicks(baseInput({
    role: "mid",
    allies: [{ championId: 54, role: "top", locked }],
    tables: new Map([[matchupTableKey(54, "top", "mid"), malphTable]]),
    tierRows: [517, 2, 3, 4, 5].map(id => tierRow(id, 50.5, 5.0)),
    curated: [2, 3, 4, 5].map(id => ({ championId: id, winRate: 50.5, games: 20000, flex: false })),
    names: namesOf([[54, "Malphite"], [517, "Sylas"], [2, "HighAllyWr"], [3, "LowEdge"], [4, "Rank4"], [5, "LowN"]]),
  }));

  // Act
  const locked = new Map(make(true).map(c => [c.championId, c]));
  const hovering = new Map(make(false).map(c => [c.championId, c]));

  // Assert
  const sylas = locked.get(517);
  assert.equal(sylas.allyBadges.length, 1);
  assert.equal(sylas.allyBadges[0].kind, "deny");
  assert.equal(sylas.score.deny, 1.0);
  assert.equal(hovering.get(517).score.deny, 0.5);
  assert.equal(sylas.shortReason, "Denies their Sylas");
  assert.equal(sylas.allyBadges[0].tooltip, "Malphite wins only 46.5% into Sylas mid. Take Sylas away.");
  for (const id of [2, 3, 4, 5]) assert.equal(locked.get(id).allyBadges.length, 0, `champion ${id} must not get deny`);
});

test("warning sinks below every clean pick, caps at 2, and only keeps combo/deny/curated picks", () => {
  // Arrange: enemy Yasuo mid; 3 warned picks (curated 1, combo 2, curated 3) + 1 non-curated warned pick (4) + clean pick (5).
  const yasuoTable = {
    championId: 157, role: "mid", vsRole: "mid", avgWinPct: 51.66,
    rows: [
      { championId: 1, winPct: 56.0, games: 3000, delta: 3.5 }, // fairWr 45.66 <= 48, edge -3.0 <= -2 -> warned
      { championId: 2, winPct: 55.5, games: 3000, delta: 3.0 }, // warned (has combo)
      { championId: 3, winPct: 55.0, games: 3000, delta: 2.8 }, // warned (curated)
      { championId: 4, winPct: 56.0, games: 3000, delta: 3.5 }, // warned (only cross-lane, NOT combo/deny/curated -> dropped!)
      { championId: 5, winPct: 51.0, games: 3000, delta: 0.0 }, // clean
    ],
  };
  const crossTable = {
    championId: 54, role: "top", vsRole: "mid", avgWinPct: 51.66,
    rows: [{ championId: 4, winPct: 45.0, games: 3000, delta: -6.0 }],
  };
  const input = baseInput({
    role: "mid",
    allies: [{ championId: 59, role: "jungle", locked: true }],
    enemies: [
      { championId: 157, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] },
      { championId: 54, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] },
    ],
    tables: new Map([
      [matchupTableKey(157, "mid", "mid"), yasuoTable],
      [matchupTableKey(54, "top", "mid"), crossTable],
    ]),
    tierRows: [1, 2, 3, 4, 5].map(id => tierRow(id, 51.0, 5.0)),
    curated: [1, 3, 5].map(id => ({ championId: id, winRate: 51, games: 20000, flex: false })),
    combos: [{ pickId: 2, pickRole: "mid", allyId: 59, allyRole: "jungle", winCondition: "Wombo combo.", coreSize: 2 }],
    names: namesOf([[1, "WarnA"], [2, "WarnCombo"], [3, "WarnB"], [4, "WarnDropped"], [5, "Clean"], [59, "Jarvan IV"], [157, "Yasuo"], [54, "Malphite"]]),
  });

  // Act
  const cards = computeDraftPicks(input);

  // Assert
  assert.equal(cards[0].championId, 5, "clean pick always ranks before warned picks");
  assert.equal(cards.filter(c => !!c.warning).length, 2, "at most 2 warned picks");
  assert.ok(!cards.some(c => c.championId === 4), "warned pick without combo/deny/curated is omitted");
  assert.equal(cards[1].warning.label, "Loses to Yasuo");
});

test("lane-first prevents cross-lane and deny bonuses from overturning a >= 3 point lane lead", () => {
  // Arrange: Pick A (lane edge +4.0, no cross-lane/deny, weak baseline WR -> lower total score)
  // vs Pick B (lane edge 0.0, 2 strong cross-lane counters + locked deny -> higher total score).
  // A is 4.0 >= 3.0 better in lane than B, and without B's cross-lane+deny B does not beat A.
  const midTable = {
    championId: 157, role: "mid", vsRole: "mid", avgWinPct: 50.0,
    rows: [
      { championId: 1, winPct: 45.0, games: 4500, delta: -4.4444 }, // edge = 4.0
      { championId: 2, winPct: 50.0, games: 4500, delta: 0.0 },     // edge = 0.0
    ],
  };
  const topTable = {
    championId: 54, role: "top", vsRole: "mid", avgWinPct: 50.0,
    rows: [{ championId: 2, winPct: 42.0, games: 4500, delta: -7.5 }], // cross edge 6.75 -> +1.69
  };
  const jgTable = {
    championId: 64, role: "jungle", vsRole: "mid", avgWinPct: 50.0,
    rows: [{ championId: 2, winPct: 42.0, games: 4500, delta: -7.5 }], // cross edge 6.75 -> +1.69
  };
  const allyTable = {
    championId: 516, role: "top", vsRole: "mid", avgWinPct: 50.0,
    rows: [{ championId: 2, winPct: 46.0, games: 2000, delta: -5.0 }], // deny -> +1.0
  };
  const input = baseInput({
    role: "mid",
    allies: [{ championId: 516, role: "top", locked: true }],
    enemies: [
      { championId: 157, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] },
      { championId: 54, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] },
      { championId: 64, locked: true, assignedRole: "jungle", roles: [{ role: "jungle", weight: 1 }] },
    ],
    tables: new Map([
      [matchupTableKey(157, "mid", "mid"), midTable],
      [matchupTableKey(54, "top", "mid"), topTable],
      [matchupTableKey(64, "jungle", "mid"), jgTable],
      [matchupTableKey(516, "top", "mid"), allyTable],
    ]),
    tierRows: [tierRow(1, 49.5, 5.0), tierRow(2, 52.0, 5.0)],
    curated: [{ championId: 2, winRate: 52.0, games: 20000, flex: false }],
    names: namesOf([[1, "LaneWinner"], [2, "CrossDeny"], [157, "Yasuo"], [54, "Malphite"], [64, "Lee Sin"], [516, "Ornn"]]),
  });

  // Act
  const cards = computeDraftPicks(input);

  // Assert
  assert.ok(cards.find(c => c.championId === 2).score.total > cards.find(c => c.championId === 1).score.total, "raw total would have put B ahead");
  assert.deepEqual(cards.map(c => c.championId), [1, 2], "lane-first keeps A ahead of B");
});

test("taken, unowned, low pick-rate non-curated, determinism, and max 3 badges with +n overflow", () => {
  // Arrange
  const badge = (team, id) => ({ kind: team === "ally" ? "combo" : "counter", team, targetId: id, targetName: `C${id}`, locked: true, tooltip: `Tip ${id}.` });
  const split = splitCardBadges([badge("ally", 1)], [badge("enemy", 2), badge("enemy", 3), badge("enemy", 4), badge("enemy", 5)]);
  assert.equal(split.shownAlly.length, 1);
  assert.equal(split.shownEnemy.length, 2);
  assert.equal(split.overflow.length, 2);
  assert.equal(split.overflowSide, "enemy");

  const input = baseInput({
    role: "mid",
    tierRows: [tierRow(1, 51, 5, 10000), tierRow(2, 51, 5, 10000), tierRow(3, 51, 5, 10000), tierRow(4, 51, 0.4, 1000)],
    curated: [
      { championId: 1, winRate: 51, games: 10000, flex: false, reason: "Blind 1." },
      { championId: 2, winRate: 51, games: 10000, flex: false, reason: "Blind 2." },
      { championId: 3, winRate: 51, games: 10000, flex: false, reason: "Blind 3." },
    ],
    combos: [{ pickId: 4, pickRole: "mid", allyId: 59, allyRole: "jungle", winCondition: "Combo.", coreSize: 2 }],
    allies: [{ championId: 59, role: "jungle", locked: true }],
    taken: new Set([1]),
    pickable: new Set([1, 2, 4]), // 3 is unowned
    names: namesOf([[1, "Taken"], [2, "Owned"], [3, "Unowned"], [4, "TooLowPickRate"], [59, "Jarvan IV"]]),
  });

  // Act
  const first = computeDraftPicks(input);
  const second = computeDraftPicks(input);

  // Assert
  assert.deepEqual(first.map(c => c.championId), [2]);
  assert.deepEqual(first, second, "results are deterministic");
  assert.equal(first[0].shortReason, "Safe blind pick");
  assert.equal(first[0].ariaDescription, "Blind 2.");
});

test("requiredMatchupKeys orders in-lane enemies, then allies, then cross-lane, and skips allies when banning", () => {
  const enemies = [
    { championId: 54, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] },
    { championId: 157, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] },
  ];
  const allies = [{ championId: 59, role: "jungle", locked: true }];
  assert.deepEqual(requiredMatchupKeys("mid", allies, enemies, false).map(r => r.key), ["157:mid:mid", "59:jungle:mid", "54:top:mid"]);
  assert.deepEqual(requiredMatchupKeys("mid", allies, enemies, true).map(r => r.key), ["157:mid:mid", "54:top:mid"]);

  const draft = { allies: [{ championId: 59, position: "jungle", local: false, locked: true }, { championId: 61, position: "middle", local: true, locked: false }], enemies: [], bans: [], timer: null };
  assert.deepEqual(draftAllies(draft), [{ championId: 59, role: "jungle", locked: true }]);
});

test("solo queue win rate costs a curated, combo or pro pick at most one point", () => {
  // Arrange: both win 44% of games in a lane that averages about 51%.
  const tierRows = [tierRow(1, 44), tierRow(2, 44), tierRow(3, 54, 10, 400000)];
  const combos = [{ pickId: 2, pickRole: "mid", allyId: 59, allyRole: "jungle", winCondition: "Together.", coreSize: 2 }];
  const enemies = [{ championId: 99, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] }];
  const table = { championId: 99, role: "mid", vsRole: "mid", avgWinPct: 51.66, rows: [1, 2].map(championId => ({ championId, winPct: 44, games: 5000, delta: -4 })) };
  // Act
  const picks = computeDraftPicks(baseInput({ tierRows, combos, enemies, allies: [{ championId: 59, role: "jungle", locked: true }], tables: new Map([["99:mid:mid", table]]) }));
  const strength = id => picks.find(pick => pick.championId === id).score.strength;
  // Assert
  assert.equal(strength(1), -2.5);
  assert.equal(strength(2), -1);
});

test("an unlikely lane earns no badge, and a known laner ends the blind pick label", () => {
  // Arrange
  const at = (role, weight, delta = -8) => computeDraftPicks(baseInput({
    tierRows: [tierRow(1)], curated: [{ championId: 1, winRate: 51, games: 900, flex: false }],
    enemies: [{ championId: 99, locked: true, assignedRole: role, roles: [{ role, weight }] }],
    tables: new Map([[`99:${role}:mid`, { championId: 99, role, vsRole: "mid", avgWinPct: 51.66, rows: [{ championId: 1, winPct: delta < 0 ? 44 : 51, games: 5000, delta }] }]]),
  }))[0];
  // Act & Assert
  assert.equal(at("mid", 0.14).enemyBadges.length, 0);
  assert.equal(at("mid", 0.15).enemyBadges.length, 1);
  assert.equal(at("top", 0.34).enemyBadges.length, 0);
  assert.equal(at("top", 0.35).enemyBadges.length, 1);
  assert.equal(at("mid", 0.49, 0).shortReason, "Safe blind pick");
  assert.equal(at("mid", 0.5, 0).shortReason, "Solid overall pick");
  assert.equal(at("mid", 0.5, 2.3).shortReason, "Weaker in this lane");
});

test("beating every likely laner counts extra, beating only some or the only one does not", () => {
  // Arrange: pick 1 beats both enemies, pick 2 beats only the first.
  const enemy = (championId, weight) => ({ championId, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight }] });
  const table = (championId, ids) => [`${championId}:mid:mid`, { championId, role: "mid", vsRole: "mid", avgWinPct: 51.66, rows: ids.map(id => ({ championId: id, winPct: 46, games: 9500, delta: -4 })) }];
  const lane = (enemies, tables) => new Map(computeDraftPicks(baseInput({ tierRows: [tierRow(1), tierRow(2)], enemies, tables: new Map(tables) })).map(pick => [pick.championId, pick.score.lane]));
  // Act
  const both = lane([enemy(98, 0.5), enemy(99, 0.5)], [table(98, [1, 2]), table(99, [1])]);
  const unlikely = lane([enemy(98, 0.86), enemy(99, 0.14)], [table(98, [1, 2]), table(99, [1])]);
  const only = lane([enemy(98, 1)], [table(98, [1, 2])]);
  // Assert: edge is 4 * 9500 / 10000 = 3.8.
  assert.ok(Math.abs(both.get(1) - (3.8 + 1.5)) < 1e-9);
  assert.ok(Math.abs(both.get(2) - 1.9) < 1e-9);
  assert.ok(Math.abs(unlikely.get(1) - 3.8) < 1e-9);
  assert.ok(Math.abs(only.get(1) - 3.8) < 1e-9);
});
