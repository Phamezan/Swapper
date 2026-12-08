import { useId, useLayoutEffect, useState } from "react";

const tabs = [["build", "Build"], ["guide", "Guide"]] as const;
export type MatchupTab = typeof tabs[number][0];

/** Keeps `--ink-x` and `--ink-w` on a tab row at the active button's offset and width, so an `.ink` child can slide
 *  under it. Returns a callback ref; the row must be the buttons' offset parent (position: relative). The row gets
 *  `data-ink` one frame after its first placement, so CSS can animate moves without the ink sliding in on mount. */
export function useSlidingInk<T extends HTMLElement>(active: string) {
  const [row, setRow] = useState<T | null>(null);
  useLayoutEffect(() => {
    if (!row) return;
    const place = () => {
      const on = row.querySelector<HTMLElement>('[aria-selected="true"], [aria-pressed="true"]');
      row.style.setProperty("--ink-x", `${on?.offsetLeft ?? 0}px`);
      row.style.setProperty("--ink-w", `${on?.offsetWidth ?? 0}px`);
    };
    place();
    const frame = requestAnimationFrame(() => { row.dataset.ink = "on"; });
    // Late font loads and window resizes move the buttons without a re-render.
    const observer = new ResizeObserver(place);
    observer.observe(row);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [row, active]);
  return setRow;
}

export function MatchupTabs({ value, onChange }: { value: MatchupTab; onChange: (tab: MatchupTab) => void }) {
  const id = useId();
  const ink = useSlidingInk<HTMLDivElement>(value);
  return <div ref={ink} className="mg-workspace-tabs" role="tablist" aria-label="Matchup views" onKeyDown={event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const current = tabs.findIndex(([key]) => key === value);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (current + (event.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
    event.preventDefault(); event.stopPropagation();
    onChange(tabs[next][0]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  }}>{tabs.map(([key, label]) => <button key={key} id={`${id}-${key}`} role="tab" aria-selected={value === key} aria-controls="matchup-view" tabIndex={value === key ? 0 : -1} onClick={() => onChange(key)}>{label}</button>)}
    <span className="ink" aria-hidden /></div>;
}
