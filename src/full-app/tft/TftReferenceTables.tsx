import { useState } from "react";
import { Heart, Trash2 } from "@/components/icons/lucide";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { useRetryableSource } from "../../lib/retryReact";
import { CHEAT_CODE_PATCH, CHEAT_CODE_STAGES } from "./cheatCodeData";
import {
  CHEAT_CODE_TIER_LABELS, cheatCodeBeats, cheatCodePatchNote, cheatTierRewards,
  type CheatCodeTier,
} from "./cheatCodeModel";
import buyChampionIcon from "./cheatIcons/buy-champion.png";
import buyXpIcon from "./cheatIcons/buy-xp.png";
import rollIcon from "./cheatIcons/roll.png";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "./augmentLootData";
import { COST_ICONS, LOOT_ICONS, lootReward } from "./lootIcons";
import type { Assets } from "./model";
import { lootRowId, soloRoundId } from "./toolsSearch";
import { PlayerDamage } from "./PlayerDamage";
import { TOOLS_PATCH } from "./toolsData";

export const CHEAT_CODE_TIERS = [
  { id: "silver", label: "Silver", icon: "https://assets.tftacademy.com/augments/DA_CheatCode.webp" },
  { id: "gold", label: "Gold", icon: "https://assets.tftacademy.com/augments/DA_CheatCodeGold.webp" },
  { id: "prismatic", label: "Prismatic", icon: "https://assets.tftacademy.com/augments/DA_CheatCodePrismatic.webp" },
] as const;

const ACTIONS = {
  roll: { label: "Roll", icon: rollIcon },
  buy: { label: "Buy", icon: buyChampionIcon },
  xp: { label: "XP", icon: buyXpIcon },
  sell: { label: "Sell", icon: null },
} as const;

type CheatAction = keyof typeof ACTIONS;
type Reward = (typeof CHEAT_CODE_STAGES)[number]["rewards"][number][number];

function ActionIcon({ action, size = 16 }: { action: CheatAction; size?: number }) {
  const { icon } = ACTIONS[action];
  return icon
    ? <RetryImg className="tool-cheat-action-icon" src={icon} width={size} height={size} alt="" />
    : <Trash2 className="tool-cheat-action-icon" size={size} aria-hidden trigger="manual" />;
}

function RewardIcon({ reward }: { reward: Reward }) {
  const icon = reward.kind === "champion" ? COST_ICONS[reward.cost - 1] : LOOT_ICONS[reward.kind];
  const img = useRetryableSource([icon]);
  const name = reward.kind === "champion" ? `random ${reward.cost}-cost champion`
    : reward.kind === "component" ? "random component" : "gold";
  const fallback = reward.kind === "champion" ? `${reward.cost}-cost` : reward.kind === "component" ? "Comp." : "Gold";
  const label = `${reward.count} ${name}${reward.count > 1 && reward.kind !== "gold" ? "s" : ""}`;
  return <Tooltip label={label}>
    <span className="tool-code-reward" tabIndex={0} role="img" aria-label={label}>
      {img.src ? <img key={img.key} src={img.src} alt="" onError={img.onError} onLoad={img.onLoad} /> : <span aria-hidden>{fallback}</span>}
      <span aria-hidden>×{reward.count}</span>
    </span>
  </Tooltip>;
}

export function CheatCodeTable() {
  const [tier, setTier] = useState<CheatCodeTier>(1);
  const tierLabel = CHEAT_CODE_TIER_LABELS[tier];
  const patchNote = cheatCodePatchNote(CHEAT_CODE_PATCH, TOOLS_PATCH);
  return <div className="tool-cheat">
    {patchNote && <p className="tool-code-note">{patchNote}</p>}
    <div className="tool-cheat-head">
      <div className="tool-cheat-tier" role="group" aria-label="Cheat Code augment tier">
        {CHEAT_CODE_TIERS.map(({ label, icon }, index) => <button type="button" key={label}
          data-tier={index} aria-pressed={tier === index} onClick={() => setTier(index as CheatCodeTier)}>
          <RetryImg src={icon} alt="" />
          <span className={index === 2 ? "ui-tier-prismatic" : undefined}>{label}</span>
        </button>)}
      </div>
    </div>
    <table className="tool-cheat-table">
      <thead><tr><th scope="col">Stage</th><th scope="col">Chance and code</th><th scope="col">{tierLabel} reward</th></tr></thead>
      <tbody>{CHEAT_CODE_STAGES.map(stageData => <tr key={stageData.stage}>
        <th scope="row">{stageData.stage}</th>
        <td>{stageData.codes.map(({ steps, chance }, codeIndex) => <div className="tool-cheat-code" key={codeIndex}>
          <span className="tool-cheat-chance">{Math.round(chance)}%</span>
          <div className="tool-cheat-steps">
            {cheatCodeBeats(steps).map(beat => <ol key={beat.label} start={beat.start + 1}>
              {beat.steps.map(step => {
                const action = step.action as CheatAction;
                return <li key={step.index} data-action={action}><ActionIcon action={action} />{ACTIONS[action].label}</li>;
              })}
            </ol>)}
          </div>
        </div>)}</td>
        <td><div className="tool-cheat-reward">
          {cheatTierRewards(stageData, tier).map(reward => <RewardIcon key={`${reward.kind}-${"cost" in reward ? reward.cost : ""}-${reward.count}`} reward={reward} />)}
        </div></td>
      </tr>)}</tbody>
    </table>
    <p className="tool-code-note">From Stage 6, the two codes alternate after the first draw.</p>
  </div>;
}

type AugmentLoot = (typeof AUGMENT_LOOT)[number];
const ACADEMY_ASSETS = "https://assets.tftacademy.com";

function LootArt({ src }: { src?: string }) {
  return <RetryImg src={src} alt="" />;
}

export function AugmentLootTable({ sheet, assets, matches }: {
  sheet: AugmentLoot; assets: Assets | null; matches?: ReadonlySet<string>;
}) {
  const firstColumn = sheet.id === "backline-blueprint" || sheet.id === "frontline-foundation" ? "Champion"
    : sheet.id.includes("roll") || sheet.id === "expected-unexpectedness" ? "Dice result" : "Condition";
  const tone = sheet.tier === 3 ? "ui-tier-prismatic" : undefined;
  // Mirrored by showOdds in scripts/build-tft-overlay-tools.mjs and has_odds in src-tauri/src/overlay/render/tft/paint/sheets.rs.
  // Owner's choice (2026-12-18): Expected Unexpectedness ("Sum unknown") hides Odds despite its 3% Jackpot rows.
  const showOdds = sheet.groups.every(({ rows }) => rows.every(row => row.chance !== null && !/unknown/i.test(row.condition)));
  const columns = [firstColumn, ...(showOdds ? ["Odds"] : []), "Rewards"];
  return <>
    {showOdds && sheet.note && <p className="tool-loot-note">{sheet.note}</p>}
    <table className="tool-table tool-loot-sheet" aria-label={`${sheet.title} rewards`} data-tier={sheet.tier}>
      <colgroup><col className="tool-loot-condition" />{showOdds && <col className="tool-loot-chance" />}<col /></colgroup>
      <thead><tr>
        {columns.map(heading => <th key={heading} scope="col">
          <span className={tone}>{heading}</span>
        </th>)}
      </tr></thead>
      {sheet.groups.map(({ stage, rows }) => <tbody key={stage}>
        <tr className="tool-loot-band"><th scope="rowgroup" colSpan={columns.length}>Stage {stage}</th></tr>
        {rows.map((row, index) => {
          const id = lootRowId(sheet.id, stage, index);
          const unit = "unit" in row ? assets?.champions[row.unit] : undefined;
          return <tr key={id} id={id} data-selected={matches?.has(id)}>
            <th scope="row">
              <span className="tool-loot-token">
                {"unit" in row && <LootArt src={unit?.icon_url ?? `${ACADEMY_ASSETS}/champions/champion_icons/${row.unit}.webp`} />}
                {/* "Sum unknown" shows as "–", like the overlay's condition in scripts/build-tft-overlay-tools.mjs. */}
                <span>{unit?.name ?? (row.condition === "Sum unknown" ? "–" : row.condition)}{"stars" in row && row.stars === 2 && <small>2-star</small>}</span>
              </span>
            </th>
            {showOdds && <td>{row.chance === null ? "Unknown" : `${sheet.id === "call-to-chaos" ? "≈" : ""}${Number(row.chance.toFixed(2))}%`}</td>}
            <td>
              <div className="tool-loot-bundle">
                {"emblem" in row ? <span className="tool-loot-token">
                  <LootArt src={assets?.items[row.emblem]?.icon_url ?? `${ACADEMY_ASSETS}/items/${row.emblem}.webp`} />
                  <span>{row.emblemName}</span>
                </span> : row.rewards.map(reward => {
                  const { kind, count } = reward;
                  const { icon, label } = lootReward(kind);
                  const amount = "maxCount" in reward ? `${count}–${reward.maxCount}` : count;
                  return <span className="tool-loot-token" key={kind}>
                    {kind === "boardHealth" ? <Heart size={20} aria-hidden trigger="manual" /> : <LootArt src={icon} />}
                    <span>{kind === "boardHealth" ? `+${amount}` : `${amount}×`} {label}</span>
                  </span>;
                })}
                {!row.rewards.length && <span>Unknown</span>}
              </div>
            </td>
          </tr>;
        })}
      </tbody>)}
    </table>
  </>;
}

export function SoloCostTable({ assets, matches }: { assets: Assets | null; matches?: ReadonlySet<string> }) {
  return <table className="tool-table tool-loot-sheet tool-solo-sheet" aria-label="Solo 1-cost clears by round">
    <thead><tr><th scope="col">PvE round</th><th scope="col">Solo champions</th><th scope="col">Placement</th></tr></thead>
    {SOLO_ROUNDS.map(({ stage, clears }) => {
      const id = soloRoundId(stage);
      return <tbody key={id} id={id}>
        {clears?.length ? clears.map(({ unit, name, placement }, index) => <tr key={unit} id={`${id}-${unit}`}
          data-selected={matches?.has(id) || matches?.has(`${id}-${unit}`)}>
          {index === 0 && <th className="tool-loot-band" scope="rowgroup" rowSpan={clears.length}>Stage {stage}</th>}
          <td><span className="tool-loot-token">
            <LootArt src={assets?.champions[unit]?.icon_url ?? `${ACADEMY_ASSETS}/champions/champion_icons/${unit}.webp`} />
            {name}
          </span></td><td>{placement}</td>
        </tr>) : <tr data-selected={matches?.has(id)}>
          <th className="tool-loot-band" scope="row">Stage {stage}</th>
          <td>{clears ? "None" : "Unknown"}</td><td>{clears ? "—" : "Unknown"}</td>
        </tr>}
      </tbody>;
    })}
  </table>;
}

export function PlayerDamageTables() {
  // Opens on a worked example, so the sum explains itself.
  const [picked, setPicked] = useState<{ stage: number; units?: number }>({ stage: 4, units: 3 });
  return <PlayerDamage {...picked} onPick={(stage, units) => setPicked({ stage, units })} />;
}
