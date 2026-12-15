// What eight placement counts can and cannot tell. Lower averages are better.

/** Boards that finished 1st to 8th. */
export type Places = number[];

/** Fewer games than this are listed apart and never ranked: the average still moves by half a place. */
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

export type SortKey = "proven" | "avg" | "top4" | "win" | "games";

const ORDER: Record<SortKey, (row: Summary) => number> = {
  // The bad end of the likely range: few games push a row down.
  proven: row => row.high, avg: row => row.avg, top4: row => -row.top4, win: row => -row.win, games: row => -row.games,
};

/** Ranked rows, and the thin ones apart with the most played first. */
export function rankRows<T extends { stats: Summary }>(rows: T[], sort: SortKey): { solid: T[]; thin: T[] } {
  const value = ORDER[sort];
  return {
    solid: rows.filter(row => row.stats.games >= MIN_GAMES).sort((a, b) => value(a.stats) - value(b.stats)),
    thin: rows.filter(row => row.stats.games < MIN_GAMES).sort((a, b) => b.stats.games - a.stats.games),
  };
}
