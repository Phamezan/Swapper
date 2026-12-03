// Dev only: never imported by a production build (see DraftPage).
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useDraftState } from "../useDraftState";
import { closeGate, isSimulating, NO_GATE, nextGate } from "./simulatorGate";

/** Outlives the page, so leaving Draft and coming back does not reopen a closed simulator. */
let remembered = NO_GATE;
let watching: Promise<unknown> | null = null;

/** A Practice Tool champion select shows the simulator. It only reads the draft; nothing is written to League. */
export function useSimulatorGate(stage: "draft" | "live" | "idle") {
  const { draft } = useDraftState(stage === "draft" ? "ChampSelect" : "");
  const queueId = stage === "draft" ? draft?.queueId ?? 0 : 0;
  const [gate, setGate] = useState(remembered);
  const now = nextGate(gate, stage, queueId);
  useEffect(() => {
    remembered = now;
    setGate(now);
  }, [now]);
  useEffect(() => {
    watching ??= listen("draft_changed", ({ payload }) => { if (!payload) remembered = NO_GATE; });
    return () => { remembered = { ...remembered, manual: false }; };
  }, []);
  return {
    simulating: isSimulating(now, stage, queueId),
    open: () => setGate({ manual: true, closed: false }),
    close: () => setGate(closeGate(stage)),
  };
}
