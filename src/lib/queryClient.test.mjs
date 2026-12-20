import { equal } from "node:assert/strict";
import { test } from "node:test";
import { queryClient } from "./queryClient.ts";
import { MAX_RETRIES, RETRY_DELAYS_MS } from "./retry.ts";

test("query client defaults suit local IPC and match the 25 minute backend TTL", () => {
  const defaults = queryClient.getDefaultOptions();
  equal(defaults.queries.networkMode, "always");
  equal(defaults.mutations.networkMode, "always");
  equal(defaults.queries.refetchOnWindowFocus, false);
  equal(defaults.queries.staleTime, 25 * 60 * 1000);
  equal(defaults.queries.gcTime, 25 * 60 * 1000);
  equal(defaults.queries.retry, MAX_RETRIES);
  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt += 1) {
    equal(defaults.queries.retryDelay(attempt), RETRY_DELAYS_MS[attempt]);
  }
  equal(defaults.queries.retryDelay(RETRY_DELAYS_MS.length + 1), RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
});
