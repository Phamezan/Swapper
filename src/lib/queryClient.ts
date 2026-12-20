import { QueryClient } from "@tanstack/react-query";
import { MAX_RETRIES, RETRY_DELAYS_MS } from "./retry.ts";

// Matches the backend's 25 minute SUCCESS_TTL.
export const DATA_STALE_MS = 25 * 60 * 1000;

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
