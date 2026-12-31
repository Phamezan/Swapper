import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { RotateCcw } from "@/components/icons/lucide";
import { Art } from "./TftBoard";
import { assetName, unitSplashUrls, type Assets } from "./model";
import { useRetryableSource } from "../../lib/retryReact";
import { GOLD_ICON } from "./toolIcons";
import rollIcon from "./cheatIcons/roll.png";
import unknownIcon from "../../assets/champion-unknown.png";
import { benchSlots, rollOnce, startSim, type RollSimConfig, type SimState, type SimUnit } from "./rollSim";

type RollSimulatorProps = {
  targetId: string;
  targetName: string;
  targetCost: number;
  copies: number;
  pool: number;
  odds: readonly (number | null)[];
  owned: number;
  taken: number;
  gold: number;
  assets: Assets | null;
};

/** Card effects in ms. Rolling down is quicker so every hit lands before the next shop. */
const PACE = {
  normal: { step: 42, flip: 260, flyDelay: 240, fly: 360 },
  fast: { step: 20, flip: 160, flyDelay: 120, fly: 200 },
};
const AUTO_ROLL_MS = 430;

const BLOCKING_SELECTOR = [
  "input", "textarea", "select", "[contenteditable=\"true\"]", "[contenteditable=\"\"]",
  "[role=\"textbox\"]", "[role=\"combobox\"]", "[data-control=\"picker\"]", "[data-control=\"menu\"]",
  "[role=\"dialog\"]", "[role=\"alertdialog\"]", "dialog",
].join(", ");

function blocksRollKey(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(BLOCKING_SELECTOR));
}

function iconStyle(index: number) {
  return { "--i": index } as CSSProperties;
}

/** Practice shop rolls for Shop odds. Mount a new instance when a field above changes. */
/** Wide splash like the real shop; the square portrait is only the fallback. */
function CardArt({ id, name, assets }: { id: string; name: string; assets?: Assets | null }) {
  const splash = useRetryableSource(unitSplashUrls(id, name));
  if (!splash.src) return <Art id={id} asset={assets?.champions[id]} />;
  return <img key={splash.key} className="tool-sim-card-art" src={splash.src} alt="" onError={splash.onError} onLoad={splash.onLoad} />;
}

export function TftRollSimulator({
  targetId, targetName, targetCost, copies, pool, odds, owned, taken, gold, assets,
}: RollSimulatorProps) {
  const unitsByCost = useMemo(() => {
    const lists: Partial<Record<number, SimUnit[]>> = {};
    for (const [id, cost] of Object.entries(assets?.champion_costs ?? {})) {
      if (!Number.isInteger(cost) || cost < 1 || cost > 5) continue;
      if (id !== targetId && assets?.champion_cards?.[id]?.unlock) continue;
      (lists[cost] ??= []).push({ id, name: assetName(id, assets?.champions[id]), cost });
    }
    for (const list of Object.values(lists)) list?.sort((a, b) => a.name.localeCompare(b.name));
    return lists;
  }, [assets, targetId]);

  const config = useMemo<RollSimConfig>(() => ({
    target: { id: targetId, name: targetName, cost: targetCost },
    copies, pool, odds, owned, taken, gold, unitsByCost,
  }), [targetId, targetName, targetCost, copies, pool, odds, owned, taken, gold, unitsByCost]);
  const configRef = useRef(config);
  configRef.current = config;

  const splash = useRetryableSource(unitSplashUrls(targetId, targetName));
  const [state, setState] = useState(() => startSim(gold));
  const stateRef = useRef(state);
  stateRef.current = state;
  const [running, setRunning] = useState(false);
  const [fast, setFast] = useState(false);
  const [landedTurn, setLandedTurn] = useState(0);
  const autoRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const benchRef = useRef<HTMLDivElement>(null);

  const stopAuto = useCallback(() => {
    autoRef.current = false;
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setRunning(false);
  }, []);

  const commit = useCallback((next: SimState) => {
    if (next === stateRef.current) return next;
    stateRef.current = next;
    setState(next);
    return next;
  }, []);

  const roll = useCallback(() => {
    setFast(autoRef.current);
    return commit(rollOnce(stateRef.current, configRef.current));
  }, [commit]);

  const singleRoll = useCallback(() => {
    const next = roll();
    if (next.gold < 2) stopAuto();
  }, [roll, stopAuto]);

  const reset = useCallback(() => {
    stopAuto();
    setLandedTurn(0);
    commit(startSim(configRef.current.gold));
  }, [commit, stopAuto]);

  const toggleAuto = useCallback(() => {
    if (autoRef.current) { stopAuto(); return; }
    if (stateRef.current.gold < 2) return;
    autoRef.current = true;
    setRunning(true);
    const tick = () => {
      if (!autoRef.current) return;
      const next = roll();
      if (!autoRef.current) return;
      if (next.gold < 2) { stopAuto(); return; }
      timerRef.current = window.setTimeout(tick, AUTO_ROLL_MS);
    };
    tick();
  }, [roll, stopAuto]);

  useEffect(() => () => {
    autoRef.current = false;
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() !== "d") return;
      if (blocksRollKey(event.target) || document.querySelector("[data-control=\"menu\"], [role=\"dialog\"], [role=\"alertdialog\"], dialog[open]")) return;
      event.preventDefault();
      singleRoll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [singleRoll]);

  useLayoutEffect(() => {
    if (!state.shop.some(slot => slot.hit)) return;
    const root = rootRef.current;
    const bench = benchRef.current;
    if (!root || !bench) return;
    const benchRect = bench.getBoundingClientRect();
    for (const slot of root.querySelectorAll<HTMLElement>(".tool-sim-slot[data-hit=\"true\"]")) {
      const fly = slot.querySelector<HTMLElement>(".tool-sim-fly");
      if (!fly) continue;
      const rect = slot.getBoundingClientRect();
      fly.style.setProperty("--fly-x", `${benchRect.left + benchRect.width / 2 - (rect.left + rect.width / 2)}px`);
      fly.style.setProperty("--fly-y", `${benchRect.top + benchRect.height / 2 - (rect.top + rect.height / 2)}px`);
    }
  }, [state.turn]);

  // Copies reach the bench when they land. A new roll shows the previous ones at once.
  const pace = fast ? PACE.fast : PACE.normal;
  const lastHit = state.shop.reduce((last, slot, index) => slot.hit ? index : last, -1);
  useEffect(() => {
    if (lastHit < 0) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setLandedTurn(state.turn), still ? 0 : lastHit * pace.step + pace.flyDelay + pace.fly);
    return () => window.clearTimeout(timer);
  }, [state.turn, lastHit, pace]);
  const inFlight = landedTurn === state.turn ? 0 : state.shop.filter(slot => slot.hit).length;
  const found = state.found - inFlight;
  const totalOwned = Math.max(0, owned) + found;
  const bench = benchSlots(totalOwned);
  const targetAsset = assets?.champions[targetId];
  const message = state.rolls
    ? `${state.rolls} ${state.rolls === 1 ? "roll" : "rolls"}, ${found} ${targetName}`
    : "Practice rolls with the real odds.";

  return <section ref={rootRef} className="tool-sim" aria-label={`${targetName} roll simulator`}>
    {splash.src && <img key={splash.key} className="tool-sim-art" src={splash.src} alt="" onError={splash.onError} onLoad={splash.onLoad} />}
    <div className="tool-sim-bar">
      <Button type="button" className="tool-sim-btn tool-sim-roll" onClick={singleRoll} disabled={state.gold < 2} aria-keyshortcuts="d">
        <img className="tool-sim-icon" src={rollIcon} alt="" />Roll <kbd>D</kbd>
      </Button>
      <Button type="button" variant="outline" className="tool-sim-btn" onClick={toggleAuto} disabled={!running && state.gold < 2} aria-pressed={running}>
        {running ? "Stop" : "Roll down to 0"}
      </Button>
      <Button type="button" variant="outline" className="tool-sim-btn" onClick={reset}>
        <RotateCcw size={14} aria-hidden />Start over
      </Button>
      <span className="tool-sim-gold" aria-label={`${state.gold} gold left`}>
        <img src={GOLD_ICON} alt="" /><b>{state.gold}</b>
      </span>
      <div ref={benchRef} className="tool-sim-bench" role="group" aria-label={`${targetName} copies: ${totalOwned}`}>
        {bench.map((slot, index) => <span key={`${slot.stars}-${index}`} className="tool-sim-bench-slot" data-cost={targetCost} data-stars={slot.stars}
          role="img" aria-label={`${targetName} ${slot.stars === 2 ? "two-star" : "one-star"}`}>
          <span className="tool-sim-bench-hex"><Art id={targetId} asset={targetAsset} /></span>
          {slot.stars === 2 && <span className="tool-sim-stars" aria-hidden>★★</span>}
        </span>)}
      </div>
    </div>

    <div className="tool-sim-shop" role="group" aria-label={`Shop roll ${state.rolls}`}
      style={{ "--step": `${pace.step}ms`, "--flip": `${pace.flip}ms`, "--fly-delay": `${pace.flyDelay}ms`, "--fly": `${pace.fly}ms` } as CSSProperties}>
      {state.shop.length
        ? state.shop.map((slot, index) => <div key={`${state.turn}-${index}`} className="tool-sim-slot" data-hit={slot.hit} style={iconStyle(index)}>
          <div className="tool-sim-card" data-cost={slot.unit.cost} data-hit={slot.hit}>
            <CardArt id={slot.unit.id} name={slot.unit.name} assets={assets} />
            <span className="tool-sim-card-name"><span>{slot.unit.name}</span><b>{slot.unit.cost}</b></span>
          </div>
          {slot.hit && <span className="tool-sim-fly" style={iconStyle(index)} aria-hidden>
            <Art id={targetId} asset={targetAsset} />
          </span>}
        </div>)
        : Array.from({ length: 5 }, (_, index) => <div key={`empty-${index}`} className="tool-sim-slot is-empty">
          <div className="tool-sim-card is-empty"><img src={unknownIcon} alt="" /></div>
        </div>)}
    </div>

    <p className="tool-sim-msg" aria-live="polite">{message}</p>
  </section>;
}
