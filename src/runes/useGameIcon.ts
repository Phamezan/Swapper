import { useEffect, useState } from "react";
import { useRetry, useRetryableSource } from "../lib/retryReact";
import { cachedIcon, loadIcon } from "./iconLoader";

export function useGameIcon(kind: "item" | "rune" | "spell", id: number, mode: "desktop" | "remote") {
  const key = kind + ":" + id;
  const enabled = id > 0 || kind === "rune";
  const retry = useRetry();
  const [loaded, setLoaded] = useState<{ key: string; src: string } | null>(null);
  const local = loaded?.key === key ? loaded.src : cachedIcon(key);
  const src = !enabled ? null : mode === "remote" ? "/api/" + kind + "/icon/" + id : local;
  const image = useRetryableSource([src]);

  useEffect(() => { retry.settled(); }, [key, mode]);
  useEffect(() => {
    if (!enabled || mode !== "desktop" || cachedIcon(key)) return;
    let live = true;
    // The desktop webview cannot reach the LCU. Phone icons use the remote API.
    void loadIcon(key, () =>
      import("@tauri-apps/api/core").then(({ invoke }) => invoke<string>(kind + "_icon", { id })),
    ).then(src => {
      if (!live) return;
      retry.settled();
      setLoaded({ key, src });
    }).catch(() => { if (live) retry.retry(key); });
    return () => { live = false; };
  }, [enabled, id, key, kind, mode, retry.tick]);

  return image;
}
