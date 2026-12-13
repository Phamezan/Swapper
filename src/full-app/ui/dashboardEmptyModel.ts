// Pure Miso spritesheet timing, hero state cycle, and Drift dot-field motif geometry.
// Kept free of React/DOM so node:test covers it directly.

export type MisoState =
  | "sit"
  | "lick-paw"
  | "loaf"
  | "loaf-asleep"
  | "stretch-yawn"
  | "perk-up"
  | "sad"
  | "busy";

export type MisoStateDef = {
  row: number;
  times: readonly number[];
  label: string;
};

// Grid is 8 columns of 192x208 cells, 8 rows (one row per state, timings from states.json).
export const MISO_STATES: Record<MisoState, MisoStateDef> = {
  sit: { row: 0, times: [1500, 100, 130, 320, 220, 730], label: "Miso sitting" },
  "lick-paw": { row: 1, times: [740, 220, 300, 220, 260, 440], label: "Miso grooming a paw" },
  loaf: { row: 2, times: [1400, 300, 300, 280, 300, 740], label: "Miso resting" },
  "loaf-asleep": { row: 3, times: [540, 540, 540, 540, 540, 540], label: "Miso sleeping" },
  "stretch-yawn": {
    row: 4,
    times: [740, 230, 200, 260, 460, 260, 260, 760],
    label: "Miso stretching and yawning",
  },
  "perk-up": { row: 5, times: [900, 120, 160, 400, 240, 480], label: "Miso perked up" },
  sad: { row: 6, times: [760, 260, 300, 440, 380, 660], label: "Miso looking sad" },
  busy: { row: 7, times: [160, 130, 160, 160, 130, 160], label: "Miso busy" },
};

// Hero idle routine: mostly loaf-asleep with occasional sit / lick-paw / loaf variety.
export const MISO_IDLE_CYCLE: readonly (readonly [MisoState, number])[] = [
  ["loaf-asleep", 3],
  ["sit", 1],
  ["lick-paw", 1],
  ["loaf", 1],
  ["loaf-asleep", 3],
  ["sit", 1],
  ["loaf", 1],
];

// Empty-card idle routine: sit with occasional lick-paw variety.
export const MISO_SIT_CYCLE: readonly (readonly [MisoState, number])[] = [
  ["sit", 3],
  ["lick-paw", 1],
];

export function buildMisoTiming(times: readonly number[]) {
  const duration = times.reduce((a, b) => a + b, 0);
  const last = times.length - 1;
  const denom = Math.max(1, last);
  let elapsed = 0;
  const stops = times.map((ms, frame) => {
    const start = elapsed;
    elapsed += ms;
    return `${frame / denom} ${(100 * start) / duration}% ${(100 * elapsed) / duration}%`;
  });
  return { duration, last, timing: `linear(${stops.join(", ")})` };
}

export type HeroMisoStep = {
  mode: "idle" | "wake-stretch" | "wake-perk" | "awake";
  state: MisoState;
  iterations: number | "infinite";
  idleIndex: number;
};

export function startHeroMiso(gameFound: boolean): HeroMisoStep {
  if (gameFound) {
    return { mode: "wake-stretch", state: "stretch-yawn", iterations: 1, idleIndex: 0 };
  }
  const [state, iterations] = MISO_IDLE_CYCLE[0];
  return { mode: "idle", state, iterations, idleIndex: 0 };
}

export function advanceHeroMiso(step: HeroMisoStep, gameFound: boolean): HeroMisoStep {
  if (gameFound) {
    if (step.mode === "wake-stretch") {
      return { mode: "wake-perk", state: "perk-up", iterations: 1, idleIndex: step.idleIndex };
    }
    return { mode: "awake", state: "sit", iterations: "infinite", idleIndex: step.idleIndex };
  }
  const nextIndex = step.mode === "idle" ? (step.idleIndex + 1) % MISO_IDLE_CYCLE.length : 0;
  const [state, iterations] = MISO_IDLE_CYCLE[nextIndex];
  return { mode: "idle", state, iterations, idleIndex: nextIndex };
}

const GAME_FOUND_PHASES = new Set([
  "ReadyCheck",
  "ChampSelect",
  "GameStart",
  "InProgress",
  "Reconnect",
]);

/** True when the LCU gameflow phase or live watcher already reports a found/started game. */
export function isGameFoundPhase(phase: string, inGame = false): boolean {
  return inGame || GAME_FOUND_PHASES.has(phase);
}

export type DotMotifTone = "sage" | "cost1" | "cost2" | "cost3" | "cost4" | "cost5";
export type MotifDot = { strength: number; group: number; tone: DotMotifTone };

// Own simple 9x9 League role glyphs: Top, Jungle, Mid, Bot, Support.
// '#' = primary role dot, '+' = secondary map-frame dot.
const LEAGUE_ROLES: readonly (readonly string[])[] = [
  [
    "#########",
    "#########",
    "##.......",
    "##.....+.",
    "##..+..+.",
    "##.....+.",
    "##.....+.",
    "##.+++++.",
    "##.......",
  ],
  [
    "....#....",
    ".#..#..#.",
    ".##.#.##.",
    "..#####..",
    ".#.###.#.",
    "..#####..",
    "...###...",
    "....#....",
    "...###...",
  ],
  [
    "+++...###",
    "+....###.",
    "+...###..",
    "...###...",
    "..###....",
    ".###.....",
    "###.....+",
    "##......+",
    "#.....+++",
  ],
  [
    ".......##",
    ".+++++.##",
    ".+.....##",
    ".+.....##",
    ".+..+..##",
    ".+.....##",
    ".......##",
    "#########",
    "#########",
  ],
  [
    "....#....",
    "...###...",
    "#..###..#",
    "###...###",
    ".#######.",
    "..##.##..",
    "...###...",
    "....#....",
    "....#....",
  ],
];

const COST_TONES: readonly DotMotifTone[] = ["cost1", "cost2", "cost3", "cost4", "cost5"];

/** Integer grid motif map for the Drift dot field: TFT shop row or League five role glyphs. */
export function buildFieldMotif(
  game: "tft" | "league",
  cols: number,
  rows: number,
): Map<number, MotifDot> {
  const map = new Map<number, MotifDot>();
  const cx = Math.floor(cols / 2);

  function put(c: number, r: number, strength: number, group: number, tone: DotMotifTone) {
    if (c < 2 || c >= cols - 2 || r < 2 || r >= rows - 2) return;
    const key = r * cols + c;
    const prev = map.get(key);
    if (!prev || strength > prev.strength) {
      map.set(key, { strength, group, tone });
    }
  }

  if (game === "league") {
    const rowY = Math.round(rows * 0.77);
    const gap = Math.max(14, Math.min(22, Math.floor(cols * 0.145)));
    LEAGUE_ROLES.forEach((glyph, idx) => {
      const centerC = cx + (idx - 2) * gap;
      const h = glyph.length;
      const w = glyph[0].length;
      const ox = Math.round(centerC - w / 2);
      const oy = Math.round(rowY - h / 2);
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const ch = glyph[j][i];
          if (ch === "#") put(ox + i, oy + j, 0.98, idx, "sage");
          else if (ch === "+") put(ox + i, oy + j, 0.58, idx, "sage");
        }
      }
    });
    return map;
  }

  // TFT: five dim shop cards in cost colours (--ui-tft-cost-1..5).
  const cardW = Math.max(13, Math.min(18, Math.floor(cols / 8.2)));
  const cardH = Math.max(10, Math.round(cardW * 0.68));
  const gap = Math.max(2, Math.round(cardW * 0.2));
  const totalW = cardW * 5 + gap * 4;
  const startX = Math.round(cx - totalW / 2);
  const topY = Math.round(rows * 0.71);

  for (let i = 0; i < 5; i++) {
    const x0 = startX + i * (cardW + gap);
    const tone = COST_TONES[i];
    const dividerY = topY + cardH - 4;
    for (let dy = 0; dy < cardH; dy++) {
      for (let dx = 0; dx < cardW; dx++) {
        const onX = dx === 0 || dx === cardW - 1;
        const onY = dy === 0 || dy === cardH - 1;
        if (onX && onY) continue;
        if (onX || onY) {
          put(x0 + dx, topY + dy, 0.95, i, tone);
        } else if (topY + dy === dividerY) {
          put(x0 + dx, topY + dy, 0.52, i, tone);
        } else if (dy > 1 && dy < cardH - 5 && dx > 1 && dx < cardW - 2) {
          put(x0 + dx, topY + dy, 0.18, i, tone);
        }
      }
    }
    const footerY = topY + cardH - 2;
    const barLen = Math.max(3, Math.floor(cardW * 0.34));
    for (let k = 0; k < barLen; k++) {
      put(x0 + 2 + k, footerY, 0.56, i, tone);
    }
    const pips = i + 1;
    for (let p = 0; p < pips; p++) {
      const px = x0 + cardW - 2 - p;
      if (px > x0 + 2 + barLen) {
        put(px, footerY, 0.88, i, tone);
      }
    }
  }
  return map;
}
