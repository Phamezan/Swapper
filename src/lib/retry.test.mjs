import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  RETRY_DELAYS_MS, onRetryClear, resetRetryForTests, retryEpoch, retryImageUrl,
  scheduleRetry, startOnlineRetry, subscribeRetry, triggerRetry,
} from "./retry.ts";

test("retryImageUrl cache-busts only a retried, non-data URL", () => {
  equal(retryImageUrl("https://cdn.test/a.png", 0, true), "https://cdn.test/a.png");
  equal(retryImageUrl("https://cdn.test/a.png", 2, false), "https://cdn.test/a.png");
  equal(retryImageUrl("https://cdn.test/a.png", 2, true), "https://cdn.test/a.png?swapper_retry=2");
  equal(retryImageUrl("https://cdn.test/a.png?v=1", 3, true), "https://cdn.test/a.png?v=1&swapper_retry=3");
  equal(retryImageUrl("data:image/png;base64,abc", 4, true), "data:image/png;base64,abc");
});

test("online and manual retries bump the generation and clear caches first", () => {
  resetRetryForTests();
  const events = [];
  onRetryClear(() => events.push(`clear@${retryEpoch()}`));
  const unsubscribe = subscribeRetry(() => events.push(`render@${retryEpoch()}`));
  triggerRetry();
  equal(retryEpoch(), 1);
  equal(events[0], "clear@1");
  equal(events[1], "render@1");
  unsubscribe();
  resetRetryForTests();
});

test("window online event triggers the shared retry", () => {
  resetRetryForTests();
  const listeners = new Map();
  const previous = globalThis.window;
  globalThis.window = {
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  try {
    startOnlineRetry();
    ok(listeners.has("online"));
    let renders = 0;
    subscribeRetry(() => { renders += 1; });
    listeners.get("online")();
    equal(retryEpoch(), 1);
    equal(renders, 1);
  } finally {
    globalThis.window = previous;
    resetRetryForTests();
  }
});

test("a failure schedules a short backoff retry", async () => {
  resetRetryForTests();
  let retried = 0;
  const unsubscribe = subscribeRetry(() => { retried += 1; });
  scheduleRetry();
  // A second failure while the timer is pending does not stack timers.
  scheduleRetry();
  equal(retried, 0);
  await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[0] + 150));
  equal(retryEpoch(), 1);
  equal(retried, 1);
  unsubscribe();
  resetRetryForTests();
});
