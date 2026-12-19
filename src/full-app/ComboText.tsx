import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChampionIcon } from "../runes/ChampionIcon";
import { loadIcon } from "../runes/iconLoader";
import { useRetryableSource, useRetry } from "../lib/retryReact";
import type { ComboAbilityKey, ComboChainStep } from "./compsModel";
import { comboTextChampionIds, parseComboText } from "./comboTextModel";
import { Tooltip } from "./ui/Tooltip";
import "./combo-text.css";

export type AbilitySummary = { key: string; name: string; icon: string | null };

const resolvedAbilities = new Map<number, AbilitySummary[]>();
const inflightAbilities = new Map<number, Promise<AbilitySummary[]>>();
const preloadedUrls = new Set<string>();

function preloadImage(src: string | null | undefined) {
  if (!src || preloadedUrls.has(src) || typeof Image === "undefined") return;
  preloadedUrls.add(src);
  const img = new Image();
  img.src = src;
}

/** Loads a champion's abilities once and shares the result across every tooltip and hero. */
export function loadChampionAbilities(championId: number): Promise<AbilitySummary[]> {
  const cached = resolvedAbilities.get(championId);
  if (cached) return Promise.resolve(cached);
  const pending = inflightAbilities.get(championId);
  if (pending) return pending;
  const promise = invoke<AbilitySummary[]>("full_app_abilities", { championId })
    .then(list => {
      const safe = Array.isArray(list) ? list : [];
      if (safe.length) resolvedAbilities.set(championId, safe);
      for (const ability of safe) preloadImage(ability.icon);
      return safe;
    })
    .catch(() => [])
    .finally(() => { inflightAbilities.delete(championId); });
  inflightAbilities.set(championId, promise);
  return promise;
}

/** Pre-fetches champion portraits and ability icons so tooltips open without a visible pop-in. */
export function warmChampionAssets(championIds: readonly number[]) {
  for (const id of championIds) {
    if (id <= 0) continue;
    void loadChampionAbilities(id);
    void loadIcon(`champion:${id}`, () => invoke<string>("champion_icon", { id }))
      .then(preloadImage)
      .catch(() => {});
  }
}

/** Test-only reset for the shared ability cache. */
export function clearAbilityCacheForTests() {
  resolvedAbilities.clear();
  inflightAbilities.clear();
  preloadedUrls.clear();
}

function useChampionAbilities(championIds: readonly number[]): ReadonlyMap<number, AbilitySummary[]> {
  const key = championIds.join(",");
  const retry = useRetry();
  const [, setTick] = useState(0);

  useEffect(() => {
    const missing = championIds.filter(id => id > 0 && !resolvedAbilities.has(id));
    if (!missing.length) return;
    let live = true;
    void Promise.all(missing.map(loadChampionAbilities)).then(() => {
      if (!live) return;
      const stillMissing = missing.filter(id => !resolvedAbilities.has(id));
      if (stillMissing.length) retry.retry(stillMissing.join(","));
      else retry.settled();
      setTick(t => t + 1);
    });
    return () => { live = false; };
  }, [key, retry.tick]);

  const map = new Map<number, AbilitySummary[]>();
  for (const id of championIds) {
    const list = resolvedAbilities.get(id);
    if (list) map.set(id, list);
  }
  return map;
}

function moveChipFocus(container: HTMLElement | null, current: HTMLElement, key: string): boolean {
  if (!container) return false;
  const chips = Array.from(container.querySelectorAll<HTMLElement>(".ct-spell[data-ct-chip]"));
  const index = chips.indexOf(current);
  if (index < 0 || chips.length < 2) return false;
  let next = -1;
  if (key === "ArrowRight" || key === "ArrowDown") next = (index + 1) % chips.length;
  else if (key === "ArrowLeft" || key === "ArrowUp") next = (index - 1 + chips.length) % chips.length;
  else if (key === "Home") next = 0;
  else if (key === "End") next = chips.length - 1;
  if (next < 0) return false;
  chips[next].focus();
  return true;
}

function comboKeys(event: { target: EventTarget; currentTarget: HTMLElement; key: string; preventDefault: () => void }) {
  const target = event.target as HTMLElement | null;
  const current = target?.closest?.(".ct-spell") as HTMLElement | null;
  if (current && moveChipFocus(event.currentTarget, current, event.key)) event.preventDefault();
}

function SpellChip({
  championId,
  abilityKey,
  ability,
  championName,
  interactive = true,
  chipIndex,
  tabIndex,
  onFocus,
}: {
  championId: number;
  abilityKey: ComboAbilityKey;
  ability?: AbilitySummary;
  championName: string;
  interactive?: boolean;
  chipIndex?: number;
  tabIndex?: number;
  onFocus?: () => void;
}) {
  const icon = ability?.icon ?? null;
  const img = useRetryableSource([icon]);
  const label = `${championName} ${abilityKey}`;
  const title = ability?.name ? `${label}: ${ability.name}` : label;
  const body = <>
    <span className="ct-face" aria-hidden="true">
      <ChampionIcon id={championId} mode="desktop" />
    </span>
    {img.src ? (
      <>
        <img key={img.key} className="ct-icon" src={img.src} alt="" aria-hidden="true" onError={img.onError} onLoad={img.onLoad} />
        <b className="ct-key" aria-hidden="true">{abilityKey}</b>
      </>
    ) : (
      <span className="ct-icon-fallback" aria-hidden="true">{abilityKey}</span>
    )}
  </>;

  if (!interactive) {
    return <span className="ct-spell" role="img" aria-label={title}>{body}</span>;
  }
  return <Tooltip label={title}>
    <span className="ct-spell" role="img" aria-label={label} tabIndex={tabIndex} data-ct-chip={chipIndex} onFocus={onFocus}>{body}</span>
  </Tooltip>;
}

/** Renders tokenized combo text with inline champion-portrait + ability-icon tags (version A). */
export function ComboText({ text, names, static: staticMode = false }: { text: string; names: ReadonlyMap<number, string>; static?: boolean }) {
  const parts = parseComboText(text);
  const ids = comboTextChampionIds(text);
  const abilities = useChampionAbilities(ids);
  const [activeIndex, setActiveIndex] = useState(0);
  const totalChips = parts.reduce((count, part) => count + (part.kind === "ability" ? 1 : 0), 0);
  const active = Math.min(activeIndex, Math.max(0, totalChips - 1));
  let chipIndex = -1;
  const description: string[] = [];
  const content = parts.map((part, index) => {
    if (part.kind === "text") {
      description.push(part.text);
      return part.text;
    }
    chipIndex += 1;
    const position = chipIndex;
    const ability = abilities.get(part.championId)?.find(a => a.key === part.key);
    const championName = names.get(part.championId) ?? `Champion ${part.championId}`;
    description.push(`${ability?.name ? `${championName} ${part.key}: ${ability.name}` : `${championName} ${part.key}`}${part.trailing}`);
    const chip = <SpellChip key={index} championId={part.championId} abilityKey={part.key} ability={ability} championName={championName}
      interactive={!staticMode} chipIndex={position} tabIndex={staticMode ? undefined : position === active ? 0 : -1}
      onFocus={staticMode ? undefined : () => setActiveIndex(position)} />;
    return part.trailing ? <span key={index} className="ct-nowrap">{chip}{part.trailing}</span> : chip;
  });

  return <span className={staticMode ? "ct-combo is-static" : "ct-combo"}
    role={staticMode ? "group" : undefined}
    aria-label={staticMode ? description.join("") : undefined}
    onKeyDown={staticMode ? undefined : event => comboKeys(event)}>
    {content}
  </span>;
}

/** Renders an ordered cast chain strip with arrows between abilities (version B). */
export function ComboChain({ chain, names }: { chain: readonly ComboChainStep[]; names: ReadonlyMap<number, string> }) {
  const ids = comboTextChampionIds("", chain);
  const abilities = useChampionAbilities(ids);
  const [activeIndex, setActiveIndex] = useState(0);

  if (!chain.length) return null;
  const active = Math.min(activeIndex, chain.length - 1);
  return <ol className="ct-chain" aria-label="Cast order" onKeyDown={event => comboKeys(event)}>
    {chain.map((step, index) => {
      const ability = abilities.get(step.champion)?.find(a => a.key === step.key);
      const championName = names.get(step.champion) ?? `Champion ${step.champion}`;
      return <li key={`${step.champion}-${step.key}-${index}`}>
        {index > 0 && <span className="ct-arrow" aria-hidden="true">→</span>}
        <SpellChip championId={step.champion} abilityKey={step.key} ability={ability} championName={championName}
          chipIndex={index} tabIndex={index === active ? 0 : -1} onFocus={() => setActiveIndex(index)} />
      </li>;
    })}
  </ol>;
}
