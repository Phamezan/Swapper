import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cachedIcon, loadIcon } from "../runes/iconLoader";
import { scheduleRetry } from "../lib/retry";
import { useRetryTick } from "../lib/retryReact";
import { Slot } from "./ui/Slot";

export function GuideItem({ id, size = 26, label }: { id: number; size?: number; label?: string }) {
  const key = `item:${id}`;
  const tick = useRetryTick();
  const [known, setKnown] = useState(() => ({ id, ready: !!cachedIcon(key) }));
  useEffect(() => {
    if (id <= 0) return;
    let live = true;
    void loadIcon(key, () => invoke<string>("item_icon", { id }))
      .then(icon => { if (live) setKnown({ id, ready: !!icon }); })
      .catch(() => { scheduleRetry(); if (live) setKnown({ id, ready: false }); });
    return () => { live = false; };
  }, [id, key, tick]);
  return id > 0 && known.id === id && known.ready ? <Slot kind="item" id={id} size={size} label={label} /> : null;
}
