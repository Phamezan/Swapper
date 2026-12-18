export type Choices = {
  fullApp: boolean;
  startup: boolean;
  overlay: boolean;
  gold: boolean;
  objectives: boolean;
  skills: boolean;
  deceive: boolean;
  koreanFont: boolean;
  remote: boolean;
};

export const STEP_TITLES = ["How you use Swapper", "In game", "Extras"] as const;
/** Dispatched on `window` by Settings → General to reopen the setup. */
export const RUN_EVENT = "swapper:run-onboarding";

/** The choices that differ from what is already saved; only these are written. */
export function changedKeys(initial: Choices, next: Choices): (keyof Choices)[] {
  return (Object.keys(next) as (keyof Choices)[]).filter(key => initial[key] !== next[key]);
}

export const clampStep = (step: number) => Math.min(STEP_TITLES.length - 1, Math.max(0, step));

/** Where Tab goes inside a trapped list: wraps at either end, otherwise lets the browser advance. */
export function trapTabIndex(currentIndex: number, count: number, shiftKey: boolean): number | null {
  if (count <= 0) return null;
  if (currentIndex < 0) return shiftKey ? count - 1 : 0;
  if (shiftKey && currentIndex === 0) return count - 1;
  if (!shiftKey && currentIndex === count - 1) return 0;
  return null;
}
