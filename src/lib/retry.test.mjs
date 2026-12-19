import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_RETRIES, RETRY_DELAYS_MS, createRetryGate, onRetryClear, resetRetryForTests,
  retryDelayMs, retryEpoch, retryImageUrl, startOnlineRetry, subscribeOnlineRetry, triggerOnlineRetry,
} from "./retry.ts";

test("per-resource retries are capped then wait for the next online event", () => {
  const gate = createRetryGate();
  const attempts = [];
  for (let index = 0; index < MAX_RETRIES + 2; index += 1) attempts.push(gate.failure());
  deepEqual(attempts, [0, 1, 2, null, null]);
  equal(gate.active, true);
  equal(gate.online(), true);
  equal(gate.attempts, 0);
  equal(gate.failure(), 0);
});

test("a recovered resource is forgotten and ignores later online events", () => {
  const gate = createRetryGate();
  equal(gate.failure(), 0);
  gate.reset();
  equal(gate.active, false);
  equal(gate.online(), false);
  equal(gate.attempts, 0);
  equal(gate.failure(), 0);
});

test("retry delays back off and stagger by resource key", () => {
  const base = retryDelayMs(0, "a");
  equal(retryDelayMs(0, ""), RETRY_DELAYS_MS[0]);
  ok(base >= RETRY_DELAYS_MS[0] && base < RETRY_DELAYS_MS[0] + 700);
  ok(retryDelayMs(99, "a") >= RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
  const delays = new Set(["a", "b", "c", "d", "e"].map(key => retryDelayMs(0, key)));
  ok(delays.size > 1);
});

test("retryImageUrl cache-busts only a retried, non-data URL", () => {
  equal(retryImageUrl("https://cdn.test/a.png", 0, true), "https://cdn.test/a.png");
  equal(retryImageUrl("https://cdn.test/a.png", 2, false), "https://cdn.test/a.png");
  equal(retryImageUrl("https://cdn.test/a.png", 2, true), "https://cdn.test/a.png?swapper_retry=2");
  equal(retryImageUrl("https://cdn.test/a.png?v=1", 3, true), "https://cdn.test/a.png?v=1&swapper_retry=3");
  equal(retryImageUrl("data:image/png;base64,abc", 4, true), "data:image/png;base64,abc");
});

test("online and manual retries clear caches before notifying listeners", () => {
  resetRetryForTests();
  const events = [];
  onRetryClear(() => events.push(`clear@${retryEpoch()}`));
  const unsubscribe = subscribeOnlineRetry(() => events.push(`render@${retryEpoch()}`));
  triggerOnlineRetry();
  equal(retryEpoch(), 1);
  equal(events[0], "clear@1");
  equal(events[1], "render@1");
  unsubscribe();
  resetRetryForTests();
});

test("window online event triggers subscribed retries without a backoff timer", () => {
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
    subscribeOnlineRetry(() => { renders += 1; });
    listeners.get("online")();
    equal(retryEpoch(), 1);
    equal(renders, 1);
  } finally {
    globalThis.window = previous;
    resetRetryForTests();
  }
});
