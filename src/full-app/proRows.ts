import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export const MIN_PRO_ROWS = 3;

/** How many rows a page holds in `space` px. One page needs no pager, so its rows may use the pager's height. */
export function rowsThatFit({ space, row, gap, pager, total, hasMore }: { space: number; row: number; gap: number; pager: number; total: number; hasMore: boolean }): number {
  const fit = (height: number) => Math.max(MIN_PRO_ROWS, Math.floor((height + gap + 0.01) / (row + gap)));
  return !hasMore && total <= fit(space) ? fit(space) : fit(space - pager);
}

/** The page's first row: a whole number of pages in, so a resize neither skips nor repeats games. */
export const pageStart = (offset: number, rows: number, total: number) => Math.floor(Math.min(offset, Math.max(0, total - 1)) / rows) * rows;

/** Fractions count: the app zooms with the window, and rounded rows add up to a pixel too much. */
const heightOf = (node: Element) => node.getBoundingClientRect().height;
const outerHeight = (node: HTMLElement) => {
  const { marginTop, marginBottom } = getComputedStyle(node);
  return heightOf(node) + parseFloat(marginTop) + parseFloat(marginBottom);
};

/** Rows that fit the list beside the build. The build alone decides the height: the list is out of its grid row's
 *  flow, so changing the rows never changes the space. Stacked above the build the list takes its own height. */
export function useProRows(list: RefObject<HTMLElement | null>, active: boolean, total: number, hasMore: boolean): number {
  const [rows, setRows] = useState(MIN_PRO_ROWS);
  const pager = useRef(0);
  const measure = () => {
    const card = list.current;
    const entries = card?.querySelector<HTMLElement>(".cs-pro-entries");
    const first = entries?.firstElementChild;
    const build = card?.parentElement?.querySelector<HTMLElement>(".cs-build-grid");
    if (!card || !entries || !build || !(first instanceof HTMLElement)) return;
    const nav = card.querySelector<HTMLElement>(".cs-pro-pages");
    if (nav) pager.current = outerHeight(nav);
    const { position, paddingTop, paddingBottom } = getComputedStyle(card);
    const others = [...card.children].filter(node => node instanceof HTMLElement).filter(node => node !== entries && node !== nav);
    const used = others.reduce((sum, node) => sum + outerHeight(node), parseFloat(paddingTop) + parseFloat(paddingBottom) + card.offsetHeight - card.clientHeight);
    const space = position === "absolute" ? heightOf(build) - used : 0;
    setRows(rowsThatFit({ space, row: heightOf(first), gap: parseFloat(getComputedStyle(entries).rowGap) || 0, pager: pager.current, total, hasMore }));
  };
  const latest = useRef(measure);
  latest.current = measure;
  useLayoutEffect(() => { if (active) measure(); });
  useLayoutEffect(() => {
    const browser = list.current?.parentElement;
    if (!active || !browser) return;
    // The list's children change height only with a render, which measures by itself.
    const observer = new ResizeObserver(() => latest.current());
    for (const node of [browser, browser.querySelector(".cs-build-grid")]) if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [active]);
  return rows;
}
