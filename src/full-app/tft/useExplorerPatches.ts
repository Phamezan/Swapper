import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { PatchInfo } from "./explorerQuery";

/** MetaTFT's recent patches, newest first. The second one is the Previous patch choice. */
export function useExplorerPatches() {
  const [patches, setPatches] = useState<PatchInfo[] | null>(null);
  useEffect(() => {
    let live = true;
    void invoke<PatchInfo[]>("tft_explorer_patches").then(rows => {
      if (live) setPatches(rows);
    }).catch(() => { if (live) setPatches([]); });
    return () => { live = false; };
  }, []);
  return patches;
}
