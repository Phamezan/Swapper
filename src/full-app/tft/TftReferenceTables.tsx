import { useState } from "react";
import { ChevronUp, Heart, RefreshCw, Trash2 } from "@/components/icons/lucide";
import { adaptSnapIcon } from "@/components/icons/adapt";
import { UserPlusIcon } from "@/components/icons/user-plus-icon";
import { Tooltip } from "../ui/Tooltip";
import { CHEAT_CODE_STAGES } from "./cheatCodeData";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "./augmentLootData";
import { COST_ICONS, LOOT_ICONS, lootReward } from "./lootIcons";
import type { Assets } from "./model";
import { lootRowId, soloRoundId } from "./toolsSearch";
import { STAGE_DAMAGE, SURVIVOR_DAMAGE } from "./toolsData";

export const CHEAT_CODE_TIERS = [
  { label: "I", icon: "https://assets.tftacademy.com/augments/DA_CheatCode.webp" },
  { label: "II", icon: "https://assets.tftacademy.com/augments/DA_CheatCodeGold.webp" },
  { label: "III", icon: "https://assets.tftacademy.com/augments/DA_CheatCodePrismatic.webp" },
];

const ACTIONS = {
  roll: { label: "Roll the shop", Icon: RefreshCw },
  buy: { label: "Buy a champion", Icon: adaptSnapIcon(UserPlusIcon, "UserPlus") },
  xp: { label: "Buy XP", Icon: ChevronUp },
  sell: { label: "Sell a champion", Icon: Trash2 },
};

type Reward = (typeof CHEAT_CODE_STAGES)[number]["rewards"][number][number];

function RewardIcon({ reward }: { reward: Reward }) {
  const [unavailable, setUnavailable] = useState(false);
  const icon = reward.kind === "champion" ? COST_ICONS[reward.cost - 1] : LOOT_ICONS[reward.kind];
  const name = reward.kind === "champion" ? `random ${reward.cost}-cost champion`
    : reward.kind === "component" ? "random component" : "gold";
  const fallback = reward.kind === "champion" ? `${reward.cost}-cost` : reward.kind === "component" ? "Comp." : "Gold";
  const label = `${reward.count} ${name}${reward.count > 1 && reward.kind !== "gold" ? "s" : ""}`;
  return <Tooltip label={label}>
    <span className="tool-code-reward" tabIndex={0} role="img" aria-label={label}>
      {unavailable ? <span aria-hidden>{fallback}</span> : <img src={icon} alt="" onError={() => setUnavailable(true)} />}
      <span aria-hidden>×{reward.count}</span>
    </span>
  </Tooltip>;
}

export function CheatCodeTable() {
  return <>
    <ul className="tool-code-legend" aria-label="Cheat Code actions">
      {Object.entries(ACTIONS).map(([action, { label, Icon }]) => <li key={label}>
        <span className="tool-code-step" data-action={action}><Icon size={16} aria-hidden trigger="manual" /></span>{label}
      </li>)}
    </ul>
    <table className="tool-table tool-code-table" aria-label="Cheat Code sequences and rewards by stage">
      <colgroup><col className="tool-code-stage" /><col className="tool-code-chance" /><col /><col className="tool-code-tier" span={3} /></colgroup>
      <thead><tr>
        <th scope="col">Stage</th><th scope="col">Chance</th><th scope="col">Code</th>
        {CHEAT_CODE_TIERS.map(({ label }, index) => <th scope="col" key={label} aria-label={`Cheat Code ${label} reward`} data-augment-tier={index + 1}>
          <span className={index === 2 ? "ui-tier-prismatic" : undefined}>{label}</span></th>)}
      </tr></thead>
      {CHEAT_CODE_STAGES.map(({ stage, codes, rewards }) => <tbody key={stage}>
        {codes.map(({ steps, chance }, index) => <tr key={steps.join("-")}>
          {index === 0 && <th scope="rowgroup" rowSpan={codes.length}>{stage}</th>}
          <td className="tool-code-percent">{Number(chance.toFixed(1))}%</td>
          <td className="tool-code-sequence"><ol aria-label="Actions in order">
            {steps.map((step, position) => {
              const { label, Icon } = ACTIONS[step];
              return <li className="tool-code-step" data-action={step} key={position}><Icon size={16} aria-hidden trigger="manual" /><span className="sr-only">{label}</span></li>;
            })}
          </ol></td>
          {index === 0 && rewards.map((bundle, tier) => <td className="tool-code-payout" key={CHEAT_CODE_TIERS[tier].label} rowSpan={codes.length}>
            <div>{bundle.map(reward => <RewardIcon key={reward.kind} reward={reward} />)}</div>
          </td>)}
        </tr>)}
      </tbody>)}
    </table>
    <p className="tool-code-note">From Stage 6, the two codes alternate after the first draw.</p>
  </>;
}

type AugmentLoot = (typeof AUGMENT_LOOT)[number];
const ACADEMY_ASSETS = "https://assets.tftacademy.com";

function LootArt({ src }: { src?: string }) {
  return src && <img src={src} alt="" onError={event => { event.currentTarget.hidden = true; }} />;
}

export function AugmentLootTable({ sheet, assets, matches }: {
  sheet: AugmentLoot; assets: Assets | null; matches?: ReadonlySet<string>;
}) {
  const firstColumn = sheet.id === "backline-blueprint" || sheet.id === "frontline-foundation" ? "Champion"
    : sheet.id.includes("roll") || sheet.id === "expected-unexpectedness" ? "Dice result" : "Condition";
  const tone = sheet.tier === 3 ? "ui-tier-prismatic" : undefined;
  return <>
    {sheet.note && <p className="tool-loot-note">{sheet.note}</p>}
    <table className="tool-table tool-loot-sheet" aria-label={`${sheet.title} rewards`} data-tier={sheet.tier}>
      <colgroup><col className="tool-loot-condition" /><col className="tool-loot-chance" /><col /></colgroup>
      <thead><tr>
        {[firstColumn, "Odds", "Rewards"].map(heading => <th key={heading} scope="col">
          <span className={tone}>{heading}</span>
        </th>)}
      </tr></thead>
      {sheet.groups.map(({ stage, rows }) => <tbody key={stage}>
        <tr className="tool-loot-band"><th scope="rowgroup" colSpan={3}>Stage {stage}</th></tr>
        {rows.map((row, index) => {
          const id = lootRowId(sheet.id, stage, index);
          const unit = "unit" in row ? assets?.champions[row.unit] : undefined;
          return <tr key={id} id={id} data-selected={matches?.has(id)}>
            <th scope="row">
              <span className="tool-loot-token">
                {"unit" in row && <LootArt src={unit?.icon_url ?? `${ACADEMY_ASSETS}/champions/champion_icons/${row.unit}.webp`} />}
                <span>{unit?.name ?? row.condition}{"stars" in row && row.stars === 2 && <small>2-star</small>}</span>
              </span>
            </th>
            <td>{row.chance === null ? "Unknown" : `${sheet.id === "call-to-chaos" ? "≈" : ""}${Number(row.chance.toFixed(2))}%`}</td>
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
  return <div className="tool-damage-tables">
    <table className="tool-table" aria-label="Base damage by stage">
      <thead><tr><th scope="col">Stage</th><th scope="col">Base damage</th></tr></thead>
      <tbody>{STAGE_DAMAGE.map((damage, index) => <tr key={index}>
        <th scope="row">Stage {index + 1}</th><td>{damage}</td>
      </tr>)}</tbody>
    </table>
    <table className="tool-table" aria-label="Additional damage by surviving enemy units">
      <thead><tr><th scope="col">Surviving enemy units</th><th scope="col">Added damage</th></tr></thead>
      <tbody>{Array.from({ length: 8 }, (_, index) => index + 1).map(units => <tr key={units}>
        <th scope="row">{units}</th><td>+{units * SURVIVOR_DAMAGE}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
