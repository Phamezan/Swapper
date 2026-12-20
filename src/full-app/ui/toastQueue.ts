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

/** Newest first, capped at `max` visible toasts. */
export function pushToast<T extends ToastItem>(queue: readonly T[], item: T, max = MAX_TOASTS): T[] {
  return [item, ...queue.filter((entry) => entry.id !== item.id)].slice(0, max);
}

/** Errors that carry an action stay until dismissed; everything else auto-dismisses. */
export function toastAutoDismisses(tone: ToastTone, hasAction: boolean): boolean {
  return !(tone === "error" && hasAction);
}
