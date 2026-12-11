import { useState } from "react";
import { ChevronUp, RefreshCw, Trash2 } from "@/components/icons/lucide";
import { adaptSnapIcon } from "@/components/icons/adapt";
import { UserPlusIcon } from "@/components/icons/user-plus-icon";
import { Tooltip } from "../ui/Tooltip";
import { CHEAT_CODE_STAGES } from "./cheatCodeData";
import { COST_ICONS, LOOT_ICONS } from "./lootIcons";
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
