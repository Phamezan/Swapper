import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "radix-ui";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { durationLabel, placeTone, traitTone, type LpPoint, type Rank, type SavedGame } from "./dashboardModel";
import type { Assets } from "./model";
import { TraitChip } from "./TftBoard";
import { BoardUnits, Portrait } from "./TftDashUnits";
import { Place } from "./TftPlace";
import { TftRecapView } from "./TftMatchRecap";
import {
  FINISH_BURST_MS, FINISH_DRAIN_MS, FINISH_FADE_MS, FINISH_FLY_MS, FINISH_INTRO_MS, FINISH_LAND_MS,
  FINISH_LP_MS, FINISH_OWN_DELAY_MS, FINISH_OWN_DRAIN_MS, FINISH_ROW_IN_MS, FINISH_ROW_STAGGER_MS,
  FINISH_SLAM_MS, FINISH_STEP_MS,
  finishAvgPlace, finishLobby, finishLp, finishOwnBoard, finishPlaceTitle, type FinishPhase,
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

export function useReducedMotion() {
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
export function useFinishArt() {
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

export function TftMatchFinish({ game, lp: lpHistory = [], games = [], ranked = null, assets, onDone, onSeen }: {
  game: SavedGame; lp?: LpPoint[]; games?: SavedGame[]; ranked?: Rank | null; assets?: Assets; onDone: () => void; onSeen?: () => void;
}) {
  const lobby = useMemo(() => finishLobby(game), [game]);
  const ownBoard = useMemo(() => finishOwnBoard(game), [game]);
  const avgPlace = useMemo(() => finishAvgPlace(games, game.queue), [games, game.queue]);
  const lp = useMemo(() => finishLp(game, lpHistory, games), [game, lpHistory, games]);
  const duration = useMemo(() => durationLabel(game.duration), [game.duration]);
  const art = useFinishArt();
  const reduced = useReducedMotion();
  const [box, setBox] = useState<Box | null>(() => measureMain());
  const [phase, setPhase] = useState<FinishPhase>(() => reduced || lobby.drainMs === 0 ? "result" : "drain");
  const [settled, setSettled] = useState(() => reduced);
  const [shownLp, setShownLp] = useState<number | null>(() => (reduced ? lp?.to ?? null : lp?.from ?? null));
  const endFill = lp?.fill ?? null;
  const startFill = lp?.from != null ? Math.min(1, Math.max(0, lp.from / 100)) : 0;
  const [progress, setProgress] = useState(() => (reduced ? endFill ?? startFill : startFill));
  const [landed, setLanded] = useState(false);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [recapOpen, setRecapOpen] = useState(false);
  const bigRef = useRef<HTMLDivElement>(null);
  const recapBtnRef = useRef<HTMLButtonElement>(null);
  const recapEscRef = useRef<(() => void) | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const hiddenTargetRef = useRef<HTMLElement | null>(null);
  const flyTimerRef = useRef<number | null>(null);
  const settledRef = useRef(reduced);
  const doneRef = useRef(false);
  const seenRef = useRef(false);
  const otherSteps = useMemo(() => lobby.rows.reduce(
    (max, row) => row.fallStep != null && !row.ownStep ? Math.max(max, row.fallStep + 1) : max,
    0,
  ), [lobby.rows]);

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

  const jumpToSettled = useCallback(() => {
    settledRef.current = true;
    setSettled(true);
    if (lp) {
      setShownLp(lp.to);
      setProgress(endFill ?? startFill);
    }
    setPhase("result");
  }, [endFill, lp, startFill]);

  const skip = useCallback(() => {
    if (doneRef.current) return;
    markSeen();
    if (phase === "result" || reduced) {
      finishNow();
      return;
    }
    jumpToSettled();
  }, [finishNow, jumpToSettled, markSeen, phase, reduced]);

  useEffect(() => {
    if (!reduced || phase !== "drain") return;
    markSeen();
    jumpToSettled();
  }, [jumpToSettled, markSeen, phase, reduced]);

  useEffect(() => {
    if (doneRef.current || phase !== "drain") return;
    const timer = window.setTimeout(() => setPhase("result"), lobby.drainMs);
    return () => window.clearTimeout(timer);
  }, [lobby.drainMs, phase]);

  useEffect(() => {
    if (phase === "result") markSeen();
  }, [markSeen, phase]);

  useEffect(() => {
    if (reduced || settled || phase !== "result") {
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
  }, [phase, reduced, settled]);

  const lpFrom = lp?.from ?? null;
  const lpTo = lp?.to ?? null;
  useEffect(() => {
    if (phase !== "result" || lpFrom == null || lpTo == null) return;
    if (reduced || settledRef.current) {
      setShownLp(lpTo);
      setProgress(endFill ?? 0);
      return;
    }
    const from = lpFrom;
    const to = lpTo;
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
  }, [endFill, lpFrom, lpTo, phase, reduced, startFill]);

  const openRecap = useCallback(() => {
    markSeen();
    settledRef.current = true;
    setSettled(true);
    setRecapOpen(true);
  }, [markSeen]);

  const closeRecap = useCallback(() => {
    setRecapOpen(false);
    requestAnimationFrame(() => recapBtnRef.current?.focus({ preventScroll: true }));
  }, []);

  const showResult = phase === "result" || phase === "done";
  const hasFacts = ownBoard.level != null || duration != null || avgPlace != null;
  const hasLobby = lobby.rows.length > 0;

  const content = <Dialog.Root open onOpenChange={open => { if (!open) { if (recapOpen) closeRecap(); else skip(); } }}>
    <Dialog.Portal>
      <Dialog.Content className="tft-finish" data-phase={phase} data-reduced={reduced || undefined}
        data-settled={settled || undefined} data-landed={landed || undefined}
        data-double={lobby.double || undefined} data-no-lobby={!hasLobby || undefined}
        data-recap={recapOpen || undefined}
        style={box ? { top: box.top, left: box.left, width: box.width, height: box.height } : undefined}
        onEscapeKeyDown={event => {
          event.preventDefault();
          event.stopPropagation();
          if (recapOpen) {
            if (recapEscRef.current) recapEscRef.current();
            else closeRecap();
            return;
          }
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
        onClick={recapOpen ? undefined : skip}>
        <Dialog.Title className="tft-finish-sr">{recapOpen ? `Match recap, ${finishPlaceTitle(game.placement)}` : `Match finish, ${finishPlaceTitle(game.placement)}`}</Dialog.Title>
        <div className="tft-finish-backdrop" aria-hidden>
          {art && <div className="tft-finish-art" style={{ backgroundImage: `url("${art}")` }} />}
          <div className={recapOpen ? "tft-finish-shade tft-recap-shade" : "tft-finish-shade"} />
          {!recapOpen && <span className="tft-finish-beam tft-finish-beam-a" />}
          {!recapOpen && <span className="tft-finish-beam tft-finish-beam-b" />}
        </div>
        {recapOpen ? (
          <TftRecapView
            game={game}
            lp={lpHistory}
            games={games}
            ranked={ranked}
            assets={assets}
            origin="finish"
            reduced={reduced}
            onClose={closeRecap}
            escRef={recapEscRef}
          />
        ) : (
        <div className="tft-finish-stage">
          <header className="tft-finish-kicker">
            <span>{queueName(game.queue)} match finished</span>
            {duration && <small>{duration}</small>}
          </header>
          <div className="tft-finish-body">
            {hasLobby && <ol className="tft-finish-lobby" aria-label="Final standings">
              {lobby.rows.map((row, index) => {
                const falling = row.fallStep != null;
                const delay = !falling
                  ? 0
                  : row.ownStep
                    ? FINISH_INTRO_MS + otherSteps * FINISH_STEP_MS + FINISH_OWN_DELAY_MS
                    : FINISH_INTRO_MS + row.fallStep! * FINISH_STEP_MS;
                // The last stamp must end with the fall: the result phase removes these animations.
                const last = row.fallStep === lobby.steps - 1;
                const drainDur = row.ownStep ? FINISH_OWN_DRAIN_MS : FINISH_DRAIN_MS;
                return <li key={row.key} className="tft-finish-row" data-tone={placeTone(row.place)}
                  data-fall={falling || undefined} data-team={row.team || undefined}
                  data-me={row.me || undefined} data-team-start={row.teamStart || undefined}
                  style={{
                    "--units": Math.max(10, row.units.length),
                    "--in-delay": `${index * FINISH_ROW_STAGGER_MS}ms`,
                    "--in-dur": `${FINISH_ROW_IN_MS}ms`,
                    "--delay": `${delay}ms`,
                    "--drain-dur": `${drainDur}ms`,
                    "--hex-delay": `${Math.max(0, delay + drainDur - (last ? 200 : 40))}ms`,
                    "--dim-delay": `${delay + drainDur}ms`,
                  } as StyleVars}>
                  <div className="tft-finish-row-inner">
                    <span className="tft-finish-row-place"><Place place={row.place} /></span>
                    <div className="tft-finish-row-main">
                      <div className="tft-finish-row-head">
                        <div className="tft-finish-row-who">
                          <b className="tft-finish-name">{row.label}</b>
                          {row.level != null && <small className="tft-finish-level">Level {row.level}</small>}
                        </div>
                        <span className="tft-finish-hp" aria-hidden><i /></span>
                      </div>
                      {row.units.length > 0 && <BoardUnits units={row.units} assets={assets} className="tft-finish-row-units" />}
                    </div>
                  </div>
                </li>;
              })}
            </ol>}
            {showResult && <section className="tft-finish-me" aria-label={finishPlaceTitle(game.placement)}>
              <div className="tft-finish-head">
                <div ref={bigRef} className="tft-finish-big" data-tone={placeTone(game.placement)}>
                  <Place place={game.placement} />
                  {!reduced && !settled && landed && <span className="tft-finish-burst" aria-hidden>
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
              </div>
              {ownBoard.units.length > 0 && <div className="tft-finish-my-board">
                {ownBoard.units.map((unit, index) => <span key={`${unit.api_name}-${index}`} className="tft-finish-unit"
                  data-hero={(index < 3 && ownBoard.units.length <= 10) || undefined} style={{ "--u": index } as StyleVars}>
                  <Portrait unit={unit} assets={assets} />
                </span>)}
              </div>}
              {ownBoard.traits.length > 0 && <div className="tft-finish-traits">
                {ownBoard.traits.map(trait => <TraitChip key={trait.api_name} compact={false} focusable={false}
                  row={{ id: trait.api_name, count: trait.count ?? undefined, tone: traitTone(trait.style), active: true }}
                  asset={assets?.traits[trait.api_name]} />)}
              </div>}
              {hasFacts && <div className="tft-finish-facts">
                {ownBoard.level != null && <span><b>Level {ownBoard.level}</b><small>Final level</small></span>}
                {duration && <span><b>{duration}</b><small>Game length</small></span>}
                {avgPlace != null && <span><b>{avgPlace.avg.toFixed(2)}</b><small>Avg place, last {avgPlace.games}</small></span>}
              </div>}
            </section>}
          </div>
          <div className="tft-finish-foot">
            <p className="tft-finish-hint">{phase === "result" ? "Click or press Esc to continue" : "Click or press Esc to skip"}</p>
            <div className="tft-finish-actions">
              {phase === "result" && (
                <Button ref={recapBtnRef} type="button" variant="outline" size="sm" className="tft-finish-recap-btn"
                  onClick={event => { event.stopPropagation(); openRecap(); }}>Open match recap</Button>
              )}
              <Button type="button" variant="outline" size="sm" className="tft-finish-skip"
                onClick={event => { event.stopPropagation(); skip(); }}>{phase === "result" ? "Continue" : "Skip"}</Button>
            </div>
          </div>
        </div>
        )}
      </Dialog.Content>
      {flight && <div className="tft-finish-flight" data-tone={placeTone(game.placement)}
        style={{ left: flight.left, top: flight.top, width: flight.width, height: flight.height, "--dx": `${flight.dx}px`, "--dy": `${flight.dy}px`, "--scale": flight.scale, "--fly-font": `${flight.width * 0.56}px` } as StyleVars}>
        <Place place={game.placement} />
      </div>}
    </Dialog.Portal>
  </Dialog.Root>;

  return createPortal(content, document.body);
}
