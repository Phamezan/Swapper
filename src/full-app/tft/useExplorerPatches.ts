import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { onRetryClear } from "../../lib/retry";
import { useRetry } from "../../lib/retryReact";
import type { PatchInfo } from "./explorerQuery";

type PatchState = { patches: PatchInfo[] | null; loading: boolean };
let lastKnown: PatchInfo[] | null = null;
onRetryClear(() => { lastKnown = null; });

/** MetaTFT's recent patches, newest first. The second one is the Previous patch choice. */
export function useExplorerPatches(): PatchState {
  const [state, setState] = useState<PatchState>({ patches: lastKnown, loading: true });
  const retry = useRetry();
  useEffect(() => {
    let live = true;
    void invoke<PatchInfo[]>("tft_explorer_patches").then(rows => {
      retry.settled();
      if (rows.length) lastKnown = rows;
      if (live) setState({ patches: rows.length ? rows : lastKnown, loading: false });
    }).catch(() => {
      retry.retry("patches");
      if (live) setState({ patches: lastKnown, loading: false });
    });
    return () => { live = false; };
  }, [retry.tick]);
  return state;
}
