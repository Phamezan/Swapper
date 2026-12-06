import { RankCrest } from "../runes/RankCrest";
import { crestForTier } from "./buildLogic";
import { Tooltip } from "./ui/Tooltip";
import type { Mmr } from "./types";

const titleCase = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();

/** Swapper's MMR estimate: the average Solo/Duo rank of recent lobbies, with its trend. */
export function MmrLine({ mmr, explain }: { mmr: Mmr; explain: string }) {
  return <Tooltip label={`${explain} The trend compares the average lobby rank in the newer games with the older games in this sample.`}><div className="mmr-line">
    <span className="mmr-line-label">MMR<small>est.</small></span>
    <span className="mmr-line-rank"><RankCrest tier={crestForTier(mmr.tier)} size={24} mode="desktop" />{`${titleCase(mmr.tier)} ${mmr.division}`.trim()}<b>{mmr.lp} LP</b></span>
    {mmr.trend ? <span className={`mmr-line-trend ${mmr.trend > 0 ? "up" : "down"}`}>{mmr.trend > 0 ? "▲" : "▼"} {Math.abs(mmr.trend)} LP</span> : null}
  </div></Tooltip>;
}
