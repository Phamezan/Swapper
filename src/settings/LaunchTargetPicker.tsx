import type { ComponentPropsWithRef, ReactNode } from "react";
import type { LaunchTarget } from "../app/types";
import { LAUNCH_TARGET_NAMES, launchOverride, resolveLaunchTarget } from "../app/launchTarget";
import { Tooltip } from "../full-app/ui/Tooltip";

/** Small inline marks in each game's own colours (no Riot assets ship with the app). */
const MARKS: Record<LaunchTarget, ReactNode> = {
  riot_client: <>
    <path fill="#d13639" fillRule="evenodd" d="M4 6.2 13.6 3l6.9 2.6-1.2 9.6H9.4L8.3 11l-2.6 1.1zM12 7.2h.9v7.2H12zm3.6-.6h.9v7.8h-.9z" />
    <path fill="#d13639" d="M9.6 17h4.2l-.1 3.2H10zm5.2 0h4.3l-.4 3.2h-4z" />
  </>,
  league: <>
    <path fill="#c8aa6e" d="M5.5 3h5.2v14.2h7.6L16.2 21H5.5l1.6-2.2V5.2z" />
    <path fill="none" stroke="#0ac8b9" strokeWidth="1.6" d="M13.4 5.2a7.6 7.6 0 0 1 5.2 11.2" />
  </>,
  tft: <>
    <path fill="#f0b45a" d="M3 3h18l-2.6 4.6h-4.7V17c-1.3-.2-2.4-.7-3.4-1.4V7.6H5.6z" />
    <path fill="none" stroke="#f0b45a" strokeWidth="1.6" strokeLinecap="round" d="M4.6 11.8c-1.4 3.6 3.6 7.6 10.8 8.6 3.2.4 4.8-.6 4.4-2.4" />
  </>,
  valorant: <path fill="#ff4655" d="M2 4.5v5.2l8.6 10.8h6.3zm20 0-8.5 10.7h6.3l2.2-2.8z" />,
};

const TARGETS = ["riot_client", "league", "tft", "valorant"] as const;

type Props = {
  label: string;
  value: LaunchTarget | null;
  onChange: (target: LaunchTarget | null) => void;
  disabled?: boolean;
  /** Per-account picker: `value` null shows `global` as selected, and picking `global` stores null again. */
  perAccount?: boolean;
  global?: LaunchTarget;
  /** Marks only, each named by a Tooltip (needs the full app's TooltipProvider). */
  iconOnly?: boolean;
} & Omit<ComponentPropsWithRef<"div">, "onChange">;

/** What a switch opens afterwards: the house segmented control, with each game's mark and accent. */
// Extra div props and the ref land on the root, so a Radix `asChild` anchor (PuffballHint) can wrap the picker.
export function LaunchTargetPicker({ label, value, onChange, disabled, global, perAccount, iconOnly, ...root }: Props) {
  const shown = resolveLaunchTarget(value, global);
  return (
    // The wrapper is the size container: when four labels don't fit, unpicked games show only their mark.
    <div {...root} className="launch-picker-fit"><div className={`segmented launch-picker${iconOnly ? " is-icon-only" : ""}`} role="group" aria-label={label}>
      {TARGETS.map(id => {
        const on = shown === id;
        const following = perAccount && on && value === null;
        const name = LAUNCH_TARGET_NAMES[id];
        // Icons alone don't say what a click does, so their names do.
        const action = !on ? `Open ${name} on swap` : following ? `Opens ${name} on swap (default)` : `Opens ${name} on swap`;
        const button = (
          <button key={id} type="button" data-game={id} disabled={disabled} className={on ? "is-on" : ""} aria-pressed={on}
            aria-label={iconOnly ? action : undefined} title={!iconOnly && following ? "Following Settings" : undefined}
            onClick={() => onChange(perAccount ? launchOverride(id, global) : id)}>
            <svg width={iconOnly ? 16 : 14} height={iconOnly ? 16 : 14} viewBox="0 0 24 24" aria-hidden focusable="false">{MARKS[id]}</svg>
            {!iconOnly && <span>{name}</span>}
          </button>
        );
        return iconOnly ? <Tooltip key={id} label={action}>{button}</Tooltip> : button;
      })}
    </div></div>
  );
}
