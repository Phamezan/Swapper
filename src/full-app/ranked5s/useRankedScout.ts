import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Draft } from "../champ-select-model";
import { isScoutQueue } from "./draft";
import { NO_SCOUT, onAnswer, onCall, onEvent, type ScoutState } from "./scoutState";
import type { RankedScout } from "./types";

const RETRY_MS = 5000;

/** The lookup of a Ranked 5s draft's enemies. `failed` is set while nothing could be read. */
export function useRankedScout(draft: Draft | null): { scout: RankedScout | null; failed: boolean } {
  const enabled = isScoutQueue(draft);
  const [state, setState] = useState<ScoutState>(NO_SCOUT);
  const [failed, setFailed] = useState(false);
  const cells = enabled ? (draft?.enemies ?? []).map(member => member.cellId).join(",") : "";
  const missing = (state.scout?.enemies.length ?? 0) < (draft?.enemies.length ?? 0);
  useEffect(() => {
    if (!enabled) { setState(NO_SCOUT); setFailed(false); return; }
    let live = true;
    const stop = listen<RankedScout>("ranked5s_scout_changed", ({ payload }) => { if (live) setState(current => onEvent(current, payload)); });
    const call = async () => {
      await stop;
      if (!live) return;
      setState(onCall);
      const answer = await invoke<RankedScout | null>("ranked5s_scout");
      if (!live) return;
      setFailed(!answer);
      if (answer) setState(current => onAnswer(current, answer));
    };
    const attempt = () => void call().catch(() => { if (live) setFailed(true); });
    attempt();
    // Names can become visible later, so ask again until every seat has one.
    const timer = missing ? window.setInterval(attempt, RETRY_MS) : undefined;
    return () => { live = false; window.clearInterval(timer); void stop.then(unlisten => unlisten()).catch(() => {}); };
  }, [enabled, cells, missing]);
  return { scout: state.scout, failed: failed && !state.scout };
}
