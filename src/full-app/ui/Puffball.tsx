import { useId, useLayoutEffect, useRef } from "react";
import { observeMotion } from "./motionPause";
import {
  PUFFBALL_COLORS,
  PUFFBALL_STAR,
  PUFFBALL_STATES,
  PUFFBALL_STILL_T,
  blendPuffballPose,
  clamp,
  fmtPt,
  mixHex,
  mouthPath,
  ribbonPath,
  rootTransform,
  round1,
  scallopPath,
  type PuffballPose,
  type PuffballState,
} from "./puffballPose";

export type { PuffballState } from "./puffballPose";

const GRASS_BLADES = [-50, -38, -26, -14, -2, 10, 22, 34, 46].map((offset, i) => {
  const bx = 100 + offset;
  const tip = 147 + (i % 3) * 6;
  const lean = i % 2 ? 4 : -4;
  return {
    d: `M${bx - 7} 192Q${bx - 2} 166 ${bx + lean} ${tip}Q${bx + 3} 168 ${bx + 7} 192Z`,
    fill: i % 2 ? "#8fbf6a" : PUFFBALL_COLORS.sage,
  };
});

const TWINKLES: readonly [number, number][] = [
  [42, 82],
  [160, 64],
  [158, 120],
];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

function setAttrs(el: Element | undefined, attrs: Record<string, string | number>) {
  if (!el) return;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
}

function setEye(
  parts: Record<string, Element>,
  id: "eL" | "eR",
  cx: number,
  cy: number,
  pose: PuffballPose,
  gaze: { x: number; y: number },
  blink: number,
) {
  parts[id]?.setAttribute(
    "transform",
    `translate(${round1(cx + gaze.x * 2.2)} ${round1(cy + gaze.y * 2.2 * 0.8)}) scale(${pose.eyeScale.toFixed(3)})`,
  );
  const open = clamp(pose.eyeOpen) * (1 - blink);
  parts[`${id}o`]?.setAttribute("transform", `scale(1 ${Math.max(0.06, open).toFixed(3)})`);
  parts[`${id}o`]?.setAttribute("opacity", clamp(pose.eyeOpen * 3).toFixed(2));
  parts[`${id}h`]?.setAttribute("opacity", clamp(pose.eyeHappy).toFixed(2));
  parts[`${id}x`]?.setAttribute("opacity", clamp(pose.eyeX).toFixed(2));
  parts[`${id}s`]?.setAttribute("opacity", clamp(pose.sparkle).toFixed(2));
}

function applyPose(
  parts: Record<string, Element>,
  pose: PuffballPose,
  gaze: { x: number; y: number },
  blink: number,
  t: number,
) {
  parts.root?.setAttribute("transform", rootTransform(pose));
  setAttrs(parts.shadow, {
    cx: round1(100 + pose.x),
    rx: round1(42 * pose.sx * (0.55 + 0.45 * pose.shadow)),
    opacity: (0.4 * clamp(pose.shadow, 0.3, 1)).toFixed(2),
  });
  parts.body?.setAttribute("d", scallopPath(100, 116, 54, 47, 16, 7.5, pose.ruffle, t));
  parts.tuft?.setAttribute("transform", `rotate(${round1(pose.tuft)} 100 74)`);
  parts.face?.setAttribute("transform", `translate(${round1(pose.fx + gaze.x * 3)} ${round1(pose.fy + gaze.y * 2.4)})`);

  setEye(parts, "eL", 84, 112, pose, gaze, blink);
  setEye(parts, "eR", 116, 112, pose, gaze, blink);

  parts.mouth?.setAttribute("d", mouthPath(100, 126, 6.5, clamp(pose.mouth)));
  setAttrs(parts.tongue, {
    cy: round1(129 + pose.mouth * 4),
    ry: round1(1 + pose.mouth * 2),
    opacity: clamp((pose.mouth - 0.2) * 3).toFixed(2),
  });
  parts.mouthG?.setAttribute("opacity", (1 - clamp(pose.wavy)).toFixed(2));
  parts.wavy?.setAttribute("opacity", clamp(pose.wavy).toFixed(2));

  const scarf = mixHex(PUFFBALL_COLORS.sage, PUFFBALL_COLORS.coral, pose.err);
  const stripe = mixHex(PUFFBALL_COLORS.stripeIdle, PUFFBALL_COLORS.stripeErr, pose.err);
  parts.band?.setAttribute("fill", scarf);
  parts.tail?.setAttribute("fill", scarf);
  parts.stripe?.setAttribute("stroke", stripe);

  const tail = ribbonPath(140, 140, pose.tailAng, 30, 10, 1.5 + pose.scarf * 6, t, 4 + pose.scarf * 9);
  parts.tail?.setAttribute("d", tail.d);
  parts.arrows?.setAttribute("transform", `translate(${fmtPt(tail.tip)}) rotate(${round1(pose.tailAng * 57.3 - 90)}) translate(0 -5)`);

  const orbit = t * 4.2;
  for (let i = 0; i < 2; i++) {
    const ang = orbit + i * Math.PI;
    const sc = 0.75 + 0.3 * Math.sin(ang);
    parts[`sp${i}`]?.setAttribute(
      "transform",
      `translate(${round1(100 + pose.x + Math.cos(ang) * 70)} ${round1(114 + pose.y * 0.5 + Math.sin(ang) * 22)}) scale(${sc.toFixed(2)})`,
    );
    parts[`sp${i}`]?.setAttribute("opacity", clamp(pose.spark).toFixed(2));
  }

  for (let i = 0; i < TWINKLES.length; i++) {
    const s = 0.5 + 0.5 * Math.sin(t * 4 + i * 2.1);
    const [tx, ty] = TWINKLES[i];
    parts[`tw${i}`]?.setAttribute("transform", `translate(${tx} ${ty}) scale(${(0.4 + s * 0.8).toFixed(2)})`);
    parts[`tw${i}`]?.setAttribute("opacity", (pose.twinkle * (0.3 + 0.7 * s)).toFixed(2));
  }

  parts.grass?.setAttribute("opacity", clamp(pose.grass).toFixed(2));
  parts.grass?.setAttribute(
    "transform",
    `translate(0 ${round1((1 - pose.grass) * 26)}) skewX(${round1(Math.sin(t * 1.3) * 3 * pose.grass)})`,
  );

  for (let i = 0; i < 3; i++) {
    const ph = (t * 0.38 + i / 3) % 1;
    setAttrs(parts[`z${i}`], {
      x: round1(132 + ph * 16 + Math.sin(t * 2 + i) * 3),
      y: round1(80 - ph * 36),
      "font-size": round1(9 + ph * 8 + i),
      opacity: (pose.zz * Math.sin(Math.PI * ph)).toFixed(2),
    });
  }

  const sweatPh = (t * 0.9) % 1;
  parts.sweat?.setAttribute("transform", `translate(142 ${round1(84 + sweatPh * 7)})`);
  parts.sweat?.setAttribute("opacity", (clamp(pose.sweat) * (1 - sweatPh * 0.55)).toFixed(2));
}

function EyeGroup({ id, side }: { id: "eL" | "eR"; side: -1 | 1 }) {
  const rx = 8;
  const ry = 9.5;
  const xPath = side < 0 ? "M-5 -5L4 0L-5 5" : "M5 -5L-4 0L5 5";
  return (
    <g data-p={id}>
      <g data-p={`${id}o`}>
        <ellipse rx={rx} ry={ry} fill="#2a2230" />
        <circle cx={round1(-rx * 0.3)} cy={round1(-ry * 0.36)} r={round1(rx * 0.38)} fill="#fff" />
        <circle cx={round1(rx * 0.32)} cy={round1(ry * 0.32)} r={round1(rx * 0.17)} fill="#fff" />
        <path
          data-p={`${id}s`}
          d={PUFFBALL_STAR}
          transform={`translate(${round1(rx * 0.35)} ${round1(-ry * 0.45)}) scale(.55)`}
          fill="#fff"
          opacity="0"
        />
      </g>
      <g data-p={`${id}h`} opacity="0">
        <path d="M-6 -1Q0 6.5 6 -1" fill="none" stroke={PUFFBALL_COLORS.outline} strokeWidth="2.4" strokeLinecap="round" />
      </g>
      <path
        data-p={`${id}x`}
        d={xPath}
        fill="none"
        stroke={PUFFBALL_COLORS.outline}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0"
      />
    </g>
  );
}

type Gaze = { x: number; y: number };

/** Animated Swapper Puffball mascot. Freezes cleanly when hidden or when reduced motion is preferred.
 *  `gazeTarget` (each axis -1..1) makes it rest its eyes there instead of following the pointer, e.g. at a hinted control. */
export function Puffball({ state, size = 112, className, gazeTarget }: { state: PuffballState; size?: number; className?: string; gazeTarget?: Gaze }) {
  const uid = useId().replace(/:/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const stateRef = useRef<PuffballState>(state);
  const pausedRef = useRef(false);
  const hoverRef = useRef(false);
  const snapStillRef = useRef<(() => void) | null>(null);
  const gazeTargetRef = useRef<Gaze | undefined>(gazeTarget);

  stateRef.current = state;
  gazeTargetRef.current = gazeTarget;
  useLayoutEffect(() => {
    if (pausedRef.current) snapStillRef.current?.();
  }, [state, gazeTarget?.x, gazeTarget?.y]);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const parts: Record<string, Element> = {};
    svg.querySelectorAll("[data-p]").forEach(el => {
      const key = el.getAttribute("data-p");
      if (key) parts[key] = el;
    });

    const weights = Object.fromEntries(PUFFBALL_STATES.map(s => [s, s === stateRef.current ? 1 : 0])) as Record<PuffballState, number>;
    const gaze = { x: 0, y: 0 };
    let saccade = { x: 0, y: 0 };
    let saccadeNext = 0;
    let blink = 0;
    let blinkAt = rnd(1.2, 3.2);
    let blinkStart = -1;
    let look = 0;
    let elapsed = PUFFBALL_STILL_T;
    let last = 0;
    let raf = 0;
    let ptr: [number, number] | null = null;

    const renderStill = () => {
      for (const s of PUFFBALL_STATES) weights[s] = s === stateRef.current ? 1 : 0;
      gaze.x = gazeTargetRef.current?.x ?? 0;
      gaze.y = gazeTargetRef.current?.y ?? 0;
      blink = 0;
      look = 0;
      applyPose(parts, blendPuffballPose(weights, PUFFBALL_STILL_T, 0, 0), gaze, 0, PUFFBALL_STILL_T);
    };
    snapStillRef.current = renderStill;

    const pointerDir = () => {
      if (!ptr) return null;
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return null;
      const cx = rect.left + (100 / 200) * rect.width;
      const cy = rect.top + (112 / 200) * rect.height;
      let dx = (ptr[0] - cx) / (rect.width * 0.8);
      let dy = (ptr[1] - cy) / (rect.height * 0.8);
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
      return { x: dx, y: dy };
    };

    const onPointerMove = (e: PointerEvent) => {
      ptr = [e.clientX, e.clientY];
    };
    const onPointerLeaveDoc = () => {
      ptr = null;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      elapsed += dt;

      const fade = 1 - Math.exp(-dt * 5.5);
      for (const s of PUFFBALL_STATES) {
        weights[s] += ((s === stateRef.current ? 1 : 0) - weights[s]) * fade;
      }
      look += ((hoverRef.current ? 1 : 0) - look) * (1 - Math.exp(-dt * 8));

      if (elapsed > saccadeNext) {
        saccade = { x: rnd(-0.35, 0.35), y: rnd(-0.25, 0.2) };
        saccadeNext = elapsed + rnd(0.6, 2.4);
      }

      const fixed = gazeTargetRef.current;
      // A gaze target is the resting point (with small saccades so it stays alive); hovering glances at the pointer.
      const rest = fixed ? { x: fixed.x + saccade.x * 0.25, y: fixed.y + saccade.y * 0.25 } : saccade;
      const track = fixed ? look : Math.max(look, clamp(weights.empty));
      const target =
        pointerDir() ??
        (!fixed && weights.empty > 0.5
          ? { x: Math.sin(elapsed * 0.6) * 0.8, y: Math.sin(elapsed * 0.37) * 0.3 }
          : rest);
      const tx = rest.x + (target.x - rest.x) * track;
      const ty = rest.y + (target.y - rest.y) * track;
      const gk = 1 - Math.exp(-dt * 16);
      gaze.x += (tx - gaze.x) * gk;
      gaze.y += (ty - gaze.y) * gk;

      if (blinkStart < 0 && elapsed > blinkAt) blinkStart = elapsed;
      if (blinkStart >= 0) {
        const ph = (elapsed - blinkStart) / 0.16;
        if (ph >= 1) {
          blinkStart = -1;
          blinkAt = elapsed + (Math.random() < 0.2 ? 0.22 : rnd(2, 5.5));
          blink = 0;
        } else {
          blink = Math.sin(Math.PI * ph);
        }
      }

      applyPose(parts, blendPuffballPose(weights, elapsed, gaze.x, look), gaze, blink, elapsed);
      raf = requestAnimationFrame(frame);
    };

    const stopLoop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeaveDoc);
    };

    const startLoop = () => {
      if (raf || pausedRef.current) return;
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onPointerLeaveDoc);
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    renderStill();
    const stopObserve = observeMotion(document, matchMedia("(prefers-reduced-motion: reduce)"), paused => {
      pausedRef.current = paused;
      if (paused) {
        stopLoop();
        renderStill();
      } else {
        startLoop();
      }
    });

    return () => {
      snapStillRef.current = null;
      stopObserve();
      stopLoop();
    };
  }, []);

  const bodyId = `pf-b-${uid}`;
  const hornId = `pf-h-${uid}`;
  const blurId = `pf-bl-${uid}`;
  const ol = PUFFBALL_COLORS.outline;

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={className ? `puffball-svg ${className}` : "puffball-svg"}
      aria-hidden="true"
      onPointerEnter={() => { hoverRef.current = true; }}
      onPointerLeave={() => { hoverRef.current = false; }}
    >
      <defs>
        <radialGradient id={bodyId} cx="40%" cy="30%" r="78%">
          <stop offset="0" stopColor="#fffdf8" />
          <stop offset=".6" stopColor="#f8ecd8" />
          <stop offset="1" stopColor="#d9c09a" />
        </radialGradient>
        <linearGradient id={hornId} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#f3e0bd" />
          <stop offset="1" stopColor="#c49a66" />
        </linearGradient>
        <filter id={blurId} x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="2.6" />
        </filter>
      </defs>
      <ellipse data-p="shadow" cx="100" cy="171" rx="42" ry="6" fill="#000" opacity=".4" />
      {TWINKLES.map(([x, y], i) => (
        <g key={i} data-p={`tw${i}`} transform={`translate(${x} ${y})`} opacity="0">
          <path d={PUFFBALL_STAR} fill={PUFFBALL_COLORS.sage} />
        </g>
      ))}
      <g data-p="root">
        <path d="M66 86C56 76 52 64 58 53C62 64 68 72 79 78Z" fill={`url(#${hornId})`} stroke={ol} strokeWidth="2" strokeLinejoin="round" />
        <path d="M134 86C144 76 148 64 142 53C138 64 132 72 121 78Z" fill={`url(#${hornId})`} stroke={ol} strokeWidth="2" strokeLinejoin="round" />
        <path
          data-p="tuft"
          d="M91 76C88 66 95 59 100 64C102 56 111 59 109 67C114 65 116 72 111 77Z"
          fill="#fffaf1"
          stroke={ol}
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path data-p="body" fill={`url(#${bodyId})`} stroke={ol} strokeWidth="2.2" strokeLinejoin="round" />
        <ellipse cx="100" cy="153" rx="36" ry="9" fill="#d3b98f" opacity=".35" />
        <path d="M70 96Q78 84 92 82" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".7" />
        <ellipse cx="83" cy="167" rx="10" ry="5.5" fill="#efdcbc" stroke={ol} strokeWidth="2" />
        <ellipse cx="117" cy="167" rx="10" ry="5.5" fill="#efdcbc" stroke={ol} strokeWidth="2" />
        <g data-p="face">
          <ellipse cx="72" cy="125" rx="7.5" ry="4.2" fill="#ff98aa" opacity=".55" />
          <ellipse cx="128" cy="125" rx="7.5" ry="4.2" fill="#ff98aa" opacity=".55" />
          <EyeGroup id="eL" side={-1} />
          <EyeGroup id="eR" side={1} />
          <g data-p="mouthG">
            <path data-p="mouth" fill="#6a2a37" stroke={ol} strokeWidth="1.6" strokeLinejoin="round" />
            <ellipse data-p="tongue" cx="100" rx="3.2" fill="#ff8fa3" />
          </g>
          <path
            data-p="wavy"
            d="M93 127q2.3 -2.5 4.6 0t4.6 0t4.6 0"
            fill="none"
            stroke={ol}
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0"
          />
        </g>
        <path data-p="tail" stroke={ol} strokeWidth="2" strokeLinejoin="round" />
        <path
          data-p="arrows"
          d="M-4 -2.2H3M1 -4.2L3.2 -2.2L1 -.2M4 2.2H-3M-1 .2L-3.2 2.2L-1 4.2"
          fill="none"
          stroke="#3d5a2a"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path data-p="band" d="M51 134Q100 157 149 134L150 145Q100 169 50 145Z" stroke={ol} strokeWidth="2" strokeLinejoin="round" />
        <path data-p="stripe" d="M58 141Q100 161 142 141" fill="none" strokeWidth="2" strokeDasharray="1 5" strokeLinecap="round" />
      </g>
      {[0, 1].map(i => (
        <g key={i} data-p={`sp${i}`} opacity="0">
          <circle r="9" fill={PUFFBALL_COLORS.sage} opacity=".5" filter={`url(#${blurId})`} />
          <path d={PUFFBALL_STAR} transform="scale(1.3)" fill="#f2ffdc" />
        </g>
      ))}
      <g data-p="grass" opacity="0">
        {GRASS_BLADES.map((blade, i) => (
          <path key={i} d={blade.d} fill={blade.fill} stroke={ol} strokeWidth="1.6" strokeLinejoin="round" />
        ))}
      </g>
      <g data-p="zz" fontFamily="system-ui, sans-serif" fontWeight="800" fill="#dfe9cf">
        <text data-p="z0" opacity="0">z</text>
        <text data-p="z1" opacity="0">z</text>
        <text data-p="z2" opacity="0">Z</text>
      </g>
      <g data-p="sweat" opacity="0">
        <path d="M0 -7C3 -2 4.5 1.5 4.5 3.2A4.5 4.5 0 0 1 -4.5 3.2C-4.5 1.5 -3 -2 0 -7Z" fill="#9fd8ff" stroke={ol} strokeWidth="1.5" />
        <ellipse cx="-1.4" cy="2.2" rx="1.1" ry="1.6" fill="#fff" opacity=".8" />
      </g>
    </svg>
  );
}
