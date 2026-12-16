import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Popover } from "radix-ui";
import { Check, ChevronDown } from "@/components/icons/lucide";
import { RankCrest } from "../../runes/RankCrest";
import { ALL_RANKS, RANK_LABELS, RANK_TIERS, rankKey, rankLabel, rankSelection, type RankCode } from "./explorerQuery";

const RANK_ACCENT: Record<RankCode, string> = {
  RANKUNKNOWN: "#9ca3af", IRON: "#8d9aa6", BRONZE: "#b17b5c", SILVER: "#b9c3cc", GOLD: "#e6b45a", PLATINUM: "#7fd4cf",
  EMERALD: "#4ee09e", DIAMOND: "#a29bfe", MASTER: "#c6a1e9", GRANDMASTER: "#e07878", CHALLENGER: "#f0c46c",
};
const crestTier = (code: RankCode) => code === "RANKUNKNOWN" ? "all" : code.toLowerCase();
const accent = (code: RankCode) => ({ "--tier-accent": RANK_ACCENT[code] }) as CSSProperties;

/** MetaTFT's rank multi-select, using the house picker trigger and crest hardware. */
export function TftRankPicker({ value, counts, onChange, disabled }: {
  value: string; counts: Record<string, number> | null; onChange: (rank: string) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = rankSelection(value);
  const chosen = new Set(selected);
  const lowest = selected[0] ?? "RANKUNKNOWN";
  const label = rankLabel(value);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const target = list.current?.querySelector<HTMLButtonElement>('.xp-rank-option[aria-selected="true"]') ?? list.current?.querySelector<HTMLButtonElement>(".xp-rank-option");
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  function toggle(code: RankCode) {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code); else next.add(code);
    onChange(rankKey([...next]));
  }

  function move(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".xp-rank-option"));
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="fa-picker fa-rank-trigger xp-rank-trigger" style={accent(lowest)} disabled={disabled} aria-label={`Rank: ${label}`}>
      <RankCrest key={lowest} tier={crestTier(lowest)} size={18} mode="desktop" /><span>{label}</span><ChevronDown size={14} />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={8} collisionPadding={12} className="fa-picker-popover xp-rank-pop" aria-label="Ranks">
        <p className="fa-picker-label">Ranks</p>
        <div ref={list} id={listId} className="xp-rank-list" role="listbox" aria-label="Ranks" aria-multiselectable="true" onKeyDown={move}>
          {RANK_TIERS.map(code => {
            const on = chosen.has(code);
            const count = counts?.[code];
            return <button key={code} type="button" role="option" aria-selected={on} aria-label={RANK_LABELS[code]}
              className="xp-rank-option" data-tier={code} onClick={() => toggle(code)}>
              <RankCrest tier={crestTier(code)} size={22} mode="desktop" />
              <span className="xp-rank-name">{RANK_LABELS[code]}</span>
              {count != null && <span className="xp-rank-count">{count.toLocaleString("en")}</span>}
              <span className="xp-rank-check" aria-hidden>{on && <Check size={13} />}</span>
            </button>;
          })}
        </div>
        <div className="xp-rank-foot">
          <button type="button" className="xp-rank-all" onClick={() => onChange(ALL_RANKS)}>All ranks</button>
          <span className="xp-rank-foot-label">Select one or more</span>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
