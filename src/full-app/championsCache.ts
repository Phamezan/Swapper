import type { ChampionAbility } from "./types";
import type { ChampionRuneCatalog } from "./ChampionBuildParts";
import type { ChampionCountersView, ChampionOption, ChampionOverviewView, TierListView, TierRow } from "../runes/types";
import { onRetryClear } from "../lib/retry.ts";

// The Champions pages unmount on every sidebar switch; these outlive them so a return visit renders at once.
// Matches the backend's 25 minute SUCCESS_TTL.
const TTL_MS = 25 * 60 * 1000;
const MAX_ENTRIES = 256;

type Entry<T> = { at: number; request: Promise<T>; value?: T };
const all: Map<string, Entry<unknown>>[] = [];

/** A bounded TTL cache of requests. Concurrent loads share one request; failures and rejected values are never kept. */
function sessionCache<T>(keep: (value: T) => boolean = () => true) {
  const entries = new Map<string, Entry<T>>();
  all.push(entries as Map<string, Entry<unknown>>);
  const live = (key: string) => {
    const entry = entries.get(key);
    if (entry && Date.now() - entry.at < TTL_MS) return entry;
    entries.delete(key);
    return undefined;
  };
  return {
    /** The resolved value, synchronously, while it is fresh. */
    peek: (key: string) => live(key)?.value,
    load(key: string, fetch: () => Promise<T>): Promise<T> {
      const hit = live(key);
      if (hit) return hit.request;
      const entry: Entry<T> = { at: Date.now(), request: fetch() };
      entries.set(key, entry);
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
      const drop = () => { if (entries.get(key) === entry) entries.delete(key); };
      entry.request.then(value => { if (keep(value)) entry.value = value; else drop(); }, drop);
      return entry.request;
    },
  };
}

const usable = (view: { unavailable: boolean; stale?: boolean }) => !view.unavailable && !view.stale;

export const championKey = (championId: number, role: string, tier: string) => `${championId}|${role}|${tier}`;
export const championList = sessionCache<ChampionOption[]>(list => list.length > 0);
/** All five role lists per tier; a role that failed to load is retried on the next visit. */
export const roleLists = sessionCache<Record<string, TierRow[]>>(lists => Object.values(lists).every(rows => rows.length > 0));
/** One lane's list per `lane|tier`. */
export const tierLists = sessionCache<TierListView>(usable);
export const overviews = sessionCache<ChampionOverviewView>(usable);
export const counterViews = sessionCache<ChampionCountersView>(usable);
export const abilities = sessionCache<ChampionAbility[]>(list => list.length > 0);
export const runeCatalog = sessionCache<ChampionRuneCatalog>();

/** Tests reset every cache so state never bleeds between them. */
export function clearChampionsCache() {
  all.forEach(entries => entries.clear());
}
onRetryClear(clearChampionsCache);
