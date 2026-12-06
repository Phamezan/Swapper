import { useLayoutEffect, useRef, type ReactNode } from "react";
import { observeMotion } from "./motionPause";

export function MotionSlot({ children }: { children: ReactNode }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = slot.current!;
    const syncSvg = () => root.querySelectorAll("svg").forEach(svg => {
      if (root.dataset.paused === "true") svg.pauseAnimations();
      else svg.unpauseAnimations();
    });
    const stop = observeMotion(document, matchMedia("(prefers-reduced-motion: reduce)"), paused => {
      root.dataset.paused = String(paused);
      syncSvg();
    });
    const observer = new MutationObserver(syncSvg);
    observer.observe(root, { childList: true, subtree: true });
    return () => { observer.disconnect(); stop(); };
  }, []);
  return <div ref={slot} className="ui-motion-slot" aria-hidden="true">{children}</div>;
}
