import { useState } from "react";
import { Heart, Trash2 } from "@/components/icons/lucide";
import { Tooltip } from "../ui/Tooltip";
import { CHEAT_CODE_STAGES } from "./cheatCodeData";
import {
  CHEAT_CODE_TIER_LABELS, cheatCodeBeats, cheatStepState, cheatTierRewards, markCheatStep, resetCheatProgress,
  type CheatCodeTier,
} from "./cheatCodeModel";
import buyChampionIcon from "./cheatIcons/buy-champion.png";
import buyXpIcon from "./cheatIcons/buy-xp.png";
import rollIcon from "./cheatIcons/roll.png";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "./augmentLootData";
import { COST_ICONS, LOOT_ICONS, lootReward } from "./lootIcons";
import type { Assets } from "./model";
import { lootRowId, soloRoundId } from "./toolsSearch";
import { STAGE_DAMAGE, SURVIVOR_DAMAGE } from "./toolsData";

export const CHEAT_CODE_TIERS = [
  { id: "silver", label: "Silver", icon: "https://assets.tftacademy.com/augments/DA_CheatCode.webp" },
  { id: "gold", label: "Gold", icon: "https://assets.tftacademy.com/augments/DA_CheatCodeGold.webp" },
  { id: "prismatic", label: "Prismatic", icon: "https://assets.tftacademy.com/augments/DA_CheatCodePrismatic.webp" },
] as const;

const ACTIONS = {
  roll: { long: "Roll the shop", short: "Roll", icon: rollIcon },
  buy: { long: "Buy a champion", short: "Buy", icon: buyChampionIcon },
  xp: { long: "Buy XP", short: "XP", icon: buyXpIcon },
  sell: { long: "Sell a champion", short: "Sell", icon: null },
} as const;

type CheatAction = keyof typeof ACTIONS;
type Reward = (typeof CHEAT_CODE_STAGES)[number]["rewards"][number][number];

function ActionIcon({ action, size = 16 }: { action: CheatAction; size?: number }) {
  const { icon } = ACTIONS[action];
  return icon
    ? <img className="tool-cheat-action-icon" src={icon} width={size} height={size} alt="" />
    : <Trash2 className="tool-cheat-action-icon" size={size} aria-hidden trigger="manual" />;
}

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
  const [tier, setTier] = useState<CheatCodeTier>(1);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const mark = (key: string, index: number, total: number) => {
    setProgress(previous => ({ ...previous, [key]: markCheatStep(previous[key] ?? 0, index, total) }));
  };
  const reset = (key: string) => {
    setProgress(previous => ({ ...previous, [key]: resetCheatProgress() }));
  };
  const tierLabel = CHEAT_CODE_TIER_LABELS[tier];
  return <div className="tool-cheat">
    <div className="tool-cheat-head">
      <div className="tool-cheat-tier" role="group" aria-label="Cheat Code augment tier">
        {CHEAT_CODE_TIERS.map(({ label, icon }, index) => <button type="button" key={label}
          data-tier={index} aria-pressed={tier === index} onClick={() => setTier(index as CheatCodeTier)}>
          <img src={icon} alt="" />
          <span className={index === 2 ? "ui-tier-prismatic" : undefined}>{label}</span>
        </button>)}
      </div>
      <ul className="tool-cheat-legend" aria-label="Cheat Code actions">
        {(Object.keys(ACTIONS) as CheatAction[]).map(action => <li key={action} data-action={action}>
          <span className="tool-cheat-legend-icon"><ActionIcon action={action} size={16} /></span>
          {ACTIONS[action].long}
        </li>)}
      </ul>
    </div>
    <div className="tool-cheat-stages">
      {CHEAT_CODE_STAGES.map(stageData => {
        const { stage, codes } = stageData;
        const bundle = cheatTierRewards(stageData, tier);
        return <section className="tool-cheat-stage" key={stage} aria-labelledby={`tool-cheat-stage-${stage}`}>
          <header className="tool-cheat-stage-head">
            <div className="tool-cheat-stage-title">
              <b id={`tool-cheat-stage-${stage}`}>Stage {stage}</b>
              <span>{codes.length === 1 ? "1 code" : `${codes.length} alternative codes`}</span>
            </div>
            <div className="tool-cheat-payout" data-tier={tier}>
              <b>{tierLabel} reward</b>
              {bundle.map(reward => <RewardIcon key={`${reward.kind}-${"cost" in reward ? reward.cost : ""}-${reward.count}`} reward={reward} />)}
            </div>
          </header>
          <div className="tool-cheat-codes">
            {codes.map(({ steps, chance }, codeIndex) => {
              const key = `${stage}:${codeIndex}`;
              const done = progress[key] ?? 0;
              const beats = cheatCodeBeats(steps);
              const next = done < steps.length ? steps[done] as CheatAction : null;
              const codeLabel = codes.length > 1 ? `Alt ${codeIndex + 1}` : "Code";
              return <div className="tool-cheat-code" key={key} data-live={done > 0 || undefined}>
                <div className="tool-cheat-code-head">
                  <span className="tool-cheat-code-name">{codeLabel}</span>
                  <span className="tool-cheat-chance">{Number(chance.toFixed(1))}%</span>
                  {done > 0 && <span className="tool-cheat-code-ctrl">
                    <span className="tool-cheat-progress" role="status">
                      {next ? `Next ${done + 1}/${steps.length} · ${ACTIONS[next].short}` : "Complete"}
                    </span>
                    <button type="button" className="tool-cheat-reset" onClick={() => reset(key)}>Reset</button>
                  </span>}
                </div>
                <div className="tool-cheat-beats">
                  {beats.map(beat => <div className="tool-cheat-beat" key={beat.label}>
                    <span className="tool-cheat-beat-label" aria-hidden>{beat.label}</span>
                    <div className="tool-cheat-steps" role="group" aria-label={`Steps ${beat.label}`}>
                      {beat.steps.map(step => {
                        const action = step.action as CheatAction;
                        const state = cheatStepState(done, step.index, steps.length);
                        return <button type="button" key={step.index} className="tool-cheat-step"
                          data-action={action} data-state={state} aria-pressed={state === "done"}
                          aria-label={`Step ${step.number} of ${steps.length}: ${ACTIONS[action].long}. ${state === "done" ? "Done" : state === "next" ? "Next" : "Not done"}`}
                          onClick={() => mark(key, step.index, steps.length)}>
                          <span className="tool-cheat-step-num" aria-hidden>{step.number}</span>
                          <span className="tool-cheat-step-icon"><ActionIcon action={action} size={15} /></span>
                          <span className="tool-cheat-step-label" aria-hidden>{ACTIONS[action].short}</span>
                        </button>;
                      })}
                    </div>
                  </div>)}
                </div>
              </div>;
            })}
          </div>
        </section>;
      })}
    </div>
    <p className="tool-code-note">From Stage 6, the two codes alternate after the first draw.</p>
  </div>;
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
