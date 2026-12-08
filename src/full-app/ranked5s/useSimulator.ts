// Dev only: runs the simulated draft and stands in for League Client's rune and spell state.
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { RunesPanelProps } from "../../runes/RunesPanelProps";
import type { Applied, RunesView, Selection, TierRow } from "../../runes/types";
import { ROLES } from "../championsModel";
import type { BuildActions, DraftActions } from "../draftActions";
import { choose, planned, type SimScout, type SimWorld } from "./simulatorChoices";
import { inventedScout, withSimulatedMasteries } from "./simulatorEnemies";
import { commit, hover, myTurn, newDraft, pickedBy, skip, start, tick, toDraft, type SimConfig, type SimState } from "./simDraft";
import { SCOUT_QUEUES } from "./draft";

const DEFAULT_TIER = "emerald_plus";
const SPELLS = [[4, "Flash"], [14, "Ignite"], [12, "Teleport"], [11, "Smite"], [6, "Ghost"], [7, "Heal"], [21, "Barrier"], [3, "Exhaust"], [1, "Cleanse"]]
  .map(([id, name]) => ({ id: Number(id), name: String(name) }));

type World = SimWorld & { scout: SimScout; names: Map<number, string> };

/** The recorded enemies, or invented ones, and the app's own tier lists and champions. Null while loading. */
export function useSimWorld({ championApi }: RunesPanelProps, tier: string): World | null {
  const [scout, setScout] = useState<SimScout | null>(null);
  const [names, setNames] = useState<Map<number, string> | null>(null);
  const [tiers, setTiers] = useState<Record<string, TierRow[]> | null>(null);
  useEffect(() => {
    let live = true;
    void invoke<SimScout | null>("ranked5s_fixture", {}).catch(() => null).then(found => { if (live) setScout(found?.enemies.length ? withSimulatedMasteries(found) : inventedScout(Date.now())); });
    void championApi.list().catch(() => []).then(list => { if (live) setNames(new Map(list.map(champion => [champion.id, champion.name]))); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    void Promise.all(ROLES.map(role => championApi.tierList(role, tier).then(list => [role, list.rows] as const).catch(() => [role, []] as const)))
      .then(entries => { if (live) setTiers(Object.fromEntries(entries)); });
    return () => { live = false; };
  }, [tier]);
  return useMemo(() => scout && names && tiers ? { scout, names, tiers, enemies: scout.enemies, champions: [...names.keys()] } : null, [scout, names, tiers]);
}

/** A run counts as a new draft: its game id differs, so a frozen order starts over. */
type Run = { state: SimState; at: number; number: number };

export function useSimulator(world: World, initial: SimConfig) {
  const [run, setRun] = useState<Run>(() => ({ state: newDraft(initial), at: Date.now(), number: 1 }));
  const latest = useRef(run);
  const clock = useRef(run.state);
  const apply = (state: SimState, number = latest.current.number) => {
    clock.current = state;
    latest.current = { state, at: Date.now(), number };
    setRun(latest.current);
  };
  const pick: Parameters<typeof tick>[1] = (state, turn) => choose(state, turn, world);
  const worldRef = useRef(pick);
  worldRef.current = pick;
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = tick(clock.current, worldRef.current);
      // A second passing alone renders nothing: the clock on the page counts down by itself.
      if (next.log === latest.current.state.log && next.phase === latest.current.state.phase) clock.current = next;
      else apply(next);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const table = { enemyCells: world.enemies.map(enemy => enemy.cellId), planned: (seat: number) => planned(run.state, world, seat) };
  const draft = useMemo(() => ({ ...toDraft(run.state, table, SCOUT_QUEUES[0]), pickable: world.champions }), [run, world]);
  const scout = useMemo<SimScout>(() => ({ ...world.scout, gameId: world.scout.gameId + run.number }), [world.scout, run.number]);
  const actions = useMemo<DraftActions>(() => ({
    hover: async id => apply(hover(clock.current, id)),
    commit: async id => {
      if (!myTurn(clock.current)) throw "It is not your turn.";
      apply(commit(clock.current, id));
    },
  }), []);
  return {
    state: run.state, at: run.at, draft, scout, actions, run: run.number,
    start: () => apply(start(clock.current)),
    skip: () => apply(skip(clock.current, worldRef.current)),
    restart: (config = clock.current.config) => apply(newDraft(config), latest.current.number + 1),
  };
}

type Local = { run: number; position: string; applied: Applied | null; spells: [number, number]; autoApply: boolean };

/** The rune view League would send, without League: the page loads the real builds for it by itself. */
export function useSimView(real: RunesView | null, tier: string, sim: ReturnType<typeof useSimulator>, names: Map<number, string>) {
  const { config } = sim.state;
  const fresh = (): Local => ({ run: sim.run, position: config.role, applied: null, spells: [4, 14], autoApply: false });
  const [saved, setSaved] = useState<Local>(fresh);
  const local = saved.run === sim.run ? saved : fresh();
  const change = (next: (current: Local) => Partial<Local>) => setSaved(current => {
    const known = current.run === sim.run ? current : fresh();
    return { ...known, ...next(known) };
  });
  const update = (patch: Partial<Local>) => change(() => patch);
  const locked = pickedBy(sim.state, true, config.seat);
  const championId = locked || sim.state.hover;
  const available = real?.spells.available.length ? real.spells.available : SPELLS;
  const view = useMemo<RunesView>(() => ({
    phase: "ChampSelect", championId, championName: names.get(championId) ?? "", position: local.position, mode: "ranked",
    source: "lolalytics", sourceLabel: "lolalytics", message: null, presets: [], trees: [], shards: [], applied: local.applied,
    autoApply: local.autoApply, importItems: true, canApply: locked > 0, locked: locked > 0,
    spells: { spell1Id: local.spells[0], spell2Id: local.spells[1], available, applyWithRunes: true },
    tier, tierLabel: "", tiers: [], tierSupported: true, tierEmpty: false, enemyChampionId: 0, enemyChampionName: "", enemies: [], enemySlots: ROLES.length,
    games: 0, stale: false, updatedAt: null,
  }), [championId, locked, local.position, local.applied, local.spells[0], local.spells[1], local.autoApply, tier, names]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const setSpell = (slot: "d" | "f", id: number) => change(({ spells: [d, f] }) => {
    // Like League, picking the other key's spell swaps the two.
    if (slot === "d") return { spells: [id, id === f ? d : f] };
    return { spells: [id === d ? f : d, id] };
  });
  const build: BuildActions = {
    read: async () => viewRef.current,
    runes: async (selection: Selection) => { update({ applied: { name: "Simulated", championId, ...selection, presetIndex: null } }); },
    spell: async (slot, id) => setSpell(slot, id),
    items: async () => {},
  };
  return { view, build, setSpell, setPosition: (position: string) => update({ position }), setAutoApply: (autoApply: boolean) => update({ autoApply }) };
}

export const simTier = (real: RunesView | null) => real?.tier || DEFAULT_TIER;
