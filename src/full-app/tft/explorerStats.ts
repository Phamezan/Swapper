// What eight placement counts can and cannot tell. Lower averages are better.

/** Boards that finished 1st to 8th. */
export type Places = number[];

/** Fewer games than this are listed apart and never ranked: the average still moves by half a place.
 *  Mirrors `THIN_FLOOR` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export const MIN_GAMES = 100;
/** 99%: an answer compares dozens of rows at once, and at 95% some would look good by luck alone. */
const Z = 2.576;
/** The spread of eight equally likely places. Keeps three identical finishes from looking certain. */
const EVEN_VARIANCE = 5.25;
const EVEN_GAMES = 20;

export type Summary = {
  games: number; avg: number; top4: number; win: number;
  /** Where the true average likely is. */
  low: number; high: number;
};

const spread = (places: Places, games: number, avg: number) =>
  (places.reduce((sum, count, index) => sum + count * (index + 1 - avg) ** 2, 0) + EVEN_VARIANCE * EVEN_GAMES) / (games + EVEN_GAMES);

export function summarize(places: Places): Summary | null {
  const games = places.reduce((sum, count) => sum + count, 0);
  if (!games) return null;
  const avg = places.reduce((sum, count, index) => sum + count * (index + 1), 0) / games;
  const margin = Z * Math.sqrt(spread(places, games, avg) / games);
  return {
    games, avg,
    top4: places.slice(0, 4).reduce((sum, count) => sum + count, 0) / games,
    win: places[0] / games,
    low: Math.max(1, avg - margin), high: Math.min(8, avg + margin),
  };
}

/** `thin`: too few games. `even`: the average of the question is still inside the likely range. */
export type Verdict = "better" | "worse" | "even" | "thin";

export function verdict(row: Summary, against: Summary): Verdict {
  if (row.games < MIN_GAMES) return "thin";
  return row.high < against.avg ? "better" : row.low > against.avg ? "worse" : "even";
}

/** Two separate questions: both averages can be off. */
export function compare(now: Places, before: Places): { diff: number; verdict: Verdict } | null {
  const a = summarize(now);
  const b = summarize(before);
  if (!a || !b) return null;
  const diff = a.avg - b.avg;
  if (Math.min(a.games, b.games) < MIN_GAMES) return { diff, verdict: "thin" };
  const margin = Z * Math.sqrt(spread(now, a.games, a.avg) / a.games + spread(before, b.games, b.avg) / b.games);
  return { diff, verdict: Math.abs(diff) <= margin ? "even" : diff < 0 ? "better" : "worse" };
}

/** Five-step colour scale for average placement, matching the overlay's thresholds. */
export type PlaceTone = "better" | "good" | "neutral" | "bad" | "worse";

export function placeTone(avg: number): PlaceTone {
  if (avg <= 4.05) return "better";
  if (avg <= 4.35) return "good";
  if (avg < 4.65) return "neutral";
  if (avg < 4.95) return "bad";
  return "worse";
}

/** The games in a row removed from every placement bucket of the total. */
export function withoutPlaces(total: Places, row: Places): Places {
  return total.map((count, index) => Math.max(0, count - (row[index] ?? 0)));
}

export type Split = {
  with: Summary;
  without: Summary | null;
  delta: number | null;
  verdict: Verdict;
};

/** A row against the rest of the question (total minus row), like the overlay ledger. */
export function splitRow(rowPlaces: Places, totalPlaces: Places): Split | null {
  const withStats = summarize(rowPlaces);
  if (!withStats || !summarize(totalPlaces)) return null;
  const restPlaces = withoutPlaces(totalPlaces, rowPlaces);
  const rest = summarize(restPlaces);
  const without = rest && rest.games >= MIN_GAMES ? rest : null;
  const delta = without ? withStats.avg - without.avg : null;
  const verdict: Verdict = withStats.games < MIN_GAMES ? "thin"
    : without ? compare(rowPlaces, restPlaces)?.verdict ?? "even" : "even";
  return { with: withStats, without, delta, verdict };
}

export type SortKey = "proven" | "avg" | "without" | "delta" | "top4" | "win" | "games" | "share";
export type Sort = { key: SortKey; ascending: boolean };

/** Lower placement averages and deltas are better; rates and counts sort high first. */
export function defaultSortAscending(key: SortKey): boolean {
  return key === "proven" || key === "avg" || key === "without" || key === "delta";
}

export function toggleSort(current: Sort, key: SortKey): Sort {
  return current.key === key ? { key, ascending: !current.ascending }
    : { key, ascending: defaultSortAscending(key) };
}

function orderRow(sort: Sort) {
  return (a: { stats: Summary }, b: { stats: Summary }) => {
    const raw = (row: Summary): number | null => {
      switch (sort.key) {
        case "proven": return row.high;
        case "avg": return row.avg;
        case "top4": return row.top4;
        case "win": return row.win;
        case "games": case "share": return row.games;
        case "without": case "delta": return null;
      }
    };
    const av = raw(a.stats), bv = raw(b.stats);
    if (av == null || bv == null) return av == null && bv == null ? b.stats.games - a.stats.games : av == null ? 1 : -1;
    return (sort.ascending ? av - bv : bv - av) || b.stats.games - a.stats.games;
  };
}

/** Ranked rows, and the thin ones apart. Accepts a bare key for the default direction. */
export function rankRows<T extends { stats: Summary }>(rows: T[], sort: SortKey | Sort): { solid: T[]; thin: T[] } {
  const order = typeof sort === "string" ? { key: sort, ascending: defaultSortAscending(sort) } : sort;
  const compare = orderRow(order);
  return {
    solid: rows.filter(row => row.stats.games >= MIN_GAMES).sort(compare),
    thin: rows.filter(row => row.stats.games < MIN_GAMES).sort(compare),
  };
}

/** Sorts answer rows by any ledger column; missing Without/Delta values stay last in both directions. */
export function sortRows<T extends { places: Places; stats: Summary }>(rows: T[], total: Places, sort: Sort): { solid: T[]; thin: T[] } {
  const value = (row: T): number | null => {
    const split = sort.key === "without" || sort.key === "delta" ? splitRow(row.places, total) : null;
    switch (sort.key) {
      case "proven": return row.stats.high;
      case "avg": return row.stats.avg;
      case "without": return split?.without?.avg ?? null;
      case "delta": return split?.delta ?? null;
      case "top4": return row.stats.top4;
      case "win": return row.stats.win;
      case "games": case "share": return row.stats.games;
    }
  };
  const compare = (a: T, b: T) => {
    const av = value(a), bv = value(b);
    if (av == null || bv == null) return av == null && bv == null ? b.stats.games - a.stats.games : av == null ? 1 : -1;
    return (sort.ascending ? av - bv : bv - av) || b.stats.games - a.stats.games;
  };
  return {
    solid: rows.filter(row => row.stats.games >= MIN_GAMES).sort(compare),
    thin: rows.filter(row => row.stats.games < MIN_GAMES).sort(compare),
  };
}

/** Bar length for the Frequency column: a row's games against the most frequent row, 0..1.
 *  Mirrors the frequency bar in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function frequencyShare(games: number, mostGames: number): number {
  if (!(games > 0) || !(mostGames > 0)) return 0;
  return Math.min(1, games / mostGames);
}

export const PAGE = 40;

/** High-confidence and low-confidence rows page and expand on their own. */
export function pagedRows<T>(solid: T[], thin: T[], allSolid: boolean, thinOpen: boolean): { solid: T[]; thin: T[] } {
  return {
    solid: allSolid ? solid : solid.slice(0, PAGE),
    thin: thinOpen ? thin : solid.length ? [] : thin.slice(0, PAGE),
  };
}

/** When an item type group is selected, low-sample rows stay in the same list instead of below the fold.
 *  Mirrors `inline_thin` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function inlineRows<T>(solid: T[], thin: T[], all: boolean): T[] {
  const rows = [...solid, ...thin];
  return all ? rows : rows.slice(0, PAGE);
}
