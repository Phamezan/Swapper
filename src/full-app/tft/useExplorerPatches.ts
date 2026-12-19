import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { onRetryClear, scheduleRetry } from "../../lib/retry";
import { useRetryTick } from "../../lib/retryReact";
import type { PatchInfo } from "./explorerQuery";

type PatchState = { patches: PatchInfo[] | null; loading: boolean };
let lastKnown: PatchInfo[] | null = null;
onRetryClear(() => { lastKnown = null; });

/** MetaTFT's recent patches, newest first. The second one is the Previous patch choice. */
export function useExplorerPatches(): PatchState {
  const [state, setState] = useState<PatchState>({ patches: lastKnown, loading: true });
  const tick = useRetryTick();
  useEffect(() => {
    let live = true;
    void invoke<PatchInfo[]>("tft_explorer_patches").then(rows => {
      if (rows.length) lastKnown = rows;
      if (live) setState({ patches: rows.length ? rows : lastKnown, loading: false });
    }).catch(() => {
      scheduleRetry();
      if (live) setState({ patches: lastKnown, loading: false });
    });
    return () => { live = false; };
  }, [tick]);
  return state;
}
