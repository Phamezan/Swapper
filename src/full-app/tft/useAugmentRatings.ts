import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { DATA_STALE_MS, isDegradedQuery } from "../../lib/queryClient";
import type { AugmentRating } from "./compAugments";

const freshFor = (query: { state: { data: unknown } }) => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS;

/** Tier letters for every augment, from all providers. Fetched once per session and reused across comps. */
export function useAugmentRatings(enabled = true): AugmentRating[] {
  const query = useQuery({
    queryKey: ["tft_augment_ratings"],
    queryFn: () => invoke<AugmentRating[]>("tft_augment_ratings"),
    staleTime: freshFor,
    enabled,
  });
  return query.data ?? [];
}
