import { useEffect, useRef, type ReactElement } from "react";
import { createShader, type PresetConfig } from "shaders/js";

/** The Dashboard header light: a charcoal base, a neutral white glow and rays from the top-left, a dark
 *  falloff toward the bottom-right and fine grain. No hue, so green stays on the accents above it.
 *  dash-hero-light.webp is one frame of this preset at 2400x705 (1600x470 at 1.5x), WebP quality 80. */
export const HERO_LIGHT: PresetConfig = {
  components: [
    { type: "LinearGradient", props: { colorA: "#18181b", colorB: "#0c0c0e", start: { x: 0.2, y: 0 }, end: { x: 0.55, y: 1 }, colorSpace: "oklab" } },
    { type: "RadialGradient", props: { colorA: "#f4f4f6", colorB: "#00000000", center: { x: 0.06, y: -0.3 }, radius: 1.0, aspect: 0.5, colorSpace: "oklab", opacity: 0.08 } },
    { type: "Godrays", props: { center: { x: 0.04, y: -0.22 }, rayColor: "#f6f6f8", backgroundColor: "#00000000", density: 0.12, intensity: 0.55, spotty: 0.05, speed: 0.08, opacity: 0.11, blendMode: "screen" } },
    { type: "Vignette", props: { color: "#070708", center: { x: 0.3, y: 0.15 }, radius: 0.9, falloff: 0.7, intensity: 0.55 } },
    { type: "FilmGrain", props: { strength: 0.045 } },
  ],
};

/** Renders HERO_LIGHT once with WebGPU, then pauses: the frame stays on the canvas and no loop runs after.
 *  Reports `unavailable` for anything short of a drawn frame, so the caller keeps the still image. */
export default function DashShader({ onReady, onUnavailable }: { onReady: () => void; onUnavailable: (why: string) => void }): ReactElement | null {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true, drawn = false;
    let instance: Awaited<ReturnType<typeof createShader>> | null = null;
    createShader(canvas.current!, HERO_LIGHT, {
      disableTelemetry: true,
      // Pause on the next frame: the first one is on screen by then. `instance` may still be pending.
      onReady: () => requestAnimationFrame(() => { drawn = true; instance?.pause(); if (live) onReady(); }),
      onError: why => { if (live) onUnavailable(why); },
    }).then(made => { instance = made; if (!live) made.destroy(); else if (drawn) made.pause(); })
      .catch(() => { if (live) onUnavailable("init-failed"); });
    return () => { live = false; instance?.destroy(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Inline 100% sizes: createShader pins the canvas to its first measured size in px otherwise.
  return <canvas ref={canvas} className="dash-backdrop-gpu" style={{ width: "100%", height: "100%" }} />;
}
