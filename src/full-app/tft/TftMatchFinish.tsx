import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "radix-ui";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { placeTone, type LpPoint, type SavedGame } from "./dashboardModel";
import { Place } from "./TftPlace";
import {
  FINISH_BURST_MS, FINISH_FADE_MS, FINISH_FLY_MS, FINISH_INTRO_MS, FINISH_LAND_MS, FINISH_LP_MS,
  FINISH_OWN_DELAY_MS, FINISH_OWN_DRAIN_MS, FINISH_REDUCED_HOLD_MS, FINISH_RESULT_MIN_MS,
  FINISH_SKIP_HOLD_MS, FINISH_SLAM_MS, FINISH_STEP_MS, FINISH_TARGET_MS,
  finishLadder, finishLp, finishPlaceTitle, type FinishPhase,
} from "./tftFinish";
import "./tft-match-finish.css";

type StyleVars = CSSProperties & Record<`--${string}`, string | number>;
type Box = { top: number; left: number; width: number; height: number };
type Flight = { left: number; top: number; width: number; height: number; dx: number; dy: number; scale: number };
type BurstParticle = { dx: string; dy: string; rot: string; size: string; delay: string; shade: "full" | "light" | "soft" };

const MAIN = 'main.dashboard-main[aria-label="TFT"]';
const BURST: BurstParticle[] = Array.from({ length: 22 }, (_, index) => {
  const angle = (index / 22) * Math.PI * 2 + ((index * 37) % 11) * 0.045;
  const distance = 78 + ((index * 53) % 59);
  return {
    dx: `${Math.round(Math.cos(angle) * distance)}px`,
    dy: `${Math.round(Math.sin(angle) * distance) + 18}px`,
    rot: `${160 + ((index * 61) % 240)}deg`,
    size: `${9 + ((index * 7) % 8)}px`,
    delay: `${(index * 13) % 70}ms`,
    shade: (index % 3 === 0 ? "full" : index % 3 === 1 ? "light" : "soft") as BurstParticle["shade"],
  };
});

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

/** Current set key art, shared with Patch notes through the same TanStack cache key. */
function useFinishArt() {
  const versionQuery = useQuery({
    queryKey: ["newest_tft_patch_notes"],
    queryFn: () => invoke<string>("newest_tft_patch_notes"),
    retry: false,
  });
  const version = versionQuery.data;
  const bannerQuery = useQuery({
    queryKey: ["tft_patch_banner", version],
    queryFn: () => invoke<string | null>("tft_patch_banner", { version: version as string }),
    enabled: Boolean(version),
    retry: false,
  });
  return bannerQuery.data ?? null;
}

export function TftMatchFinish({ game, lp: lpHistory = [], games = [], onDone, onSeen }: {
  game: SavedGame; lp?: LpPoint[]; games?: SavedGame[]; onDone: () => void; onSeen?: () => void;
}) {
  const ladder = useMemo(() => finishLadder(game), [game]);
  const lp = useMemo(() => finishLp(game, lpHistory, games), [game, lpHistory, games]);
  const art = useFinishArt();
  const reduced = useReducedMotion();
  const [box, setBox] = useState<Box | null>(() => measureMain());
  const [phase, setPhase] = useState<FinishPhase>(() => reduced ? "result" : "drain");
  const [shownLp, setShownLp] = useState<number | null>(() => (reduced ? lp?.to ?? null : lp?.from ?? null));
  const endFill = lp?.fill ?? null;
  const startFill = lp?.from != null ? Math.min(1, Math.max(0, lp.from / 100)) : 0;
  const [progress, setProgress] = useState(() => (reduced ? endFill ?? startFill : startFill));
  const [landed, setLanded] = useState(false);
  const [flight, setFlight] = useState<Flight | null>(null);
  const bigRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const hiddenTargetRef = useRef<HTMLElement | null>(null);
  const flyTimerRef = useRef<number | null>(null);
  const skippedRef = useRef(false);
  const doneRef = useRef(false);
  const seenRef = useRef(false);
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

  useLayoutEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (flyTimerRef.current != null) {
        window.clearTimeout(flyTimerRef.current);
        flyTimerRef.current = null;
      }
      if (hiddenTargetRef.current) {
        hiddenTargetRef.current.style.visibility = "";
        hiddenTargetRef.current = null;
      }
    };
  }, []);

  const markSeen = useCallback(() => {
    if (seenRef.current) return;
    seenRef.current = true;
    onSeen?.();
  }, [onSeen]);

  const finishNow = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    // Seen before the exit plays, so losing focus during it cannot replay the result.
    markSeen();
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
  }, [game.id, markSeen, onDone, reduced]);

  const skip = useCallback(() => {
    if (doneRef.current) return;
    markSeen();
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
  }, [endFill, finishNow, lp, markSeen, phase, reduced, startFill]);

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
    if (reduced || phase !== "result") {
      setLanded(false);
      return;
    }
    let clear = 0;
    const timer = window.setTimeout(() => {
      setLanded(true);
      clear = window.setTimeout(() => setLanded(false), FINISH_BURST_MS);
    }, FINISH_LAND_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
    };
  }, [phase, reduced]);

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
    const toProgress = endFill ?? fromProgress;
    setShownLp(from);
    setProgress(fromProgress);
    let raf = 0;
    let started = 0;
    const tick = (time: number) => {
      if (!started) started = time;
      const q = Math.min(1, (time - started) / FINISH_LP_MS);
      const eased = 1 - (1 - q) ** 3;
      setShownLp(Math.round(from + (to - from) * eased));
      setProgress(fromProgress + (toProgress - fromProgress) * eased);
      if (q < 1) raf = requestAnimationFrame(tick);
    };
    const timer = window.setTimeout(() => {
      raf = requestAnimationFrame(tick);
    }, FINISH_SLAM_MS);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [endFill, lp, phase, reduced, startFill]);

  const content = <Dialog.Root open onOpenChange={open => { if (!open) skip(); }}>
    <Dialog.Portal>
      <Dialog.Content className="tft-finish" data-phase={phase} data-reduced={reduced || undefined} data-landed={landed || undefined}
        style={box ? { top: box.top, left: box.left, width: box.width, height: box.height } : undefined}
        onEscapeKeyDown={event => {
          event.preventDefault();
          event.stopPropagation();
          skip();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const previous = previousFocusRef.current;
          previousFocusRef.current = null;
          // A refresh can replace the Replay button that opened this.
          const target = previous?.isConnected ? previous : document.querySelector<HTMLElement>(".tft-match-replay, .tft-dash-refresh");
          target?.focus({ preventScroll: true });
        }}
        onClick={skip}>
        <Dialog.Title className="tft-finish-sr">Match finish, {finishPlaceTitle(game.placement)}</Dialog.Title>
        <div className="tft-finish-backdrop" aria-hidden>
          {art && <div className="tft-finish-art" style={{ backgroundImage: `url("${art}")` }} />}
          <span className="tft-finish-beam tft-finish-beam-a" />
          <span className="tft-finish-beam tft-finish-beam-b" />
        </div>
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
                    "--dim-delay": `${delay + 190}ms`,
                  } as StyleVars}>
                  <div className="tft-finish-track">
                    <div className="tft-finish-column"><span className="tft-finish-fill" /></div>
                    {falling && !bar.me && <span className="tft-finish-hex"><Place place={bar.place} /></span>}
                  </div>
                  <span className="tft-finish-name">{bar.label}</span>
                </div>;
              })}
            </div>}
            {(phase === "result" || phase === "done") && <div className="tft-finish-result">
              <div ref={bigRef} className="tft-finish-big" data-tone={placeTone(game.placement)}>
                <Place place={game.placement} />
                {!reduced && landed && <span className="tft-finish-burst" aria-hidden>
                  {BURST.map((particle, index) => <i key={index} data-shade={particle.shade} style={{
                    "--dx": particle.dx, "--dy": particle.dy, "--rot": particle.rot, "--s": particle.size, "--delay": particle.delay,
                  } as StyleVars} />)}
                </span>}
              </div>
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
          <div className="tft-finish-foot">
            <p className="tft-finish-hint">{phase === "result" ? "Click or press Esc to continue" : "Click or press Esc to skip"}</p>
            <Button type="button" variant="outline" size="sm" className="tft-finish-skip"
              onClick={event => { event.stopPropagation(); skip(); }}>{phase === "result" ? "Continue" : "Skip"}</Button>
          </div>
        </div>
      </Dialog.Content>
      {flight && <div className="tft-finish-flight" data-tone={placeTone(game.placement)}
        style={{ left: flight.left, top: flight.top, width: flight.width, height: flight.height, "--dx": `${flight.dx}px`, "--dy": `${flight.dy}px`, "--scale": flight.scale, "--fly-font": `${flight.width * 0.56}px` } as StyleVars}>
        <Place place={game.placement} />
      </div>}
    </Dialog.Portal>
  </Dialog.Root>;

  return createPortal(content, document.body);
}
