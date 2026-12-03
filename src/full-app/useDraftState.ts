import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Draft } from "./champ-select-model";

export type DraftState = { draft: Draft | null; at: number; supported: boolean | null; pickable: Set<number> };

/** League's draft while the client is in champion select. */
export function useDraftState(phase: string | undefined): DraftState {
  const [draft, setDraft] = useState<{ value: Draft; at: number } | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [pickable, setPickable] = useState(new Set<number>());
  useEffect(() => {
    let live = true;
    let received = false;
    setPickable(new Set());
    setSupported(null);
    const stop = listen<Draft | null>("draft_changed", ({ payload }) => {
      received = true;
      if (live && payload?.supported != null) setSupported(payload.supported);
      if (live) setDraft(payload ? { value: payload, at: Date.now() } : null);
    });
    if (phase === "ChampSelect") void stop.then(() => invoke<Draft>("full_app_draft")).then(value => {
      if (!live) return;
      if (value.supported != null) setSupported(value.supported);
      setPickable(new Set(value.pickable ?? []));
      if (!received) setDraft({ value, at: Date.now() });
    }).catch(() => { if (live && !received) setDraft(null); });
    else setDraft(null);
    return () => { live = false; void stop.then(unlisten => unlisten()); };
  }, [phase]);
  // Owned and free champions don't depend on whose turn it is; the list also hides the rest
  // from suggestions, so it is kept for the whole draft and refetched until the client fills it.
  useEffect(() => {
    if (!draft || pickable.size) return;
    let live = true;
    void invoke<Draft>("full_app_draft").then(value => { if (live) setPickable(new Set(value.pickable ?? [])); }).catch(() => {});
    return () => { live = false; };
  }, [draft?.value.canLock, !draft]);
  return { draft: draft?.value ?? null, at: draft?.at ?? 0, supported, pickable };
}
