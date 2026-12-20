import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { CHAMPION_NAMES, COUNTER_TEXTS, COUNTER_TEXT_BY_ID, REVIEWED_ANSWERS, STYLES, VARIATIONS } from "./compsData.ts";
import {
  COMP_COUNTERS_DATA,
  TRAIT_HEADINGS,
  compCounterCountLabel,
  compCountersFor,
  counterTargetsForLineup,
  filterCompCounters,
  formatCounterNeed,
  groupSharedByTrait,
  roleFilterCounts,
  teamPlayersForChampion,
} from "./compCountersModel.ts";

const FORBIDDEN = /\d+(\.\d+)?%|\d+ of \d+|\bgames?\b|win ?rate|—/i;
const BANNED_PICKS = new Set([27, 17, 25, 897]); // Singed, Teemo, Morgana, K'Sante
const VALID_KEYS = new Set(["P", "Q", "W", "E", "R"]);

function compileTsx(relPath, resolver) {
  const code = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)(resolver, exports);
  return exports;
}

function collectText(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (typeof node.type === "function") return collectText(node.type(node.props));
  return collectText(node.props?.children);
}

test("compCounters.json satisfies all 60-comp, pick, token, text, and trait invariants", () => {
  const { counters, comps, traits } = COMP_COUNTERS_DATA;
  const compIds = Object.keys(comps);
  const variationById = new Map(VARIATIONS.map(v => [v.id, v]));

  assert.equal(compIds.length, 60, "exactly 60 comp ids");
  assert.equal(new Set(compIds).size, 60, "no duplicate comp ids");
  for (const v of VARIATIONS) {
    assert.ok(Object.prototype.hasOwnProperty.call(comps, v.id), `missing comp id ${v.id}`);
  }

  const byId = new Map();
  for (const c of counters) {
    assert.ok(!byId.has(c.id), `duplicate counter id ${c.id}`);
    byId.set(c.id, c);
    assert.equal("claims" in c, false, `${c.id}: claims must be dropped`);
    assert.equal("reason" in c, false, `${c.id}: reason must be dropped`);
    assert.equal(BANNED_PICKS.has(c.pick), false, `${c.id}: banned pick ${c.pick}`);
    assert.ok(CHAMPION_NAMES.has(c.pick), `${c.id}: unknown pick ${c.pick}`);
    assert.doesNotMatch(c.text, FORBIDDEN, `${c.id}: forbidden wording in "${c.text}"`);
    const stripped = c.text.replace(/\{a:(\d+):([PQWER])\}/g, (_, id, key) => {
      assert.ok(VALID_KEYS.has(key), `${c.id}: invalid key ${key}`);
      assert.ok(CHAMPION_NAMES.has(Number(id)), `${c.id}: unknown token champion ${id}`);
      return "";
    });
    assert.equal(/[{}]/.test(stripped), false, `${c.id}: stray braces in "${c.text}"`);
    if (c.trait) {
      assert.ok(c.trait in TRAIT_HEADINGS, `${c.id}: unknown trait ${c.trait}`);
      assert.doesNotMatch(TRAIT_HEADINGS[c.trait], /\bshared\b/i);
    } else {
      assert.ok(Array.isArray(c.against) && c.against.length > 0, `${c.id}: specific counter needs against`);
    }
  }

  for (const [compId, ids] of Object.entries(comps)) {
    const v = variationById.get(compId);
    assert.ok(v, `unknown comp id in compCounters: ${compId}`);
    const coreIds = new Set(v.slots.flatMap(s => s.options.filter(o => o.core).map(o => o.championId)));
    const defaultLineup = v.slots.map(s => (s.options.find(o => o.core) ?? s.options[0]).championId);
    const seenPicks = new Set();
    for (const id of ids) {
      const entry = byId.get(id);
      assert.ok(entry, `${compId}: unknown counter id ${id}`);
      assert.equal(seenPicks.has(entry.pick), false, `${compId}: duplicate pick ${entry.pick} (${id})`);
      seenPicks.add(entry.pick);
      assert.equal(coreIds.has(entry.pick), false, `${compId}: pick ${entry.pick} is in core`);
      if (entry.trait) {
        const matching = defaultLineup.filter(cid => (traits[String(cid)] ?? []).includes(entry.trait));
        assert.ok(matching.length >= 1, `${compId}: shared counter ${id} (${entry.trait}) matches no default lineup member`);
      }
    }
  }
});

test("Engage and Dive are merged into four styles with exact counts and Engage description", () => {
  assert.deepEqual(STYLES.map(s => s.name), ["Engage", "Pick", "Poke", "Protect the carry"]);
  const engage = STYLES.find(s => s.name === "Engage");
  assert.equal(engage.desc, "Force the fight with hard engage or a dive onto the carries.");
  assert.equal(engage.tone, "var(--ui-brand)");
  assert.equal(engage.art, "Orianna");
  const counts = Object.fromEntries(STYLES.map(s => [s.name, VARIATIONS.filter(v => v.style === s.name).length]));
  assert.deepEqual(counts, { Engage: 36, Pick: 11, Poke: 8, "Protect the carry": 5 });
  assert.equal(VARIATIONS.some(v => v.style === "Dive"), false);
});

test("role filter and team pool filter work alone and combined", () => {
  const list = compCountersFor("yone-rumble");
  assert.equal(list.length, 10);
  const team = [
    { puuid: "me", riotId: "Me#EUW", isSelf: true, included: true, pool: [
      { championId: 2, role: "top", reason: "test" },     // Olaf (top)
      { championId: 163, role: "mid", reason: "test" },   // Taliyah (mid)
      { championId: 98, role: "support", reason: "test" }, // Shen (support)
    ] },
    { puuid: "sub", riotId: "Sub#EUW", isSelf: false, included: false, pool: [
      { championId: 203, role: "jungle", reason: "test" }, // Kindred (not included)
    ] },
  ];

  // Role filter alone
  const midOnly = filterCompCounters(list, "mid", false, team);
  assert.ok(midOnly.length >= 2 && midOnly.every(c => c.role === "mid"));

  // Team filter alone (only included players)
  const mineOnly = filterCompCounters(list, "all", true, team);
  assert.deepEqual(mineOnly.map(c => c.pick), [2, 98, 163]);

  // Combined role + team filter
  const midMine = filterCompCounters(list, "mid", true, team);
  assert.deepEqual(midMine.map(c => c.pick), [163]);

  // Combined yields empty when nobody plays a bot counter
  assert.deepEqual(filterCompCounters(list, "bot", true, team), []);

  // Role counts reflect team filter
  const countsAll = roleFilterCounts(list, false, team);
  assert.equal(countsAll.all, 10);
  assert.equal(countsAll.top + countsAll.jungle + countsAll.mid + countsAll.bot + countsAll.support, 10);
  const countsMine = roleFilterCounts(list, true, team);
  assert.equal(countsMine.all, 3);
  assert.equal(countsMine.top, 1);
  assert.equal(countsMine.mid, 1);
  assert.equal(countsMine.support, 1);
  assert.equal(countsMine.jungle, 0);
});

test("shared counters group under plain-word trait headings without repeating traits or using the word shared", () => {
  const list = compCountersFor("yone-rumble");
  const { specific, traitGroups } = groupSharedByTrait(list);
  assert.deepEqual(specific.map(c => c.id), ["olaf-yone-rumble", "kindred-yone-rumble"]);
  assert.deepEqual(traitGroups.map(g => g.trait), ["attacks", "dashes", "mobility"]);
  assert.deepEqual(traitGroups.map(g => g.heading), [
    "Against basic attackers",
    "Against dashes",
    "Against mobile champions",
  ]);
  assert.deepEqual(traitGroups[0].items.map(c => c.id), ["shen-attacks", "jax-attacks", "nilah-attacks"]);
  assert.deepEqual(traitGroups[1].items.map(c => c.id), ["poppy-dashes", "taliyah-dashes", "lissandra-dashes"]);
  assert.deepEqual(traitGroups[2].items.map(c => c.id), ["vex-mobility", "cassiopeia-mobility"]);
  for (const g of traitGroups) assert.doesNotMatch(g.heading, /shared/i);
});

test("trait portraits follow active lineup swaps while specific counters keep their against targets", () => {
  const v = VARIATIONS.find(x => x.id === "engage-rumble-jarvan");
  const list = compCountersFor(v.id);
  const specific = list.find(c => c.id === "taric-jarvan-rumble");
  const shared = list.find(c => c.id === "taliyah-engage-dash"); // trait: engage-dash

  // Default lineup: Rumble (68), Jarvan IV (59, engage-dash), Syndra (134), Jhin (202), Alistar (12, engage-dash)
  const defaultLineup = [68, 59, 134, 202, 12];
  assert.deepEqual(counterTargetsForLineup(specific, defaultLineup), [59, 68]);
  assert.deepEqual(counterTargetsForLineup(shared, defaultLineup), [59, 12]);

  // Swap support from Alistar (12, engage-dash) to Bard (432, no engage-dash): portrait list must drop Alistar!
  const swappedLineup = [68, 59, 134, 202, 432];
  assert.deepEqual(counterTargetsForLineup(shared, swappedLineup), [59]);
  assert.deepEqual(counterTargetsForLineup(specific, swappedLineup), [59, 68]);
});

test("empty comps return empty counter list and condition labels format strings and champion ids", () => {
  assert.deepEqual(compCountersFor("trundle-viktor"), []);
  assert.equal(formatCounterNeed({ support: "Rakan" }, CHAMPION_NAMES), "with Rakan");
  assert.equal(formatCounterNeed({ support: 497 }, CHAMPION_NAMES), "with Rakan");
  assert.equal(formatCounterNeed({ support: "enchanter" }, CHAMPION_NAMES), "with an enchanter");
  assert.equal(formatCounterNeed(undefined, CHAMPION_NAMES), null);
});

test("card counter labels show singular, plural, and omit when zero", () => {
  assert.equal(compCounterCountLabel(5), "5 counters");
  assert.equal(compCounterCountLabel(1), "1 counter");
  assert.equal(compCounterCountLabel(0), null);
});

test("REVIEWED_ANSWERS includes only the 14 reviewed lane counters plus 3 kept draft counters with clean coach text", () => {
  assert.equal(REVIEWED_ANSWERS.length, 17, "14 reviewed lane + 3 kept draft");
  const draftIds = REVIEWED_ANSWERS.filter(a => a.kind === "draft").map(a => a.id).sort();
  assert.deepEqual(draftIds, [
    "gnar-sylas-draft",
    "lucian-milio-xayah-rakan-draft",
    "nocturne-ahri-draft",
  ]);
  for (const a of REVIEWED_ANSWERS) {
    const ct = COUNTER_TEXT_BY_ID.get(a.id);
    assert.ok(ct && (ct.verdict === "keep" || ct.verdict === "conditional"), `${a.id} must be reviewed keep/conditional`);
    assert.equal(a.text, ct.text, `${a.id}: text must come from counterTexts.json`);
    assert.doesNotMatch(a.text, FORBIDDEN, `${a.id}: clean text`);
  }
});

const EmptyStateStub = props => ({ type: "empty-state", props });

function loadCompDetail() {
  const jsx = (type, props) => ({ type, props });
  const hooks = {
    useState: init => [typeof init === "function" ? init() : init, () => {}],
    useMemo: fn => fn(),
    useEffect: () => {},
    useRef: v => ({ current: v }),
    useContext: () => null,
    createContext: v => v,
  };
  const stubUi = {
    EmptyState: EmptyStateStub,
    Notice: props => ({ type: "notice", props }),
    Skeleton: props => ({ type: "skeleton", props }),
  };
  return compileTsx("./CompDetail.tsx", key => ({
    react: hooks,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/components/icons/lucide": { ChevronLeft: () => null, Play: () => null },
    "../runes/ChampionIcon": { ChampionIcon: () => null },
    "../runes/RoleIcon": { RoleIcon: () => null },
    "./MatchupStrip": { ChampionArt: () => null },
    "./ComboText": { ComboChain: () => null, ComboText: () => null, warmChampionAssets: () => {} },
    "./comboTextModel": { comboTextChampionIds: () => [] },
    "./CompsList": { ChampTip: () => null, slotPick: (v, role) => ({ champion: v.slots.find(slot => slot.role === role).options[0] }) },
    "./CounterRow": { CounterRow: props => ({ type: "counter-row", props }) },
    "./ui/PageHeader": { PageHeader: props => ({ type: "page-header", props }) },
    "./ui/States": stubUi,
    "./ui/Tooltip": { Tooltip: ({ children }) => children },
    "./compsData": { CHAMPION_NAMES, COMBO_TEXT_BY_ID: new Map(), CURRENT_PATCH: "26.20", STYLES },
    "./compsModel": { ROLES: ["top", "jungle", "mid", "bot", "support"], ROLE_LABEL: { top: "TOP", jungle: "JNG", mid: "MID", bot: "BOT", support: "SUP" }, peakLabel: () => "Strong mid game", playerLabel: () => "Player", teamMode: () => "browse" },
    "./compCountersModel": { compCountersFor, counterTargetsForLineup, filterCompCounters, formatCounterNeed, groupSharedByTrait, roleFilterCounts, teamPlayersForChampion },
  }[key] ?? {}));
}

function compDetailProps(variation) {
  return {
    variation,
    cov: { count: 0, assignments: variation.slots.map(s => ({ role: s.role, champion: null, player: null, entry: null })), missing: [], playableByMe: false },
    team: [],
    poolsLoaded: false,
    names: CHAMPION_NAMES,
    onBack: () => {},
  };
}

test("CompDetail renders exact EmptyState for empty comp and ProMeta omits Countered by", () => {
  const compDetailMod = loadCompDetail();
  const emptyVar = VARIATIONS.find(v => v.id === "trundle-viktor");
  const tree = compDetailMod.CompDetail(compDetailProps(emptyVar));
  const emptyStates = [];
  const walk = node => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === EmptyStateStub) emptyStates.push(node.props);
    if (node.props?.children) walk(node.props.children);
  };
  walk(tree);
  assert.equal(emptyStates.length, 1);
  assert.equal(emptyStates[0].title, "No clear counter to this comp yet.");
  assert.equal(emptyStates[0].children, undefined);
  assert.equal(emptyStates[0].action, undefined);

  // Verify Comps UI source invariants
  for (const file of ["./Comps.tsx", "./CompsList.tsx", "./CompDetail.tsx", "./CounterRow.tsx"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(src.includes("Countered by"), false, `${file} must omit Countered by`);
    assert.equal(src.includes("No clear counter yet"), false, `${file} must omit No clear counter yet`);
    assert.equal(src.includes("Watch out for"), false, `${file} must omit Watch out for`);
    assert.equal(src.includes("Game plan"), false, `${file} must omit Game plan`);
    assert.equal(/<[a-z][^>]*\stitle=/.test(src), false, `${file} must not use native title attributes`);
    assert.equal(/<select\b/.test(src), false, `${file} must not use native <select>`);
    assert.equal(/type="checkbox"/.test(src), false, `${file} must not use native checkbox`);
    assert.equal(src.includes("\u2014"), false, `${file} must not contain em dashes`);
  }
});

test("CompDetail keeps a comma inside the matchup title separate from the tournament", () => {
  const compDetailMod = loadCompDetail();
  const base = VARIATIONS.find(v => v.id === "engage-rumble-jarvan");
  const variation = {
    ...base,
    proExamples: [{ title: "Team A, Team B vs Team C", tournament: "Worlds 2026 Main Event", detail: "Game 1", result: "Win" }],
  };
  const tree = compDetailMod.CompDetail(compDetailProps(variation));
  const all = [];
  const walk = node => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    all.push(node);
    if (node.props?.children) walk(node.props.children);
  };
  walk(tree);
  const teams = all.find(node => node.props?.className === "cp-rail-pro-teams");
  const meta = all.find(node => node.props?.className === "cp-rail-pro-meta");
  assert.equal(collectText(teams), "Team A, Team B vs Team C");
  assert.equal(collectText(meta).trim(), "Worlds 2026 Main Event");
});
