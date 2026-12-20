import { RankCrest } from "../../runes/RankCrest";
import { Picker } from "../Picker";
import { RANK_PRESETS, rankCodes, type RankPreset } from "./explorerQuery";

const PRESET_CREST: Record<RankPreset, string> = {
  all: "all",
  gold_plus: "gold",
  platinum_plus: "platinum",
  emerald_plus: "emerald",
  diamond_plus: "diamond",
  master_plus: "master",
  challenger: "challenger",
};
// Same preset order as the overlay rank sheet: Gold+ through Challenger, then All ranks.
const PRESET_ORDER: RankPreset[] = ["gold_plus", "platinum_plus", "emerald_plus", "diamond_plus", "master_plus", "challenger", "all"];

/** The overlay's rank presets, using the house picker trigger and rank crests. */
export function TftRankPicker({ value, counts, onChange, disabled }: {
  value: string; counts: Record<string, number> | null; onChange: (rank: string) => void; disabled?: boolean;
}) {
  const options = PRESET_ORDER.flatMap(preset => {
    const info = RANK_PRESETS.find(item => item.value === preset);
    if (!info) return [];
    const total = counts ? rankCodes(info.value).reduce((sum, code) => sum + (counts[code] ?? 0), 0) : undefined;
    return [{
      value: info.value,
      label: info.label,
      icon: <RankCrest tier={PRESET_CREST[info.value]} size={18} mode="desktop" />,
      ...(total === undefined ? {} : { count: total }),
    }];
  });
  return <Picker label="Rank" value={value} defaultValue="all" options={options} onChange={onChange} disabled={disabled}
    triggerClassName="fa-rank-trigger xp-rank-trigger" contentClassName="xp-rank-pop" />;
}
