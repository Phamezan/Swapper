import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { freshFor } from "../../lib/queryClient";
import type { AugmentRating } from "./compAugments";

/** Tier letters for every augment, from all providers. Fetched once per session and reused across comps. */
export function useAugmentRatings(enabled = true) {
  return useQuery({
    queryKey: ["tft_augment_ratings"],
    queryFn: () => invoke<AugmentRating[]>("tft_augment_ratings"),
    staleTime: freshFor,
    enabled,
  });
}
