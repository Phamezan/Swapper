import { useEffect, useState, type ReactNode } from "react";
import { cachedIcon, loadIcon } from "./iconLoader";
import { Tooltip } from "../full-app/ui/Tooltip";
import { scheduleRetry } from "../lib/retry";
import { useRetryableSource, useRetryTick } from "../lib/retryReact";
// Bundled: the release CSP blocks remote image hosts.
import unknownIcon from "../assets/champion-unknown.png";

type Props = {
  id: number;
  name?: string;
  mode: "desktop" | "remote";
  /** Richer tooltip body; defaults to the name. */
  tip?: ReactNode;
};

/** Champion portrait from the League client's game data: proxied on the phone,
 *  fetched over IPC in the desktop flyout. Shows a muted square until it loads. */
export function ChampionIcon({ id, name, mode, tip }: Props) {
  const key = `champion:${id}`;
  const tick = useRetryTick();
  const [src, setSrc] = useState<string | null>(() =>
    mode === "remote" && id > 0 ? `/api/champion/icon/${id}` : cachedIcon(key) ?? null,
  );
  const img = useRetryableSource([src]);

  useEffect(() => {
    if (id <= 0) {
      setSrc(null);
      return;
    }
    if (mode !== "desktop") {
      setSrc(`/api/champion/icon/${id}`);
      return;
    }
    const cached = cachedIcon(key);
    if (cached) {
      setSrc(cached);
      return;
    }
    let live = true;
    // Show the placeholder, not the previous champion, until this one loads.
    setSrc(null);
    void loadIcon(key, () =>
      import("@tauri-apps/api/core").then(({ invoke }) => invoke<string>("champion_icon", { id })),
    )
      .then((data) => {
        if (live) setSrc(data);
      })
      .catch(() => {
        scheduleRetry();
        if (live) setSrc(null);
      });
    return () => {
      live = false;
    };
  }, [id, key, mode, tick]);

  if (id === -1) return <img className="champion-icon" src={unknownIcon} alt={name ?? ""} loading="lazy" draggable={false} />;
  if (!img.src) return <Tooltip label={name} content={tip}><span className="champion-icon-fallback" role={name ? "img" : undefined} aria-label={name} aria-hidden={!name} /></Tooltip>;
  return <Tooltip label={name} content={tip}><img key={img.key} className="champion-icon" src={img.src} alt={name ?? ""} loading="lazy" draggable={false} onError={img.onError} /></Tooltip>;
}
