/** Pure Comps data types and labels. No IO. */
export const ROLES = ["top", "jungle", "mid", "bot", "support"] as const;
export type Role = (typeof ROLES)[number];

export type CompOption = { championId: number; name: string; core?: boolean };
export type CompSlot = { role: Role; options: CompOption[]; draftOrder: "Pick early" | "Flexible" | "Hold for last" | "Pick together" };
export type ComboKind = "combo" | "poke" | "weakside" | "style";
export type ComboAbilityKey = "P" | "Q" | "W" | "E" | "R";
export type ComboChainStep = { champion: number; key: ComboAbilityKey };
export type ComboText = { id: string; kind: ComboKind; text: string; chain?: ComboChainStep[] };
export type CounterVerdict = "keep" | "conditional" | "drop";
/** A support class, or the one champion id the pick needs beside it. */
export type CounterNeed = { support?: "enchanter" | number };
export type CounterText = { id: string; verdict: CounterVerdict; need?: CounterNeed; text?: string };
export type Variation = { id: string; style: string; name: string; tags: string[]; power: { early: number; mid: number; late: number }; weakAgainst: string[]; slots: CompSlot[]; tips: string[]; proExamples: { title: string; tournament: string; detail: string; result?: string; vod?: string; vodStart?: number }[]; sources: string[] };

export function peakLabel(v: Variation): string {
  const { early, mid, late } = v.power;
  const peak = Math.max(early, mid, late);
  return peak === late ? "Strong late game" : peak === mid ? "Strong mid game" : "Strong early game";
}
