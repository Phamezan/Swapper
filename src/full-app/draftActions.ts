import { invoke } from "@tauri-apps/api/core";
import type { KeystoneBuildView, RunesView, Selection } from "../runes/types";

/** What the champion select page does in League Client. The simulator passes its own, so it never writes there. */
export type DraftActions = {
  hover: (championId: number, banning: boolean) => Promise<unknown>;
  commit: (championId: number, banning: boolean) => Promise<unknown>;
};
export type BuildActions = {
  read: () => Promise<RunesView>;
  runes: (selection: Selection, position: string) => Promise<unknown>;
  spell: (slot: "d" | "f", spellId: number) => Promise<unknown>;
  items: (championId: number, championName: string, build: KeystoneBuildView) => Promise<unknown>;
};

export const CLIENT_DRAFT: DraftActions = {
  hover: (championId, banning) => invoke(banning ? "full_app_hover_ban" : "full_app_hover_champion", { championId }),
  commit: (championId, banning) => invoke(banning ? "full_app_ban" : "full_app_lock_in", { championId }),
};
export const CLIENT_BUILD: BuildActions = {
  read: () => invoke<RunesView>("get_runes"),
  runes: (selection, position) => invoke("apply_rune_page", { selection, presetIndex: null, spells: null, position, enemyChampionId: null, highestWin: false }),
  spell: (slot, spellId) => invoke("apply_spell", { slot, spellId }),
  items: (championId, championName, build) => invoke("import_full_item_build", { championId, championName, build }),
};
