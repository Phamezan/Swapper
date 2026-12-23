import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";

/** Avoid fetching or decoding art until its card is near a scroll viewport. */
export function NearViewport({ children, className = "", eager = false }: { children: ReactNode; className?: string; eager?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(eager);
  useEffect(() => {
    if (eager || seen) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setSeen(true); observer.disconnect(); }
    }, { rootMargin: "120px" });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [eager, seen]);
  return <div ref={ref} className={className}>{(seen || eager) && children}</div>;
}

/** A long-list row whose content exists only while it is near the screen. The row itself always stays, at its last
 *  measured height, so scrolling, ids and the scrollbar keep working. `estimate` is
 *  the height before the first measurement. */
export function NearRow({ children, estimate, eager = false, ...row }: Omit<HTMLAttributes<HTMLElement>, "children"> & { children: () => ReactNode; estimate: number; eager?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const height = useRef(estimate);
  const [near, setNear] = useState(eager);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    // The margin only reaches past the edge of the element that scrolls.
    const observer = new IntersectionObserver(entries => {
      const last = entries[entries.length - 1];
      height.current = last.boundingClientRect.height;
      setNear(last.isIntersecting);
    }, { root: node.closest(".dashboard-main"), rootMargin: "600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <article {...row} ref={ref} style={near ? undefined : { height: height.current }}>{near && children()}</article>;
}

/** Calls `onNear` whenever this marker is near the viewport, so a long list can grow in steps as it is scrolled. */
export function NearEnd({ onNear }: { onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(onNear);
  callback.current = onNear;
  useEffect(() => {
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) callback.current(); }, { rootMargin: "600px" });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} aria-hidden />;
}

/** Adds `is-glow` the first time its content is fully in view, for a one-time highlight; never again while mounted,
 *  and never with reduced motion. */
export function GlowOnce({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [glow, setGlow] = useState(false);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setGlow(true); observer.disconnect(); }
    }, { threshold: 1 });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <span ref={ref} className={`${className}${glow ? " is-glow" : ""}`}>{children}</span>;
}
