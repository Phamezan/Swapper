import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeDraftPicks,
  draftAllies,
  ENCHANTER_SUPPORT_IDS,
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
// Fixed reviews, so editing counterTexts.json cannot change what these tests prove.
const REVIEWED = new Map([
  { id: "ksante-rumble", verdict: "keep", text: "{a:68:Q} melts through {a:897:W} in lane trades and {a:68:R} zones him off waves." },
  { id: "yunara-ashe", verdict: "conditional", need: { support: "enchanter" }, text: "{a:22:P} slows let Ashe run down Yunara and {a:22:R} locks her in place." },
  { id: "jayce-ksante", verdict: "keep", text: "{a:897:W} cannot be displaced by {a:126:E}." },
].map(review => [review.id, review]));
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
  assert.equal(byId.get(1).enemyBadges[0].tooltip, "Good into Yasuo mid.");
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

test("combo, poke, weakside and style kinds follow points, reasons, badges, engage gate, and cap", () => {
  // Arrange: extract real pairs from compsData VARIATIONS + comboTexts.json.
  const combos = extractProCombos(VARIATIONS);
  // 1) Combo: locked Jarvan IV jungle -> Orianna mid (+3); hovering -> +1.5; wrong role -> none.
  const makeMid = (allies) => computeDraftPicks(baseInput({
    role: "mid", allies, combos,
    tierRows: [tierRow(61, 50.5, 5.0), tierRow(103, 50.5, 5.0)],
    names: namesOf([[61, "Orianna"], [103, "Ahri"], [59, "Jarvan IV"], [254, "Vi"], [68, "Rumble"]]),
  }));

  // Act
  const lockedJ4 = makeMid([{ championId: 59, role: "jungle", locked: true }]);
  const hoverJ4 = makeMid([{ championId: 59, role: "jungle", locked: false }]);
  const wrongRoleJ4 = makeMid([{ championId: 59, role: "top", locked: true }]);

  // Assert: combo kind
  assert.equal(lockedJ4[0].championId, 61);
  assert.equal(lockedJ4[0].score.combo, 3.0);
  assert.equal(lockedJ4[0].allyBadges[0].kind, "combo");
  assert.equal(lockedJ4[0].allyBadges[0].locked, true);
  assert.equal(lockedJ4[0].shortReason, "Combo with Jarvan IV");
  assert.ok(!lockedJ4[0].allyBadges[0].tooltip.includes("{a:"), "badge tooltip is plain text");
  assert.ok(lockedJ4[0].allyBadges[0].tooltip.includes("Orianna E"), "token formatted as champion name + key");
  assert.ok(lockedJ4[0].allyBadges[0].tooltipTokens.includes("{a:61:E}"), "raw tokens preserved for icon rendering");
  assert.equal(hoverJ4[0].score.combo, 1.5);
  assert.equal(hoverJ4[0].allyBadges[0].locked, false);
  assert.equal(wrongRoleJ4.length, 0, "Jarvan IV top must not trigger Orianna+J4 jungle combo");

  // 2) Style gives nothing: Rumble+Vi+Ahri and Ambessa+Lee Sin are style now -> no badge, no points, no candidate.
  const styleMid = computeDraftPicks(baseInput({
    role: "mid",
    allies: [{ championId: 68, role: "top", locked: true }],
    combos,
    tierRows: [tierRow(103, 50.5, 5.0)],
    names: namesOf([[103, "Ahri"], [68, "Rumble"]]),
  }));
  assert.equal(styleMid.length, 0, "style variation must not add a candidate");
  const styleTop = computeDraftPicks(baseInput({
    role: "top",
    allies: [{ championId: 64, role: "jungle", locked: true }],
    combos,
    tierRows: [tierRow(799, 50.5, 5.0)],
    curated: [{ championId: 799, winRate: 50.5, games: 20000, flex: false }],
    names: namesOf([[799, "Ambessa"], [64, "Lee Sin"]]),
  }));
  assert.equal(styleTop[0].allyBadges.length, 0, "style variation gives no badge");
  assert.equal(styleTop[0].score.combo, 0, "style variation gives 0 points");

  // 3) Poke: Ezreal + Karma gives half combo points (+1.5 locked / +0.75 hovering) in both directions.
  const supWithEzLocked = computeDraftPicks(baseInput({
    role: "support",
    allies: [{ championId: 81, role: "adc", locked: true }],
    combos,
    tierRows: [tierRow(43, 50.5, 5.0), tierRow(147, 50.5, 5.0)],
    names: namesOf([[81, "Ezreal"], [43, "Karma"], [147, "Seraphine"]]),
  }));
  const karma = supWithEzLocked.find(c => c.championId === 43);
  assert.equal(karma.allyBadges[0].kind, "poke");
  assert.equal(karma.score.combo, 1.5);
  assert.equal(karma.shortReason, "Poke lane with Ezreal");
  const seraphine = supWithEzLocked.find(c => c.championId === 147);
  assert.equal(seraphine.shortReason, "Poke lane with Ezreal");

  const botWithSeraHover = computeDraftPicks(baseInput({
    role: "adc",
    allies: [{ championId: 147, role: "support", locked: false }],
    combos,
    tierRows: [tierRow(81, 50.5, 5.0)],
    names: namesOf([[81, "Ezreal"], [147, "Seraphine"]]),
  }));
  assert.equal(botWithSeraHover[0].allyBadges[0].kind, "poke");
  assert.equal(botWithSeraHover[0].score.combo, 0.75);
  assert.equal(botWithSeraHover[0].shortReason, "Poke lane with Seraphine");
  assert.ok(botWithSeraHover[0].shortReason.length <= 24);

  // 4) Weakside: Ziggs + Shen requires another ally in top/jungle/mid who is engage/dive (hovering counts; bot lane does not).
  const supWithZiggs = (extraAllies) => computeDraftPicks(baseInput({
    role: "support",
    allies: [{ championId: 115, role: "adc", locked: true }, ...extraAllies],
    combos,
    tierRows: [tierRow(98, 50.5, 5.0)],
    names: namesOf([[115, "Ziggs"], [98, "Shen"], [59, "Jarvan IV"], [950, "Naafiri"], [164, "Camille"]]),
  }));
  assert.equal(supWithZiggs([]).length, 0, "weakside does not trigger without an engage ally");
  assert.equal(supWithZiggs([{ championId: 164, role: "adc", locked: true }]).length, 0, "engage in bot lane does not count");
  assert.equal(supWithZiggs([{ championId: 164, role: "support", locked: true }]).length, 0, "engage in support does not count");
  const shenWithHoverEngage = supWithZiggs([{ championId: 950, role: "jungle", locked: false }]);
  assert.equal(shenWithHoverEngage[0].championId, 98);
  assert.equal(shenWithHoverEngage[0].allyBadges[0].kind, "weakside");
  assert.equal(shenWithHoverEngage[0].score.combo, 1.5);
  assert.equal(shenWithHoverEngage[0].shortReason, "Weakside with Ziggs");
  const ziggsWithShenAndEngage = computeDraftPicks(baseInput({
    role: "adc",
    allies: [{ championId: 98, role: "support", locked: false }, { championId: 59, role: "jungle", locked: true }],
    combos,
    tierRows: [tierRow(115, 50.5, 5.0)],
    names: namesOf([[115, "Ziggs"], [98, "Shen"], [59, "Jarvan IV"]]),
  }));
  assert.equal(ziggsWithShenAndEngage[0].allyBadges[0].kind, "weakside");
  assert.equal(ziggsWithShenAndEngage[0].score.combo, 0.75);
  assert.equal(ziggsWithShenAndEngage[0].shortReason, "Weakside with Shen");

  // A listed pair ignores the pick-rate minimum (Shen support is under 1%) but still needs a tier row.
  const rareShen = (tierRows) => computeDraftPicks(baseInput({
    role: "support",
    allies: [{ championId: 115, role: "adc", locked: true }, { championId: 59, role: "jungle", locked: true }],
    combos,
    tierRows,
    names: namesOf([[115, "Ziggs"], [98, "Shen"], [59, "Jarvan IV"]]),
  }));
  assert.equal(rareShen([tierRow(98, 50.5, 0.64)])[0]?.championId, 98);
  assert.equal(rareShen([]).length, 0);

  // 5) Cap of 2 covers all kinds (combo + poke + weakside -> only top 2 counted) and reason precedence: combo > poke > weakside.
  const multiCombos = [
    { pickId: 10, pickRole: "support", allyId: 1, allyRole: "top", kind: "weakside", text: "Weak {a:1:R}." },
    { pickId: 10, pickRole: "support", allyId: 2, allyRole: "mid", kind: "poke", text: "Poke {a:2:Q}." },
    { pickId: 10, pickRole: "support", allyId: 3, allyRole: "adc", kind: "combo", text: "Combo {a:3:R}." },
  ];
  const capped = computeDraftPicks(baseInput({
    role: "support",
    allies: [
      { championId: 1, role: "top", locked: true },
      { championId: 2, role: "mid", locked: true },
      { championId: 3, role: "adc", locked: true },
      { championId: 59, role: "jungle", locked: true },
    ],
    combos: multiCombos,
    tierRows: [tierRow(10, 50.5, 5.0)],
    names: namesOf([[10, "Pick"], [1, "TopA"], [2, "MidB"], [3, "BotC"], [59, "Jarvan IV"]]),
  }));
  assert.equal(capped[0].allyBadges.length, 3);
  assert.equal(capped[0].score.combo, 4.5, "cap of 2 counts combo (+3) and poke (+1.5), not the 3rd");
  assert.equal(capped[0].shortReason, "Combo with BotC");
});

test("pro lane counters use reviewed keep/conditional/drop texts, override stat text, and ignore answer games/winRate", () => {
  // Arrange: real ANSWERS + REVIEWED (ksante-rumble is kept, yunara-ashe is conditional, unlisted pairs yield nothing).
  const proCounters = extractProLaneCounters(ANSWERS, CHAMPION_IDS, REVIEWED);
  const rumbleVsKsante = proCounters.find(c => c.role === "top" && c.threatId === 897 && c.answerId === 68);
  assert.ok(rumbleVsKsante, "kept ksante-rumble is extracted");
  assert.equal("games" in rumbleVsKsante, false, "games is not carried on ProLaneCounter");
  assert.equal("wins" in rumbleVsKsante, false, "wins is not carried on ProLaneCounter");

  // 1) Keep: reviewed text with ability tokens replaces statistical text when both match the same enemy.
  const ksanteTable = {
    championId: 897, role: "top", vsRole: "top", avgWinPct: 51.66,
    rows: [{ championId: 68, winPct: 46.0, games: 2500, delta: -4.5 }],
  };
  const [rumble] = computeDraftPicks(baseInput({
    role: "top",
    enemies: [{ championId: 897, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }],
    tables: new Map([[matchupTableKey(897, "top", "top"), ksanteTable]]),
    tierRows: [tierRow(68, 50.0, 5.0)],
    proCounters,
    names: namesOf([[68, "Rumble"], [897, "K'Sante"]]),
  }));
  assert.equal(rumble.championId, 68);
  assert.equal(rumble.score.proCounter, 1.5);
  assert.equal(rumble.enemyBadges.length, 1, "one badge when both stat and reviewed pro counter match");
  assert.ok(rumble.enemyBadges[0].tooltipTokens?.includes("{a:"), "reviewed pro counter provides tooltipTokens");
  assert.ok(!rumble.enemyBadges[0].tooltip.includes("{a:"), "plain tooltip resolves tokens");
  assert.notEqual(rumble.enemyBadges[0].tooltip, "Good into K'Sante top.");

  // 2) Drop gives no badge, no points, and no candidate; conditional fires only when its need is met.
  const customAnswers = [
    { id: "a-keep", kind: "lane", role: "mid", threat: ["Ahri"], answer: ["Orianna"], games: 12, winRate: 0.65 },
    { id: "a-cond", kind: "lane", role: "bot", threat: ["Yunara"], answer: ["Jinx"], games: 9, winRate: 0.7 },
    { id: "a-drop", kind: "lane", role: "mid", threat: ["Ahri"], answer: ["Syndra"], games: 30, winRate: 0.9 },
  ];
  const customTexts = new Map([
    ["a-keep", { id: "a-keep", verdict: "keep", text: "{a:61:Q} zones Ahri off the wave." }],
    ["a-cond", { id: "a-cond", verdict: "conditional", need: { support: "enchanter" }, text: "{a:222:Q} outranges Yunara with peel." }],
    ["a-drop", { id: "a-drop", verdict: "drop", text: "Dropped counter text." }],
  ]);
  const extracted = extractProLaneCounters(customAnswers, CHAMPION_IDS, customTexts);
  assert.equal(extracted.some(c => c.answerId === 134), false, "drop is excluded by extractProLaneCounters");

  const midPicks = computeDraftPicks(baseInput({
    role: "mid",
    enemies: [{ championId: 103, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] }],
    tierRows: [tierRow(61, 50.0, 5.0), tierRow(134, 50.0, 5.0)],
    proCounters: extracted,
    names: namesOf([[61, "Orianna"], [134, "Syndra"], [103, "Ahri"]]),
  }));
  assert.deepEqual(midPicks.map(c => c.championId), [61], "dropped pair gives no candidate, points, or badge");
  assert.equal(midPicks[0].enemyBadges[0].tooltip, "Orianna Q zones Ahri off the wave.");

  const botNoEnchanter = computeDraftPicks(baseInput({
    role: "adc",
    allies: [{ championId: 111, role: "support", locked: true }],
    enemies: [{ championId: 804, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: 1 }] }],
    tierRows: [tierRow(222, 50.0, 5.0)],
    proCounters: extracted,
    names: namesOf([[222, "Jinx"], [804, "Yunara"], [111, "Nautilus"], [147, "Seraphine"]]),
  }));
  assert.equal(botNoEnchanter.length, 0, "conditional counter hidden when need is not met");

  const botWithEnchanter = computeDraftPicks(baseInput({
    role: "adc",
    allies: [{ championId: 147, role: "support", locked: false }],
    enemies: [{ championId: 804, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: 1 }] }],
    tierRows: [tierRow(222, 50.0, 5.0)],
    proCounters: extracted,
    names: namesOf([[222, "Jinx"], [804, "Yunara"], [147, "Seraphine"]]),
  }));
  assert.equal(botWithEnchanter.length, 1, "conditional counter fires when need is met");
  assert.equal(botWithEnchanter[0].score.proCounter, 1.5);
  assert.equal(botWithEnchanter[0].enemyBadges[0].tooltip, "Jinx Q outranges Yunara with peel.");

  // A conditional counter can also need one champion: Xayah into Lucian only next to Rakan.
  const xayahCounters = extractProLaneCounters(ANSWERS, CHAMPION_IDS, new Map([["lucian-xayah", { id: "lucian-xayah", verdict: "conditional", need: { support: 497 }, text: "{a:498:R} dodges {a:236:R}." }]]));
  const xayahWith = supportId => computeDraftPicks(baseInput({
    role: "adc",
    allies: supportId ? [{ championId: supportId, role: "support", locked: false }] : [],
    enemies: [{ championId: 236, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: 1 }] }],
    tierRows: [tierRow(498, 50.5, 5.0)],
    proCounters: xayahCounters,
    names: namesOf([[498, "Xayah"], [236, "Lucian"], [497, "Rakan"], [111, "Nautilus"]]),
  })).find(c => c.championId === 498)?.score.proCounter ?? 0;
  assert.deepEqual([xayahWith(497), xayahWith(111), xayahWith(0)], [1.5, 0, 0]);

  // A reviewed counter ignores the pick-rate minimum (Galio top is under 1%) but still needs a tier row.
  const galioCounters = extractProLaneCounters(ANSWERS, CHAMPION_IDS, new Map([["rumble-galio", { id: "rumble-galio", verdict: "keep", text: "{a:3:W} soaks {a:68:Q}." }]]));
  const galioInto = (enemyId, tierRows) => computeDraftPicks(baseInput({
    role: "top",
    enemies: [{ championId: enemyId, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }],
    tierRows,
    proCounters: galioCounters,
    names: namesOf([[3, "Galio"], [68, "Rumble"], [122, "Darius"]]),
  })).some(c => c.championId === 3);
  assert.deepEqual([galioInto(68, [tierRow(3, 50.5, 0.4)]), galioInto(68, []), galioInto(122, [tierRow(3, 50.5, 0.4)])], [true, false, false]);

  // 3) Mutating games and winRate (and order) in answersData must not change Recommended score, order, or text.
  const mutatedAnswers = [...ANSWERS].reverse().map(a => ({ ...a, games: 0, winRate: 0.01 }));
  const fromReal = computeDraftPicks(baseInput({
    role: "top",
    enemies: [{ championId: 897, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }],
    tierRows: [tierRow(68, 50.0, 5.0)],
    proCounters: extractProLaneCounters(ANSWERS, CHAMPION_IDS, REVIEWED),
    names: namesOf([[68, "Rumble"], [897, "K'Sante"]]),
  }));
  const fromMutated = computeDraftPicks(baseInput({
    role: "top",
    enemies: [{ championId: 897, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }],
    tierRows: [tierRow(68, 50.0, 5.0)],
    proCounters: extractProLaneCounters(mutatedAnswers, CHAMPION_IDS, REVIEWED),
    names: namesOf([[68, "Rumble"], [897, "K'Sante"]]),
  }));
  assert.deepEqual(fromMutated, fromReal, "answersData games/winRate/order do not affect Recommended");
});

test("K'Sante (897) is only recommended in top with a stat lane counter and known tank data showing no ally tank", () => {
  // Arrange: enemy Jayce (126) top; stat table where K'Sante (897) beats Jayce in lane.
  const jayceTable = {
    championId: 126, role: "top", vsRole: "top", avgWinPct: 51.66,
    rows: [{ championId: 897, winPct: 47.0, games: 1500, delta: -4.0 }],
  };
  const crossTable = {
    championId: 157, role: "mid", vsRole: "top", avgWinPct: 51.66,
    rows: [{ championId: 897, winPct: 44.0, games: 1500, delta: -7.0 }],
  };
  const tanks = new Set([516, 113, 201, 897]); // Ornn, Sejuani, Braum, K'Sante
  const common = {
    role: "top",
    tierRows: [tierRow(897, 48.0, 5.0)],
    curated: [{ championId: 897, winRate: 48.0, games: 20000, flex: false, reason: "Blind K'Sante." }],
    combos: [{ pickId: 897, pickRole: "top", allyId: 59, allyRole: "jungle", kind: "combo", text: "{a:59:R} {a:897:E}" }],
    proCounters: extractProLaneCounters(ANSWERS, CHAMPION_IDS, REVIEWED),
    names: namesOf([[897, "K'Sante"], [126, "Jayce"], [59, "Jarvan IV"], [113, "Sejuani"], [201, "Braum"], [103, "Ahri"], [157, "Yasuo"]]),
  };
  const jayceEnemy = [{ championId: 126, locked: true, assignedRole: "top", roles: [{ role: "top", weight: 1 }] }];

  // Act & Assert 1: curated + combo + pro counter without stat lane counter -> excluded.
  assert.equal(computeDraftPicks(baseInput({ ...common, allies: [{ championId: 59, role: "jungle", locked: true }], enemies: jayceEnemy, tanks })).length, 0);

  // Act & Assert 2: stat lane counter present, but tanks unknown (null / omitted) -> excluded.
  assert.equal(computeDraftPicks(baseInput({ ...common, enemies: jayceEnemy, tables: new Map([[matchupTableKey(126, "top", "top"), jayceTable]]), tanks: null })).length, 0);
  assert.equal(computeDraftPicks(baseInput({ ...common, enemies: jayceEnemy, tables: new Map([[matchupTableKey(126, "top", "top"), jayceTable]]) })).length, 0);

  // Act & Assert 3: stat lane counter present, but locked or hovering ally tank -> excluded.
  assert.equal(computeDraftPicks(baseInput({ ...common, allies: [{ championId: 113, role: "jungle", locked: true }], enemies: jayceEnemy, tables: new Map([[matchupTableKey(126, "top", "top"), jayceTable]]), tanks })).length, 0);
  assert.equal(computeDraftPicks(baseInput({ ...common, allies: [{ championId: 201, role: "support", locked: false }], enemies: jayceEnemy, tables: new Map([[matchupTableKey(126, "top", "top"), jayceTable]]), tanks })).length, 0);

  // Act & Assert 4: cross-lane stat counter only (no own-lane counter) -> excluded.
  assert.equal(computeDraftPicks(baseInput({
    ...common,
    enemies: [{ championId: 157, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] }],
    tables: new Map([[matchupTableKey(157, "mid", "top"), crossTable]]),
    tanks,
  })).length, 0);

  // Act & Assert 5: wrong role (mid) even with stat lane counter and no ally tank -> excluded.
  const midTable = { championId: 126, role: "mid", vsRole: "mid", avgWinPct: 51.66, rows: [{ championId: 897, winPct: 47.0, games: 1500, delta: -4.0 }] };
  assert.equal(computeDraftPicks(baseInput({
    ...common, role: "mid",
    enemies: [{ championId: 126, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] }],
    tables: new Map([[matchupTableKey(126, "mid", "mid"), midTable]]),
    tanks,
  })).length, 0);

  // Act & Assert 6: top + stat lane counter + no other ally tank (even when you hover K'Sante) -> included with "Team needs frontline" and enemy badge.
  const qualified = computeDraftPicks(baseInput({
    ...common,
    allies: [{ championId: 103, role: "mid", locked: true }, { championId: 897, role: "top", locked: false }],
    myChampionId: 897,
    enemies: jayceEnemy,
    tables: new Map([[matchupTableKey(126, "top", "top"), jayceTable]]),
    tanks,
  }));
  assert.equal(qualified.length, 1);
  assert.equal(qualified[0].championId, 897);
  assert.equal(qualified[0].shortReason, "Team needs frontline");
  assert.equal(qualified[0].enemyBadges.length, 1);
  assert.equal(qualified[0].enemyBadges[0].targetName, "Jayce");
  assert.equal(qualified[0].allyBadges.length, 0, "combo badges are not applied to restricted pick");
  assert.equal(qualified[0].score.proCounter, 0, "a pro counter gives K'Sante no points even when he is shown");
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
  assert.equal(sylas.allyBadges[0].tooltip, "Sylas is one of Malphite's worst matchups. Take Sylas away.");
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
    combos: [{ pickId: 2, pickRole: "mid", allyId: 59, allyRole: "jungle", kind: "combo", text: "Wombo combo." }],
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
    taken: new Set([1]),
    pickable: new Set([1, 2, 4]), // 3 is unowned
    names: namesOf([[1, "Taken"], [2, "Owned"], [3, "Unowned"], [4, "TooLowPickRate"], [54, "Malphite"]]),
  });

  // Act
  const first = computeDraftPicks(input);
  const countered = {
    ...input,
    enemies: [{ championId: 54, locked: true, assignedRole: "mid", roles: [{ role: "mid", weight: 1 }] }],
    tables: new Map([["54:mid:mid", { championId: 54, role: "mid", vsRole: "mid", avgWinPct: 50, rows: [{ championId: 4, winPct: 40, games: 20000, delta: -10 }] }]]),
  };
  const lowPickRate = computeDraftPicks(countered);
  const normalPickRate = computeDraftPicks({ ...countered, tierRows: [...input.tierRows.slice(0, 3), tierRow(4, 51, 5, 1000)] });
  const second = computeDraftPicks(input);

  // Assert
  assert.deepEqual(first.map(c => c.championId), [2]);
  assert.ok(!lowPickRate.some(c => c.championId === 4), "a counter below the pick-rate minimum stays hidden");
  assert.ok(normalPickRate.some(c => c.championId === 4), "the same counter shows above the minimum");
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
  const combos = [{ pickId: 2, pickRole: "mid", allyId: 59, allyRole: "jungle", kind: "combo", text: "Together." }];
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

test("no tooltip, warning label, or ariaDescription contains a percentage or record across all badge types (locked and hovering)", () => {
  // Arrange: drive computeDraftPicks with own-lane counters, cross-lane counters, denies, warnings, and pro counters.
  const forbidden = /\d+(\.\d+)?%|\d+\s+of\s+\d+|\bgames?\b|win ?rate|wins\b|won\b|—/i;
  const run = (locked) => {
    const tables = new Map([
      [matchupTableKey(804, "adc", "adc"), {
        championId: 804, role: "adc", vsRole: "adc", avgWinPct: 51.66,
        rows: [
          { championId: 51, winPct: 47.0, games: 4120, delta: -3.5 },  // own-lane counter
          { championId: 145, winPct: 56.5, games: 9000, delta: 4.0 },  // warning
        ],
      }],
      [matchupTableKey(254, "jungle", "adc"), {
        championId: 254, role: "jungle", vsRole: "adc", avgWinPct: 51.66,
        rows: [{ championId: 51, winPct: 45.0, games: 2000, delta: -6.0 }], // cross-lane counter
      }],
      [matchupTableKey(103, "mid", "adc"), {
        championId: 103, role: "mid", vsRole: "adc", avgWinPct: 51.66,
        rows: [{ championId: 51, winPct: 46.0, games: 3000, delta: -6.0 }], // deny for ally Ahri
      }],
    ]);
    return computeDraftPicks(baseInput({
      role: "adc",
      allies: [
        { championId: 103, role: "mid", locked },
        { championId: 147, role: "support", locked },
      ],
      enemies: [
        { championId: 804, locked, assignedRole: "adc", roles: [{ role: "adc", weight: 1 }] },
        { championId: 254, locked, assignedRole: "jungle", roles: [{ role: "jungle", weight: 1 }] },
      ],
      tables,
      tierRows: [tierRow(51, 52.0, 8.0), tierRow(145, 50.0, 10.0), tierRow(22, 50.5, 6.0)],
      curated: [
        { championId: 51, winRate: 52.0, games: 20000, flex: false, reason: "Long range controls lane space." },
        { championId: 145, winRate: 50.0, games: 20000, flex: false, reason: "Flexible scaling carry." },
      ],
      proCounters: extractProLaneCounters(ANSWERS, CHAMPION_IDS, REVIEWED),
      names: namesOf([[51, "Caitlyn"], [145, "Kai'Sa"], [22, "Ashe"], [804, "Yunara"], [254, "Vi"], [103, "Ahri"], [147, "Seraphine"]]),
    }));
  };

  for (const locked of [true, false]) {
    const cards = run(locked);
    assert.ok(cards.length >= 3, "expected counter, warned, and pro-counter cards");
    const caitlyn = cards.find(c => c.championId === 51);
    assert.ok(caitlyn.enemyBadges.some(b => b.tooltip === "Good into Yunara bot."));
    assert.ok(caitlyn.enemyBadges.some(b => b.tooltip === "Good into Vi jungle."));
    assert.ok(caitlyn.allyBadges.some(b => b.tooltip === "Caitlyn is one of Ahri's worst matchups. Take Caitlyn away."));
    const kaisa = cards.find(c => c.championId === 145);
    assert.equal(kaisa.warning.label, "Loses to Yunara");
    assert.equal("tooltip" in kaisa.warning, false, "warning chip carries no tooltip");
    assert.ok(kaisa.ariaDescription.includes("Loses to Yunara bot."), "warning keeps short sentence in ariaDescription");
    for (const card of cards) {
      for (const badge of [...card.allyBadges, ...card.enemyBadges]) {
        assert.doesNotMatch(badge.tooltip, forbidden, `badge tooltip clean: ${badge.tooltip}`);
        assert.equal("winPct" in badge, false, "badge drops unused winPct");
        assert.equal("games" in badge, false, "badge drops unused games");
      }
      if (card.warning) assert.doesNotMatch(card.warning.label, forbidden);
      assert.doesNotMatch(card.ariaDescription, forbidden, `ariaDescription clean: ${card.ariaDescription}`);
      assert.doesNotMatch(card.shortReason, forbidden, `shortReason clean: ${card.shortReason}`);
    }
  }
});

test("Ashe (22) bot requires a locked or hovering enchanter support; Ashe support is unaffected", () => {
  // Arrange: check ENCHANTER_SUPPORT_IDS against CHAMPION_IDS.
  const expectedNames = ["Seraphine", "Lulu", "Janna", "Nami", "Karma", "Milio", "Soraka", "Sona", "Yuumi", "Renata Glasc"];
  assert.deepEqual(
    [...ENCHANTER_SUPPORT_IDS].sort((a, b) => a - b),
    expectedNames.map(n => CHAMPION_IDS[n]).sort((a, b) => a - b),
    "ENCHANTER_SUPPORT_IDS matches the 10 enchanters in CHAMPION_IDS",
  );

  // Give Ashe every possible route: curated blind, stat own-lane counter, cross-lane counter, pro counter, deny, combo.
  const yunaraTable = {
    championId: 804, role: "adc", vsRole: "adc", avgWinPct: 51.66,
    rows: [{ championId: 22, winPct: 45.0, games: 3000, delta: -5.0 }],
  };
  const crossTable = {
    championId: 254, role: "jungle", vsRole: "adc", avgWinPct: 51.66,
    rows: [{ championId: 22, winPct: 44.0, games: 2000, delta: -6.0 }],
  };
  const allyTable = {
    championId: 103, role: "mid", vsRole: "adc", avgWinPct: 51.66,
    rows: [{ championId: 22, winPct: 45.0, games: 2500, delta: -6.0 }],
  };
  const common = {
    role: "adc",
    enemies: [
      { championId: 804, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: 1 }] },
      { championId: 254, locked: true, assignedRole: "jungle", roles: [{ role: "jungle", weight: 1 }] },
    ],
    tables: new Map([
      [matchupTableKey(804, "adc", "adc"), yunaraTable],
      [matchupTableKey(254, "jungle", "adc"), crossTable],
      [matchupTableKey(103, "mid", "adc"), allyTable],
    ]),
    tierRows: [tierRow(22, 51.0, 6.0)],
    curated: [{ championId: 22, winRate: 51.0, games: 20000, flex: false, reason: "Long-range farming and engage arrow." }],
    combos: [
      ...extractProCombos(VARIATIONS),
      { pickId: 22, pickRole: "adc", allyId: 111, allyRole: "support", kind: "combo", text: "Test combo." },
    ],
    proCounters: extractProLaneCounters(ANSWERS, CHAMPION_IDS, REVIEWED),
    names: namesOf([[22, "Ashe"], [804, "Yunara"], [254, "Vi"], [103, "Ahri"], [111, "Nautilus"], [147, "Seraphine"]]),
  };

  // Act & Assert 1: hidden with no support (even as curated blind pick with stat/pro/deny/cross-lane).
  assert.equal(computeDraftPicks(baseInput({ ...common, allies: [{ championId: 103, role: "mid", locked: true }] })).length, 0);
  // Pure curated blind list with no enemies and no support -> hidden.
  assert.equal(computeDraftPicks(baseInput({
    role: "adc",
    tierRows: [tierRow(22, 51.0, 6.0)],
    curated: common.curated,
    names: common.names,
  })).length, 0, "Ashe hidden as curated blind pick without an enchanter");

  // Act & Assert 2: hidden with an engage support (Nautilus 111), and hidden when enchanter is in mid instead of support.
  assert.equal(computeDraftPicks(baseInput({ ...common, allies: [{ championId: 111, role: "support", locked: true }] })).length, 0);
  assert.equal(computeDraftPicks(baseInput({ ...common, allies: [{ championId: 147, role: "mid", locked: true }] })).length, 0);

  // Act & Assert 3: shown with hovering Seraphine support and locked Seraphine support, scoring and reading normally.
  for (const locked of [false, true]) {
    const picks = computeDraftPicks(baseInput({
      ...common,
      allies: [{ championId: 147, role: "support", locked }],
    }));
    assert.equal(picks.length, 1, `Ashe shown with ${locked ? "locked" : "hovering"} Seraphine`);
    assert.equal(picks[0].championId, 22);
    assert.equal(picks[0].curatedReason, "Long-range farming and engage arrow.");
    assert.ok(picks[0].score.proCounter > 0, "with enchanter, Ashe gets pro counter points");
    assert.ok(picks[0].enemyBadges.some(b => b.targetId === 804 && b.tooltipTokens), "with enchanter, Ashe gets reviewed pro counter badge");
  }

  // Act & Assert 4: Ashe support is unaffected even with no enchanter ally.
  const supPicks = computeDraftPicks(baseInput({
    role: "support",
    allies: [{ championId: 222, role: "adc", locked: true }],
    tierRows: [tierRow(22, 50.5, 3.0)],
    curated: [{ championId: 22, winRate: 50.5, games: 10000, flex: false, reason: "Poke support." }],
    names: namesOf([[22, "Ashe"], [222, "Jinx"]]),
  }));
  assert.equal(supPicks.length, 1, "Ashe support unaffected");
  assert.equal(supPicks[0].championId, 22);
});
