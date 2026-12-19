import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { scheduleRetry } from "../lib/retry";
import { useRetryTick } from "../lib/retryReact";
import type { DraftMatchupTable } from "./types";
import type { MatchupRequest } from "./draftPicksModel";

const MAX_CONCURRENT = 3;
const MAX_CACHED_TABLES = 256;

/** Background matchup-table loader: bounded to 3 concurrent requests, newest draft first,
 *  cached per tier, and never surfaces an error to the page. Failed tables are not cached. */
export function useDraftMatchups(tier: string, requests: readonly MatchupRequest[]): ReadonlyMap<string, DraftMatchupTable> {
  const cache = useRef(new Map<string, DraftMatchupTable>());
  const inFlight = useRef(new Set<string>());
  const queue = useRef<{ fullKey: string; req: MatchupRequest; tier: string }[]>([]);
  const mounted = useRef(true);
  const [version, setVersion] = useState(0);
  const tick = useRetryTick();

  const requestSig = `${tier}|${requests.map(r => r.key).join(",")}`;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!tier || !requests.length) {
      queue.current = [];
      return;
    }
    // Replace the pending queue with the newest draft's missing tables in priority order.
    queue.current = requests
      .map(req => ({ fullKey: `${tier}:${req.key}`, req, tier }))
      .filter(({ fullKey }) => !cache.current.has(fullKey) && !inFlight.current.has(fullKey));

    const pump = () => {
      while (inFlight.current.size < MAX_CONCURRENT && queue.current.length > 0) {
        const next = queue.current.shift()!;
        if (cache.current.has(next.fullKey) || inFlight.current.has(next.fullKey)) continue;
        inFlight.current.add(next.fullKey);
        void invoke<DraftMatchupTable>("draft_matchups", {
          championId: next.req.championId,
          role: next.req.role,
          vsRole: next.req.vsRole,
          tier: next.tier,
        })
          .then(table => {
            if (table && Array.isArray(table.rows) && table.rows.length) {
              if (cache.current.size >= MAX_CACHED_TABLES) {
                const oldest = cache.current.keys().next().value;
                if (oldest) cache.current.delete(oldest);
              }
              cache.current.set(next.fullKey, table);
              if (mounted.current) setVersion(v => v + 1);
            } else {
              scheduleRetry();
            }
          })
          .catch(() => { scheduleRetry(); })
          .finally(() => {
            inFlight.current.delete(next.fullKey);
            if (mounted.current) pump();
          });
      }
    };
    pump();
  }, [requestSig, tick]);

  return useMemo(() => {
    const map = new Map<string, DraftMatchupTable>();
    for (const req of requests) {
      const entry = cache.current.get(`${tier}:${req.key}`);
      if (entry) map.set(req.key, entry);
    }
    return map;
  }, [requestSig, version]);
}
