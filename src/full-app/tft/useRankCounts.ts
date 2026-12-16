import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RANK_TIERS, rankCountsRequest, type Days } from "./explorerQuery";

type Reply = { rows: { key: string | null; places: number[] }[] };

/** Dataset games per rank for the selected patch and days, for the rank menu and Games share. */
export function useRankCounts(patch: string, days: Days) {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    let live = true;
    const id = crypto.randomUUID();
    setCounts(null);
    void invoke<Reply>("tft_explorer", { id, request: rankCountsRequest(patch, days) }).then(reply => {
      if (!live) return;
      const next: Record<string, number> = {};
      for (const row of reply.rows) {
        if (row.key && (RANK_TIERS as readonly string[]).includes(row.key)) {
          next[row.key] = row.places.reduce((sum, count) => sum + count, 0);
        }
      }
      setCounts(next);
    }).catch(() => { if (live) setCounts(null); });
    return () => { live = false; void invoke("tft_explorer_cancel", { id }).catch(() => {}); };
  }, [patch, days]);
  return counts;
}
