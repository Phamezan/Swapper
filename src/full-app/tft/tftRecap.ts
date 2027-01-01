// Pure post-game TFT recap logic: findings, shop luck odds, usual baselines, and round breakdowns.
import {
  type GameTrack, type Rank, type SavedGame, type TrackRound, type TrackShop, type Unit,
} from "./dashboardModel.ts";
import { finishOwnBoard, finishPlayable } from "./tftFinish.ts";
import { assetName, type Assets } from "./model.ts";
import { POOL_ROWS, SHOP_LEVELS } from "./toolsData.ts";
import { RANK_PRESETS, emptyQuestion, levelTerm, unitTerm, type Question, type RankPreset } from "./explorerQuery.ts";

export type ChapterId = "result" | "gold" | "shop" | "rank";

export const USUAL_MIN_GAMES = 5;
export const USUAL_WINDOW = 20;
export const GOLD_UNSPENT_MIN = 20;
export const GOLD_LOW_ODDS_ROLL_MIN = 20;
export const LOW_ODDS_MAX_PCT = 10;
export const SHOP_EXPECTED_MIN = 2;
export const SHOP_TAIL_MAX = 0.15;
export const RANK_MIN_BOARDS = 200;

/**
 * Opening chapter priority order (highest `strength` wins; ties break gold -> shop -> result -> rank):
 * 1. gold.unspent (90-100): eliminated with >= 20 gold, by Riot's figure.
 * 2. shop.unlucky / shop.lucky (80-95): exact tail chance <= 15% with >= 2 expected copies; lucky/average allow up to 10% missing slots (no missing rounds except 5-1, 5-7 and carousels).
 * 3. gold.low_odds_roll (75-90): >= 20 gold rolled at levels where carry cost odds are <= 10%.
 * 4. result.below / result.above (56-70): >= 1 place off the player's last 20 games in that queue.
 * 5. rank (40): ranked MetaTFT board comparison is available.
 * 6. result.about (20): within 1 place of the player's average.
 * 7. gold.neutral (15): level 8 timing, peak gold, or last recorded gold.
 * 8. shop.normal / shop.partial / shop.insufficient (10): normal or inconclusive shop sample.
 */
const CHAPTER_TIE_ORDER: ChapterId[] = ["gold", "shop", "result", "rank"];

const gameTime = (game: SavedGame) => game.ended_at ?? game.at ?? null;

function validPlace(place: number, queue: string) {
  const max = queue === "double" ? 4 : 8;
  return Number.isInteger(place) && place >= 1 && place <= max;
}

export function isTrackedGame(game: SavedGame): game is SavedGame & { track: GameTrack } {
  return Boolean(
    game.track
    && game.track.version === 2
    && Array.isArray(game.track.rounds)
    && game.track.rounds.length > 0,
  );
}

/** Units from the player's final board ordered by most items, stars, cost, then board order. */
export function recapBoardUnits(game: SavedGame, assets?: Assets): Unit[] {
  const units = finishOwnBoard(game).units;
  return [...units].sort((a, b) =>
    (b.items?.length ?? 0) - (a.items?.length ?? 0)
    || (b.stars ?? 0) - (a.stars ?? 0)
    || (assets?.champion_costs[b.api_name] ?? 0) - (assets?.champion_costs[a.api_name] ?? 0));
}

/** Main carry: most items, then stars, then cost. */
export function recapCarry(game: SavedGame, assets?: Assets): Unit | null {
  return recapBoardUnits(game, assets)[0] ?? null;
}

/** Shop odds percentage (0-100) for a given level and champion cost, or null if out of range. */
export function shopOddsPct(level: number | null | undefined, cost: number | null | undefined): number | null {
  if (level == null || cost == null || !Number.isInteger(level) || !Number.isInteger(cost)) return null;
  if (cost < 1 || cost > 5) return null;
  const row = SHOP_LEVELS.find(entry => entry.level === level);
  if (!row) return null;
  return row.odds[cost - 1] ?? 0;
}

/** Number of base shop champions at `cost` (excludes unlocks). */
export function poolUnitCount(cost: number | null | undefined): number | null {
  if (cost == null || !Number.isInteger(cost) || cost < 1 || cost > 5) return null;
  const row = POOL_ROWS.find(entry => entry.cost === cost);
  return row && row.units > 0 ? row.units : null;
}

/** True when `id` is a standard shop champion (cost 1-5 and not an unlock). */
export function isShopChampion(id: string, assets?: Assets): boolean {
  const cost = assets?.champion_costs[id];
  if (poolUnitCount(cost) == null) return false;
  if (assets?.champion_cards?.[id]?.unlock) return false;
  return true;
}

function sameQueueOthers(game: SavedGame, games: SavedGame[], requireTrack = false): SavedGame[] {
  return games
    .filter(other => other.id !== game.id && other.queue === game.queue && (!requireTrack || isTrackedGame(other)))
    .filter(other => validPlace(other.placement, other.queue) && finishPlayable(other))
    .sort((a, b) => (gameTime(b) ?? -Infinity) - (gameTime(a) ?? -Infinity) || b.id - a.id)
    .slice(0, USUAL_WINDOW);
}

// ---------- Result finding ----------

export type ResultFinding = {
  kind: "below" | "above" | "about";
  label: string;
  strength: number;
  numbers: {
    place: number;
    avgPlace: number;
    diff: number;
    games: number;
  };
};

export function formatResultAverage(avgPlace: number): string {
  return avgPlace.toFixed(2);
}

export const queueName = (queue: string) => queue === "double" ? "Double Up" : queue === "ranked" ? "Ranked" : "TFT";

export function resultBasisLabel(games: number, queue: string): string {
  return `${games} other recent ${queueName(queue)} games`;
}

export function resultFinding(game: SavedGame, games: SavedGame[]): ResultFinding | null {
  if (!finishPlayable(game) || !validPlace(game.placement, game.queue)) return null;
  const recent = sameQueueOthers(game, games, false);
  if (recent.length < USUAL_MIN_GAMES) return null;
  const avg = recent.reduce((sum, other) => sum + other.placement, 0) / recent.length;
  const diff = game.placement - avg;
  if (diff >= 1) {
    return {
      kind: "below",
      label: "Below your average",
      strength: 50 + Math.min(20, Math.round(diff * 6)),
      numbers: { place: game.placement, avgPlace: avg, diff, games: recent.length },
    };
  }
  if (diff <= -1) {
    return {
      kind: "above",
      label: "Above your average",
      strength: 50 + Math.min(20, Math.round(Math.abs(diff) * 6)),
      numbers: { place: game.placement, avgPlace: avg, diff, games: recent.length },
    };
  }
  return {
    kind: "about",
    label: "About your average",
    strength: 20,
    numbers: { place: game.placement, avgPlace: avg, diff, games: recent.length },
  };
}

// ---------- Usual baselines (last 20 other tracked games of that queue) ----------

/** Gold left at the end, from Riot only: the overlay can miss the last spend before elimination. */
const finalGold = (game: SavedGame): number | null => game.gold_left ?? null;

export type UsualStats = {
  trackedGames: number;
  needed: number;
  finishGold: { avg: number; games: number } | null;
  level8Round: { label: string; ordinal: number; games: number } | null;
  roundGold: (roundLabel: string) => { avg: number; games: number } | null;
};

/** Parse `"4-2"` into `{ stage: 4, index: 2 }` or null. */
export function parseRound(label: string): { stage: number; index: number } | null {
  const match = /^(\d+)-(\d+)$/.exec(label.trim());
  if (!match) return null;
  const stage = Number(match[1]);
  const index = Number(match[2]);
  if (!Number.isInteger(stage) || !Number.isInteger(index) || stage < 1 || index < 1) return null;
  return { stage, index };
}

// Stage 1 has 4 rounds; later stages have 7 rounds in standard TFT.
function roundToOrdinal(label: string): number | null {
  const parsed = parseRound(label);
  if (!parsed) return null;
  if (parsed.stage === 1) return parsed.index;
  return 4 + (parsed.stage - 2) * 7 + parsed.index;
}

function ordinalToRound(ordinal: number): string {
  const rounded = Math.max(1, Math.round(ordinal));
  if (rounded <= 4) return `1-${rounded}`;
  const after = rounded - 5;
  return `${2 + Math.floor(after / 7)}-${1 + (after % 7)}`;
}

function previousRoundLabel(label: string): string | null {
  const ord = roundToOrdinal(label);
  if (ord == null || ord <= 1) return null;
  return ordinalToRound(ord - 1);
}

/** First round where level >= targetLevel, only when the round right before it was fully read at a lower level. */
export function findLevelReached(track: GameTrack, targetLevel: number): TrackRound | null {
  for (let i = 0; i < track.rounds.length; i += 1) {
    const round = track.rounds[i];
    if (round.level == null || round.level < targetLevel) continue;
    const prevLabel = previousRoundLabel(round.round);
    const prev = i > 0 ? track.rounds[i - 1] : null;
    if (prev && prevLabel != null && prev.round === prevLabel && !prev.partial && prev.level != null && prev.level < targetLevel) {
      return round;
    }
    return null;
  }
  return null;
}

function meanOf(values: number[]): { avg: number; games: number } | null {
  if (values.length < USUAL_MIN_GAMES) return null;
  return { avg: values.reduce((sum, value) => sum + value, 0) / values.length, games: values.length };
}

export function usualStats(game: SavedGame, games: SavedGame[]): UsualStats {
  const others = sameQueueOthers(game, games, true) as (SavedGame & { track: GameTrack })[];
  const trackedGames = others.length;
  const needed = Math.max(0, USUAL_MIN_GAMES - trackedGames);

  // Riot's figure exists for games the overlay never recorded too.
  const finishGolds = sameQueueOthers(game, games).map(finalGold).filter(left => left != null);
  const level8Ordinals: number[] = [];
  for (const other of others) {
    const lvl8 = findLevelReached(other.track, 8);
    if (lvl8) {
      const ord = roundToOrdinal(lvl8.round);
      if (ord != null) level8Ordinals.push(ord);
    }
  }

  const level8Mean = meanOf(level8Ordinals);
  return {
    trackedGames,
    needed,
    finishGold: meanOf(finishGolds),
    level8Round: level8Mean
      ? { label: ordinalToRound(level8Mean.avg), ordinal: level8Mean.avg, games: level8Mean.games }
      : null,
    roundGold(roundLabel: string) {
      const values: number[] = [];
      for (const other of others) {
        const match = other.track.rounds.find(entry => entry.round === roundLabel && !entry.partial && entry.end_gold != null);
        if (match && match.end_gold != null && Number.isFinite(match.end_gold)) values.push(match.end_gold);
      }
      return meanOf(values);
    },
  };
}

// ---------- Gold finding ----------

export type GoldFinding = {
  kind: "unspent" | "low_odds_roll" | "level8" | "peak" | "last_gold";
  label: string;
  strength: number;
  partial: boolean;
  focusRound: string;
  numbers: {
    gold: number;
    level?: number | null;
    rolls?: number;
    round?: string;
    oddsPct?: number | null;
    usual?: number | null;
    usualGames?: number | null;
    delta?: number | null;
    usualLevel8?: string | null;
  };
};

function lowOddsRollsByLevel(rounds: TrackRound[], carryCost: number): {
  level: number; gold: number; rolls: number; oddsPct: number; partial: boolean; topRound: string; topRoundRolls: number;
} | null {
  const byLevel = new Map<number, { gold: number; rolls: number; oddsPct: number; partial: boolean; topRound: string; topRoundRolls: number }>();
  let anyLeftOut = false;

  const record = (level: number, rolls: number, oddsPct: number, roundLabel: string, partial: boolean) => {
    const entry = byLevel.get(level) ?? { gold: 0, rolls: 0, oddsPct, partial: false, topRound: roundLabel, topRoundRolls: 0 };
    entry.rolls += rolls;
    entry.gold += rolls * 2;
    entry.partial = entry.partial || partial;
    if (rolls > entry.topRoundRolls) {
      entry.topRound = roundLabel;
      entry.topRoundRolls = rolls;
    }
    byLevel.set(level, entry);
  };

  let prevLevel: number | null = null;
  for (const round of rounds) {
    const priorLevel = prevLevel;
    if (round.level != null) prevLevel = round.level;
    if (!round.rolls || round.rolls <= 0) continue;

    // In TFT level never decreases, so matching an earlier settled level proves no level change occurred mid-round.
    const shopDisagrees = round.shops.some(shop => shop.level != null && shop.level !== round.level);
    if (round.level != null && priorLevel === round.level && !shopDisagrees) {
      const odds = shopOddsPct(round.level, carryCost);
      if (round.partial) anyLeftOut = true;
      if (odds != null && odds <= LOW_ODDS_MAX_PCT) {
        record(round.level, round.rolls, odds, round.round, round.partial);
      }
      continue;
    }

    // Otherwise pair only shops known to be paid rolls: free shop is first, except on a non-partial locked-shop round.
    const shops = round.shops.filter(shop => !shop.free);
    let paidShops: TrackRound["shops"] = [];
    if (shops.length === round.rolls + 1) {
      paidShops = shops.slice(1);
    } else if (shops.length === round.rolls && !round.partial) {
      paidShops = shops;
    } else if (shops.length > 1 && shops.length < round.rolls) {
      paidShops = shops.slice(1);
      anyLeftOut = true;
    } else {
      anyLeftOut = true;
    }
    if (round.partial) anyLeftOut = true;

    const counts = new Map<number, number>();
    for (const shop of paidShops) {
      if (shop.level == null) {
        anyLeftOut = true;
        continue;
      }
      const odds = shopOddsPct(shop.level, carryCost);
      if (odds == null) {
        anyLeftOut = true;
        continue;
      }
      if (odds <= LOW_ODDS_MAX_PCT) {
        counts.set(shop.level, (counts.get(shop.level) ?? 0) + 1);
      }
    }
    for (const [level, rolls] of counts) {
      record(level, rolls, shopOddsPct(level, carryCost)!, round.round, round.partial);
    }
  }

  let best: (ReturnType<typeof lowOddsRollsByLevel>) = null;
  for (const [level, data] of byLevel) {
    if (!best || data.gold > best.gold) {
      best = { level, ...data, partial: data.partial || anyLeftOut };
    }
  }
  return best;
}

function defaultFocusRound(rounds: TrackRound[]): string {
  let best = rounds[rounds.length - 1];
  let bestSpend = -1;
  for (const round of rounds) {
    const spend = (round.rolls ?? 0) * 2 + (round.xp_buys ?? 0) * 4;
    if (spend > bestSpend) {
      bestSpend = spend;
      best = round;
    }
  }
  return best.round;
}

export function goldFinding(game: SavedGame, games: SavedGame[], assets?: Assets): GoldFinding | null {
  if (!finishPlayable(game)) return null;
  const usual = usualStats(game, games);

  // 1. Eliminated (not 1st) with >= 20 gold. The only gold finding an unrecorded game can have.
  const left = finalGold(game);
  if (game.placement !== 1 && left != null && left >= GOLD_UNSPENT_MIN) {
    const usualFinish = usual.finishGold;
    const delta = usualFinish ? left - usualFinish.avg : null;
    return {
      kind: "unspent",
      label: `${left} gold left unspent`,
      strength: 90 + Math.min(10, (left - GOLD_UNSPENT_MIN) / 4),
      partial: false,
      focusRound: isTrackedGame(game) ? defaultFocusRound(game.track.rounds) : "",
      numbers: {
        gold: left,
        usual: usualFinish?.avg ?? null,
        usualGames: usualFinish?.games ?? null,
        delta,
      },
    };
  }

  if (!isTrackedGame(game)) return null;
  const track = game.track;
  const rounds = track.rounds;
  const last = rounds[rounds.length - 1];
  const carry = recapCarry(game, assets);
  const carryCost = carry ? assets?.champion_costs[carry.api_name] ?? null : null;

  // 2. Rolled >= 20 gold at levels where the carry's cost shows <= 10%.
  // Rolls are a minimum when partial, so a missing stretch cannot overturn >= 20.
  if (carryCost != null && carryCost >= 1 && carryCost <= 5) {
    const lowRoll = lowOddsRollsByLevel(rounds, carryCost);
    if (lowRoll && lowRoll.gold >= GOLD_LOW_ODDS_ROLL_MIN) {
      return {
        kind: "low_odds_roll",
        label: lowRoll.partial
          ? `At least ${lowRoll.gold} gold rolled at level ${lowRoll.level}`
          : `${lowRoll.gold} gold rolled at level ${lowRoll.level}`,
        strength: 75 + Math.min(15, Math.round((lowRoll.gold - GOLD_LOW_ODDS_ROLL_MIN) / 2)),
        partial: lowRoll.partial,
        focusRound: lowRoll.topRound,
        numbers: {
          gold: lowRoll.gold,
          level: lowRoll.level,
          rolls: lowRoll.rolls,
          round: lowRoll.topRound,
          oddsPct: lowRoll.oddsPct,
        },
      };
    }
  }

  // 3. Neutral facts: when level 8 was reached, peak gold banked, or last read gold.
  const lvl8 = findLevelReached(track, 8);
  if (lvl8) {
    return {
      kind: "level8",
      label: `Reached level 8 at ${lvl8.round}`,
      strength: 15,
      partial: lvl8.partial || !track.complete,
      focusRound: lvl8.round,
      numbers: {
        gold: lvl8.end_gold ?? lvl8.start_gold ?? 0,
        level: 8,
        round: lvl8.round,
        usualLevel8: usual.level8Round?.label ?? null,
        usualGames: usual.level8Round?.games ?? null,
      },
    };
  }

  // Only opening and closing balances are kept, so the bank could have been higher in between.
  let peak: { gold: number; round: string } | null = null;
  for (const round of rounds) {
    for (const value of [round.start_gold, round.end_gold]) {
      if (value == null || !Number.isFinite(value)) continue;
      if (!peak || value > peak.gold) peak = { gold: value, round: round.round };
    }
  }
  if (peak) {
    return {
      kind: "peak",
      label: `At least ${peak.gold} gold banked`,
      strength: 15,
      partial: true,
      focusRound: peak.round,
      numbers: { gold: peak.gold, round: peak.round },
    };
  }

  if (last.end_gold != null && Number.isFinite(last.end_gold)) {
    return {
      kind: "last_gold",
      label: last.partial || !track.complete
        ? `At least ${last.end_gold} gold at ${last.round}`
        : `${last.end_gold} gold at ${last.round}`,
      strength: 15,
      partial: last.partial || !track.complete,
      focusRound: last.round,
      numbers: { gold: last.end_gold, round: last.round },
    };
  }

  return null;
}

// ---------- Shop luck finding (exact Poisson-Binomial tail) ----------

export type ShopLevelRow = {
  level: number;
  oddsPct: number;
  shops: number;
  slots: number;
  seen: number;
  expected: number;
};

export type ShopLuckFinding = {
  kind: "unlucky" | "lucky" | "normal" | "insufficient" | "partial";
  label: string;
  strength: number;
  partial: boolean;
  /** Champions of one cost the player rolled for. */
  ids: string[];
  name: string;
  cost: number;
  /** Copies offered, oldest first. */
  seenIds: string[];
  numbers: {
    seen: number;
    expected: number;
    lowChance: number;
    highChance: number;
    slots: number;
    unreadSlots: number;
    poolUnits: number;
    shops: number;
  };
  levels: ShopLevelRow[];
};

/** Exact P(S <= k) and P(S >= k) for S = sum of independent Bernoulli(p_i). */
export function poissonBinomialTails(slotPs: number[], seen: number): { lowChance: number; highChance: number } {
  if (seen < 0) return { lowChance: 0, highChance: 1 };
  if (seen > slotPs.length) return { lowChance: 1, highChance: 0 };
  // We only need probabilities for k = 0..seen because P(S >= seen) = 1 - P(S <= seen - 1).
  const cap = seen;
  let dist = new Float64Array(cap + 1);
  dist[0] = 1;
  for (let i = 0; i < slotPs.length; i += 1) {
    const p = slotPs[i];
    if (p <= 0) continue;
    const q = 1 - p;
    const next = new Float64Array(cap + 1);
    for (let k = 0; k <= cap; k += 1) {
      const value = dist[k];
      if (value === 0) continue;
      next[k] += value * q;
      if (k + 1 <= cap) next[k + 1] += value * p;
    }
    dist = next;
  }
  let less = 0;
  for (let k = 0; k < seen; k += 1) less += dist[k];
  const lowChance = Math.min(1, Math.max(0, less + dist[seen]));
  const highChance = Math.min(1, Math.max(0, 1 - less));
  return { lowChance, highChance };
}

/** Final-board champions a player rolls for: 4-costs and up, 3-stars and the carry. */
export function rolledForUnits(game: SavedGame, assets?: Assets): string[] {
  const units = recapBoardUnits(game, assets);
  const wanted = units.filter((unit, index) =>
    index === 0 || (unit.stars ?? 0) >= 3 || (assets?.champion_costs[unit.api_name] ?? 0) >= 4);
  return [...new Set(wanted.map(unit => unit.api_name))]
    .filter(id => (assets?.champion_costs[id] ?? 0) > 0)
    .sort((a, b) => (assets?.champion_costs[a] ?? 0) - (assets?.champion_costs[b] ?? 0));
}

/** Champions sharing a shop slot at `cost`: the base ones plus every unlock the player's own shops have shown. */
function poolCounter(assets?: Assets) {
  const unlocked = new Map<number, Set<string>>();
  return {
    see(shop: TrackShop) {
      for (const id of shop.units) {
        const cost = id ? assets?.champion_costs[id] : null;
        if (!id || !cost || isShopChampion(id, assets)) continue;
        unlocked.set(cost, (unlocked.get(cost) ?? new Set()).add(id));
      }
    },
    size: (cost: number) => (poolUnitCount(cost) ?? 0) + (unlocked.get(cost)?.size ?? 0),
  };
}

/**
 * A round's first shop is usually saved before its level is read. The round's level stands in for it
 * when nothing could have raised it in between: no XP was bought, or the round before ended on it too.
 */
function shopLevel(track: GameTrack, round: TrackRound, shop: number): number | null {
  const read = round.shops[shop].level;
  if (read != null || round.level == null || round.xp_buys === 0) return read ?? round.level;
  const before = track.rounds.slice(0, track.rounds.indexOf(round)).reverse().find(entry => entry.level != null);
  return before?.level === round.level ? round.level : null;
}

export type StarMoment = { id: string; round: TrackRound; shop: number | null };

/** Rolls are saved a moment after the log reports a star-up, so the shop with the last copy can be a few later. */
const STAR_SHOP_LAG = 3;

const letters = (text: string) => text.toLowerCase().replace(/^da_/, "").replace(/[^a-z]/g, "");

/**
 * The log names Seraphine's forms `DA_SeraphineIndie19` where the shop has `DA_Seraphine19_Indie`.
 * Overlay copy: `canonical_unit_id` in `src-tauri/src/overlay/render/tft/plan.rs`.
 */
function loggedUnit(unit: string, ids: string[], assets?: Assets): string | undefined {
  if (ids.includes(unit)) return unit;
  if (assets?.champions[unit]) return undefined;
  return ids
    .filter(id => letters(unit).startsWith(letters(assetName(id, assets?.champions[id]))))
    .sort((a, b) => assetName(b, assets?.champions[b]).length - assetName(a, assets?.champions[a]).length)[0];
}

/** When each of `ids` first hit 3 stars, in order. */
export function threeStarMoments(track: GameTrack, ids: string[], assets?: Assets): StarMoment[] {
  const moments: StarMoment[] = [];
  for (const round of track.rounds) {
    for (const up of round.star_ups ?? []) {
      const id = up.stars >= 3 ? loggedUnit(up.unit, ids, assets) : undefined;
      if (!id || moments.some(moment => moment.id === id)) continue;
      const found = track.rounds.find(entry => entry.round === up.copy_round);
      if (found) {
        const shown = found.shops.map(shop => shop.units.includes(id)).lastIndexOf(true);
        const shop = shown >= 0 ? shown : found.shops.length ? found.shops.length - 1 : null;
        moments.push({ id, round: found, shop });
        continue;
      }
      const from = up.shop ?? 0;
      const shop = [...Array.from({ length: STAR_SHOP_LAG + 1 }, (_, lag) => from + lag), from - 1]
        .find(index => round.shops[index]?.units.includes(id));
      moments.push({ id, round, shop: shop ?? up.shop });
    }
  }
  const at = (moment: StarMoment) => track.rounds.indexOf(moment.round);
  return moments.sort((a, b) => at(a) - at(b) || (a.shop ?? 0) - (b.shop ?? 0));
}

/** Those of `wanted` still short of 3 stars when a shop came up. A 3-star champion leaves the player's shops. */
export function openUnits(track: GameTrack, wanted: string[], assets?: Assets) {
  const moments = threeStarMoments(track, wanted, assets);
  return (round: TrackRound, shop: number) => {
    const at = track.rounds.indexOf(round);
    return wanted.filter(id => {
      const moment = moments.find(entry => entry.id === id);
      if (!moment) return true;
      const done = track.rounds.indexOf(moment.round);
      return at < done || (at === done && (moment.shop == null || shop <= moment.shop));
    });
  };
}

export type RollsAfterStars = { last: StarMoment; rolls: number; atLeast: boolean };

/** Paid rolls after the last 3-star on the final board. Null unless every one of them has a known moment. */
export function rollsAfterStars(game: SavedGame, assets?: Assets): RollsAfterStars | null {
  if (!isTrackedGame(game)) return null;
  const { rounds } = game.track;
  const ids = [...new Set(recapBoardUnits(game, assets).filter(unit => (unit.stars ?? 0) >= 3).map(unit => unit.api_name))];
  const moments = threeStarMoments(game.track, ids, assets);
  const last = moments[moments.length - 1];
  if (!last || moments.length < ids.length) return null;
  const gold = rollGoldByShop(last.round);
  const sameRound = last.shop == null ? 0 : ((gold[gold.length - 1] ?? 0) - (gold[last.shop] ?? 0)) / 2;
  const unplaced = last.round.rolls * 2 > (last.shop == null ? 0 : gold[gold.length - 1] ?? 0);
  const later = rounds.slice(rounds.indexOf(last.round) + 1);
  return {
    last,
    rolls: sameRound + later.reduce((sum, round) => sum + round.rolls, 0),
    atLeast: !game.track.complete || unplaced || last.round.partial || later.some(round => round.partial),
  };
}

/** Below this, nobody rolls for a cost: 4-costs at level 6, 5-costs at level 8. */
const ROLLED_FOR_ODDS_PCT = 10;

/** Those of `wanted` worth rolling for at the levels the round's shops had. All of them when no level is known. */
export function rolldownTargets(track: GameTrack, round: TrackRound, wanted: string[], assets?: Assets): string[] {
  const levels = round.shops.map((_, index) => shopLevel(track, round, index)).filter(level => level != null);
  return levels.length
    ? wanted.filter(id => levels.some(level => (shopOddsPct(level, assets?.champion_costs[id] ?? 0) ?? 0) >= ROLLED_FOR_ODDS_PCT))
    : wanted;
}

export type RolldownOdds = {
  /** Champions rolled for with known odds. Unlocks have none until unlocked, and that moment is not recorded. */
  ids: string[];
  seen: number;
  expected: number;
  /** Chance that an uncontested player sees at least `seen` copies, and more than `seen`. */
  chance: number;
  chanceMore: number;
};

/** Copies of `wanted` the round's shops showed, beside what the odds give on average. Null without known odds. */
export function rolldownOdds(track: GameTrack, round: TrackRound, wanted: string[], assets?: Assets): RolldownOdds | null {
  const open = openUnits(track, wanted, assets);
  const ids = rolldownTargets(track, round, open(round, 0), assets).filter(id => isShopChampion(id, assets));
  const pool = poolCounter(assets);
  let seen = 0;
  const slotPs: number[] = [];
  for (const entry of track.rounds) {
    for (const [index, shop] of entry.shops.entries()) {
      pool.see(shop);
      const level = shopLevel(track, entry, index);
      if (entry !== round || level == null) continue;
      const openNow = open(entry, index);
      const costOf = (id: string) => assets!.champion_costs[id];
      for (const slot of shop.units) {
        if (!slot) continue;
        if (ids.includes(slot)) seen += 1;
        let p = 0;
        for (const id of ids.filter(id => openNow.includes(id))) {
          const cost = costOf(id);
          const gone = wanted.filter(other => costOf(other) === cost && !openNow.includes(other)).length;
          p += (shopOddsPct(level, cost) ?? 0) / 100 / (pool.size(cost) - gone);
        }
        slotPs.push(p);
      }
    }
    if (entry === round) break;
  }
  const expected = slotPs.reduce((sum, p) => sum + p, 0);
  if (expected <= 0) return null;
  return {
    ids, seen, expected,
    chance: poissonBinomialTails(slotPs, seen).highChance,
    chanceMore: poissonBinomialTails(slotPs, seen + 1).highChance,
  };
}

/** Gold spent on rolls once each shop was up. Leading shops beyond the paid rolls are the round's own offer. */
export function rollGoldByShop(round: TrackRound): number[] {
  const paidShops = round.shops.filter(shop => !shop.free).length;
  let unpaid = Math.max(0, paidShops - round.rolls);
  let gold = 0;
  return round.shops.map(shop => {
    if (!shop.free) {
      if (unpaid > 0) unpaid -= 1;
      else gold += 2;
    }
    return gold;
  });
}

/** Longest run of shops without any of `wanted`; an unread slot or nothing left to find breaks the run. */
export function longestDryRun(shops: TrackShop[], wanted: string[], openAt: (shop: number) => string[] = () => wanted): { start: number; length: number } {
  let best = { start: 0, length: 0 };
  let start = 0;
  shops.forEach((shop, index) => {
    if (!openAt(index).length || shop.units.some(id => !id || wanted.includes(id))) start = index + 1;
    else if (index + 1 - start > best.length) best = { start, length: index + 1 - start };
  });
  return best;
}

/** The round with the most rolls, when its shops were read. */
export function biggestRolldown(track: GameTrack): string | null {
  const rolled = track.rounds.filter(round => round.shops.length > 1 && round.rolls > 0);
  return rolled.reduce<TrackRound | null>((best, round) => !best || round.rolls > best.rolls ? round : best, null)?.round ?? null;
}

/** Judges each cost the player rolled for and reports the clearest result; ties go to the carry's cost. */
export function shopLuckFinding(game: SavedGame, assets?: Assets): ShopLuckFinding | null {
  if (!finishPlayable(game) || !isTrackedGame(game)) return null;
  const carryCost = assets?.champion_costs[recapCarry(game, assets)?.api_name ?? ""];
  const byCost = new Map<number, string[]>();
  for (const id of rolledForUnits(game, assets).filter(id => isShopChampion(id, assets))) {
    const cost = assets!.champion_costs[id];
    byCost.set(cost, [...(byCost.get(cost) ?? []), id]);
  }
  return [...byCost]
    .map(([cost, ids]) => shopLuckFor(game, ids, cost, assets))
    .filter(finding => finding != null)
    .sort((a, b) => b.strength - a.strength
      || Number(b.cost === carryCost) - Number(a.cost === carryCost)
      || b.numbers.expected - a.numbers.expected)[0] ?? null;
}

/** The overlay misses these labels (5-1 in older matches), so their shops and rolls sit in the round before. */
const MERGED_ROUNDS = ["5-1", "5-7"];

function hasMissingTrackRound(rounds: TrackRound[]): boolean {
  const ordinals: number[] = [];
  for (const round of rounds) {
    const ord = roundToOrdinal(round.round);
    if (ord == null) return true;
    ordinals.push(ord);
  }
  ordinals.sort((a, b) => a - b);
  for (let i = 1; i < ordinals.length; i += 1) {
    for (let ord = ordinals[i - 1] + 1; ord < ordinals[i]; ord += 1) {
      const label = ordinalToRound(ord);
      const parsed = parseRound(label);
      if (!parsed || (!MERGED_ROUNDS.includes(label) && parsed.index !== 4)) return true;
    }
  }
  return false;
}

function shopLuckFor(game: SavedGame & { track: GameTrack }, ids: string[], cost: number, assets?: Assets): ShopLuckFinding | null {
  const poolUnits = poolUnitCount(cost);
  if (poolUnits == null) return null;
  const names = ids.map(id => assetName(id, assets?.champions[id]));
  const name = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const offered = names.length > 1 ? `of your ${cost}-costs offered` : `${name} offered`;
  const pool = poolCounter(assets);
  const open = openUnits(game.track, ids, assets);

  const roundsWithShops = game.track.rounds.filter(round => round.shops.length > 0);
  if (!roundsWithShops.length) return null;

  const hasMissingRound = hasMissingTrackRound(game.track.rounds);
  let missingRollSlots = 0;
  for (const round of game.track.rounds) {
    const paidShops = round.shops.filter(shop => !shop.free).length;
    if (round.rolls > paidShops) missingRollSlots += (round.rolls - paidShops) * 5;
  }
  const slotPs: number[] = [];
  let unreadSlots = 0;
  let seen = 0;
  let expected = 0;
  let shops = 0;
  const seenIds: string[] = [];
  const levelMap = new Map<number, ShopLevelRow>();

  for (const round of roundsWithShops) {
    for (const [index, shop] of round.shops.entries()) {
      pool.see(shop);
      const openNow = open(round, index);
      if (!openNow.length) continue;
      const level = shopLevel(game.track, round, index);
      const oddsPct = shopOddsPct(level, cost);
      if (level == null || oddsPct == null) {
        unreadSlots += shop.units.length;
        continue;
      }
      shops += 1;
      const p = (oddsPct / 100) / (pool.size(cost) - (ids.length - openNow.length)) * openNow.length;
      const row = levelMap.get(level) ?? { level, oddsPct, shops: 0, slots: 0, seen: 0, expected: 0 };
      row.shops += 1;
      for (const slot of shop.units) {
        if (slot == null) {
          unreadSlots += 1;
          continue;
        }
        slotPs.push(p);
        expected += p;
        row.slots += 1;
        row.expected += p;
        if (ids.includes(slot)) {
          seen += 1;
          seenIds.push(slot);
          row.seen += 1;
        }
      }
      levelMap.set(level, row);
    }
  }

  if (!slotPs.length) return null;

  const { lowChance, highChance } = poissonBinomialTails(slotPs, seen);
  const missingSlots = unreadSlots + missingRollSlots;
  const totalSlots = slotPs.length + missingSlots;
  const hasPartial = hasMissingRound || missingSlots * 10 > totalSlots;
  const levels = [...levelMap.values()].sort((a, b) => a.level - b.level);
  const numbers = {
    seen,
    expected,
    lowChance,
    highChance,
    slots: slotPs.length,
    unreadSlots,
    poolUnits,
    shops,
  };

  // Shops rolled past too fast to read rarely held the carry, so the read ones lean lucky:
  // Unlucky still holds for them, Lucky and Normal do not.
  const unlucky = expected >= SHOP_EXPECTED_MIN && lowChance <= SHOP_TAIL_MAX;
  if (hasPartial && !unlucky) {
    return {
      kind: "partial",
      label: `At least ${seen} ${offered}`,
      strength: 10,
      partial: true,
      ids,
      name,
      cost,
      seenIds,
      numbers,
      levels,
    };
  }

  if (expected < SHOP_EXPECTED_MIN) {
    return {
      kind: "insufficient",
      label: `${seen} ${offered}`,
      strength: 10,
      partial: false,
      ids,
      name,
      cost,
      seenIds,
      numbers,
      levels,
    };
  }

  if (unlucky) {
    return {
      kind: "unlucky",
      label: "Unlucky",
      strength: 80 + Math.round((SHOP_TAIL_MAX - lowChance) * 100),
      partial: hasPartial,
      ids,
      name,
      cost,
      seenIds,
      numbers,
      levels,
    };
  }

  if (highChance <= SHOP_TAIL_MAX) {
    return {
      kind: "lucky",
      label: "Lucky",
      strength: 80 + Math.round((SHOP_TAIL_MAX - highChance) * 100),
      partial: false,
      ids,
      name,
      cost,
      seenIds,
      numbers,
      levels,
    };
  }

  return {
    kind: "normal",
    label: "Average luck",
    strength: 10,
    partial: false,
    ids,
    name,
    cost,
    seenIds,
    numbers,
    levels,
  };
}

// ---------- Rank question helper ----------

export function rankPresetForTier(rank?: Rank | null): { preset: RankPreset; label: string; boardsLabel: string } | null {
  const tier = rank?.tier?.trim().toUpperCase();
  if (!tier) return null;
  let preset: RankPreset = "all";
  if (tier === "CHALLENGER") preset = "challenger";
  else if (tier === "GRANDMASTER" || tier === "MASTER") preset = "master_plus";
  else if (tier === "DIAMOND") preset = "diamond_plus";
  else if (tier === "EMERALD") preset = "emerald_plus";
  else if (tier === "PLATINUM") preset = "platinum_plus";
  else if (tier === "GOLD") preset = "gold_plus";
  const label = RANK_PRESETS.find(item => item.value === preset)?.label ?? "Ranked";
  return { preset, label, boardsLabel: preset === "all" ? "All-rank boards" : label + " boards" };
}

export type RankSampleKind = "carry" | "level_fallback" | "none";

/** Chooses the shown rank sample so a zero-board carry answer never labels level-only stats as the carry's average. */
export function selectRankSample<T extends { games: number }>(
  carryStats: T | null,
  levelStats: T | null,
): { kind: RankSampleKind; stats: T | null } {
  if (carryStats && carryStats.games >= RANK_MIN_BOARDS) {
    return { kind: "carry", stats: carryStats };
  }
  if (levelStats) {
    return { kind: "level_fallback", stats: levelStats };
  }
  return { kind: "none", stats: null };
}

export function buildCarryRankQuestion(
  carry: Unit,
  level: number | null | undefined,
  rankPreset: RankPreset,
): Question {
  const hasThree = (carry.items?.length ?? 0) >= 3;
  const stars = carry.stars && carry.stars > 0 ? { at: carry.stars, up: false } : null;
  return {
    ...emptyQuestion,
    rank: rankPreset,
    terms: [
      unitTerm(carry.api_name, { stars, itemCount: hasThree ? "3" : "any" }),
      ...(level != null && level >= 4 && level <= 11 ? [levelTerm(level)] : []),
    ],
  };
}

export function buildLevelRankQuestion(level: number, rankPreset: RankPreset): Question {
  return {
    ...emptyQuestion,
    rank: rankPreset,
    terms: [levelTerm(level)],
  };
}

export function buildUnitItemsRankQuestion(unit: Unit, rankPreset: RankPreset): Question {
  const held = (unit.items ?? []).slice(0, 3);
  return {
    ...emptyQuestion,
    rank: rankPreset,
    terms: [unitTerm(unit.api_name, { held, itemCount: "any", stars: null })],
  };
}

// ---------- Round breakdown math (Gold detail) ----------

export type RoundBreakdown = {
  partial: boolean;
  startGold: number | null;
  endGold: number | null;
  rollSpend: number;
  xpSpend: number;
  unitSpend: number | null;
  income: number | null;
  rolls: number;
  xpBuys: number;
  kind: "roll" | "xp" | "save";
  sentence: string;
  /** No gold, rolls or XP were read, so there is nothing to say about spending. */
  goldUnread: boolean;
};

/** Names each saved shop: the round's own shop, a paid roll or a free reroll. */
export function shopLabels(round: TrackRound): string[] {
  const paid = round.shops.filter(shop => !shop.free).length;
  const locked = !round.partial && round.rolls > 0 && paid === round.rolls;
  const allSeen = locked || (!round.partial && paid === round.rolls + 1);
  let roll = locked ? 0 : -1;
  return round.shops.map((shop, index) => {
    if (shop.free) return "Free roll";
    if (!allSeen) return `Shop ${index + 1}`;
    roll += 1;
    return roll === 0 ? "Start" : `Roll ${roll}`;
  });
}

export function roundBreakdown(
  round: TrackRound,
  prevLevel: number | null,
  assets?: Assets,
): RoundBreakdown {
  const rolls = Math.max(0, round.rolls ?? 0);
  const xpBuys = Math.max(0, round.xp_buys ?? 0);
  const buys = Math.max(0, round.buys ?? 0);
  const sells = Math.max(0, round.sells ?? 0);
  const rollSpend = rolls * 2;
  const xpSpend = xpBuys * 4;
  const startGold = round.start_gold != null && Number.isFinite(round.start_gold) ? round.start_gold : null;
  const endGold = round.end_gold != null && Number.isFinite(round.end_gold) ? round.end_gold : null;

  // Unit gold is exact only when every bought champion is named with a known cost.
  let unitSpend: number | null = null;
  if (buys === 0) {
    unitSpend = 0;
  } else if (round.bought.length === buys) {
    let sum = 0;
    let allKnown = true;
    for (const id of round.bought) {
      const cost = assets?.champion_costs[id];
      if (cost == null || cost <= 0) {
        allKnown = false;
        break;
      }
      sum += cost;
    }
    if (allKnown) unitSpend = sum;
  }

  // start_gold is only the first settled read, so income is bounded only without spending or gold of unknown source.
  let income: number | null = null;
  if (
    !round.partial
    && startGold != null
    && endGold != null
    && rolls === 0
    && xpBuys === 0
    && buys === 0
    && sells === 0
    && endGold >= startGold
  ) {
    income = endGold - startGold;
  }

  const leveledUp = prevLevel != null && round.level != null && round.level > prevLevel;
  const kind: "roll" | "xp" | "save" = leveledUp || (xpBuys > 0 && xpSpend >= rollSpend)
    ? "xp"
    : rolls > 0 && (rolls >= 3 || rollSpend > xpSpend)
      ? "roll"
      : "save";

  const min = round.partial ? "at least " : "";
  const parts: string[] = [];
  if (startGold != null) parts.push(`Started with ${startGold} gold`);
  if (income != null && income > 0) parts.push(`earned ${income}`);
  if (unitSpend != null && unitSpend > 0) parts.push(`spent ${min}${unitSpend} on units`);
  else if (buys > 0) parts.push(`bought ${min}${buys} ${buys === 1 ? "unit" : "units"}`);
  if (rolls > 0) parts.push(`${min}${rollSpend} on ${rolls === 1 ? "1 roll" : `${rolls} rolls`}`);
  if (xpBuys > 0) parts.push(`${min}${xpSpend} on XP`);
  const freeRolls = round.shops.filter(shop => shop.free).length;
  if (freeRolls > 0) parts.push(`used ${freeRolls} free ${freeRolls === 1 ? "reroll" : "rerolls"}`);
  const goldUnread = startGold == null && endGold == null && rolls === 0 && xpBuys === 0 && freeRolls === 0;
  const text = parts.join(", ");
  const sentence = goldUnread
    ? "The overlay couldn’t read your gold this round."
    : parts.length
    ? `${text[0].toUpperCase()}${text.slice(1)}${endGold != null ? `, leaving ${endGold} gold.` : "."}`
    : endGold != null
      ? `Ended the round with ${endGold} gold.`
      : "Round details were not fully recorded.";

  return {
    partial: round.partial,
    startGold,
    endGold,
    rollSpend,
    xpSpend,
    unitSpend,
    income,
    rolls,
    xpBuys,
    kind,
    sentence,
    goldUnread,
  };
}

/** Group tracked rounds by stage number, oldest first. */
export function groupRoundsByStage(rounds: TrackRound[]): { stage: number; rounds: TrackRound[] }[] {
  const map = new Map<number, TrackRound[]>();
  for (const round of rounds) {
    const stage = parseRound(round.round)?.stage ?? 0;
    const list = map.get(stage) ?? [];
    list.push(round);
    map.set(stage, list);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([stage, list]) => ({ stage, rounds: list }));
}

// ---------- Chapter ordering ----------

export type FindingEntry = { id: ChapterId; strength: number };

export function openingChapter(findings: FindingEntry[]): ChapterId {
  if (!findings.length) return "result";
  const sorted = [...findings].sort((a, b) =>
    b.strength - a.strength || CHAPTER_TIE_ORDER.indexOf(a.id) - CHAPTER_TIE_ORDER.indexOf(b.id));
  return sorted[0].id;
}

/** Keeps the chapter already shown for this game even when late data changes finding strengths. */
export function pickStableChapter(
  previous: { gameId: number; chapter: ChapterId } | null,
  gameId: number,
  findings: FindingEntry[],
): { gameId: number; chapter: ChapterId } {
  if (previous && previous.gameId === gameId && findings.some(entry => entry.id === previous.chapter)) {
    return previous;
  }
  return { gameId, chapter: openingChapter(findings) };
}
