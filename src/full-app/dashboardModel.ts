// Pure Dashboard logic: queue default and the five comparison tiles.
// Kept free of React so node:test can cover it.
import { fmtCompact } from "./ui/format.ts";
import { fmtAgo } from "../runes/types.ts";
import type { Bench, Game, LpPoint, Player, Snapshot } from "./types";

/** Fewer comparable games than this and a tile shows only the user's value. */
export const MIN_COMPARED = 4;

export const benchKey = (game: Game) => `${game.championId}|${game.role}`;

/** Games newest first, whatever order the snapshot arrived in. */
export const newestFirst = (games: Game[]) => [...games].sort((a, b) => b.createdAt - a.createdAt);

export function defaultQueue(games: Game[]) {
  return games.filter(g => g.queue === "solo").length >= 5 ? "solo" : "all";
}

export const me = (game: Game) => game.players.find(p => p.me);
export const opponent = (game: Game) => game.opponent == null ? undefined : game.players[game.opponent];

/** A support's farm stat is vision, not CS: the game's vision score
 *  (metrics[5] is per minute) as a total with its rate. Other roles, and
 *  games without a recorded rate, keep CS. */
export function supportVision(game: Game) {
  if (game.role !== "support") return null;
  const perMin = game.metrics[5];
  if (perMin == null || !(game.duration > 0)) return null;
  return { total: Math.round(perMin * game.duration / 60), perMin };
}

/** Vision gap to the lane opponent. u.gg season games carry no opponent
 *  vision (0), so the gap only exists when the opponent's score is known. */
export function visionGap(game: Game, opp?: Player) {
  const vision = supportVision(game);
  return vision && opp && opp.vision > 0 ? vision.total - opp.vision : null;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => values.length ? sum(values) / values.length : null;

/** Kill participation and damage share of `player` within their team. */
function teamShare(game: Game, player: Player, field: "kp" | "damage") {
  const team = game.players.filter(p => p.ally === player.ally);
  if (team.length !== 5) return null;
  if (field === "kp") {
    const kills = sum(team.map(p => p.kills));
    return kills ? Math.min(100, 100 * (player.kills + player.assists) / kills) : null;
  }
  const damage = sum(team.map(p => p.damage));
  return damage ? 100 * player.damage / damage : null;
}

type Stat = { label: string; unit: string; digits: number; of: (game: Game, p: Player) => number | null; bench?: (b: Bench) => number };
const kda = (k: number, d: number, a: number) => (k + a) / Math.max(1, d);
const STATS: Record<string, Stat> = {
  kda: { label: "KDA", unit: "", digits: 2, of: (_, p) => kda(p.kills, p.deaths, p.assists), bench: b => kda(b.kills, b.deaths, b.assists) },
  cs: { label: "CS / game", unit: "", digits: 0, of: (_, p) => p.cs, bench: b => b.cs },
  damage: { label: "Damage / game", unit: "", digits: 0, of: (_, p) => p.damage, bench: b => b.damage },
  kp: { label: "Kill participation", unit: "%", digits: 0, of: (g, p) => teamShare(g, p, "kp") },
  share: { label: "Damage share", unit: "%", digits: 0, of: (g, p) => teamShare(g, p, "damage") },
  vision: { label: "Vision / min", unit: "", digits: 2, of: (g, p) => p.vision / Math.max(1, g.duration / 60) },
};

export type Tile = {
  key: string; label: string; unit: string; digits: number;
  value: number | null;
  /** The user's value in each game, in the order the games were given. */
  series: number[];
  /** What the value is compared with, when there were enough games. */
  versus: { label: string; value: number; delta: number; games: number } | null;
};

export function mainRole(games: Game[]) {
  const counts = new Map<string, number>();
  for (const g of games) counts.set(g.role, (counts.get(g.role) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "mid";
}

/** KDA, CS and damage against the same champion in the user's tier (falling
 *  back to the lane opponent), KP and damage share against the lane opponent.
 *  Supports get vision instead of CS. */
export function tiles(games: Game[], benches: Record<string, Bench>, tierLabel: string, championName: (id: number) => string): Tile[] {
  const keys = ["kda", mainRole(games) === "support" ? "vision" : "cs", "damage", "kp", "share"];
  const champions = new Set(games.map(g => g.championId));
  const benchLabel = champions.size === 1 ? `${championName([...champions][0])} ${tierLabel}` : `${tierLabel} avg`;
  return keys.map(key => {
    const stat = STATS[key];
    const own = games.flatMap(g => { const p = me(g); const v = p && stat.of(g, p); return v == null ? [] : [v]; });
    const tile: Tile = { key, label: stat.label, unit: stat.unit, digits: stat.digits, value: mean(own), series: own, versus: null };
    const benched = stat.bench ? games.filter(g => benches[benchKey(g)] && me(g)) : [];
    if (stat.bench && benched.length >= MIN_COMPARED) {
      const mine = mean(benched.map(g => stat.of(g, me(g)!)!))!;
      const theirs = mean(benched.map(g => stat.bench!(benches[benchKey(g)])))!;
      // The tile shows the user over the same games it compares.
      tile.value = mine;
      tile.versus = { label: benchLabel, value: theirs, delta: mine - theirs, games: benched.length };
      return tile;
    }
    const pairs = games.flatMap(g => {
      const p = me(g), o = opponent(g);
      const a = p && stat.of(g, p), b = o && stat.of(g, o);
      return a == null || b == null ? [] : [[a, b]];
    });
    if (pairs.length >= MIN_COMPARED) {
      const [mine, theirs] = [mean(pairs.map(p => p[0]))!, mean(pairs.map(p => p[1]))!];
      tile.value = mine;
      tile.versus = { label: "lane opp.", value: theirs, delta: mine - theirs, games: pairs.length };
    }
    return tile;
  });
}

export function formatStat(value: number, digits: number, unit = "") {
  return `${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit}`;
}

/** How a value compares with its reference: within 5% reads as even. */
export function tone(value: number, reference: number): "up" | "even" | "down" {
  const diff = value - reference;
  if (Math.abs(diff) <= 0.05 * Math.abs(reference)) return "even";
  return diff > 0 ? "up" : "down";
}

/** Where a value sits on a diverging meter around its reference: −1…1, full scale at ±100%. */
export function meter(value: number, reference: number) {
  return reference ? Math.max(-1, Math.min(1, (value - reference) / Math.abs(reference))) : 0;
}

/** The Solo/Duo bracket label for a tier, matching the benchmark brackets. */
export function tierLabel(tier: string | undefined) {
  const t = (tier ?? "").toUpperCase();
  if (["MASTER", "GRANDMASTER", "CHALLENGER"].includes(t)) return "Master+";
  return t && t !== "NONE" ? t.charAt(0) + t.slice(1).toLowerCase() : "all ranks";
}

export type Today = { games: number; wins: number; losses: number; lp: number | null; seconds: number; since: number | null };

const APEX = ["MASTER", "GRANDMASTER", "CHALLENGER"];
const onLadder = (tier: string) => LADDER.includes(tier) || APEX.includes(tier);

/** Today's net LP: ladder score now (the live `rank`) minus the score at the last
 *  record before today's first Solo/Duo game, else the first record of today.
 *  Null without a ranked game today, a current rank or such a baseline: never a partial sum. */
function lpToday(played: Game[], midnight: number, rank: Snapshot["rank"], history: LpPoint[]) {
  const first = Math.min(...played.filter(g => g.queue === "solo").map(g => g.createdAt));
  if (!rank || !onLadder(rank.tier) || !Number.isFinite(first)) return null;
  const points = history.filter(p => onLadder(p.tier)).sort((a, b) => a.at - b.at);
  const base = points.filter(p => p.at < first).pop() ?? points.find(p => p.at >= midnight);
  return base ? ladderScore(rank) - ladderScore(base) : null;
}

/** The session summary: every game since local midnight, any queue. LP covers
 *  Solo/Duo only, taken from the recorded LP history (see `lpToday`). */
export function today(games: Game[], now: number, rank: Snapshot["rank"] = null, history: LpPoint[] = []): Today {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const played = games.filter(g => g.createdAt >= midnight);
  return {
    games: played.length, wins: played.filter(g => g.win).length, losses: played.filter(g => !g.win).length,
    lp: lpToday(played, midnight, rank, history),
    seconds: sum(played.map(g => g.duration)),
    since: played.length ? Math.min(...played.map(g => g.createdAt)) : null,
  };
}

/** 1h 52m, or 48m under an hour. */
export function playTime(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m` : `${minutes}m`;
}

const LADDER = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
const DIVISIONS = ["IV", "III", "II", "I"];
const title = (tier: string) => tier.charAt(0) + tier.slice(1).toLowerCase();

/** Ladder position in LP, mirroring `score` in lp.rs: 100 per division, apex tiers share the top base. */
export function ladderScore(rank: Pick<LpPoint, "tier" | "division" | "lp">) {
  const tier = LADDER.indexOf(rank.tier);
  const division = Math.max(0, DIVISIONS.indexOf(rank.division));
  return (tier < 0 ? LADDER.length * 400 : tier * 400 + division * 100) + rank.lp;
}

/** `nextTier`/`nextDivision`: the rank `next` names, for its crest ("" division for Master). */
export type Progress = { lp: number; next: string | null; toNext: number | null; nextTier: string | null; nextDivision: string | null };
/** LP to the next division. Apex tiers have no division to climb to.
 *  shortcut: Diamond I reads "Master" at 100 LP, the real cut-off moves daily. */
export function rankProgress(rank: NonNullable<Snapshot["rank"]>): Progress {
  const tier = LADDER.indexOf(rank.tier);
  if (tier < 0) return { lp: rank.lp, next: null, toNext: null, nextTier: null, nextDivision: null };
  const division = DIVISIONS.indexOf(rank.division);
  const [nextTier, nextDivision] = division < 3 ? [rank.tier, DIVISIONS[division + 1]]
    : tier < LADDER.length - 1 ? [LADDER[tier + 1], "IV"] : ["MASTER", ""];
  return { lp: rank.lp, next: `${title(nextTier)} ${nextDivision}`.trim(), toNext: Math.max(0, 100 - rank.lp), nextTier, nextDivision };
}

/** The rank gauge: a 270° arc open at the bottom in a 200×200 viewBox, run from 0 (bottom left) to 1 (bottom right). */
export const GAUGE = { c: 100, r: 86 };
const to2 = (n: number) => Math.round(n * 100) / 100;
export function gaugePoint(fraction: number) {
  const angle = 2 * Math.PI * (.75 * Math.min(1, Math.max(0, fraction)) - .375);
  return { x: to2(GAUGE.c + GAUGE.r * Math.sin(angle)), y: to2(GAUGE.c - GAUGE.r * Math.cos(angle)) };
}
/** SVG path along the gauge between two fractions, clockwise. */
export function gaugeArc(from: number, to: number) {
  const a = gaugePoint(from), b = gaugePoint(to);
  return `M${a.x} ${a.y}A${GAUGE.r} ${GAUGE.r} 0 ${.75 * (to - from) > .5 ? 1 : 0} 1 ${b.x} ${b.y}`;
}

const DAY = 864e5;
const HOUR = 36e5;
const GRAPH_DAYS = 30;
const APEX_SCORE = LADDER.length * 400;
/** Up to this many recorded points every record is drawn; up to `SESSIONS_UP_TO` they group into play sessions, above that into days. */
const GAMES_UP_TO = 20;
const SESSIONS_UP_TO = 45;
/** A pause longer than this (or a new calendar day) starts a new play session. */
const SESSION_GAP = 4 * HOUR;
/** Idle stretches longer than this get a capped break corridor instead of time-scaled width. */
const BREAK_GAP = 5 * DAY;
/** Room above and below the series in viewBox units. */
const FRAME_TOP = 14;
const FRAME_BOTTOM = 12;
/** Inline delta pills only show on very small histories where every step has plenty of room. */
const PILLS_UP_TO = 6;
/** Inline delta pills closer than this share of the width would overlap, so the later one is dropped. */
const PILL_SPACING = .14;

/** Ladder rank at a score; every apex score reads as Master, since apex cut-offs move daily. */
const rankAt = (score: number) => score >= APEX_SCORE ? { tier: "MASTER", division: "" }
  : { tier: LADDER[Math.floor(score / 400)], division: DIVISIONS[Math.floor(score % 400 / 100)] };
/** Rung label for a division floor: D1, E4, Master. */
const shortRank = (score: number) => {
  const { tier, division } = rankAt(score);
  return division ? `${tier[0]}${4 - DIVISIONS.indexOf(division)}` : title(tier);
};

export type GraphMode = "games" | "sessions" | "daily";
export type GraphPoint = {
  x: number; y: number;
  /** The record the point closes on: the game, or the last record of its session or day. */
  point: LpPoint;
  score: number;
  /** Games since the previous point, and how they split. */
  games: number; wins: number; losses: number;
  /** Ladder LP gained since the previous point; null on the first. */
  delta: number | null;
  /** Lowest and highest ladder score the point covers, from the previous close. `minY` is the top of that range on screen, `maxY` its bottom. */
  range: [number, number]; minY: number; maxY: number;
  /** An idle break of more than three days separates this point from the previous one. */
  breakBefore: boolean;
};
/** A rank rung: `tier` shows its crest; `gate` marks the promotion target. */
export type LpGuide = { y: number; label: string; detail?: string; tier: string | null; major: boolean; gate: boolean };
/** Where the line crosses a division (`major`: a tier) boundary, and the rank it enters. */
export type LpCrossing = { x: number; y: number; tier: string; division: string; up: boolean; major: boolean; at: number };
export type LpGraph = {
  mode: GraphMode;
  points: GraphPoint[];
  /** Full SVG path: monotone curves inside play segments, straight bridges across idle breaks. */
  path: string;
  /** Each continuous play segment smoothed on its own, so a long break never bends real games; `from`/`to` index `points`. */
  segments: { path: string; from: number; to: number }[];
  /** Idle breaks between segments, with their length in days. */
  gaps: { x1: number; y1: number; x2: number; y2: number; days: number }[];
  /** Session or daily high/low band; null when every game is drawn. */
  envelope: string | null;
  /** The tier each height range belongs to, as fractions from the top, for the line's color stops. */
  tiers: { from: number; to: number; tier: string }[];
  guides: LpGuide[];
  /** Ruler ticks on the LP axis. */
  ticks: { y: number; major: boolean }[];
  crossings: LpCrossing[];
  /** The next division or tier above the latest point; null at apex tiers, whose cut-offs move daily. */
  gate: { tier: string; division: string; name: string; toGo: number; y: number } | null;
  /** Per-game LP changes to print on the line, when every game is drawn and there is room. */
  pills: { x: number; y: number; delta: number; games: number }[];
  singleDivision: boolean;
  apex: boolean;
  /** Records inside the 30-day window, before grouping. */
  recordedCount: number;
  /** LP gained (negative when lost) over the last 30 and 7 days; null without a point to compare with. */
  month: number | null;
  week: number | null;
  peak: LpPoint;
};

type XY = { x: number; y: number };
type Piece = { p: XY; c1: XY; c2: XY; q: XY; line?: boolean };
const fixed = (v: number) => v.toFixed(1);

/** Monotone cubic (Fritsch-Carlson) Bezier pieces through points sorted by x. */
function monotone(points: XY[]): Piece[] {
  const n = points.length;
  if (n < 2) return [];
  const m = points.slice(0, -1).map((p, i) => {
    const dx = points[i + 1].x - p.x;
    return dx ? (points[i + 1].y - p.y) / dx : 0;
  });
  const t = points.map((_, i) => i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const [a, b] = [t[i] / m[i], t[i + 1] / m[i]];
    const s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  return points.slice(0, -1).map((p, i) => {
    const q = points[i + 1], h = (q.x - p.x) / 3;
    return { p, c1: { x: p.x + h, y: p.y + h * t[i] }, c2: { x: q.x - h, y: q.y - h * t[i + 1] }, q };
  });
}
const pieceD = (s: Piece) => s.line ? ` L${fixed(s.q.x)},${fixed(s.q.y)}`
  : ` C${fixed(s.c1.x)},${fixed(s.c1.y)} ${fixed(s.c2.x)},${fixed(s.c2.y)} ${fixed(s.q.x)},${fixed(s.q.y)}`;

/** Monotone cubic (Fritsch-Carlson) through points sorted by x, as an SVG path. */
export function smoothPath(points: XY[]) {
  return points.length ? `M${fixed(points[0].x)},${fixed(points[0].y)}${monotone(points).map(pieceD).join("")}` : "";
}

function bezier(s: Piece, u: number): XY {
  const v = 1 - u, [a, b, c, d] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
  return { x: a * s.p.x + b * s.c1.x + c * s.c2.x + d * s.q.x, y: a * s.p.y + b * s.c1.y + c * s.c2.y + d * s.q.y };
}
/** Where a piece reaches height y; Fritsch-Carlson keeps y monotone inside each piece, so bisection finds it. */
function solveY(s: Piece, y: number) {
  let lo = 0, hi = 1;
  const rising = s.q.y < s.p.y;
  for (let k = 0; k < 28; k++) {
    const mid = (lo + hi) / 2;
    if ((bezier(s, mid).y > y) === rising) lo = mid; else hi = mid;
  }
  return bezier(s, (lo + hi) / 2);
}

type Node = { point: LpPoint; score: number; wins: number; losses: number; low: number; high: number };

/** Every game for small histories, play sessions for medium ones, calendar days for heavy ones.
 *  The first record always stays its own point, so the climb starts at its true opening LP. */
function resolve(ranged: LpPoint[]): { mode: GraphMode; nodes: Node[] } {
  const mode: GraphMode = ranged.length <= GAMES_UP_TO ? "games" : ranged.length <= SESSIONS_UP_TO ? "sessions" : "daily";
  const node = (i: number): Node => {
    const [p, prev] = [ranged[i], ranged[i - 1]];
    // Seeded points have no game counts, so no count spans them.
    const counted = prev && !p.source && !prev.source;
    const score = ladderScore(p);
    return { point: p, score, low: score, high: score,
      wins: counted ? Math.max(0, p.wins - prev.wins) : 0, losses: counted ? Math.max(0, p.losses - prev.losses) : 0 };
  };
  if (mode === "games") return { mode, nodes: ranged.map((_, i) => node(i)) };
  const day = (at: number) => new Date(at).toDateString();
  const nodes = [node(0)];
  for (let i = 1; i < ranged.length; i++) {
    const cur = nodes.length > 1 ? nodes[nodes.length - 1] : null;
    const next = node(i);
    const joins = cur && day(cur.point.at) === day(next.point.at) && (mode === "daily" || next.point.at - ranged[i - 1].at <= SESSION_GAP);
    if (cur && joins) {
      nodes[nodes.length - 1] = { ...next, wins: cur.wins + next.wins, losses: cur.losses + next.losses,
        low: Math.min(cur.low, next.score), high: Math.max(cur.high, next.score) };
    } else {
      const open = nodes[nodes.length - 1].score;
      nodes.push({ ...next, low: Math.min(open, next.score), high: Math.max(open, next.score) });
    }
  }
  return { mode, nodes };
}

/** Event-paced x: active steps share the width (80% even rhythm, 20% time), idle breaks over five days
 *  get a corridor of 10–14% each, all corridors together capped at 30%. */
function placeX(nodes: Node[], width: number) {
  const gaps = nodes.slice(1).map((q, i) => q.point.at - nodes[i].point.at);
  const breaks = gaps.map(g => g > BREAK_GAP);
  const active = gaps.filter((_, i) => !breaks[i]);
  const meanGap = active.length ? sum(active) / active.length || 1 : 1;
  const k = nodes.length;
  const padLeft = width * (k <= 3 ? .11 : k <= 8 ? .05 : .03);
  const padRight = Math.max(padLeft, width * .055);
  const inner = width - padLeft - padRight;
  let corridors = gaps.map((g, i) => breaks[i] ? inner * (.10 + .04 * Math.min(1, (g / DAY - 5) / 25)) : 0);
  if (!active.length) corridors = gaps.map(() => inner / gaps.length);
  const total = sum(corridors), cap = inner * .3;
  if (active.length && total > cap) corridors = corridors.map(c => c * cap / total);
  const units = gaps.map((g, i) => breaks[i] ? 0 : .8 + .2 * g / meanGap);
  const activeWidth = inner - sum(corridors), unitSum = sum(units) || 1;
  const xs = [padLeft];
  gaps.forEach((_, i) => xs.push(xs[i] + (breaks[i] ? corridors[i] : units[i] / unitSum * activeWidth)));
  return { xs, breaks };
}

/** Rank-first y framing: one division between its crest and the promotion gate, division rungs across
 *  a climb, or plain 100/200 LP rungs at apex tiers (no invented Grandmaster/Challenger cut-offs). */
function frameY(nodes: Node[], height: number) {
  const min = Math.min(...nodes.map(n => n.low)), max = Math.max(...nodes.map(n => n.high));
  const last = nodes[nodes.length - 1];
  const apex = min >= APEX_SCORE;
  const singleDivision = !apex && Math.floor(min / 100) === Math.floor(max / 100);
  const target = last.score < APEX_SCORE ? Math.floor(last.score / 100) * 100 + 100 : null;
  let low: number, high: number, step: number;
  if (apex) {
    step = max - min <= 500 ? 100 : 200;
    low = APEX_SCORE + Math.max(0, Math.floor((min - APEX_SCORE - 8) / step) * step);
    high = APEX_SCORE + Math.ceil((max - APEX_SCORE + 8) / step) * step;
  } else if (singleDivision) {
    low = Math.floor(min / 100) * 100; high = low + 100; step = 50;
  } else {
    low = Math.max(0, Math.floor((min - 6) / 100) * 100);
    high = Math.max(target ?? 0, Math.ceil((max + 6) / 100) * 100);
    step = (high - low) / 100 <= 9 ? 100 : 400;
  }
  const y = (score: number) => FRAME_TOP + (high - score) / (high - low) * (height - FRAME_TOP - FRAME_BOTTOM);
  // Apex tiers come from the records themselves: the latest apex record colors the apex band.
  const apexTier = [...nodes].reverse().find(n => n.score >= APEX_SCORE)?.point.tier ?? "MASTER";
  const guides: LpGuide[] = [];
  const rung = (score: number, label: string, tier: string | null, major: boolean, detail?: string) =>
    guides.push({ y: y(score), label, ...(detail === undefined ? {} : { detail }), tier, major, gate: score === target });
  if (singleDivision) {
    rung(low, shortRank(low), rankAt(low).tier, true, "0 LP");
    rung(low + 50, "50 LP", null, false);
    rung(high, shortRank(high), rankAt(high).tier, true);
  } else if (apex) {
    for (let score = low; score <= high; score += step)
      rung(score, `${score - APEX_SCORE} LP`, score === low ? nodes.reduce((a, b) => b.score < a.score ? b : a).point.tier : null, score === low);
  } else {
    for (let score = low; score <= high; score += 100) {
      const floor = score % 400 === 0;
      if (score > APEX_SCORE) { if (step === 100 || (score - APEX_SCORE) % 400 === 0) rung(score, `${score - APEX_SCORE} LP`, null, false); }
      else if (step === 100 || floor) rung(score, shortRank(score), rankAt(score).tier, floor);
    }
  }
  const tickStep = singleDivision ? 10 : step / 4, majorStep = singleDivision ? 50 : step;
  const ticks = [];
  for (let score = Math.ceil(low / tickStep) * tickStep; score <= high; score += tickStep) ticks.push({ y: y(score), major: score % majorStep === 0 });
  // Tier bands from top to bottom without gaps; the outer bands reach the plot edges.
  const bounds = [...LADDER.map((_, i) => i * 400), APEX_SCORE, Infinity];
  const bands = bounds.slice(0, -1).map((floor, i) => ({ floor, top: Math.min(high, bounds[i + 1]), bottom: Math.max(low, floor) }))
    .filter(b => b.top > b.bottom).reverse();
  const tiers = bands.map((b, i) => ({ from: i ? y(b.top) / height : 0, to: i === bands.length - 1 ? 1 : y(b.bottom) / height,
    tier: b.floor >= APEX_SCORE ? apexTier : rankAt(b.floor).tier }));
  const progress = target == null ? null : rankProgress(last.point);
  const gate = progress?.next && target != null ? { tier: progress.nextTier!, division: progress.nextDivision!, name: progress.next, toGo: target - last.score, y: y(target) } : null;
  return { y, guides, ticks, tiers, gate, apex, singleDivision };
}

/** Division and tier crossings on the line. A boundary crossed more than once keeps its latest crossing;
 *  a division pip right beside a tier medallion is dropped. Apex tiers cross where the recorded tier changes. */
function crossingsOf(pieces: { piece: Piece; a: GraphPoint; b: GraphPoint }[], y: (score: number) => number) {
  const found = new Map<string, LpCrossing>();
  for (const { piece, a, b } of pieces) {
    const up = b.score > a.score;
    for (let score = Math.floor(Math.min(a.score, b.score) / 100) * 100 + 100; score <= Math.min(APEX_SCORE, Math.max(a.score, b.score)); score += 100) {
      if ((a.score < score) === (b.score < score)) continue;
      const at = solveY(piece, y(score)), rank = rankAt(up ? score : score - 1);
      found.set(String(score), { x: at.x, y: at.y, ...rank, up, major: score % 400 === 0, at: b.point.at });
    }
    if (a.score >= APEX_SCORE && b.score >= APEX_SCORE && a.point.tier !== b.point.tier) {
      found.set([a.point.tier, b.point.tier].sort().join(), { x: b.x, y: b.y, tier: b.point.tier, division: "", major: true, at: b.point.at,
        up: APEX.indexOf(b.point.tier) > APEX.indexOf(a.point.tier) });
    }
  }
  const all = [...found.values()], medals = all.filter(c => c.major);
  return all.filter(c => c.major || medals.every(m => Math.hypot(m.x - c.x, m.y - c.y) > 16)).sort((a, b) => a.x - b.x);
}

/** The Solo/Duo LP line over the last 30 days; null below two points, where there is nothing to draw. */
export function lpGraph(history: LpPoint[] | undefined, now: number, width: number, height: number): LpGraph | null {
  const sorted = (history ?? []).filter(p => onLadder(p.tier) && Number.isFinite(p.at) && Number.isFinite(p.lp) && p.lp >= 0 && p.at <= now)
    .sort((a, b) => a.at - b.at);
  const all = sorted.filter((p, i) => p.at !== sorted[i + 1]?.at);
  const ranged = all.filter(p => p.at >= now - GRAPH_DAYS * DAY);
  if (ranged.length < 2) return null;
  const { mode, nodes } = resolve(ranged);
  const { xs, breaks } = placeX(nodes, width);
  const frame = frameY(nodes, height);
  const points: GraphPoint[] = nodes.map((n, i) => ({
    x: xs[i], y: frame.y(n.score), point: n.point, score: n.score, games: n.wins + n.losses, wins: n.wins, losses: n.losses,
    delta: i ? n.score - nodes[i - 1].score : null, range: [n.low, n.high], minY: frame.y(n.high), maxY: frame.y(n.low), breakBefore: !!breaks[i - 1],
  }));
  // Segments split at idle breaks; each gets its own spline, the breaks get straight bridges.
  const segments: GraphPoint[][] = [];
  points.forEach(p => p.breakBefore || !segments.length ? segments.push([p]) : segments[segments.length - 1].push(p));
  const pieces = segments.flatMap((segment, s) => {
    const curves = monotone(segment).map((piece, i) => ({ piece, a: segment[i], b: segment[i + 1] }));
    const next = segments[s + 1]?.[0], end = segment[segment.length - 1];
    return next ? [...curves, { piece: { p: end, c1: end, c2: next, q: next, line: true }, a: end, b: next }] : curves;
  });
  const path = `M${fixed(points[0].x)},${fixed(points[0].y)}${pieces.map(s => pieceD(s.piece)).join("")}`;
  const band = (segment: GraphPoint[]) => {
    const top = segment.map(p => ({ x: p.x, y: p.minY })), bottom = segment.map(p => ({ x: p.x, y: p.maxY })).reverse();
    return `${smoothPath(top)} L${fixed(bottom[0].x)},${fixed(bottom[0].y)}${monotone(bottom).map(pieceD).join("")} Z`;
  };
  const pills: LpGraph["pills"] = [];
  const lastX = points[points.length - 1].x;
  if (mode === "games" && points.length <= PILLS_UP_TO) for (const { piece, a, b } of pieces) {
    const mid = bezier(piece, .5), delta = b.score - a.score;
    if (!delta || lastX - mid.x < width * .12 || (pills.length && mid.x - pills[pills.length - 1].x < width * PILL_SPACING)) continue;
    pills.push({ x: mid.x, y: Math.min(height - 12, Math.max(12, mid.y + (delta > 0 ? -15 : 15))), delta, games: b.games });
  }
  const latest = points[points.length - 1].score;
  // The last point before the window is the fairest baseline; else the window's first point.
  const gain = (days: number) => {
    const cutoff = now - days * DAY;
    const base = [...all].reverse().find(p => p.at <= cutoff) ?? ranged.find(p => p.at > cutoff);
    return base && base !== ranged[ranged.length - 1] ? latest - ladderScore(base) : null;
  };
  return {
    mode, points, path, pills,
    segments: segments.map(segment => ({ path: smoothPath(segment), from: points.indexOf(segment[0]), to: points.indexOf(segment[segment.length - 1]) })),
    gaps: points.slice(1).flatMap((p, i) => p.breakBefore ? [{ x1: points[i].x, y1: points[i].y, x2: p.x, y2: p.y, days: Math.round((p.point.at - points[i].point.at) / DAY) }] : []),
    envelope: mode === "games" ? null : segments.filter(s => s.length > 1).map(band).join(" ") || null,
    tiers: frame.tiers, guides: frame.guides, ticks: frame.ticks, gate: frame.gate,
    crossings: frame.singleDivision ? [] : crossingsOf(pieces, frame.y),
    singleDivision: frame.singleDivision, apex: frame.apex, recordedCount: ranged.length,
    month: gain(GRAPH_DAYS), week: gain(7),
    peak: ranged.reduce((best, p) => ladderScore(p) > ladderScore(best) ? p : best),
  };
}

/** One warning above saved League stats, naming the outage only when the shell knows the cause. */
export function savedStatsNotice(stale: boolean, fetchedAt: number, offline: boolean): string | null {
  if (!stale) return null;
  return `${offline ? "League offline. " : ""}Showing stats saved ${fmtAgo(fetchedAt)}`;
}

/** How many whole form portraits fit in a strip of the given content width. */
export const FORM_PORTRAIT = 24;
export const FORM_PORTRAIT_GAP = 5;
export function wholePortraits(width: number) {
  return Math.max(1, Math.floor((width + FORM_PORTRAIT_GAP) / (FORM_PORTRAIT + FORM_PORTRAIT_GAP)));
}

/** Border-box width of a strip showing exactly `count` whole portraits, with 3px padding either side. */
export function formPortraitWidth(count: number) {
  return Math.max(0, count * FORM_PORTRAIT + Math.max(0, count - 1) * FORM_PORTRAIT_GAP + 6);
}

/** How a tile compares with its reference: points for percentages, percent otherwise. */
export function deltaText(tile: Tile) {
  const versus = tile.versus;
  if (!versus) return null;
  const sign = versus.delta >= 0 ? "+" : "−";
  const reference = versus.value >= 1000 ? fmtCompact(versus.value) : formatStat(versus.value, tile.digits, tile.unit);
  if (tile.unit === "%") return `${sign}${Math.abs(Math.round(versus.delta))} pts vs ${versus.label} ${reference}`;
  if (!versus.value) return `vs ${versus.label} ${reference}`;
  return `${sign}${Math.abs(Math.round(100 * versus.delta / versus.value))}% vs ${versus.label} ${reference}`;
}
