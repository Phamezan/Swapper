import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";

/** Shared pinned-comp invoke/listen contract for the Comps page, Teams tab and Tools odds. */
export function useTftPin() {
  const queryClient = useQueryClient();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pinQuery = useQuery({
    queryKey: ["tft_pinned_comp_get"],
    queryFn: () => invoke<string | null>("tft_pinned_comp_get"),
    staleTime: 0,
  });

  useEffect(() => {
    let active = true;
    const stop = listen("tft_pinned_comp_cleared", () => {
      if (active) void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp_get"] });
    });
    void stop.then(() => {}, () => {});
    return () => {
      active = false;
      void stop.then(unlisten => unlisten()).catch(() => {});
    };
  }, [queryClient]);

  const pinned = pinQuery.data ?? null;
  const readError = pinQuery.isError ? "Couldn't read the pinned comp." : "";

  const togglePin = useCallback(async (id: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await invoke("tft_pinned_comp_set", { id: pinned === id ? null : id });
      await queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp_get"] });
    } catch {
      setError("Couldn't update the pinned comp.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [pinned, queryClient]);

  return { pinned, busy: busy || pinQuery.isPending, error: error || readError, setError, togglePin };
}
