import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";

/** Shared pinned-comp invoke/listen contract for Comps, Explorer Teams, Tools odds and SmeechBuilder. */
export function useTftPin() {
  const queryClient = useQueryClient();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pinQuery = useQuery({
    queryKey: ["tft_pinned_comp_get"],
    queryFn: () => invoke<string | null>("tft_pinned_comp_get"),
    staleTime: 0,
    retry: false,
  });

  useEffect(() => {
    let active = true;
    const onChanged = listen<string | null>("tft_pinned_comp_changed", event => {
      if (!active) return;
      queryClient.setQueryData(["tft_pinned_comp_get"], event.payload ?? null);
      void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp"] });
    });
    const onCleared = listen("tft_pinned_comp_cleared", () => {
      if (!active) return;
      void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp_get"] });
      void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp"] });
    });
    void onChanged.then(() => {}, () => {});
    void onCleared.then(() => {}, () => {});
    return () => {
      active = false;
      void onChanged.then(unlisten => unlisten()).catch(() => {});
      void onCleared.then(unlisten => unlisten()).catch(() => {});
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
      const wanted = pinned === id ? null : id;
      const result = await invoke<string | null>("tft_pinned_comp_cas", { expected: pinned, wanted });
      const key = { queryKey: ["tft_pinned_comp_get"] };
      await queryClient.cancelQueries(key);
      queryClient.setQueryData(["tft_pinned_comp_get"], result ?? null);
      void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp"] });
    } catch {
      setError("Couldn't update the pinned comp.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [pinned, queryClient]);

  return { pinned, busy: busy || pinQuery.isPending, error: error || readError, setError, togglePin };
}
