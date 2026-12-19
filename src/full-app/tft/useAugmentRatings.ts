import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { onRetryClear } from "../../lib/retry";
import { useRetry } from "../../lib/retryReact";
import type { AugmentRating } from "./compAugments";

let cached: AugmentRating[] | null = null;
let pending: Promise<AugmentRating[]> | null = null;
onRetryClear(() => { cached = null; });

/** Tier letters for every augment, from all providers. Fetched once per session and reused across comps. */
export function useAugmentRatings(): AugmentRating[] {
  const [rows, setRows] = useState<AugmentRating[]>(cached ?? []);
  const retry = useRetry();
  useEffect(() => {
    if (cached) return;
    let live = true;
    pending ??= invoke<AugmentRating[]>("tft_augment_ratings").then(list => {
      if (list.length) cached = list;
      return list;
    }).finally(() => { pending = null; });
    void pending.then(list => { retry.settled(); if (live) setRows(list); }).catch(() => { retry.retry("augments"); });
    return () => { live = false; };
  }, [retry.tick]);
  return rows;
}
