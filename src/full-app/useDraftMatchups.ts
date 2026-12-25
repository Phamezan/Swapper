import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useRetry } from "../lib/retryReact";
import type { DraftMatchupTable } from "./types";
import type { MatchupRequest } from "./draftPicksModel";

const MAX_CONCURRENT = 3;
const MAX_CACHED_TABLES = 256;
const NO_DATA = "no-data";

/** A missing table (no provider data) is a valid answer, distinct from a fetch failure. */
export function draftMatchupResult(table: unknown): DraftMatchupTable | null {
  if (!table || typeof table !== "object") return null;
  return Array.isArray((table as DraftMatchupTable).rows) ? table as DraftMatchupTable : null;
}

/** Background matchup-table loader: bounded to 3 concurrent requests, newest draft first,
 *  cached per tier, and never surfaces an error to the page. Only real failures retry. */
export function useDraftMatchups(tier: string, requests: readonly MatchupRequest[]): ReadonlyMap<string, DraftMatchupTable> {
  const cache = useRef(new Map<string, DraftMatchupTable | typeof NO_DATA>());
  const inFlight = useRef(new Set<string>());
  const queue = useRef<{ fullKey: string; req: MatchupRequest; tier: string }[]>([]);
  const mounted = useRef(true);
  const [version, setVersion] = useState(0);
  const retry = useRetry(true);
  const activeKeys = useRef(new Set<string>());
  const failedAt = useRef(new Map<string, number>());
  const retryTick = useRef(retry.tick);
  retryTick.current = retry.tick;

  const requestSig = `${tier}|${requests.map(r => r.key).join(",")}`;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!tier || !requests.length) {
      queue.current = [];
      activeKeys.current.clear();
      failedAt.current.clear();
      retry.settled();
      return;
    }
    const ready = (key: string) => {
      const table = cache.current.get(key);
      return (!table || (table !== NO_DATA && table.stale)) && failedAt.current.get(key) !== retryTick.current;
    };
    const retryKey = (key: string) => {
      if (!mounted.current || !activeKeys.current.has(key)) return;
      const pending = [...failedAt.current.values()].includes(retryTick.current);
      failedAt.current.set(key, retryTick.current);
      if (!pending) retry.retry(key);
    };

    // Replace the pending queue with the newest draft's missing tables in priority order.
    queue.current = requests
      .map(req => ({ fullKey: `${tier}:${req.key}`, req, tier }))
      .filter(({ fullKey }) => ready(fullKey) && !inFlight.current.has(fullKey));
    activeKeys.current = new Set(requests.map(req => tier + ":" + req.key));
    for (const key of failedAt.current.keys()) {
      if (!activeKeys.current.has(key)) failedAt.current.delete(key);
    }

    const pump = () => {
      while (inFlight.current.size < MAX_CONCURRENT && queue.current.length > 0) {
        const next = queue.current.shift()!;
        if (!ready(next.fullKey) || inFlight.current.has(next.fullKey)) continue;
        inFlight.current.add(next.fullKey);
        void invoke<DraftMatchupTable>("draft_matchups", {
          championId: next.req.championId,
          role: next.req.role,
          vsRole: next.req.vsRole,
          tier: next.tier,
        })
          .then(table => {
            const result = draftMatchupResult(table);
            if (result) {
              if (cache.current.size >= MAX_CACHED_TABLES) {
                const oldest = cache.current.keys().next().value;
                if (oldest) cache.current.delete(oldest);
              }
              cache.current.set(next.fullKey, result);
            } else {
              // No provider data is final for this draft: cache it and do not retry.
              cache.current.set(next.fullKey, NO_DATA);
            }
            if (mounted.current) setVersion(v => v + 1);
            if (result?.stale) {
              retryKey(next.fullKey);
            } else {
              failedAt.current.delete(next.fullKey);
              if (failedAt.current.size === 0) retry.settled();
            }
          })
          .catch(() => { retryKey(next.fullKey); })
          .finally(() => {
            inFlight.current.delete(next.fullKey);
            if (mounted.current) pump();
          });
      }
    };
    pump();
  }, [requestSig, retry.tick]);

  return useMemo(() => {
    const map = new Map<string, DraftMatchupTable>();
    for (const req of requests) {
      const entry = cache.current.get(`${tier}:${req.key}`);
      if (entry && entry !== NO_DATA) map.set(req.key, entry);
    }
    return map;
  }, [requestSig, version]);
}
