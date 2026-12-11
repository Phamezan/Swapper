const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Index the radiogroup selects for a key (arrows wrap, Home/End jump), or null when the key does nothing. */
export function nextGameIndex(count: number, current: number, key: string): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return key in STEP ? (current + STEP[key] + count) % count : null;
}
