import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { freshFor } from "../../lib/queryClient";
import type { AugmentRating } from "./compAugments";
import type { FailureKind, Source } from "./model";

export type RatingSourceStatus = {
  provider: Source;
  fetched_at?: number;
  stale: boolean;
  failure?: FailureKind | null;
  available: boolean;
};

export type AugmentRatingsFeed = {
  rows: AugmentRating[];
  sources: RatingSourceStatus[];
};

const FEED_KEY = ["tft_augment_ratings_feed"] as const;

/** Per-source augment ratings with cache age and failure status. */
export function useAugmentRatingsFeed(enabled = true) {
  const queryClient = useQueryClient();
  const [retrying, setRetrying] = useState<string | null>(null);
  const query = useQuery({
    queryKey: FEED_KEY,
    queryFn: () => invoke<AugmentRatingsFeed>("tft_augment_ratings_feed"),
    staleTime: freshFor,
    enabled,
  });
  const retry = async (source?: Source) => {
    setRetrying(source ?? "all");
    try {
      const next = await invoke<AugmentRatingsFeed>("tft_augment_ratings_feed", source ? { refresh: source } : {});
      queryClient.setQueryData(FEED_KEY, next);
    } catch {
      void query.refetch();
    } finally {
      setRetrying(null);
    }
  };
  return { ...query, retrying, retry };
}
