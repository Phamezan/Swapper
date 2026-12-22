import { patchParams, rankParam, type Question, type Request } from "./explorerQuery.ts";

export const LEVEL_ADD_MIN_BOARDS = 30;
export type LevelCount = { key: string; total: number };
export type LevelPick = { unit: string; boards: number; total: number; share: number };
export type LevelAddMeta = {
  patch: string | null;
  ranks_used: string | null;
  fetched_at: number;
  stale: boolean;
};

/** MetaTFT row keys carry a copy suffix (`-1`); the unit id is the base. */
export const baseUnitId = (key: string) => key.replace(/-\d+$/, "");

/** True when level 9 and level 10 replies share a known patch and effective rank cohort. */
export function sameLevelAddCohort(
  nine: Pick<LevelAddMeta, "patch" | "ranks_used">,
  ten: Pick<LevelAddMeta, "patch" | "ranks_used">,
): boolean {
  return Boolean(nine.patch && ten.patch)
    && nine.patch === ten.patch
    && nine.ranks_used === ten.ranks_used;
}

/** Excludes the level 9 pick from level 10 only when both answers share patch and ranks. */
export function level10Exclude(
  nine: (LevelAddMeta & { pick: LevelPick | null }) | null,
  ten: LevelAddMeta,
): string[] {
  if (!nine?.pick || !sameLevelAddCohort(nine, ten)) return [];
  return [nine.pick.unit];
}

/**
 * Rows come from `units_unique` for a guide board at level 9 or 10.
 * Board units repeat the number of matching boards; every other row counts
 * boards that fielded that unit. Pick the most-played unit not on the board,
 * excluding units already picked for an earlier level when asked.
 */
export function pickLevelAdd(rows: readonly LevelCount[], board: readonly string[], exclude: readonly string[] = [], minBoards = LEVEL_ADD_MIN_BOARDS): LevelPick | null {
  const onBoard = new Set(board);
  const blocked = new Set([...board, ...exclude]);
  let total = 0;
  const candidates = new Map<string, number>();
  for (const row of rows) {
    const unit = baseUnitId(row.key);
    if (onBoard.has(unit)) { total = Math.max(total, row.total); continue; }
    if (blocked.has(unit)) continue;
    candidates.set(unit, Math.max(candidates.get(unit) ?? 0, row.total));
  }
  if (total < minBoards) return null;
  let unit = "";
  let boards = 0;
  for (const [id, count] of candidates) {
    if (count > boards || (count === boards && id.localeCompare(unit) < 0)) { unit = id; boards = count; }
  }
  if (!unit || boards <= 0) return null;
  return { unit, boards, total, share: boards / total };
}

/** The explorer request for units fielded at `level` with this exact guide board. */
export function levelAddRequest(question: Question, boardUnits: readonly string[], level: 9 | 10): Request {
  const rank = rankParam(question.rank);
  return {
    path: "units_unique",
    params: [
      ...patchParams(question.patch),
      ["days", String(question.days)],
      ...(rank ? [["rank", rank] as [string, string]] : []),
      ...[...new Set(boardUnits)].sort().map(id => ["unit_unique", `${id}-1`] as [string, string]),
      ["level", String(level)],
    ],
  };
}
