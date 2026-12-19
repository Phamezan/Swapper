import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CircleDot } from "@/components/icons/lucide";
import { cachedIcon, loadIcon } from "../runes/iconLoader";
import { scheduleRetry } from "../lib/retry";
import { useRetryableSource, useRetryTick } from "../lib/retryReact";
import type { MomentKind } from "./matchupGuide";
import { momentArt } from "./matchupVodModel";

/** Reuse the recap's objective_icon service; images resolve locally or as data URLs. */
export function MomentIcon({ kind, size = 20 }: { kind?: MomentKind; size?: number }) {
  const art = momentArt(kind);
  const tick = useRetryTick();
  const [loaded, setLoaded] = useState<{ art: string; src: string } | null>(null);
  const src = art?.startsWith("/") ? art : art ? cachedIcon(`objective:${art}`) ?? (loaded?.art === art ? loaded.src : null) : null;
  const img = useRetryableSource([src]);
  useEffect(() => {
    if (!art || art.startsWith("/")) return;
    let live = true;
    void loadIcon(`objective:${art}`, () => invoke<string>("objective_icon", { name: art }))
      .then(src => { if (live) setLoaded({ art, src }); }).catch(() => { scheduleRetry(); });
    return () => { live = false; };
  }, [art, tick]);
  return <span className="mv-kind-icon" data-kind={kind ?? "none"} aria-hidden style={{ width: size, height: size }}>
    {img.src ? <img key={img.key} src={img.src} alt="" onError={img.onError} /> : <CircleDot size={size} />}
  </span>;
}
