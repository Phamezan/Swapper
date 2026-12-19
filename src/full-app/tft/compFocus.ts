/** Lead actionable control for a comp in card, compact and strip views. */
export const COMP_CONTROL_SELECTOR = ".tft-open-card, .tft-chip-lead, .tft-chip, .tft-guide-row";

/** Controls that can start a comp detail view; variant controls fall back to the lead control on return. */
export const COMP_ORIGIN_SELECTORS = [".tft-open-card", ".tft-chip-sub", ".tft-chip-lead", ".tft-chip", ".tft-guide-subrow", ".tft-guide-row"] as const;

export function pickCompControl<T>(origin: string | null | undefined, query: (selector: string) => T | null): T | null {
  if (origin) {
    const exact = query(origin);
    if (exact) return exact;
  }
  return query(COMP_CONTROL_SELECTOR);
}
