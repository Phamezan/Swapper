export type ToastTone = "info" | "success" | "error" | "warn";

export type ToastAction = { label: string; onClick: () => void };

export type ToastItem = {
  id: number;
  tone: ToastTone;
  title: string;
  action?: ToastAction;
};

/** At most this many toasts are visible; the newest sits on top. */
export const MAX_TOASTS = 3;
export const TOAST_DURATION = 5000;

/** Errors that carry an action stay until dismissed; everything else auto-dismisses. */
export function toastAutoDismisses(tone: ToastTone, hasAction: boolean): boolean {
  return !(tone === "error" && hasAction);
}

/** An error with an action stays until the user acts on it. */
export function isActionableToast(item: Pick<ToastItem, "tone" | "action">): boolean {
  return item.tone === "error" && Boolean(item.action);
}

/**
 * Queue order is oldest first, matching DOM append order. When full, the oldest
 * non-actionable toast is evicted; if every slot is actionable, the new toast
 * waits in the queue until a slot frees.
 */
export function pushToast<T extends ToastItem>(queue: readonly T[], item: T, max = MAX_TOASTS): T[] {
  const next = [...queue.filter((entry) => entry.id !== item.id), item];
  if (next.length <= max) return next;
  const evict = next.findIndex((entry) => entry.id !== item.id && !isActionableToast(entry));
  if (evict >= 0) next.splice(evict, 1);
  return next;
}

/** The first `max` queued toasts; anything past that waits for a slot. */
export function visibleToasts<T extends ToastItem>(queue: readonly T[], max = MAX_TOASTS): T[] {
  return queue.slice(0, max);
}
