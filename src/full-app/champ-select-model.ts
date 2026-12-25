import type { Applied, RunesView, Selection, TierRow } from "../runes/types";
import type { RecommendedPick } from "./types";
import { assignRoles, ROLES, roleShares } from "./championsModel.ts";

export type DraftMember = { championId: number; position: string; local: boolean; locked: boolean; cellId?: number; /** The pick intent or an unlocked hover; 0 if none. */ hoverId?: number };
export type DraftTurn = { id: number; cellId: number; ally: boolean; kind: "ban" | "pick"; championId: number; completed: boolean; inProgress: boolean };
export type Draft = { supported?: boolean | null; queueId?: number; scoutable?: boolean; localCellId?: number; /** Every ban and pick, in draft order. */ turns?: DraftTurn[]; allies: DraftMember[]; enemies: DraftMember[]; bans: number[]; allyBans?: number[]; enemyBans?: number[]; canLock?: boolean; /** On your ban turn: the champion hovered to ban, 0 for none yet. */ banTurn?: number; pickable?: number[]; timer: { phase: string; remainingMs: number } | null };
export type PageMode = "idle" | "planning" | "build";
export type SuggestionTab = "recommended" | "all" | "counters";
export type Suggestion = { championId: number; name: string; winPct: number; games: number; flex?: boolean; reason?: string };
export type ApplyStatus = { runes: boolean; spells: boolean; items: boolean };
type Skill = "Q" | "W" | "E" | "R";
export type RoleWeight = { role: string; weight: number };
export type EnemyRoleInfo = { championId: number; locked: boolean; assignedRole: string; roles: RoleWeight[] };

/** Planning until your pick is locked in; un-hovering or swapping before lock stays in planning.
 *  ARAM and Arena have no picks to plan (and no lock-in), so they go straight to the build. */
export function pageMode(view: Pick<RunesView, "phase" | "championId" | "locked" | "mode"> | null | undefined): PageMode {
  if (view?.phase !== "ChampSelect") return "idle";
  const noDraft = view.mode === "aram" || view.mode === "arena";
  return (view.locked || noDraft) && view.championId > 0 ? "build" : "planning";
}

const LCU_ROLES: Record<string, string> = { top: "top", jungle: "jungle", middle: "mid", bottom: "adc", utility: "support" };
/** LCU `assignedPosition` ("middle", "utility") to Swapper's role slug ("mid", "support"). */
export const roleSlug = (position: string) => LCU_ROLES[position.trim().toLowerCase()] ?? "";

/** Below this share of its own games in a role, a champion is not a lane opponent there
 *  (Karthus bot counts, a support in top does not). */
const MIN_ROLE_SHARE = 0.05;

/** Marginal role probability for every revealed enemy, sharing `assignRoles`'s role-share model.
 *  An explicit client position has weight 1; hidden positions normalize across all valid 5-role
 *  assignments so weights for any single role sum to at most 1. */
export function enemyRoleWeights(draft: Draft | null, lists: Record<string, TierRow[]> = {}): EnemyRoleInfo[] {
  const revealed = (draft?.enemies ?? []).filter(member => member.championId > 0);
  if (!revealed.length || revealed.length > ROLES.length) return [];
  const rawShares = revealed.map(member => roleShares(member.championId, lists));
  const explicit = revealed.map(member => roleSlug(member.position));
  const bestRoles = assignRoles(revealed.map((member, i) => ({ championId: member.championId, role: explicit[i] })), lists);
  const weights = rawShares.map(shares => {
    const known = shares.some(Boolean);
    return shares.map(share => (known ? Math.max(share, 1e-4) : 1 / ROLES.length));
  });
  const marginal = revealed.map(() => ROLES.map(() => 0));
  let total = 0;
  const used = new Array<boolean>(ROLES.length).fill(false);
  const chosen = new Array<number>(revealed.length).fill(-1);
  const search = (index: number, prob: number) => {
    if (index === revealed.length) {
      total += prob;
      for (let i = 0; i < chosen.length; i++) marginal[i][chosen[i]] += prob;
      return;
    }
    for (let r = 0; r < ROLES.length; r++) {
      if (used[r] || (explicit[index] && explicit[index] !== ROLES[r])) continue;
      used[r] = true;
      chosen[index] = r;
      search(index + 1, prob * weights[index][r]);
      used[r] = false;
    }
  };
  search(0, 1);
  return revealed.map((member, i) => {
    if (explicit[i]) {
      return { championId: member.championId, locked: member.locked, assignedRole: explicit[i], roles: [{ role: explicit[i], weight: 1 }] };
    }
    const roles: RoleWeight[] = [];
    if (total > 0) {
      for (let r = 0; r < ROLES.length; r++) {
        const weight = marginal[i][r] / total;
        if ((rawShares[i][r] ?? 0) >= MIN_ROLE_SHARE && weight >= MIN_ROLE_SHARE) roles.push({ role: ROLES[r], weight });
      }
      roles.sort((a, b) => b.weight - a.weight);
    }
    return { championId: member.championId, locked: member.locked, assignedRole: bestRoles[i] ?? "", roles };
  });
}

/** The revealed enemies who may be in your lane, with their probability weight (summing to <= 1). */
export function enemyLanerWeights(draft: Draft | null, role: string, lists: Record<string, TierRow[]> = {}): { championId: number; weight: number; locked: boolean }[] {
  const revealed = (draft?.enemies ?? []).filter(member => member.championId > 0);
  if (!role || role === "none") return revealed.length === 1 && !revealed[0].position ? [{ championId: revealed[0].championId, weight: 1, locked: revealed[0].locked }] : [];
  const assigned = revealed.find(member => roleSlug(member.position) === role);
  if (assigned) return [{ championId: assigned.championId, weight: 1, locked: assigned.locked }];
  return enemyRoleWeights(draft, lists)
    .map(enemy => ({ championId: enemy.championId, locked: enemy.locked, weight: enemy.roles.find(r => r.role === role)?.weight ?? 0, first: enemy.assignedRole === role }))
    .filter(enemy => enemy.weight > 0)
    .sort((a, b) => Number(b.first) - Number(a.first) || b.weight - a.weight)
    .map(({ championId, weight, locked }) => ({ championId, weight, locked }));
}

/** The revealed enemies who may be in your lane: the one in your role, or the only revealed enemy in blind pick.
 *  Ranked hides enemy positions, so then it is every unplaced enemy who plays your role in enough of its games
 *  (from the per-role tier lists), the one the team's role assignment puts there first. Empty when unknown. */
export function enemyLaners(draft: Draft | null, role: string, lists: Record<string, TierRow[]> = {}): number[] {
  return enemyLanerWeights(draft, role, lists).map(laner => laner.championId);
}

/** Banned and locked champions, which can no longer be hovered. */
export function takenIds(draft: Draft | null): Set<number> {
  const locked = [...(draft?.allies ?? []), ...(draft?.enemies ?? [])].filter(member => member.locked && !member.local);
  return new Set([...(draft?.bans ?? []), ...locked.map(member => member.championId)].filter(id => id > 0));
}

/** Every champion A to Z, with the role's win rate where the tier list has one. */
/** Every champion played in the role (its tier list), A to Z; every champion when the role list is unavailable. */
export function allChampions(names: Map<number, string>, rows: TierRow[], taken: Set<number>): Suggestion[] {
  const stats = new Map(rows.map(row => [row.championId, row]));
  return [...names].filter(([id]) => !taken.has(id) && (!stats.size || stats.has(id))).sort(([, a], [, b]) => a.localeCompare(b))
    .map(([championId, name]) => {
      const row = stats.get(championId);
      return { championId, name, winPct: row?.winPct ?? NaN, games: row?.games ?? 0 };
    });
}

export function recommendedSuggestions(picks: RecommendedPick[], names: Map<number, string>, taken: Set<number>): Suggestion[] {
  return picks.filter(pick => !taken.has(pick.championId))
    .map(pick => ({ championId: pick.championId, name: names.get(pick.championId) ?? `Champion ${pick.championId}`, winPct: pick.winRate, games: pick.games, flex: pick.flex, ...(pick.reason && { reason: pick.reason }) }));
}

const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every(id => b.includes(id));
export function samePage(applied: Applied | null | undefined, selection: Selection | null | undefined): boolean {
  if (!applied || !selection) return false;
  return applied.primaryPageId === selection.primaryPageId && applied.secondaryPageId === selection.secondaryPageId
    && applied.keystone === selection.keystone && sameSet(applied.primaryRunes, selection.primaryRunes)
    && sameSet(applied.secondaryRunes, selection.secondaryRunes) && applied.shards.join() === selection.shards.join();
}

export const itemSetKey = (
  championId: number,
  items: number[],
  suggested: number[] = [],
  alternatives: number[] = [],
  buyFirst: number[] = [],
  bootsAfter: number | null = null,
) => {
  if (!items.length) return "";
  const extra = suggested.length || alternatives.length ? `|${suggested.join(",")}|${alternatives.join(",")}` : "";
  const buys = buyFirst.length || bootsAfter != null ? `|bf:${buyFirst.join(",")}|ba:${bootsAfter ?? ""}` : "";
  return `${championId}:${items.join(",")}${extra}${buys}`;
};

/** What the client already has for the shown build. Items are only known from this page's own import. */
export function applyStatus(client: RunesView | null | undefined, championId: number, selection: Selection | null, spells: number[], itemsKey: string, importedKey: string | null): ApplyStatus {
  const own = client?.phase === "ChampSelect" && client.championId === championId;
  return {
    runes: own && client.applied?.championId === championId && samePage(client.applied, selection),
    spells: own && spells.length === 2 && client.spells.spell1Id === spells[0] && client.spells.spell2Id === spells[1],
    items: !!itemsKey && itemsKey === importedKey,
  };
}

/** Q/W/E/R rows over levels 1-18; a cell holds its level when that skill is taken then. */
export function skillGrid(order: string | string[] | null | undefined, levels = 18): { skill: Skill; cells: (number | null)[] }[] {
  const steps = completeSkillOrder([...(Array.isArray(order) ? order.join("") : order ?? "").toUpperCase()], levels).slice(0, levels);
  return (["Q", "W", "E", "R"] as Skill[]).map(skill => ({ skill, cells: Array.from({ length: levels }, (_, i) => steps[i] === skill ? i + 1 : null) }));
}

/** Builds report 15 levels; the rest follows League's rules: the ultimate at 6, 11 and 16, each basic
 *  skill caps at 5 points and fills in max order. Short or unclear orders are left as reported. */
export function completeSkillOrder(steps: string[], levels = 18): string[] {
  const priority = maxOrder(steps);
  if (steps.length < 15 || priority.length !== 3 || steps.some(step => !"QWER".includes(step))) return steps;
  const done = [...steps];
  const count = (skill: string) => done.filter(step => step === skill).length;
  while (done.length < levels) {
    const level = done.length + 1;
    const ultimates = level >= 16 ? 3 : level >= 11 ? 2 : level >= 6 ? 1 : 0;
    const next = count("R") < ultimates ? "R" : priority.find(skill => count(skill) < 5);
    if (!next) break;
    done.push(next);
  }
  return done;
}

/** The max order, e.g. ["Q", "E", "W"]: the reported priority, else the order basic skills fill up in. */
export function maxOrder(order: string | string[] | null | undefined, priority?: string | null): Skill[] {
  const reported = [...(priority ?? "").toUpperCase()].filter((key): key is Skill => "QWE".includes(key));
  if (reported.length === 3 && new Set(reported).size === 3) return reported;
  const steps = [...(Array.isArray(order) ? order.join("") : order ?? "").toUpperCase()];
  if (steps.length < 9) return [];
  const stats = (["Q", "W", "E"] as Skill[]).map(skill => ({ skill, count: steps.filter(step => step === skill).length, last: steps.lastIndexOf(skill) }));
  return stats.sort((a, b) => b.count - a.count || a.last - b.last).map(stat => stat.skill);
}

const PHASES: Record<string, string> = { PLANNING: "Declare intent", FINALIZATION: "Finalizing", GAME_STARTING: "Game starting" };
/** What the draft waits for, under the clock. */
export function turnLabel(draft: Draft | null): string {
  const phase = draft?.timer?.phase ?? "";
  if (PHASES[phase]) return PHASES[phase];
  if (draft?.banTurn !== undefined) return "Your ban";
  if (draft?.canLock) return "Your pick";
  const turn = draft?.turns?.find(turn => turn.inProgress);
  if (turn) return `${turn.ally ? "Your team" : "Enemy"} ${turn.kind === "ban" ? "bans" : "picks"}`;
  return phase === "BAN_PICK" ? "Picks and bans" : "Waiting for draft";
}

/** Whole seconds left in the draft phase, counting down from when the draft was read. */
export function secondsLeft(timer: Draft["timer"], readAt: number, now: number): number | null {
  if (!timer || timer.remainingMs <= 0) return null;
  return Math.max(0, Math.ceil((timer.remainingMs - (now - readAt)) / 1000));
}

export const searchKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Champions whose name matches `query` (ignoring case, spaces and punctuation),
 *  names starting with it first, minus taken ones. */
export function searchChampions(names: Map<number, string>, query: string, taken: Set<number>, limit = 16): { championId: number; name: string }[] {
  const q = searchKey(query);
  if (!q) return [];
  return [...names].filter(([id, name]) => !taken.has(id) && searchKey(name).includes(q))
    .sort(([, a], [, b]) => Number(!searchKey(a).startsWith(q)) - Number(!searchKey(b).startsWith(q)) || a.localeCompare(b))
    .slice(0, limit).map(([championId, name]) => ({ championId, name }));
}
