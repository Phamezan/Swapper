export const PUFFBALL_STATES = ["switching", "loading", "sleeping", "empty", "error"] as const;
export type PuffballState = (typeof PUFFBALL_STATES)[number];

export const PUFFBALL_STILL_T = 0.42;
export const PUFFBALL_STAR = "M0 -5L1.3 -1.3L5 0L1.3 1.3L0 5L-1.3 1.3L-5 0L-1.3 -1.3Z";
export const PUFFBALL_COLORS = {
  sage: "#c5e39e",
  coral: "#ff9478",
  outline: "#2b2430",
  stripeIdle: "#7fa75c",
  stripeErr: "#d8634a",
} as const;

export interface PuffballPose {
  x: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
  fx: number;
  fy: number;
  eyeOpen: number;
  eyeHappy: number;
  eyeX: number;
  eyeScale: number;
  sparkle: number;
  mouth: number;
  wavy: number;
  track: number;
  shadow: number;
  spark: number;
  twinkle: number;
  zz: number;
  sweat: number;
  err: number;
  ruffle: number;
  grass: number;
  scarf: number;
  tailAng: number;
  tuft: number;
}

export const DEFAULT_PUFFBALL_POSE: PuffballPose = {
  x: 0,
  y: 0,
  rot: 0,
  sx: 1,
  sy: 1,
  fx: 0,
  fy: 0,
  eyeOpen: 1,
  eyeHappy: 0,
  eyeX: 0,
  eyeScale: 1,
  sparkle: 0,
  mouth: 0.4,
  wavy: 0,
  track: 0,
  shadow: 1,
  spark: 0,
  twinkle: 0,
  zz: 0,
  sweat: 0,
  err: 0,
  ruffle: 0,
  grass: 0,
  scarf: 0.3,
  tailAng: 1,
  tuft: 0,
};

const POSE_KEYS = Object.keys(DEFAULT_PUFFBALL_POSE) as (keyof PuffballPose)[];

export const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export const round1 = (n: number) => Math.round(n * 10) / 10;
export const fmtPt = (p: readonly [number, number]) => `${round1(p[0])} ${round1(p[1])}`;

function hexRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function mixHex(a: string, b: string, k: number): string {
  const A = hexRgb(a);
  const B = hexRgb(b);
  const t = clamp(k);
  return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

export function rootTransform(pose: Pick<PuffballPose, "x" | "y" | "rot" | "sx" | "sy">, gy = 170): string {
  return `translate(${round1(100 + pose.x)} ${round1(gy + pose.y)}) rotate(${round1(pose.rot)}) scale(${pose.sx.toFixed(3)} ${pose.sy.toFixed(3)}) translate(-100 -${gy})`;
}

function hop(t: number, rate: number, airFrac: number): [number, number] {
  const p = ((t * rate) % 1 + 1) % 1;
  return [
    p < airFrac ? Math.sin((Math.PI * p) / airFrac) : 0,
    p >= airFrac ? Math.sin((Math.PI * (p - airFrac)) / (1 - airFrac)) : 0,
  ];
}

function smoothClosed(pts: [number, number][]): string {
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = pts.length;
  let d = `M${fmtPt(mid(pts[0], pts[1]))}`;
  for (let i = 1; i <= n; i++) {
    const p = pts[i % n];
    const q = pts[(i + 1) % n];
    d += `Q${fmtPt(p)} ${fmtPt(mid(p, q))}`;
  }
  return d + "Z";
}

/** Fluffy scalloped cloud outline; ruffles when startled. */
export function scallopPath(cx: number, cy: number, rx: number, ry: number, n: number, bulge: number, ruffle: number, t: number): string {
  const avg = (rx + ry) / 2;
  const at = (a: number, k: number): [number, number] => [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k];
  let d = "";
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const a1 = a0 + (2 * Math.PI) / n;
    const am = (a0 + a1) / 2;
    const flat = Math.sin(am) > 0.55 ? 0.35 : 1;
    const k = 1 + (2 * bulge * flat) / avg + ruffle * Math.sin(t * 21 + i * 2.3) * 0.05;
    if (!i) d += `M${fmtPt(at(a0, 1))}`;
    d += `Q${fmtPt(at(am, k))} ${fmtPt(at(a1, 1))}`;
  }
  return d + "Z";
}

/** Fluttering scarf tail ribbon + tip coordinate for the swap-arrow emblem. */
export function ribbonPath(
  x0: number,
  y0: number,
  ang: number,
  len: number,
  w: number,
  amp: number,
  t: number,
  spd: number,
): { d: string; tip: [number, number] } {
  const dir: [number, number] = [Math.cos(ang), Math.sin(ang)];
  const nrm: [number, number] = [-dir[1], dir[0]];
  const L: [number, number][] = [];
  const R: [number, number][] = [];
  let tip: [number, number] = [x0, y0];
  for (let i = 0; i <= 6; i++) {
    const s = i / 6;
    const wave = Math.sin(t * spd - s * 4.2) * amp * s;
    const half = (w * (1 - 0.3 * s)) / 2;
    const c: [number, number] = [x0 + dir[0] * len * s + nrm[0] * wave, y0 + dir[1] * len * s + nrm[1] * wave];
    L.push([c[0] + nrm[0] * half, c[1] + nrm[1] * half]);
    R.unshift([c[0] - nrm[0] * half, c[1] - nrm[1] * half]);
    tip = c;
  }
  return { d: smoothClosed(L.concat(R)), tip };
}

export function mouthPath(cx: number, cy: number, w: number, open: number): string {
  return `M${round1(cx - w)} ${cy}Q${cx} ${round1(cy + 2 + open * 8)} ${round1(cx + w)} ${cy}Q${cx} ${round1(cy + 1.2 + open * 1.5)} ${round1(cx - w)} ${cy}Z`;
}

export function puffballPose(state: PuffballState, t: number): Partial<PuffballPose> {
  switch (state) {
    case "switching": {
      const [a, l] = hop(t, 1.15, 0.66);
      return {
        y: -a * 22,
        sx: 1 - 0.07 * a + 0.17 * l,
        sy: 1 + 0.11 * a - 0.19 * l,
        rot: Math.sin(t * 3.6) * 3,
        shadow: 1 - a * 0.5,
        spark: 1,
        mouth: 1,
        eyeScale: 1.06,
        scarf: 1,
        tailAng: 0.3 + a * 0.4,
        tuft: Math.sin(t * 12) * 14,
      };
    }
    case "loading": {
      const b = Math.sin(t * 3.4);
      return {
        y: -Math.abs(b) * 4,
        rot: Math.sin(t * 1.7) * 6,
        sx: 1 + b * b * 0.02,
        sy: 1 - b * b * 0.025,
        tuft: Math.sin(t * 11) * 24,
        twinkle: 1,
        mouth: 0.65,
        scarf: 0.4,
      };
    }
    case "sleeping": {
      const br = Math.sin(t * 1.5);
      return {
        sx: 1.15 + br * 0.025,
        sy: 0.79 - br * 0.03,
        eyeOpen: 0,
        eyeHappy: 1,
        zz: 1,
        mouth: 0,
        scarf: 0.12,
        fy: 5,
        shadow: 1.15,
        tailAng: 1.35,
      };
    }
    case "empty":
      return {
        y: 18,
        rot: 9 + Math.sin(t * 0.9) * 2,
        grass: 1,
        track: 1,
        eyeScale: 1.16,
        sparkle: 1,
        mouth: 0.25,
        scarf: 0.25,
      };
    case "error": {
      const bu = Math.max(0, Math.sin(t * 2.3));
      const w = Math.sin(t * 36) * bu;
      return {
        rot: w * 5,
        x: w * 1.6,
        sy: 1 - bu * 0.04,
        sx: 1 + bu * 0.03,
        eyeOpen: 0,
        eyeX: 1,
        sweat: 1,
        err: 1,
        ruffle: 0.6 + bu,
        mouth: 0,
        wavy: 1,
        scarf: 0.55,
      };
    }
  }
}

export function blendPuffballPose(
  weights: Record<PuffballState, number>,
  t: number,
  gazeX = 0,
  look = 0,
): PuffballPose {
  const out = {} as PuffballPose;
  for (const k of POSE_KEYS) out[k] = 0;

  let total = 0;
  for (const s of PUFFBALL_STATES) {
    const w = weights[s];
    if (w < 1e-3) continue;
    total += w;
    const pose = puffballPose(s, t);
    for (const k of POSE_KEYS) {
      out[k] += (pose[k] ?? DEFAULT_PUFFBALL_POSE[k]) * w;
    }
  }

  const norm = total || 1;
  for (const k of POSE_KEYS) out[k] /= norm;
  out.rot += gazeX * 5 * look;
  return out;
}
