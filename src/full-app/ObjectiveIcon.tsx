import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useRetryableSource, useRetry } from "../lib/retryReact";

// League's own match-history icons (served by the `objective_icon` command; side-tinted where the client has both).
const FILES: Record<string, [string, string]> = {
  Dragons: ["dragon-100", "dragon-200"], Barons: ["baron-100", "baron-200"], Heralds: ["herald-100", "herald-200"],
  Towers: ["tower-100", "tower-200"], Inhibitors: ["inhibitor-100", "inhibitor-200"], Grubs: ["grub", "grub"],
  // The client has no elder icon of its own in match history; the dragon stands in.
  Elders: ["dragon-100", "dragon-200"],
};
const loaded = new Map<string, Promise<string | null>>();
const load = (name: string) => {
  if (!loaded.has(name)) loaded.set(name, invoke<string>("objective_icon", { name }).catch(() => { loaded.delete(name); return null; }));
  return loaded.get(name)!;
};

export function ObjectiveIcon({ label, side }: { label: string; side: number }) {
  const name = FILES[label]?.[side === 200 ? 1 : 0];
  const retry = useRetry();
  const [src, setSrc] = useState<string | null>(null);
  const img = useRetryableSource([src]);
  useEffect(() => {
    if (!name) return;
    let live = true;
    void load(name).then(url => {
      if (!url) retry.retry(`objective:${name}`);
      else retry.settled();
      if (live) setSrc(url);
    });
    return () => { live = false; };
  }, [name, retry.tick]);
  return img.src ? <img key={img.key} className="md-objective-icon" src={img.src} alt="" onError={img.onError} onLoad={img.onLoad} /> : <span className="md-objective-icon is-text">{label.slice(0, 1)}</span>;
}
