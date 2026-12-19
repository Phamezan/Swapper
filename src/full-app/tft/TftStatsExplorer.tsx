import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { scheduleRetry } from "../../lib/retry";
import { useRetryTick } from "../../lib/retryReact";
import { Notice, Skeleton } from "../ui/States";
import { TftExplorer } from "./TftExplorer";
import type { Assets } from "./model";

export default function TftStatsExplorer() {
  const [assets, setAssets] = useState<Assets | null>(null);
  const [failed, setFailed] = useState(false);
  const tick = useRetryTick();
  useEffect(() => {
    let live = true;
    setFailed(false);
    void invoke<Assets>("tft_assets").then(next => { if (live) setAssets(next); }, () => {
      scheduleRetry();
      if (live) setFailed(true);
    });
    return () => { live = false; };
  }, [tick]);
  if (!assets && failed) return <Notice tone="error">The unit and item list didn't load. Reopen the page to try again.</Notice>;
  if (!assets) return <Skeleton label="Loading stats explorer" rows={6} height={48} />;
  return <TftExplorer assets={assets} assetsFailed={false} />;
}
