import { useEffect, useState, type RefObject } from "react";

/** Shared by the patch notes rail and the comps tier rail: both scroll the app's `.dashboard-main`. */
export type SpySection = { id: string; children?: { id: string }[] };

/** The section (and child) whose top last crossed `line`, a fraction of the scroller height.
 *  `aimed` is the section last clicked: the bottom of the page can't scroll it to the top, so it stays lit there. */
export function useScrollSpy(rail: RefObject<HTMLElement | null>, sections: SpySection[], line: number, aimed?: RefObject<string | null>) {
  const [active, setActive] = useState({ section: 0, id: sections[0]?.id });
  useEffect(() => {
    const nav = rail.current;
    const page = nav?.parentElement;
    const scroller = nav?.closest<HTMLElement>(".dashboard-main");
    if (!page || !scroller || !sections.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const readingLine = scroller.getBoundingClientRect().top + scroller.clientTop + scroller.clientHeight * line;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      const passed = (stop: { id: string }) => atEnd || (document.getElementById(stop.id)?.getBoundingClientRect().top ?? Infinity) <= readingLine;
      let section = 0;
      if (scroller.scrollTop > 1) sections.forEach((stop, index) => { if (passed(stop)) section = index; });
      const clicked = atEnd ? sections.findIndex(stop => stop.id === aimed?.current) : -1;
      if (clicked >= 0) section = clicked;
      const kids = scroller.scrollTop > 1 ? sections[section].children?.filter(passed) ?? [] : [];
      // Cards sharing a grid row tie: keep the clicked one, else the first.
      const top = (stop: { id: string }) => document.getElementById(stop.id)?.getBoundingClientRect().top;
      const row = kids.filter(stop => top(stop) === top(kids[kids.length - 1]));
      const child = row.find(stop => stop.id === aimed?.current) ?? row[0];
      const id = (child ?? sections[section]).id;
      setActive(old => old.id === id && old.section === section ? old : { section, id });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const forget = () => { if (aimed) aimed.current = null; schedule(); };
    const resize = new ResizeObserver(schedule);
    resize.observe(page);
    resize.observe(scroller);
    scroller.addEventListener("scroll", schedule, { passive: true });
    scroller.addEventListener("wheel", forget, { passive: true });
    schedule();
    return () => { resize.disconnect(); scroller.removeEventListener("scroll", schedule); scroller.removeEventListener("wheel", forget); cancelAnimationFrame(frame); };
  }, [rail, sections, line, aimed]);
  return active;
}

/** Moves `.pn-rail-marker` beside the `aria-current` stop and keeps that stop in view. */
export function useRailMarker(rail: RefObject<HTMLElement | null>, active: unknown) {
  useEffect(() => {
    const nav = rail.current;
    const button = nav?.querySelector<HTMLElement>("[aria-current]");
    const marker = nav?.querySelector<HTMLElement>(".pn-rail-marker");
    const track = nav?.querySelector<HTMLElement>(".pn-rail-track");
    if (!button || !marker || !track) return;
    const y = button.getBoundingClientRect().top - track.getBoundingClientRect().top + button.offsetHeight / 2;
    marker.style.transform = `translateY(${y - 5}px)`;
    const viewport = track.closest<HTMLElement>(".pn-rail-viewport");
    if (viewport && (y < viewport.scrollTop + 24 || y > viewport.scrollTop + viewport.clientHeight - 24)) viewport.scrollTop = y - viewport.clientHeight / 2;
  }, [rail, active]);
}

/** Scrolls `target` to `offset` (fraction of the scroller height) below the top. */
export function scrollToStop(target: HTMLElement, offset: number) {
  const scroller = target.closest<HTMLElement>(".dashboard-main");
  if (!scroller) return;
  const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - scroller.clientHeight * offset;
  scroller.scrollTo({ top: Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, top)), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  // A page too short to move sends no scroll event, and the clicked stop would never light.
  scroller.dispatchEvent(new Event("scroll"));
}
