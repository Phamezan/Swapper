import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RANK_TIERS } from "./explorerQuery";

type Reply = { rows: { key: string | null; places: number[] }[] };

/** Dataset games per rank for the selected days, for the rank menu and Games share. */
export function useRankCounts(days: number) {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    let live = true;
    const id = crypto.randomUUID();
    setCounts(null);
    void invoke<Reply>("tft_explorer", { id, request: { path: "rank", params: [["days", String(days)]] } }).then(reply => {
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
  }, [days]);
  return counts;
}
