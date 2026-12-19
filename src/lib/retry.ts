/** Shared recovery for assets and data that failed while the network was down.
 *  Each failed resource retries on its own bounded backoff and stops until the
 *  browser `online` event. Mirrored by the overlay TFT loader retry in
 *  `src-tauri/src/overlay/render/tft/data.rs`. */
export const RETRY_DELAYS_MS = [1_500, 4_000, 10_000] as const;
export const MAX_RETRIES = RETRY_DELAYS_MS.length;

type Listener = () => void;

let epoch = 0;
let bound = false;
const listeners = new Set<Listener>();
const clearers = new Set<() => void>();

/** Per-resource retry budget: a few attempts, then wait for `online`. */
export type RetryGate = ReturnType<typeof createRetryGate>;

export function createRetryGate() {
  let attempts = 0;
  let active = false;
  return {
    get active() {
      return active;
    },
    get attempts() {
      return attempts;
    },
    /** Marks the resource failed and returns the retry index, or null when spent. */
    failure(): number | null {
      active = true;
      if (attempts >= MAX_RETRIES) return null;
      return attempts++;
    },
    /** The resource succeeded: stop retrying and ignore later `online` events. */
    reset() {
      active = false;
      attempts = 0;
    },
    /** The network came back: reset the budget only if this resource is still failing. */
    online() {
      if (!active) return false;
      attempts = 0;
      return true;
    },
  };
}

/** Deterministic stagger so a page of failed assets does not fire in one burst. */
export function retryDelayMs(attempt: number, key = ""): number {
  const base = RETRY_DELAYS_MS[Math.min(Math.max(attempt, 0), RETRY_DELAYS_MS.length - 1)];
  if (!key) return base;
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (Math.imul(hash, 31) + key.charCodeAt(index)) >>> 0;
  }
  return base + (hash % 700);
}

export function retryEpoch() {
  return epoch;
}

export function subscribeOnlineRetry(listener: Listener) {
  listeners.add(listener);
  bindOnlineRetry();
  return () => { listeners.delete(listener); };
}

/** Registers a cache wipe that runs when the connection returns. */
export function onRetryClear(clear: () => void) {
  clearers.add(clear);
  return () => { clearers.delete(clear); };
}

function notify() {
  for (const clear of [...clearers]) {
    try { clear(); } catch { /* A broken cache clearer must not stop the retry. */ }
  }
  for (const listener of [...listeners]) listener();
}

/** Manual trigger, mainly for tests; matches what the `online` event does. */
export function triggerOnlineRetry() {
  epoch += 1;
  notify();
}

function onlineRetry() {
  triggerOnlineRetry();
}

function bindOnlineRetry() {
  if (bound || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  bound = true;
  window.addEventListener("online", onlineRetry);
}

/** Binds the app-wide `online` listener before any error-state subscriber exists. */
export function startOnlineRetry() {
  bindOnlineRetry();
}

/** Cache-busts a URL that has failed before. Data URLs never change. */
export function retryImageUrl(url: string, round: number, bust = true): string {
  if (!url || !bust || round === 0 || url.startsWith("data:")) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}swapper_retry=${round}`;
}

/** Test-only reset so retry state does not bleed between test cases. */
export function resetRetryForTests() {
  epoch = 0;
  bound = false;
  listeners.clear();
  clearers.clear();
}
