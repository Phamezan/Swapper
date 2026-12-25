import { useLayoutEffect, useState } from "react";

type Box = { top: number; left: number; width: number; height: number };

const MAIN = 'main.dashboard-main[aria-label="TFT"]';

function measureMain(): Box | null {
  const main = document.querySelector<HTMLElement>(MAIN);
  if (!main) return null;
  const rect = main.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

function sameBox(a: Box | null, b: Box | null) {
  return Boolean(a && b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);
}

export function useMainBox() {
  const [box, setBox] = useState<Box | null>(() => measureMain());
  useLayoutEffect(() => {
    const sync = () => setBox(previous => {
      const next = measureMain();
      return next && !sameBox(previous, next) ? next : previous;
    });
    sync();
    window.addEventListener("resize", sync);
    const main = document.querySelector<HTMLElement>(MAIN);
    const observer = main && typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (main) observer?.observe(main);
    return () => {
      window.removeEventListener("resize", sync);
      observer?.disconnect();
    };
  }, []);
  return box;
}
