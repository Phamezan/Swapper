/** Shared recovery for assets and data that failed while the network was down.
 *  A failed image or request schedules a short backoff retry, and the browser
 *  `online` event retries everything at once. Mirrored by the overlay TFT
 *  loader retry in `src-tauri/src/overlay/render/tft/data.rs`. */
export const RETRY_DELAYS_MS = [1_500, 4_000, 10_000, 30_000] as const;

type Listener = () => void;

let epoch = 0;
let step = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let bound = false;
const listeners = new Set<Listener>();
const clearers = new Set<() => void>();

/** The current retry generation. Components re-key failed elements off it. */
export function retryEpoch() {
  return epoch;
}

export function subscribeRetry(listener: Listener) {
  listeners.add(listener);
  bindOnlineRetry();
  return () => { listeners.delete(listener); };
}

/** Registers a cache wipe that runs before the next retry generation. */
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

export function triggerRetry() {
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
  epoch += 1;
  notify();
}

function onlineRetry() {
  step = 0;
  triggerRetry();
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

/** Schedules one backoff generation while a failure remains. */
export function scheduleRetry() {
  if (timer !== undefined) return;
  const delay = RETRY_DELAYS_MS[Math.min(step, RETRY_DELAYS_MS.length - 1)];
  step += 1;
  timer = setTimeout(() => {
    timer = undefined;
    epoch += 1;
    notify();
  }, delay);
  (timer as { unref?: () => void }).unref?.();
}

/** Cache-busts a URL that has failed before. Data URLs never change. */
export function retryImageUrl(url: string, epoch: number, bust = true): string {
  if (!url || !bust || epoch === 0 || url.startsWith("data:")) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}swapper_retry=${epoch}`;
}

/** Test-only reset so retry state does not bleed between test cases. */
export function resetRetryForTests() {
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
  epoch = 0;
  step = 0;
  bound = false;
  listeners.clear();
  clearers.clear();
}
