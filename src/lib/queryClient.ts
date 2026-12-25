import { QueryClient } from "@tanstack/react-query";
import { MAX_RETRIES, RETRY_DELAYS_MS, subscribeOnlineRetry } from "./retry.ts";

// Matches the backend's 25 minute SUCCESS_TTL.
export const DATA_STALE_MS = 25 * 60 * 1000;

/** Empty lists and stale/unavailable payloads were never kept by the old session cache. */
export function isDegradedQuery(data: unknown): boolean {
  if (Array.isArray(data)) return data.length === 0;
  if (!data || typeof data !== "object") return false;
  const value = data as Record<string, unknown>;
  if (value.unavailable === true || value.stale === true) return true;
  const values = Object.values(value);
  const arrays = values.filter(Array.isArray);
  return arrays.length > 0 && arrays.length === values.length && arrays.some(rows => rows.length === 0);
}

export const freshFor = (query: { state: { data: unknown } }) => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // invoke is local IPC, so queries must run with the network offline too.
      networkMode: "always",
      refetchOnWindowFocus: false,
      staleTime: DATA_STALE_MS,
      gcTime: DATA_STALE_MS,
      retry: MAX_RETRIES,
      retryDelay: attempt => RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)],
    },
    mutations: {
      networkMode: "always",
    },
  },
});

// networkMode "always" never refetches on reconnect by itself; retry errored and degraded queries when online returns.
subscribeOnlineRetry(() => {
  void queryClient.refetchQueries({
    predicate: query => query.state.status === "error" || isDegradedQuery(query.state.data),
  });
});
