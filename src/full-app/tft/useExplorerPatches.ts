import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { PatchInfo } from "./explorerQuery";

type PatchState = { patches: PatchInfo[] | null; loading: boolean };
let lastKnown: PatchInfo[] | null = null;

/** MetaTFT's recent patches, newest first. The second one is the Previous patch choice. */
export function useExplorerPatches(): PatchState {
  const [state, setState] = useState<PatchState>({ patches: lastKnown, loading: true });
  useEffect(() => {
    let live = true;
    void invoke<PatchInfo[]>("tft_explorer_patches").then(rows => {
      lastKnown = rows;
      if (live) setState({ patches: rows, loading: false });
    }).catch(() => { if (live) setState({ patches: lastKnown, loading: false }); });
    return () => { live = false; };
  }, []);
  return state;
}
