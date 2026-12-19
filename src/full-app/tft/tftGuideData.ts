// Shared TFT guide-data loaders for the Stats explorer, Teams tab and Tools odds.
import { invoke } from "@tauri-apps/api/core";
import { onRetryClear } from "../../lib/retry";
import { SOURCES, type Assets, type BambooGuide, type Comp, type CompList, type Source } from "./model.ts";

type Cache<T> = { value?: T; at?: number; pending?: Promise<T> };
const assetsCache: Cache<Assets> = {};
const compCaches = new Map<Source, Cache<CompList>>(SOURCES.map(source => [source, {}]));
const bambooGuideCache: Cache<BambooGuide> = {};
const RECHECK_MS = 60_000;

function cached<T>(entry: Cache<T>, load: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  if (entry.pending) return entry.pending;
  if (entry.value !== undefined && entry.at !== undefined && Date.now() - entry.at < RECHECK_MS) return Promise.resolve(entry.value);
  entry.pending = load().then(value => {
    if (!keep(value)) {
      entry.at = undefined;
      throw new Error("Empty response");
    }
    entry.value = value;
    entry.at = Date.now();
    return value;
  }).finally(() => { entry.pending = undefined; });
  return entry.pending;
}

onRetryClear(() => {
  // Keep any active promise: starting a second fetch would let the older
  // response overwrite the newer one when it resolves.
  for (const entry of [assetsCache, bambooGuideCache, ...compCaches.values()]) {
    entry.value = undefined;
    entry.at = undefined;
  }
});

export function loadTftAssets() {
  return cached(assetsCache, () => invoke<Assets>("tft_assets"), value => Object.keys(value.champions).length > 0);
}

export function loadTftCompList(source: Source) {
  return cached(compCaches.get(source)!, () => invoke<CompList>("tft_comp_list", { source }), value => value.data.length > 0);
}

export function loadBambooGuide() {
  return cached(bambooGuideCache, () => invoke<BambooGuide>("tft_bamboo_tips"), value => Boolean(value && (value.tips.length || Object.keys(value.champion_items ?? {}).length)));
}

/** All guide sources in the same source order as the Comps page. */
export async function loadGuideComps(): Promise<Comp[]> {
  const results = await Promise.allSettled(SOURCES.map(source => loadTftCompList(source)));
  const rows = results.flatMap(result => result.status === "fulfilled" ? result.value.data : []);
  if (results.every(result => result.status === "rejected")) throw new Error("No guide source answered");
  return rows;
}

function sourceOf(id: string): Source {
  if (id.startsWith("tftacademy:")) return "TFTAcademy";
  if (id.startsWith("lacasita:")) return "La Casita";
  if (id.startsWith("metatft:")) return "MetaTFT";
  if (id.startsWith("tfthandbook:")) return "TFT Handbook";
  return "Experimental";
}

/** The pinned comp from `tft_pinned_comp_get`, looked up in its source list (falling back to all). */
export async function loadPinnedComp(): Promise<Comp | null> {
  const id = await invoke<string | null>("tft_pinned_comp_get");
  if (!id) return null;
  const source = sourceOf(id);
  try {
    const list = await loadTftCompList(source);
    const found = list.data.find(comp => comp.id === id);
    if (found) return found;
  } catch { /* Try the other guide sources below. */ }
  const all = await loadGuideComps();
  return all.find(comp => comp.id === id) ?? null;
}

/** Fetches a single comp detail for the few guide rows whose list omits items or cells. */
export function loadTftCompDetail(id: string) {
  return invoke<Comp | null>("tft_comp_detail", { id });
}
