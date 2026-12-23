import { Heart } from "@/components/icons/lucide";
import buyChampionIcon from "./cheatIcons/buy-champion.png";
import { MAX_SURVIVORS, STAGE_DAMAGE, SURVIVOR_DAMAGE } from "./toolsData";
import "./player-damage.css";

/** Health lost: a red heart always means damage here, so a bare number is always a stage or a unit count. */
const Lost = ({ amount, size = 16 }: { amount: number; size?: number }) => <span className="pd-lost">
  <Heart size={size} filled aria-hidden trigger="manual" />{amount}<span className="cp-sr"> damage</span>
</span>;

/** Stage base damage plus damage per surviving unit. Used by the Tools page and the command palette. */
export function PlayerDamage({ stage, units, invalid, onPick }: {
  stage?: number; units?: number; invalid?: boolean; onPick: (stage: number, units?: number) => void;
}) {
  const base = stage ? STAGE_DAMAGE[stage - 1] ?? 0 : 0;
  const added = (units ?? 0) * SURVIVOR_DAMAGE;
  return <div className="pd">
    {!invalid && <div className="pd-answer" aria-live="polite">
      {stage ? <>
        <strong><Lost amount={base + added} size={36} /></strong>
        <span>{base} from stage {stage}{units === undefined ? ", now pick the units left" : ` plus ${added} from ${units} ${units === 1 ? "unit" : "units"}`}</span>
      </> : <span>Pick a stage, then how many enemy units are left</span>}
    </div>}
    <h3>Stage base damage</h3>
    <div className="pd-row">{STAGE_DAMAGE.map((damage, index) => <button key={index} type="button" aria-pressed={!invalid && stage === index + 1}
      onMouseDown={event => event.preventDefault()} onClick={() => onPick(index + 1, units)}>
      <span>Stage {index + 1}</span><Lost amount={damage} />
    </button>)}</div>
    <h3>Added by surviving enemy units, {SURVIVOR_DAMAGE} each</h3>
    <div className="pd-row">{Array.from({ length: MAX_SURVIVORS + 1 }, (_, count) => <button key={count} type="button" disabled={!stage}
      aria-pressed={!invalid && units === count} aria-label={`${count} ${count === 1 ? "unit" : "units"}, ${count * SURVIVOR_DAMAGE} damage`}
      onMouseDown={event => event.preventDefault()} onClick={() => stage && onPick(stage, count)}>
      <span className="pd-units"><img src={buyChampionIcon} alt="" />{count}</span><Lost amount={count * SURVIVOR_DAMAGE} />
    </button>)}</div>
  </div>;
}
