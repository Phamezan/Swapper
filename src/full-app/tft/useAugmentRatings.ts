import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AugmentRating } from "./compAugments";

let cached: AugmentRating[] | null = null;
let pending: Promise<AugmentRating[]> | null = null;

/** Tier letters for every augment, from all providers. Fetched once per session and reused across comps. */
export function useAugmentRatings(): AugmentRating[] {
  const [rows, setRows] = useState<AugmentRating[]>(cached ?? []);
  useEffect(() => {
    if (cached) return;
    let live = true;
    pending ??= invoke<AugmentRating[]>("tft_augment_ratings").then(list => {
      cached = list;
      return list;
    }).finally(() => { pending = null; });
    void pending.then(list => { if (live) setRows(list); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return rows;
}
