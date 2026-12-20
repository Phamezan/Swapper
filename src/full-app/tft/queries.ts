import { invoke } from "@tauri-apps/api/core";
import { DATA_STALE_MS, isDegradedQuery } from "../../lib/queryClient";
import type { Assets } from "./model";

export const freshFor = (query: { state: { data: unknown } }) => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS;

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
