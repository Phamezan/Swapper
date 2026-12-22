import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { placeTone, type Rank, type SavedGame } from "./dashboardModel";
import { Place } from "./TftPlace";
import {
  FINISH_FADE_MS, FINISH_FLY_MS, FINISH_INTRO_MS, FINISH_LP_MS, FINISH_OWN_DELAY_MS, FINISH_OWN_DRAIN_MS,
  FINISH_REDUCED_HOLD_MS, FINISH_RESULT_MIN_MS, FINISH_SKIP_HOLD_MS, FINISH_STEP_MS, FINISH_TARGET_MS,
  finishLadder, finishLp, finishPlaceTitle, type FinishPhase,
} from "./tftFinish";
import "./tft-match-finish.css";

type StyleVars = CSSProperties & Record<`--${string}`, string | number>;
type Box = { top: number; left: number; width: number; height: number };
type Flight = { left: number; top: number; width: number; height: number; dx: number; dy: number; scale: number };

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

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);
  return reduced;
}

function queueName(queue: string) {
  return queue === "double" ? "Double Up" : queue === "ranked" ? "Ranked" : "TFT";
}

export function TftMatchFinish({ game, rank, onDone }: { game: SavedGame; rank?: Rank | null; onDone: () => void }) {
  const ladder = useMemo(() => finishLadder(game), [game]);
  const lp = useMemo(() => finishLp(game, rank), [game, rank]);
  const reduced = useReducedMotion();
  const [box, setBox] = useState<Box | null>(() => measureMain());
  const [phase, setPhase] = useState<FinishPhase>(() => reduced ? "result" : "drain");
  const [shownLp, setShownLp] = useState<number | null>(() => (reduced ? lp?.to ?? null : lp?.from ?? null));
  const endFill = lp?.fill ?? null;
  const startFill = lp?.from != null ? Math.min(1, Math.max(0, lp.from / 100)) : 0;
  const [progress, setProgress] = useState(() => (reduced ? endFill ?? startFill : startFill));
  const [flight, setFlight] = useState<Flight | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const bigRef = useRef<HTMLDivElement>(null);
  const hiddenTargetRef = useRef<HTMLElement | null>(null);
  const flyTimerRef = useRef<number | null>(null);
  const skippedRef = useRef(false);
  const doneRef = useRef(false);
  const others = ladder.fall.filter(bar => !bar.me).length;
  const drainMs = FINISH_INTRO_MS + others * FINISH_STEP_MS + FINISH_OWN_DELAY_MS + FINISH_OWN_DRAIN_MS;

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

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      if (flyTimerRef.current != null) {
        window.clearTimeout(flyTimerRef.current);
        flyTimerRef.current = null;
      }
      if (hiddenTargetRef.current) {
        hiddenTargetRef.current.style.visibility = "";
        hiddenTargetRef.current = null;
      }
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const finishNow = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    const big = bigRef.current;
    const target = document.querySelector<HTMLElement>(`.tft-match-entry[data-game-id="${game.id}"] .tft-place`);
    let canFly = false;
    if (!reduced && big && target) {
      const from = big.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      if (from.width > 0 && from.height > 0 && to.width > 0) {
        target.style.visibility = "hidden";
        hiddenTargetRef.current = target;
        setFlight({
          left: from.left,
          top: from.top,
          width: from.width,
          height: from.height,
          dx: to.left + to.width / 2 - (from.left + from.width / 2),
          dy: to.top + to.height / 2 - (from.top + from.height / 2),
          scale: to.width / from.width,
        });
        canFly = true;
      }
    }
    setPhase("done");
    flyTimerRef.current = window.setTimeout(() => {
      flyTimerRef.current = null;
      onDone();
    }, canFly ? FINISH_FLY_MS : FINISH_FADE_MS);
  }, [game.id, onDone, reduced]);

  const skip = useCallback(() => {
    if (doneRef.current) return;
    if (phase === "result" || reduced) {
      finishNow();
      return;
    }
    skippedRef.current = true;
    if (lp) {
      setShownLp(lp.to);
      setProgress(endFill ?? startFill);
    }
    setPhase("result");
  }, [endFill, finishNow, lp, phase, reduced, startFill]);

  useEffect(() => {
    if (!reduced || phase !== "drain") return;
    skippedRef.current = true;
    if (lp) {
      setShownLp(lp.to);
      setProgress(endFill ?? startFill);
    }
    setPhase("result");
  }, [endFill, lp, phase, reduced, startFill]);

  useEffect(() => {
    if (doneRef.current) return;
    if (phase === "drain") {
      const timer = window.setTimeout(() => setPhase("result"), drainMs);
      return () => window.clearTimeout(timer);
    }
    if (phase === "result") {
      const hold = skippedRef.current ? FINISH_SKIP_HOLD_MS : reduced ? FINISH_REDUCED_HOLD_MS : Math.max(FINISH_RESULT_MIN_MS, FINISH_TARGET_MS - drainMs);
      const timer = window.setTimeout(finishNow, hold);
      return () => window.clearTimeout(timer);
    }
    return;
  }, [drainMs, finishNow, phase, reduced]);

  useEffect(() => {
    if (phase !== "result" || !lp || lp.from == null || lp.to == null) return;
    if (reduced || skippedRef.current) {
      setShownLp(lp.to);
      setProgress(endFill ?? 0);
      return;
    }
    const from = lp.from;
    const to = lp.to;
    const fromProgress = startFill;
    const toProgress = endFill ?? startFill;
    setShownLp(from);
    setProgress(fromProgress);
    let raf = 0;
    const started = performance.now();
    const tick = (time: number) => {
      const q = Math.min(1, (time - started) / FINISH_LP_MS);
      const eased = 1 - (1 - q) ** 3;
      setShownLp(Math.round(from + (to - from) * eased));
      setProgress(fromProgress + (toProgress - fromProgress) * eased);
      if (q < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [endFill, lp, phase, reduced, startFill]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      skip();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [skip]);

  const content = <>
    <div ref={overlayRef} className="tft-finish" data-phase={phase} data-reduced={reduced || undefined}
      style={box ? { top: box.top, left: box.left, width: box.width, height: box.height } : undefined}
      role="dialog" aria-modal="true" aria-label={`Match finish, ${finishPlaceTitle(game.placement)}`} tabIndex={-1}
      onClick={skip}>
      <div className="tft-finish-stage">
        <span className="tft-finish-kicker">{queueName(game.queue)} match finished</span>
        <div className="tft-finish-body">
          {!reduced && <div className="tft-finish-ladder" style={{ "--cols": ladder.bars.length } as StyleVars} aria-hidden="true">
            {ladder.bars.map(bar => {
              const fallIndex = ladder.fall.findIndex(item => item.place === bar.place);
              const falling = fallIndex >= 0;
              const delay = !falling ? 0 : bar.me ? FINISH_INTRO_MS + others * FINISH_STEP_MS + FINISH_OWN_DELAY_MS : FINISH_INTRO_MS + fallIndex * FINISH_STEP_MS;
              return <div key={bar.place} className="tft-finish-bar" data-tone={placeTone(bar.place)}
                data-falling={falling || undefined} data-own={bar.me || undefined}
                style={{
                  "--delay": `${delay}ms`,
                  "--drain-dur": `${bar.me ? FINISH_OWN_DRAIN_MS : 190}ms`,
                  "--hex-delay": `${delay + 100}ms`,
                  "--dim-delay": `${delay + 150}ms`,
                } as StyleVars}>
                <div className="tft-finish-column">
                  <span className="tft-finish-fill" />
                  {falling && !bar.me && <span className="tft-finish-hex"><Place place={bar.place} /></span>}
                </div>
                <span className="tft-finish-name">{bar.label}</span>
              </div>;
            })}
          </div>}
          {(phase === "result" || phase === "done") && <div className="tft-finish-result">
            <div ref={bigRef} className="tft-finish-big"><Place place={game.placement} /></div>
            <div className="tft-finish-copy">
              <h2>{finishPlaceTitle(game.placement)}</h2>
              {lp && <div className="tft-finish-lp">
                {lp.to != null && <strong className="tft-finish-total"><span>{shownLp ?? lp.to}</span><small>LP</small></strong>}
                {lp.to != null && endFill != null && <div className="tft-finish-progress" aria-hidden="true">
                  <i style={{ transform: `scaleX(${progress})` }} />
                </div>}
                <div className="tft-finish-lp-line">
                  <b className={lp.delta >= 0 ? "up" : "down"}>{lp.change}</b>
                  {(lp.rank || lp.next) && <span>{lp.rank}{lp.next ? `${lp.rank ? ", " : ""}${lp.next}` : ""}</span>}
                </div>
              </div>}
            </div>
          </div>}
        </div>
        <p className="tft-finish-hint">{phase === "result" ? "Click or press Esc to continue" : "Click or press Esc to skip"}</p>
      </div>
    </div>
    {flight && <div className="tft-finish-flight" data-tone={placeTone(game.placement)}
      style={{ left: flight.left, top: flight.top, width: flight.width, height: flight.height, "--dx": `${flight.dx}px`, "--dy": `${flight.dy}px`, "--scale": flight.scale, "--fly-font": `${flight.width * 0.56}px` } as StyleVars}>
      <Place place={game.placement} />
    </div>}
  </>;

  return createPortal(content, document.body);
}
