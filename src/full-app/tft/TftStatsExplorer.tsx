import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useRetry } from "../../lib/retryReact";
import type { ExplorerRequest } from "../toolsRoute";
import { Notice, Skeleton } from "../ui/States";
import { TftExplorer } from "./TftExplorer";
import type { Assets } from "./model";

// The page unmounts when another page opens; keep the catalog so returning does not
// show the asset skeleton again. The effect still refreshes it in the background.
let rememberedAssets: Assets | null = null;

export default function TftStatsExplorer({ request, onConsumeRequest }: {
  request?: ExplorerRequest | null;
  onConsumeRequest?: (id: number) => void;
} = {}) {
  const [assets, setAssets] = useState<Assets | null>(rememberedAssets);
  const [failed, setFailed] = useState(false);
  const retry = useRetry();
  useEffect(() => {
    let live = true;
    setFailed(false);
    void invoke<Assets>("tft_assets").then(next => { retry.settled(); rememberedAssets = next; if (live) setAssets(next); }, () => {
      retry.retry("assets");
      if (live && !rememberedAssets) setFailed(true);
    });
    return () => { live = false; };
  }, [retry.tick]);
  if (!assets && failed) return <Notice tone="error">The unit and item list didn't load. Reopen the page to try again.</Notice>;
  if (!assets) return <Skeleton label="Loading stats explorer" rows={6} height={48} />;
  return <TftExplorer assets={assets} assetsFailed={false} request={request} onConsumeRequest={onConsumeRequest} />;
}
