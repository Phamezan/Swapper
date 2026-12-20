import { useLayoutEffect, useRef } from "react";

/** One line of text that shrinks until it fits, so a long name is never cut. */
export function FitText({ children }: { children: string }) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const outer = box.current;
    const text = outer?.firstElementChild;
    if (!outer || !(text instanceof HTMLElement)) return;
    const fit = () => {
      text.style.fontSize = "";
      const width = outer.clientWidth, needed = text.offsetWidth;
      if (width > 0 && needed > width) {
        const base = parseFloat(getComputedStyle(text).fontSize) || 12;
        text.style.fontSize = `${Math.max(12, Math.floor((width / needed) * 98 * base / 100))}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    let live = true;
    void document.fonts.ready.then(() => { if (live) fit(); });
    return () => { live = false; observer.disconnect(); };
  }, [children]);
  return <span className="r5-fit" ref={box}><span>{children}</span></span>;
}
