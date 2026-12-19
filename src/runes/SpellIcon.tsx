import { useEffect, useState } from "react";
import { cachedIcon, loadIcon } from "./iconLoader";
import { useRetryableSource, useRetry } from "../lib/retryReact";

type Props = {
  id: number;
  mode: "desktop" | "remote";
  className?: string;
};

/** Summoner-spell art from the League client's game data: proxied on the
 *  phone, fetched over IPC in the desktop flyout, like the rune icons. */
export function SpellIcon({ id, mode, className }: Props) {
  const key = `spell:${id}`;
  const retry = useRetry();
  const [src, setSrc] = useState<string | null>(() =>
    mode === "remote" && id > 0 ? `/api/spell/icon/${id}` : cachedIcon(key) ?? null,
  );
  const img = useRetryableSource([src]);

  useEffect(() => {
    if (id <= 0) {
      setSrc(null);
      return;
    }
    if (mode !== "desktop") {
      setSrc(`/api/spell/icon/${id}`);
      return;
    }
    const cached = cachedIcon(key);
    if (cached) {
      setSrc(cached);
      return;
    }
    let live = true;
    void loadIcon(key, () =>
      import("@tauri-apps/api/core").then(({ invoke }) => invoke<string>("spell_icon", { id })),
    )
      .then((data) => {
        retry.settled();
        if (live) setSrc(data);
      })
      .catch(() => { retry.retry(key); });
    return () => {
      live = false;
    };
  }, [id, key, mode, retry.tick]);

  if (id <= 0 || !img.src) return <span className={`spell-icon-fallback ${className ?? ""}`} aria-hidden />;
  return <img key={img.key} className={`spell-icon ${className ?? ""}`} src={img.src} alt="" loading="lazy" draggable={false} onError={img.onError} onLoad={img.onLoad} />;
}
