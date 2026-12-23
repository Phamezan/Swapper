import { addUnit, requireThreeItems, type Question } from "./tft/explorerQuery";

export type ExplorerVariant = "3 star" | "2 star" | "with 3 items";
export type ExplorerRequest = { id: number; unitId: string; variant?: ExplorerVariant };

/** Builds a Stats explorer question from a champion row or one of its variants. */
export function explorerQuestion(base: Question, unitId: string, variant?: ExplorerVariant): Question {
  if (variant === "with 3 items") return requireThreeItems(base, unitId);
  if (variant === "3 star") return addUnit(base, unitId, 3);
  if (variant === "2 star") return addUnit(base, unitId, 2);
  return addUnit(base, unitId);
}

/** A page the palette asked for, split into its route and any deep-link tail. */
export function paletteRoute(page: string): { page: string; table?: string; explorer?: { unitId: string; variant?: ExplorerVariant } } {
  if (page.startsWith("TFT Tools:")) return { page: "TFT Tools", table: page.slice("TFT Tools:".length) };
  if (page.startsWith("TFT Stats explorer:")) {
    const [unitId, ...rest] = page.slice("TFT Stats explorer:".length).split(":");
    const variant = rest.join(":") as ExplorerVariant | "";
    return { page: "TFT Stats explorer", explorer: { unitId, variant: variant || undefined } };
  }
  return { page };
}
