import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { freshFor } from "../../lib/queryClient";
import type { Assets } from "./model";

export function tftAssetsOptions() {
  return {
    queryKey: ["tft_assets"],
    queryFn: async () => {
      const value = await invoke<Assets>("tft_assets");
      if (!Object.keys(value.champions).length) throw new Error("Empty response");
      return value;
    },
    staleTime: freshFor,
    retry: false,
  };
}

/** Current set key art, shared with Patch notes through the same TanStack cache key. */
export function useFinishArt(freshness?: { staleTime: number }) {
  const versionQuery = useQuery({
    queryKey: ["newest_tft_patch_notes"],
    queryFn: () => invoke<string>("newest_tft_patch_notes"),
    retry: false,
    ...freshness,
  });
  const version = versionQuery.data;
  const bannerQuery = useQuery({
    queryKey: ["tft_patch_banner", version],
    queryFn: () => invoke<string | null>("tft_patch_banner", { version: version as string }),
    enabled: Boolean(version),
    retry: false,
    ...freshness,
  });
  return bannerQuery.data ?? null;
}
