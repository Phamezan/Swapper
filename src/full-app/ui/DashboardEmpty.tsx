import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { observeMotion } from "./motionPause";
import {
  MISO_STATES,
  advanceHeroMiso,
  buildFieldMotif,
  buildMisoTiming,
  startHeroMiso,
  type DotMotifTone,
  type HeroMisoStep,
  type MisoState,
  type MotifDot,
} from "./dashboardEmptyModel";
import "./dashboard-empty.css";

const GRAPHITE_LIFT = "#3c3c46";

function smooth(value: number) {
  const v = Math.max(0, Math.min(1, value));
  return v * v * (3 - 2 * v);
}

function hash2d(x: number, y: number) {
  let n = Math.imul(x + 37, 374761393) + Math.imul(y + 91, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function makeDotSprite(size: number, color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = Math.max(2, Math.ceil(size));
  const g = c.getContext("2d")!;
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(0, 0, size, size, size * 0.28);
  g.fill();
  return c;
}

type SpriteBank = Record<"base" | "lift" | DotMotifTone, HTMLCanvasElement>;
type DotEntry = {
  px: number;
  py: number;
  nx: number;
  ny: number;
  weight: number;
  motifWeight: number;
  twinkle: boolean;
  phase: number;
  speed: number;
  motif: MotifDot | null;
};
type FieldState = { w: number; h: number; base: HTMLCanvasElement; sprites: SpriteBank; dots: DotEntry[] };

export type MisoSize = "hero" | "md" | "sm" | "xs";
const MISO_SIZE_CLASS: Record<MisoSize, string> = {
  hero: "ui-miso-hero",
  md: "ui-miso-md",
  sm: "ui-miso-sm",
  xs: "ui-miso-xs",
};

const prefersReducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;

/** Crisp Miso spritesheet player. Pauses when hidden; reduced motion shows frame 0 of the active state. */
export function MisoSprite({
  state = "loaf-asleep",
  iterations = "infinite",
  cycle,
  thenState,
  size = "hero",
  stepKey = 0,
  onCycleEnd,
  className,
  containerRef,
}: {
  state?: MisoState;
  iterations?: number | "infinite";
  cycle?: readonly (readonly [MisoState, number])[];
  thenState?: MisoState;
  size?: MisoSize;
  stepKey?: number;
  onCycleEnd?: () => void;
  className?: string;
  containerRef?: RefObject<HTMLDivElement | null>;
}) {
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [cycleIndex, setCycleIndex] = useState(0);
  const [cycleTick, setCycleTick] = useState(0);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    setCycleIndex(0);
    setSettled(false);
  }, [state, cycle, thenState]);

  useLayoutEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncReduced = () => setReduced(media.matches);
    media.addEventListener("change", syncReduced);
    syncReduced();
    const stop = observeMotion(document, media, setPaused);
    return () => {
      media.removeEventListener("change", syncReduced);
      stop();
    };
  }, []);

  const activeState: MisoState = cycle
    ? cycle[cycleIndex % cycle.length][0]
    : settled && thenState
      ? thenState
      : state;
  const activeIterations: number | "infinite" = cycle
    ? cycle[cycleIndex % cycle.length][1]
    : settled && thenState
      ? "infinite"
      : iterations;

  const def = MISO_STATES[activeState];
  const { duration, last, timing } = useMemo(() => buildMisoTiming(def.times), [def]);
  const sheetStyle = useMemo(
    () =>
      ({
        "--row": def.row,
        "--last": last,
        "--duration": `${duration}ms`,
        "--timing": timing,
        "--iterations": String(activeIterations),
      }) as CSSProperties,
    [def.row, last, duration, timing, activeIterations],
  );

  return (
    <div
      ref={containerRef}
      className={`ui-miso ${MISO_SIZE_CLASS[size]}${className ? ` ${className}` : ""}`}
      data-state={activeState}
      data-paused={paused || undefined}
      role="img"
      aria-label={def.label}
    >
      <span
        key={`${activeState}-${stepKey}-${cycleTick}`}
        className="ui-miso-sheet"
        style={sheetStyle}
        onAnimationEnd={event => {
          if (event.target !== event.currentTarget || reduced) return;
          if (cycle) {
            setCycleIndex(i => (i + 1) % cycle.length);
            setCycleTick(t => t + 1);
          } else if (thenState && !settled) {
            setSettled(true);
            setCycleTick(t => t + 1);
          }
          onCycleEnd?.();
        }}
      />
    </div>
  );
}

/** Full-pane dashboard empty state: Drift dot field with game motif, hero Miso, and headline only. */
export function DashboardEmpty({ game, gameFound = false, title = "Waiting for your first game", className, action, children }: {
  game: "tft" | "league";
  gameFound?: boolean;
  title?: string;
  className?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const artRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const misoRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const [step, setStep] = useState<HeroMisoStep>(() => startHeroMiso(gameFound));
  const [stepKey, setStepKey] = useState(0);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const prevGameFound = useRef(gameFound);

  useLayoutEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    media.addEventListener("change", sync);
    sync();
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (prevGameFound.current === gameFound) return;
    prevGameFound.current = gameFound;
    setStep(startHeroMiso(gameFound));
    setStepKey(k => k + 1);
  }, [gameFound]);

  useLayoutEffect(() => {
    const art = artRef.current;
    const canvas = canvasRef.current;
    if (!art || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const media = matchMedia("(prefers-reduced-motion: reduce)");
    let field: FieldState | null = null;
    let raf = 0;
    let elapsed = 2.6;
    let lastFrame = 0;
    let paused = document.hidden || media.matches;

    const draw = () => {
      if (!field) return;
      const { w, h, base, sprites, dots } = field;
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(base, 0, 0);

      if (media.matches) {
        // Reduced motion: static field with elements clearly visible at calm low contrast.
        for (let i = 0; i < dots.length; i++) {
          const d = dots[i];
          if (!d.motif) continue;
          const baseAlpha = d.motif.tone === "sage" ? 0.54 : 0.44;
          ctx.globalAlpha = d.motif.strength * baseAlpha * d.motifWeight;
          ctx.drawImage(sprites[d.motif.tone], d.px, d.py);
        }
        ctx.globalAlpha = 1;
        return;
      }

      // Drift: slow ambient cloud lift + sparse asynchronous twinkle + game motif dots.
      const t = elapsed;
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const cloud =
          0.5 +
          0.5 *
            (Math.sin(d.nx * 5.2 + t * 0.26) * Math.cos(d.ny * 4.4 - t * 0.2) * 0.65 +
              Math.sin((d.nx - d.ny) * 3.8 + t * 0.17) * 0.35);
        const lift = Math.pow(cloud, 2.4);
        if (lift > 0.08) {
          ctx.globalAlpha = lift * 0.48 * d.weight;
          ctx.drawImage(sprites.lift, d.px, d.py);
        }

        let sparkle = 0;
        if (d.twinkle) {
          const s = Math.sin(t * d.speed + d.phase);
          if (s > 0) sparkle = Math.pow(s, 7);
        }

        if (d.motif) {
          const m = d.motif;
          const shimmer = 0.78 + 0.22 * Math.sin(t * 0.55 + m.group * 0.85 + d.nx * 2.2);
          const isRole = m.tone === "sage";
          const cap = isRole ? 0.56 : 0.48;
          const maxAlpha = isRole ? 0.64 : 0.52;
          const alpha = Math.min(maxAlpha, m.strength * cap * shimmer + lift * 0.08 + sparkle * 0.16) * d.motifWeight;
          if (alpha > 0.02) {
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprites[m.tone], d.px, d.py);
          }
        } else {
          const sageGlow = sparkle * 0.36 + lift * 0.11;
          if (sageGlow > 0.025) {
            ctx.globalAlpha = Math.min(0.4, sageGlow) * d.weight;
            ctx.drawImage(sprites.sage, d.px, d.py);
          }
        }
      }
      ctx.globalAlpha = 1;
    };

    const stopLoop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    const tick = (now: number) => {
      raf = 0;
      if (paused) return;
      if (now - lastFrame >= 32) {
        elapsed += Math.min(0.1, (now - lastFrame) / 1000);
        lastFrame = now;
        draw();
      }
      raf = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      stopLoop();
      draw();
      if (paused) return;
      lastFrame = performance.now();
      raf = requestAnimationFrame(tick);
    };

    const prepare = () => {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (!cw || !ch) return;

      const scale = Math.min(2, window.devicePixelRatio || 1);
      const w = (canvas.width = Math.round(cw * scale));
      const h = (canvas.height = Math.round(ch * scale));
      const pitch = 10 * scale;
      const size = pitch * 0.6;
      const cols = Math.floor(w / pitch);
      const rowsCount = Math.floor(h / pitch);
      const offsetX = (w - (cols - 1) * pitch - size) * 0.5;
      const offsetY = (h - (rowsCount - 1) * pitch - size) * 0.5;

      const artRect = art.getBoundingClientRect();
      const misoRect = misoRef.current?.getBoundingClientRect();
      const titleRect = titleRef.current?.getBoundingClientRect();
      let heroCx = 0.5;
      let heroCy = 0.42;
      let heroRx = 0.26;
      let heroRy = 0.22;
      if (artRect.width && artRect.height && misoRect && titleRect?.width) {
        const left = Math.min(misoRect.left, titleRect.left);
        const right = Math.max(misoRect.right, titleRect.right);
        const top = misoRect.top;
        const bottom = titleRect.bottom;
        heroCx = ((left + right) * 0.5 - artRect.left) / artRect.width;
        heroCy = ((top + bottom) * 0.5 - artRect.top) / artRect.height;
        heroRx = Math.max(0.22, ((right - left) * 0.62) / artRect.width);
        heroRy = Math.max(0.18, ((bottom - top) * 0.65) / artRect.height);
      }

      const theme = getComputedStyle(art);
      const token = (name: string, fallback: string) => theme.getPropertyValue(name).trim() || fallback;
      const sprites: SpriteBank = {
        base: makeDotSprite(size, token("--ui-surface-hover", "#28282e")),
        lift: makeDotSprite(size, GRAPHITE_LIFT),
        sage: makeDotSprite(size, token("--ui-brand", "#c5e39e")),
        cost1: makeDotSprite(size, token("--ui-tft-cost-1", "#9ba3ad")),
        cost2: makeDotSprite(size, token("--ui-tft-cost-2", "#3cc47c")),
        cost3: makeDotSprite(size, token("--ui-tft-cost-3", "#3a8ff0")),
        cost4: makeDotSprite(size, token("--ui-tft-cost-4", "#ca65ed")),
        cost5: makeDotSprite(size, token("--ui-tft-cost-5", "#f5c04a")),
      };

      const base = document.createElement("canvas");
      base.width = w;
      base.height = h;
      const bctx = base.getContext("2d")!;
      const motifMap = buildFieldMotif(game, cols, rowsCount);

      const dots: DotEntry[] = [];
      for (let r = 0; r < rowsCount; r++) {
        const py = offsetY + r * pitch;
        const ny = (py + size * 0.5) / h;
        for (let c = 0; c < cols; c++) {
          const px = offsetX + c * pitch;
          const nx = (px + size * 0.5) / w;
          const u = (nx - 0.5) * 2;
          const edge = smooth(Math.min(1 - Math.abs(u), ny * 2.1, (1 - ny) * 2.1) / 0.34);
          if (edge <= 0.01) continue;

          const heroDist = Math.hypot((nx - heroCx) / heroRx, (ny - heroCy) / heroRy);
          const heroMask = 0.14 + 0.86 * smooth((heroDist - 0.68) / 0.55);
          const weight = edge * heroMask;

          bctx.globalAlpha = 0.58 * weight;
          bctx.drawImage(sprites.base, px, py);

          const h1 = hash2d(c, r);
          const h2 = hash2d(c + 1013, r + 2029);
          dots.push({
            px,
            py,
            nx,
            ny,
            weight,
            motifWeight: Math.pow(edge, 0.5) * heroMask,
            twinkle: h1 < 0.14,
            phase: h2 * Math.PI * 2,
            speed: 0.45 + (h1 / 0.14) * 0.45,
            motif: motifMap.get(r * cols + c) ?? null,
          });
        }
      }

      field = { w, h, base, sprites, dots };
      syncLoop();
    };

    const stopObserve = observeMotion(document, media, nextPaused => {
      paused = nextPaused;
      syncLoop();
    });
    const resize = new ResizeObserver(prepare);
    resize.observe(art);
    prepare();

    return () => {
      stopLoop();
      stopObserve();
      resize.disconnect();
    };
  }, [game]);

  return (
    <section className={`ui-dash-empty${className ? ` ${className}` : ""}`} aria-label={title}>
      <div className="ui-dash-empty-art" ref={artRef}>
        <canvas ref={canvasRef} aria-hidden="true" />
      </div>
      <MisoSprite
        containerRef={misoRef}
        state={reduced ? "sit" : step.state}
        iterations={step.iterations}
        stepKey={stepKey}
        onCycleEnd={() => {
          setStep(curr => advanceHeroMiso(curr, gameFound));
          setStepKey(k => k + 1);
        }}
      />
      <h2 ref={titleRef}>{title}</h2>
      {action != null && <div className="ui-dash-empty-action">{action}</div>}
      {children}
    </section>
  );
}
