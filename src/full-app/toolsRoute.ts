import { addUnit, emptyQuestion, requireThreeItems, type Question } from "./tft/explorerQuery";
import type { Assets } from "./tft/model";

/** A Tools table the palette asked for. TftTools reads it once on mount, then it is cleared. */
let pendingTable: string | null = null;
export const requestToolsTable = (id: string) => { pendingTable = id; };
export const takeToolsTable = () => { const id = pendingTable; pendingTable = null; return id; };

/** A Stats explorer question the palette asked for, from a champion row or one of its variants. */
let pendingQuestion: Question | null = null;
export const requestExplorer = (unitId: string, variant?: "3 star" | "2 star" | "with 3 items") => {
  const base = emptyQuestion;
  if (variant === "with 3 items") pendingQuestion = requireThreeItems(base, unitId);
  else if (variant === "3 star") pendingQuestion = addUnit(base, unitId, 3);
  else if (variant === "2 star") pendingQuestion = addUnit(base, unitId, 2);
  else pendingQuestion = requireThreeItems(addUnit(base, unitId), unitId);
};
export const takeExplorer = () => { const question = pendingQuestion; pendingQuestion = null; return question; };

/** A page the palette asked for, split into its route and any deep-link tail. */
export function paletteRoute(page: string, assets: Assets | null): { page: string; table?: string; explorer?: { unitId: string; variant?: "3 star" | "2 star" | "with 3 items" } } {
  if (page.startsWith("TFT Tools:")) return { page: "TFT Tools", table: page.slice("TFT Tools:".length) };
  if (page.startsWith("TFT Stats explorer:")) {
    const [unitId, ...rest] = page.slice("TFT Stats explorer:".length).split(":");
    const variant = rest.join(":") as "3 star" | "2 star" | "with 3 items" | "";
    void assets;
    return { page: "TFT Stats explorer", explorer: { unitId, variant: variant || undefined } };
  }
  return { page };
}
