import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRetry } from "../../lib/retryReact";

/** Shared pinned-comp invoke/listen contract for the Comps page, Teams tab and Tools odds. */
export function useTftPin() {
  const revision = useRef(0);
  const pending = useRef(false);
  const [pinned, setPinned] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const retry = useRetry();

  const readPin = useCallback(async () => {
    const current = ++revision.current;
    try {
      const id = await invoke<string | null>("tft_pinned_comp_get");
      retry.settled();
      if (revision.current === current) setPinned(id);
    } catch {
      retry.retry("pin");
      if (revision.current === current) setError("Couldn't read the pinned comp.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const stop = listen("tft_pinned_comp_cleared", () => { if (active) void readPin(); });
    const initialize = async () => {
      if (!active) return;
      await readPin();
      if (active) setBusy(false);
    };
    void stop.then(initialize, initialize);
    return () => {
      active = false;
      revision.current++;
      void stop.then(unlisten => unlisten()).catch(() => {});
    };
  }, [readPin, retry.tick]);

  const togglePin = useCallback(async (id: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await invoke("tft_pinned_comp_set", { id: pinned === id ? null : id });
      await readPin();
    } catch {
      setError("Couldn't update the pinned comp.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [pinned, readPin]);

  return { pinned, busy, error, setError, togglePin };
}
