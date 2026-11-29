/** Pure adaptive draft-pick model: scoring, badges, warnings, reasons, and lane-first ordering. No IO. */
import type { TierRow } from "../runes/types";
import type { DraftMatchupRow, DraftMatchupTable, RecommendedPick } from "./types";
import type { Draft, EnemyRoleInfo } from "./champ-select-model";
import { roleSlug } from "./champ-select-model.ts";
import { assignRoles, ROLES } from "./championsModel.ts";
import type { Answer } from "./compsData";
import { CHAMPION_NAMES, COMBO_TEXT_BY_ID, COUNTER_TEXT_BY_ID } from "./compsData.ts";
import type { ComboText, CounterNeed, CounterText, Variation } from "./compsModel";
import { comboTextToPlain } from "./comboTextModel.ts";

/** Minimum matchup sample for own-lane and cross-lane counter badges and warnings. */
export const MIN_COUNTER_GAMES = 500;
/** Minimum matchup sample for ally deny badges. */
export const MIN_DENY_GAMES = 1000;
/** Bayesian prior games for shrinking matchup edge (-delta) toward 0. */
export const EDGE_SHRINK_GAMES = 500;
/** Solo queue undersells pro and curated picks (K'Sante, Azir, Orianna), so it costs them at most this. */
export const CURATED_STRENGTH_FLOOR = -1.0;
/** Minimum chance that an enemy is in a lane before that lane's matchup earns a badge. */
export const MIN_LANE_BADGE_WEIGHT = 0.15;
export const MIN_CROSS_BADGE_WEIGHT = 0.35;
/** From this known lane weight on, a pick is no longer called a blind pick. */
export const KNOWN_LANE_WEIGHT = 0.5;
/** Bonus for a pick that beats every likely laner when there are at least two. */
export const COVERS_ALL_BONUS = 1.5;
/** From this lane score down, a curated pick is no longer called solid. */
export const WEAK_LANE_SCORE = -1.0;
/** Bayesian prior games for shrinking champion role win rate toward lane average. */
export const STRENGTH_PRIOR_GAMES = 2000;
/** Cap on champion baseline strength in win-rate points (+/-). */
export const STRENGTH_CAP = 2.5;
/** Maximum curated blind-pick bonus when the enemy laner is completely unknown. */
export const BLIND_BONUS_MAX = 3.0;
/** Cap on a single in-lane matchup's positive edge contribution. */
export const MAX_LANE_EDGE = 8.0;
/** Minimum pick rate (%) in the role's tier list for non-curated candidates; below it one-tricks inflate win rates. */
export const MIN_CANDIDATE_PICK_PCT = 1.0;
/** Bot/support partner lane weight relative to the direct lane opponent. */
export const BOT_PARTNER_WEIGHT = 0.6;
/** Minimum fair pick win rate (%) for an own-lane counter badge. */
export const OWN_LANE_COUNTER_MIN_WR = 52;
/** Minimum shrunk edge for an own-lane counter badge. */
export const OWN_LANE_COUNTER_MIN_EDGE = 1.5;
/** Minimum shrunk edge for a cross-lane counter badge. */
export const CROSS_LANE_COUNTER_MIN_EDGE = 4.0;
/** Score multiplier for qualifying cross-lane counter badges. */
export const CROSS_LANE_SCORE_WEIGHT = 0.25;
/** Score bonus for a curated pro lane counter. */
export const PRO_COUNTER_BONUS = 1.5;
/** Score bonus for a locked core combo ally (hovering gets half). */
export const COMBO_LOCKED_BONUS = 3.0;
export const COMBO_HOVER_BONUS = 1.5;
/** Score bonus for poke and weakside pairs (half the combo bonus). */
export const POKE_LOCKED_BONUS = COMBO_LOCKED_BONUS / 2;
export const POKE_HOVER_BONUS = COMBO_HOVER_BONUS / 2;
export const WEAKSIDE_LOCKED_BONUS = COMBO_LOCKED_BONUS / 2;
export const WEAKSIDE_HOVER_BONUS = COMBO_HOVER_BONUS / 2;
/** Roles where an engage/dive ally unlocks a weakside bot/support badge. */
export const WEAKSIDE_ENGAGE_ROLES: ReadonlySet<string> = new Set(["top", "jungle", "mid"]);
/** Engage/dive champions in top, jungle or mid that give a weakside bot pair a fight to play into. */
export const WEAKSIDE_ENGAGE_IDS: ReadonlySet<number> = new Set([950, 59, 254, 80, 3, 56, 164, 240, 777, 62]);
/** Maximum number of combo bonuses counted toward a pick's score (across combo, poke and weakside). */
export const MAX_COMBO_BONUSES = 2;

/** Enchanter supports that unlock Ashe bot and `need: { support: "enchanter" }` pro counters. */
export const ENCHANTER_SUPPORT_IDS: ReadonlySet<number> = new Set([147, 117, 40, 267, 43, 902, 16, 37, 350, 888]);

export type RestrictedPickRule = {
  role: string;
  onlyInRole?: boolean;
  needsStatLaneCounter?: boolean;
  needsNoAllyTank?: boolean;
  needsAllySupportIn?: ReadonlySet<number>;
  reason?: string;
};

/** Champions withheld unless the draft calls for them. */
export const RESTRICTED_PICKS: ReadonlyMap<number, RestrictedPickRule> = new Map([
  [897, { role: "top", onlyInRole: true, needsStatLaneCounter: true, needsNoAllyTank: true, reason: "Team needs frontline" }],
  [22, { role: "adc", needsAllySupportIn: ENCHANTER_SUPPORT_IDS }],
]);
/** Score bonus for denying a locked ally's worst matchup (hovering gets half). */
export const DENY_LOCKED_BONUS = 1.0;
export const DENY_HOVER_BONUS = 0.5;
/** How many of an ally's lowest-delta matchups qualify for deny. */
export const DENY_TOP_WORST = 3;
/** Minimum shrunk edge for a deny badge. */
export const DENY_MIN_EDGE = 4.0;
/** Ally fair-centred win rate must sit below this to trigger a deny badge. */
export const DENY_MAX_ALLY_WR = 50;
/** Minimum in-lane opponent weight for a bad-matchup warning. */
export const WARN_MIN_WEIGHT = 0.35;
/** Maximum fair pick win rate (%) for a bad-matchup warning. */
export const WARN_MAX_WR = 48;
/** Maximum shrunk edge (<= -2) for a bad-matchup warning. */
export const WARN_MAX_EDGE = -2.0;
/** Score penalty multiplier per warned in-lane weight. */
export const WARN_PENALTY_WEIGHT = 6.0;
/** Minimum in-lane advantage that cross-lane + deny bonuses cannot overturn. */
export const LANE_FIRST_GAP = 3.0;
/** Maximum total picks shown in Recommended. */
export const MAX_RECOMMENDED = 14;
/** Maximum warned picks kept at the end of Recommended. */
export const MAX_WARNED = 2;
/** Maximum portrait badges shown on a card before "+n" overflow. */
export const MAX_CARD_BADGES = 3;
/** Maximum character target for a card's single short reason line. */
export const MAX_REASON_CHARS = 24;

export type ActiveComboKind = "combo" | "poke" | "weakside";
export type DraftAlly = { championId: number; role: string; locked: boolean };
export type ProCombo = { pickId: number; pickRole: string; allyId: number; allyRole: string; kind: ActiveComboKind; text: string };
export type ProLaneCounter = { role: string; threatId: number; answerId: number; text: string; need?: CounterNeed };
export type MatchupRequest = { key: string; championId: number; role: string; vsRole: string };

export type DraftBadge = {
  kind: "counter" | "combo" | "poke" | "weakside" | "deny";
  team: "ally" | "enemy";
  targetId: number;
  targetName: string;
  locked: boolean;
  isLane?: boolean;
  weight?: number;
  edge?: number;
  tooltip: string;
  tooltipTokens?: string;
};

export type DraftWarning = {
  targetId: number;
  targetName: string;
  roleLabel: string;
  label: string;
};

export type ScoreBreakdown = {
  strength: number;
  blind: number;
  lane: number;
  crossLane: number;
  proCounter: number;
  combo: number;
  deny: number;
  warnPenalty: number;
  total: number;
};

export type DraftPickCard = {
  championId: number;
  name: string;
  winPct: number;
  games: number;
  flex: boolean;
  curatedReason?: string;
  allyBadges: DraftBadge[];
  enemyBadges: DraftBadge[];
  shownAlly: DraftBadge[];
  shownEnemy: DraftBadge[];
  overflow: DraftBadge[];
  overflowSide: "ally" | "enemy";
  warning: DraftWarning | null;
  shortReason: string;
  ariaDescription: string;
  score: ScoreBreakdown;
};

export type DraftPicksInput = {
  role: string;
  allies: DraftAlly[];
  enemies: EnemyRoleInfo[];
  tables: ReadonlyMap<string, DraftMatchupTable>;
  tierRows: TierRow[];
  curated: RecommendedPick[];
  combos: readonly ProCombo[];
  proCounters: readonly ProLaneCounter[];
  taken: ReadonlySet<number>;
  pickable: ReadonlySet<number>;
  names: ReadonlyMap<number, string>;
  /** Tank champion IDs from game data; null/undefined when unreadable (hides tank-gated picks). */
  tanks?: ReadonlySet<number> | null;
  myChampionId?: number;
  banning?: boolean;
};

const COMP_ROLE_TO_SWAPPER: Record<string, string> = { top: "top", jungle: "jungle", mid: "mid", bot: "adc", support: "support" };
const DISPLAY_ROLE: Record<string, string> = { top: "top", jungle: "jungle", mid: "mid", adc: "bot", support: "support" };

export const matchupTableKey = (championId: number, role: string, vsRole: string) => `${championId}:${role}:${vsRole}`;
export const partnerRoleFor = (role: string): string | null => role === "adc" ? "support" : role === "support" ? "adc" : null;
export const roleDisplayName = (role: string): string => DISPLAY_ROLE[role] ?? role;

/** Pick's fair win rate into enemy E from E's table, centred so an even Emerald+ game is 50%. */
export const fairPickWinRate = (enemyVsWr: number, avgWinPct: number): number => 100 - enemyVsWr + (avgWinPct - 50);
/** Ally's fair-centred win rate into a pick from the ally's table (complement of `fairPickWinRate`). */
export const fairAllyWinRate = (allyVsWr: number, avgWinPct: number): number => allyVsWr - (avgWinPct - 50);
/** Shrunk matchup edge (-delta), pulling small samples toward 0. */
export const shrunkEdge = (delta: number, games: number): number => (-delta) * (games / (games + EDGE_SHRINK_GAMES));

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Non-local draft allies with explicit client role or inferred role from `assignRoles`. */
export function draftAllies(draft: Draft | null, lists: Record<string, TierRow[]> = {}): DraftAlly[] {
  const members = draft?.allies ?? [];
  const roles = assignRoles(members.map(m => ({ championId: m.championId, role: roleSlug(m.position) })), lists);
  return members
    .map((m, i) => ({ championId: m.championId, role: roleSlug(m.position) || roles[i] || "", locked: m.locked, local: m.local }))
    .filter(m => !m.local && m.championId > 0 && !!m.role)
    .map(({ championId, role, locked }) => ({ championId, role, locked }));
}

/** Extracts active draft pairs (combo, poke, weakside) from `VARIATIONS` and `comboTexts`, skipping `style`. */
export function extractProCombos(
  variations: readonly Variation[],
  texts: ReadonlyMap<string, ComboText> = COMBO_TEXT_BY_ID,
): ProCombo[] {
  const out: ProCombo[] = [];
  for (const variation of variations) {
    const entry = texts.get(variation.id);
    if (!entry || entry.kind === "style") continue;
    const named = new Set(variation.name.split("+").map(s => s.trim().toLowerCase()));
    const cores = variation.slots.flatMap(slot =>
      slot.options
        .filter(opt => opt.core && named.has(opt.name.trim().toLowerCase()))
        .map(opt => ({ id: opt.championId, role: COMP_ROLE_TO_SWAPPER[slot.role] ?? slot.role })),
    );
    if (cores.length !== 2) continue;
    for (const [pick, ally] of [[cores[0], cores[1]], [cores[1], cores[0]]] as const) {
      if (pick.id === ally.id) continue;
      out.push({ pickId: pick.id, pickRole: pick.role, allyId: ally.id, allyRole: ally.role, kind: entry.kind, text: entry.text });
    }
  }
  return out;
}

/** Extracts reviewed `kind === "lane"` pro counters from `ANSWERS`, skipping `drop` and `"draft"` entries. */
export function extractProLaneCounters(
  answers: readonly Answer[],
  championIds: Readonly<Record<string, number>>,
  texts: ReadonlyMap<string, CounterText> = COUNTER_TEXT_BY_ID,
): ProLaneCounter[] {
  const out: ProLaneCounter[] = [];
  for (const entry of answers) {
    if (entry.kind !== "lane") continue;
    const review = texts.get(entry.id);
    if (!review || review.verdict === "drop" || !review.text) continue;
    if (review.verdict === "conditional" && !review.need) continue;
    const role = COMP_ROLE_TO_SWAPPER[entry.role] ?? entry.role;
    for (const threatName of entry.threat) {
      const threatId = championIds[threatName];
      if (!threatId) continue;
      for (const answerName of entry.answer) {
        const answerId = championIds[answerName];
        if (!answerId || answerId === threatId) continue;
        out.push({ role, threatId, answerId, text: review.text, ...(review.verdict === "conditional" ? { need: review.need } : {}) });
      }
    }
  }
  return out;
}

/** Matchup tables needed for the current draft, prioritized in-lane enemies -> allies -> cross-lane. */
export function requiredMatchupKeys(role: string, allies: readonly DraftAlly[], enemies: readonly EnemyRoleInfo[], banning = false): MatchupRequest[] {
  if (!role || !(ROLES as readonly string[]).includes(role)) return [];
  const partner = partnerRoleFor(role);
  const seen = new Set<string>();
  const laneReqs: MatchupRequest[] = [];
  const allyReqs: MatchupRequest[] = [];
  const crossReqs: MatchupRequest[] = [];
  const add = (list: MatchupRequest[], championId: number, champRole: string) => {
    if (championId <= 0 || !champRole) return;
    const key = matchupTableKey(championId, champRole, role);
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ key, championId, role: champRole, vsRole: role });
  };
  for (const enemy of enemies) {
    for (const { role: eRole } of enemy.roles) {
      add(eRole === role || eRole === partner ? laneReqs : crossReqs, enemy.championId, eRole);
    }
  }
  if (!banning) {
    for (const ally of allies) add(allyReqs, ally.championId, ally.role);
  }
  return [...laneReqs, ...allyReqs, ...crossReqs];
}

type LaneProbe = { enemyId: number; enemyRole: string; weight: number; locked: boolean; isLane: boolean; directLane: boolean };

function buildEnemyProbes(role: string, enemies: readonly EnemyRoleInfo[]): { probes: LaneProbe[]; knownLaneWeight: number } {
  const partner = partnerRoleFor(role);
  const probes: LaneProbe[] = [];
  let directSum = 0;
  let partnerSum = 0;
  for (const enemy of enemies) {
    for (const entry of enemy.roles) {
      if (entry.role === role) {
        directSum += entry.weight;
        probes.push({ enemyId: enemy.championId, enemyRole: entry.role, weight: entry.weight, locked: enemy.locked, isLane: true, directLane: true });
      } else if (partner && entry.role === partner) {
        partnerSum += entry.weight;
        probes.push({ enemyId: enemy.championId, enemyRole: entry.role, weight: entry.weight * BOT_PARTNER_WEIGHT, locked: enemy.locked, isLane: true, directLane: false });
      } else {
        probes.push({ enemyId: enemy.championId, enemyRole: entry.role, weight: entry.weight, locked: enemy.locked, isLane: false, directLane: false });
      }
    }
  }
  const knownLaneWeight = clamp(directSum + partnerSum * BOT_PARTNER_WEIGHT, 0, 1);
  return { probes, knownLaneWeight };
}

type DenyHit = { ally: DraftAlly; row: DraftMatchupRow; allyFairWr: number; edge: number };

function buildDenyIndex(role: string, allies: readonly DraftAlly[], tables: ReadonlyMap<string, DraftMatchupTable>): Map<number, DenyHit[]> {
  const byPick = new Map<number, DenyHit[]>();
  for (const ally of allies) {
    const table = tables.get(matchupTableKey(ally.championId, ally.role, role));
    if (!table) continue;
    const qualifying = table.rows
      .filter(row => row.games >= MIN_DENY_GAMES && row.championId !== ally.championId)
      .sort((a, b) => a.delta - b.delta || b.games - a.games || a.championId - b.championId)
      .slice(0, DENY_TOP_WORST);
    for (const row of qualifying) {
      const edge = shrunkEdge(row.delta, row.games);
      const allyFairWr = fairAllyWinRate(row.winPct, table.avgWinPct);
      if (edge >= DENY_MIN_EDGE && allyFairWr < DENY_MAX_ALLY_WR) {
        const list = byPick.get(row.championId) ?? [];
        list.push({ ally, row, allyFairWr, edge });
        byPick.set(row.championId, list);
      }
    }
  }
  return byPick;
}

const COMBO_KIND_RANK: Record<ActiveComboKind, number> = { combo: 0, poke: 1, weakside: 2 };

type ComboHit = { ally: DraftAlly; kind: ActiveComboKind; text: string };

function comboBonus(kind: ActiveComboKind, locked: boolean): number {
  if (kind === "combo") return locked ? COMBO_LOCKED_BONUS : COMBO_HOVER_BONUS;
  if (kind === "poke") return locked ? POKE_LOCKED_BONUS : POKE_HOVER_BONUS;
  return locked ? WEAKSIDE_LOCKED_BONUS : WEAKSIDE_HOVER_BONUS;
}

function hasWeaksideEngage(allies: readonly DraftAlly[], partnerId: number): boolean {
  return allies.some(
    a => a.championId !== partnerId && WEAKSIDE_ENGAGE_ROLES.has(a.role) && WEAKSIDE_ENGAGE_IDS.has(a.championId),
  );
}

function counterNeedMet(need: CounterNeed, otherAllies: readonly DraftAlly[]): boolean {
  if (need.support === "enchanter") {
    return otherAllies.some(a => a.role === "support" && ENCHANTER_SUPPORT_IDS.has(a.championId));
  }
  return otherAllies.some(a => a.role === "support" && a.championId === need.support);
}

function restrictedPickAllowed(
  rule: RestrictedPickRule,
  role: string,
  tanks: ReadonlySet<number> | null | undefined,
  otherAllies: readonly DraftAlly[],
): boolean {
  if (role !== rule.role) return !rule.onlyInRole;
  if (rule.needsNoAllyTank && (!tanks || otherAllies.some(a => tanks.has(a.championId)))) return false;
  if (rule.needsAllySupportIn && !otherAllies.some(a => a.role === "support" && rule.needsAllySupportIn!.has(a.championId))) return false;
  return true;
}

function buildComboIndex(role: string, allies: readonly DraftAlly[], combos: readonly ProCombo[], myChampionId: number): Map<number, ComboHit[]> {
  const allyByKey = new Map<string, DraftAlly>();
  for (const ally of allies) {
    if (ally.championId !== myChampionId) allyByKey.set(`${ally.championId}:${ally.role}`, ally);
  }
  const byPick = new Map<number, Map<number, ComboHit>>();
  for (const combo of combos) {
    if (combo.pickRole !== role) continue;
    const ally = allyByKey.get(`${combo.allyId}:${combo.allyRole}`);
    if (!ally || combo.pickId === ally.championId) continue;
    if (combo.kind === "weakside" && !hasWeaksideEngage(allies, ally.championId)) continue;
    const pickMap = byPick.get(combo.pickId) ?? new Map<number, ComboHit>();
    const existing = pickMap.get(ally.championId);
    if (!existing || COMBO_KIND_RANK[combo.kind] < COMBO_KIND_RANK[existing.kind]) {
      pickMap.set(ally.championId, { ally, kind: combo.kind, text: combo.text });
    }
    byPick.set(combo.pickId, pickMap);
  }
  return new Map([...byPick].map(([pickId, map]) => [
    pickId,
    [...map.values()].sort(
      (a, b) => comboBonus(b.kind, b.ally.locked) - comboBonus(a.kind, a.ally.locked)
        || COMBO_KIND_RANK[a.kind] - COMBO_KIND_RANK[b.kind]
        || a.ally.championId - b.ally.championId,
    ),
  ]));
}

export function splitCardBadges(allyBadges: readonly DraftBadge[], enemyBadges: readonly DraftBadge[]): {
  shownAlly: DraftBadge[]; shownEnemy: DraftBadge[]; overflow: DraftBadge[]; overflowSide: "ally" | "enemy";
} {
  const shownAlly = allyBadges.slice(0, MAX_CARD_BADGES);
  const remaining = MAX_CARD_BADGES - shownAlly.length;
  const shownEnemy = enemyBadges.slice(0, remaining);
  const extraAlly = allyBadges.slice(shownAlly.length);
  const extraEnemy = enemyBadges.slice(shownEnemy.length);
  const overflow = [...extraAlly, ...extraEnemy];
  const overflowSide = extraEnemy.length > 0 ? "enemy" : "ally";
  return { shownAlly, shownEnemy, overflow, overflowSide };
}

function fitReason(full: string, fallback: string): string {
  return full.length <= MAX_REASON_CHARS ? full : fallback;
}

function buildShortReason(
  pickName: string,
  allyBadges: readonly DraftBadge[],
  enemyBadges: readonly DraftBadge[],
  warning: DraftWarning | null,
  isCurated: boolean,
  laneKnown: boolean,
  laneScore: number,
  restrictedReason?: string,
): string {
  if (warning) return "";
  if (restrictedReason) return restrictedReason;
  const laneEnemies = enemyBadges.filter(b => b.isLane);
  if (laneEnemies.length === 1) return `Beats ${laneEnemies[0].targetName}`;
  if (laneEnemies.length === 2) {
    return fitReason(`Beats ${laneEnemies[0].targetName} and ${laneEnemies[1].targetName}`, "Beats 2 likely laners");
  }
  if (laneEnemies.length >= 3) return `Beats ${laneEnemies.length} likely laners`;
  const combos = allyBadges.filter(b => b.kind === "combo");
  if (combos.length > 0) return fitReason(`Combo with ${combos[0].targetName}`, "Core combo");
  const pokes = allyBadges.filter(b => b.kind === "poke");
  if (pokes.length > 0) return fitReason(`Poke lane with ${pokes[0].targetName}`, `Poke with ${pokes[0].targetName}`);
  const weaksides = allyBadges.filter(b => b.kind === "weakside");
  if (weaksides.length > 0) return fitReason(`Weakside with ${weaksides[0].targetName}`, "Weakside lane");
  const denies = allyBadges.filter(b => b.kind === "deny");
  if (denies.length > 0) return `Denies their ${pickName}`;
  if (enemyBadges.length === 1) return `Beats ${enemyBadges[0].targetName}`;
  if (enemyBadges.length >= 2) {
    const joined = `Beats ${enemyBadges[0].targetName} and ${enemyBadges[1].targetName}`;
    return enemyBadges.length === 2 && joined.length <= MAX_REASON_CHARS ? joined : `Beats ${enemyBadges.length} enemies`;
  }
  if (!isCurated) return "";
  if (!laneKnown) return "Safe blind pick";
  return laneScore <= WEAK_LANE_SCORE ? "Weaker in this lane" : "Solid overall pick";
}

function compareCards(a: DraftPickCard, b: DraftPickCard): number {
  return b.score.total - a.score.total || b.games - a.games || a.championId - b.championId;
}

/** Enforces lane-first via an acyclic priority topological order: cross-lane + deny bonuses
 *  can never lift a pick above one that is at least `LANE_FIRST_GAP` better in lane. */
function applyLaneFirst(cards: readonly DraftPickCard[]): DraftPickCard[] {
  const n = cards.length;
  if (n < 2) return [...cards];
  const adj: number[][] = Array.from({ length: n }, () => []);
  const inDegree = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const secondaryJ = cards[j].score.crossLane + cards[j].score.deny;
      const baseJ = cards[j].score.total - secondaryJ;
      if (cards[i].score.lane - cards[j].score.lane >= LANE_FIRST_GAP && secondaryJ > 0 && baseJ <= cards[i].score.total) {
        adj[i].push(j);
        inDegree[j]++;
      }
    }
  }
  const done = new Array<boolean>(n).fill(false);
  const ordered: DraftPickCard[] = [];
  for (let step = 0; step < n; step++) {
    let best = -1;
    for (let i = 0; i < n; i++) {
      if (done[i] || inDegree[i] > 0) continue;
      if (best < 0 || compareCards(cards[i], cards[best]) < 0) best = i;
    }
    if (best < 0) break;
    done[best] = true;
    ordered.push(cards[best]);
    for (const next of adj[best]) inDegree[next]--;
  }
  return ordered;
}

function laneAverageWinRate(tierRows: readonly TierRow[]): number {
  const totalGames = tierRows.reduce((sum, row) => sum + row.games, 0);
  if (totalGames <= 0) return 50;
  return tierRows.reduce((sum, row) => sum + row.winPct * row.games, 0) / totalGames;
}

function collectCandidateIds(
  curated: readonly RecommendedPick[],
  probes: readonly LaneProbe[],
  tables: ReadonlyMap<string, DraftMatchupTable>,
  role: string,
  comboIndex: ReadonlyMap<number, unknown>,
  denyIndex: ReadonlyMap<number, unknown>,
  proLaneMap: ReadonlyMap<number, { probe: LaneProbe; counter: ProLaneCounter }[]>,
): Set<number> {
  const ids = new Set<number>();
  const addGeneral = (id: number) => { if (!RESTRICTED_PICKS.get(id)?.needsStatLaneCounter) ids.add(id); };
  for (const p of curated) addGeneral(p.championId);
  for (const id of comboIndex.keys()) addGeneral(id);
  for (const id of denyIndex.keys()) addGeneral(id);
  for (const id of proLaneMap.keys()) addGeneral(id);
  for (const probe of probes) {
    const table = tables.get(matchupTableKey(probe.enemyId, probe.enemyRole, role));
    if (!table) continue;
    for (const row of table.rows) {
      if (row.games < MIN_COUNTER_GAMES) continue;
      const edge = shrunkEdge(row.delta, row.games);
      const fairWr = fairPickWinRate(row.winPct, table.avgWinPct);
      if (probe.isLane) {
        if (fairWr >= OWN_LANE_COUNTER_MIN_WR && edge >= OWN_LANE_COUNTER_MIN_EDGE) ids.add(row.championId);
      } else if (edge >= CROSS_LANE_COUNTER_MIN_EDGE) {
        addGeneral(row.championId);
      }
    }
  }
  return ids;
}

/** Computes the ranked adaptive Recommended pick list (at most 14 picks, at most 2 warned at the end). */
export function computeDraftPicks(input: DraftPicksInput): DraftPickCard[] {
  const { role, enemies, tables, tierRows, curated, combos, proCounters, taken, pickable, names, tanks = null, banning = false } = input;
  const myChampionId = input.myChampionId ?? 0;
  const otherAllies = input.allies.filter(a => a.championId > 0 && a.championId !== myChampionId);
  const allies = banning ? [] : otherAllies;
  const { probes, knownLaneWeight } = buildEnemyProbes(role, enemies);
  const tierById = new Map(tierRows.map(row => [row.championId, row]));
  const curatedById = new Map(curated.map((pick, index) => [pick.championId, { pick, index }]));
  const laneAvg = laneAverageWinRate(tierRows);
  const comboIndex = buildComboIndex(role, allies, combos, myChampionId);
  const denyIndex = buildDenyIndex(role, allies, tables);
  const resolvedNames = new Map(CHAMPION_NAMES);
  for (const [id, name] of names) resolvedNames.set(id, name);

  const directLaneByEnemy = new Map<number, LaneProbe>();
  for (const probe of probes) if (probe.directLane) directLaneByEnemy.set(probe.enemyId, probe);
  const proLaneMap = new Map<number, { probe: LaneProbe; counter: ProLaneCounter }[]>();
  for (const counter of proCounters) {
    if (counter.role !== role) continue;
    if (counter.need && !counterNeedMet(counter.need, otherAllies)) continue;
    const probe = directLaneByEnemy.get(counter.threatId);
    if (!probe) continue;
    const list = proLaneMap.get(counter.answerId) ?? [];
    list.push({ probe, counter });
    proLaneMap.set(counter.answerId, list);
  }

  const candidateIds = collectCandidateIds(curated, probes, tables, role, comboIndex, denyIndex, proLaneMap);
  const canPick = (id: number) => !taken.has(id) && (banning || pickable.size === 0 || pickable.has(id));
  const cards: DraftPickCard[] = [];

  for (const id of candidateIds) {
    if (!canPick(id)) continue;
    const restricted = RESTRICTED_PICKS.get(id);
    if (restricted && !restrictedPickAllowed(restricted, role, tanks, otherAllies)) continue;
    const statOnly = !!restricted?.needsStatLaneCounter;
    const curatedEntry = statOnly ? undefined : curatedById.get(id);
    const tierRow = tierById.get(id);
    // Listed pairs and reviewed counters are hand-picked, so a rare pick (Shen support, Galio top) still counts.
    const listedPair = !statOnly && (comboIndex.has(id) || proLaneMap.has(id));
    if (!curatedEntry && (!tierRow || (!listedPair && tierRow.pickPct < MIN_CANDIDATE_PICK_PCT))) continue;
    const name = names.get(id) ?? tierRow?.name ?? `Champion ${id}`;
    const card = scoreCandidate({
      id, name, role, curatedEntry, curatedLen: curated.length, tierRow, laneAvg, knownLaneWeight, probes, tables,
      comboHits: statOnly ? [] : (comboIndex.get(id) ?? []),
      denyHits: statOnly ? [] : (denyIndex.get(id) ?? []),
      proHits: statOnly ? [] : (proLaneMap.get(id) ?? []),
      names, resolvedNames, restricted: statOnly ? restricted : undefined,
    });
    if (card) cards.push(card);
  }

  const clean = applyLaneFirst(cards.filter(c => !c.warning).sort(compareCards));
  const warned = cards
    .filter(c => !!c.warning && ((!RESTRICTED_PICKS.get(c.championId)?.needsStatLaneCounter && curatedById.has(c.championId)) || c.allyBadges.length > 0))
    .sort(compareCards)
    .slice(0, MAX_WARNED);
  return [...clean.slice(0, MAX_RECOMMENDED - warned.length), ...warned];
}

function scoreCandidate(args: {
  id: number; name: string; role: string;
  curatedEntry?: { pick: RecommendedPick; index: number }; curatedLen: number;
  tierRow?: TierRow; laneAvg: number; knownLaneWeight: number;
  probes: readonly LaneProbe[]; tables: ReadonlyMap<string, DraftMatchupTable>;
  comboHits: readonly ComboHit[];
  denyHits: readonly DenyHit[];
  proHits: readonly { probe: LaneProbe; counter: ProLaneCounter }[];
  names: ReadonlyMap<number, string>;
  resolvedNames: ReadonlyMap<number, string>;
  restricted?: RestrictedPickRule;
}): DraftPickCard | null {
  const { id, name, role, curatedEntry, curatedLen, tierRow, laneAvg, knownLaneWeight, probes, tables, comboHits, denyHits, proHits, names, resolvedNames, restricted } = args;
  const trusted = !!curatedEntry || comboHits.length > 0 || proHits.length > 0;
  const strength = tierRow && tierRow.games > 0
    ? clamp(((tierRow.winPct * tierRow.games + laneAvg * STRENGTH_PRIOR_GAMES) / (tierRow.games + STRENGTH_PRIOR_GAMES)) - laneAvg, trusted ? CURATED_STRENGTH_FLOOR : -STRENGTH_CAP, STRENGTH_CAP)
    : 0;
  const blind = curatedEntry
    ? BLIND_BONUS_MAX * ((curatedLen - curatedEntry.index) / Math.max(1, curatedLen)) * (1 - knownLaneWeight)
    : 0;

  const allyBadges: DraftBadge[] = [];
  let comboScore = 0;
  let comboCount = 0;
  for (const hit of comboHits) {
    const allyName = names.get(hit.ally.championId) ?? `Champion ${hit.ally.championId}`;
    allyBadges.push({
      kind: hit.kind,
      team: "ally",
      targetId: hit.ally.championId,
      targetName: allyName,
      locked: hit.ally.locked,
      tooltip: comboTextToPlain(hit.text, resolvedNames),
      tooltipTokens: hit.text,
    });
    if (comboCount < MAX_COMBO_BONUSES) {
      comboScore += comboBonus(hit.kind, hit.ally.locked);
      comboCount++;
    }
  }

  let denyScore = 0;
  for (const hit of denyHits) {
    if (hit.ally.championId === id) continue;
    const allyName = names.get(hit.ally.championId) ?? `Champion ${hit.ally.championId}`;
    allyBadges.push({
      kind: "deny", team: "ally", targetId: hit.ally.championId, targetName: allyName, locked: hit.ally.locked,
      edge: hit.edge,
      tooltip: `${name} is one of ${allyName}'s worst matchups. Take ${name} away.`,
    });
    denyScore += hit.ally.locked ? DENY_LOCKED_BONUS : DENY_HOVER_BONUS;
  }

  // Deduplicate enemy badges by enemyId, prioritizing own-lane over cross-lane for the same enemy.
  const enemyBadgeById = new Map<number, DraftBadge>();
  let laneScore = 0;
  let crossLaneScore = 0;
  let warnPenalty = 0;
  let warning: DraftWarning | null = null;
  let worstWarnWr = Infinity;
  let hasStatLaneCounter = false;

  const sortedProbes = [...probes].sort((a, b) => Number(b.isLane) - Number(a.isLane) || b.weight - a.weight);
  const seenCrossEnemy = new Set<number>();
  for (const probe of sortedProbes) {
    if (probe.enemyId === id) continue;
    const table = tables.get(matchupTableKey(probe.enemyId, probe.enemyRole, role));
    const row = table?.rows.find(r => r.championId === id);
    if (!table || !row || row.games < MIN_COUNTER_GAMES) continue;
    const edge = shrunkEdge(row.delta, row.games);
    const fairWr = fairPickWinRate(row.winPct, table.avgWinPct);
    const enemyName = names.get(probe.enemyId) ?? `Champion ${probe.enemyId}`;
    const eRoleLabel = roleDisplayName(probe.enemyRole);

    if (probe.isLane) {
      laneScore += probe.weight * clamp(edge, -MAX_LANE_EDGE, MAX_LANE_EDGE);
      if (probe.weight >= MIN_LANE_BADGE_WEIGHT && fairWr >= OWN_LANE_COUNTER_MIN_WR && edge >= OWN_LANE_COUNTER_MIN_EDGE) {
        hasStatLaneCounter = true;
        const existing = enemyBadgeById.get(probe.enemyId);
        if (!existing || !existing.isLane || (existing.edge ?? 0) < edge) {
          enemyBadgeById.set(probe.enemyId, {
            kind: "counter", team: "enemy", targetId: probe.enemyId, targetName: enemyName, locked: probe.locked,
            isLane: true, weight: probe.weight, edge,
            tooltip: `Good into ${enemyName} ${eRoleLabel}.`,
          });
        }
      } else if (probe.weight >= WARN_MIN_WEIGHT && fairWr <= WARN_MAX_WR && edge <= WARN_MAX_EDGE) {
        warnPenalty += probe.weight * WARN_PENALTY_WEIGHT;
        if (fairWr < worstWarnWr) {
          worstWarnWr = fairWr;
          warning = {
            targetId: probe.enemyId, targetName: enemyName, roleLabel: eRoleLabel,
            label: `Loses to ${enemyName}`,
          };
        }
      }
    } else if (probe.weight >= MIN_CROSS_BADGE_WEIGHT && edge >= CROSS_LANE_COUNTER_MIN_EDGE && !seenCrossEnemy.has(probe.enemyId) && !enemyBadgeById.has(probe.enemyId)) {
      seenCrossEnemy.add(probe.enemyId);
      crossLaneScore += CROSS_LANE_SCORE_WEIGHT * Math.min(edge, MAX_LANE_EDGE);
      enemyBadgeById.set(probe.enemyId, {
        kind: "counter", team: "enemy", targetId: probe.enemyId, targetName: enemyName, locked: probe.locked,
        isLane: false, weight: probe.weight, edge,
        tooltip: `Good into ${enemyName} ${eRoleLabel}.`,
      });
    }
  }

  if (restricted?.needsStatLaneCounter && !hasStatLaneCounter) return null;

  // With several possible laners, a pick that beats all of them is safe whoever shows up.
  const laners = new Set(probes.filter(p => p.isLane && p.enemyId !== id && p.weight >= MIN_LANE_BADGE_WEIGHT).map(p => p.enemyId));
  if (laners.size >= 2 && [...laners].every(enemyId => enemyBadgeById.get(enemyId)?.isLane)) laneScore += COVERS_ALL_BONUS;

  let proCounterScore = 0;
  for (const hit of proHits) {
    if (hit.probe.enemyId === id) continue;
    proCounterScore += PRO_COUNTER_BONUS;
    const tooltip = comboTextToPlain(hit.counter.text, resolvedNames);
    const existing = enemyBadgeById.get(hit.probe.enemyId);
    if (existing) {
      existing.isLane = true;
      existing.tooltip = tooltip;
      existing.tooltipTokens = hit.counter.text;
    } else {
      const enemyName = names.get(hit.probe.enemyId) ?? `Champion ${hit.probe.enemyId}`;
      enemyBadgeById.set(hit.probe.enemyId, {
        kind: "counter", team: "enemy", targetId: hit.probe.enemyId, targetName: enemyName, locked: hit.probe.locked,
        isLane: true, weight: hit.probe.weight, edge: 0,
        tooltip, tooltipTokens: hit.counter.text,
      });
    }
  }

  const enemyBadges = [...enemyBadgeById.values()].sort(
    (a, b) => Number(!!b.isLane) - Number(!!a.isLane) || (b.weight ?? 0) - (a.weight ?? 0) || (b.edge ?? 0) - (a.edge ?? 0) || a.targetId - b.targetId,
  );
  const { shownAlly, shownEnemy, overflow, overflowSide } = splitCardBadges(allyBadges, enemyBadges);
  const shortReason = buildShortReason(name, allyBadges, enemyBadges, warning, !!curatedEntry, knownLaneWeight >= KNOWN_LANE_WEIGHT, laneScore, restricted?.reason);
  const sentences = [
    ...allyBadges.map(b => b.tooltip),
    ...enemyBadges.map(b => b.tooltip),
    ...(warning ? [`Loses to ${warning.targetName} ${warning.roleLabel}.`] : []),
    ...(curatedEntry?.pick.reason ? [curatedEntry.pick.reason] : []),
  ];
  const total = strength + blind + laneScore + crossLaneScore + proCounterScore + comboScore + denyScore - warnPenalty;
  const winPct = tierRow && tierRow.games > 0 ? tierRow.winPct : (curatedEntry?.pick.winRate ?? NaN);
  const games = tierRow && tierRow.games > 0 ? tierRow.games : (curatedEntry?.pick.games ?? 0);

  return {
    championId: id, name, winPct, games, flex: curatedEntry?.pick.flex ?? false,
    curatedReason: curatedEntry?.pick.reason,
    allyBadges, enemyBadges, shownAlly, shownEnemy, overflow, overflowSide,
    warning, shortReason, ariaDescription: sentences.join(" "),
    score: { strength, blind, lane: laneScore, crossLane: crossLaneScore, proCounter: proCounterScore, combo: comboScore, deny: denyScore, warnPenalty, total },
  };
}
