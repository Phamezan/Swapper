import type { CSSProperties } from "react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { ItemIcon } from "../../runes/ItemIcon";
import { RuneIcon } from "../../runes/RuneIcon";
import { SpellIcon } from "../../runes/SpellIcon";
import { resolveItemName, useItemInfo } from "../itemDetails";
import { ItemTooltipContent } from "../ItemTooltip";
import { Tooltip } from "./Tooltip";
import "./ui.css";

export type SlotKind = "item" | "spell" | "rune" | "champion";

/** A framed icon square (round for runes). An id of 0 or less draws a subtle
 *  empty slot; `pending` draws the frame without loading the icon yet. */
export function Slot({ kind, id, size, label, note, pending, className }: {
  kind: SlotKind; id: number | null | undefined;
  /** Edge in px; omit to let page CSS set `--slot` (default 28px). */
  size?: number;
  /** Tooltip text, e.g. the item name. */
  label?: string;
  /** Extra contextual line shown in an item's hover card (e.g. slot & win rate). */
  note?: string;
  pending?: boolean; className?: string;
}) {
  const empty = id == null || id <= 0;
  const isItem = kind === "item" && !empty;
  const info = useItemInfo(isItem ? id : 0, isItem);
  const resolved = isItem ? resolveItemName(id, label, info) : label;
  const accessible = empty ? undefined : note && resolved ? `${resolved}, ${note}` : resolved;
  const hasRich = isItem && Boolean((info?.price ?? 0) > 0 || info?.description?.trim() || note);
  return <Tooltip label={accessible} content={hasRich && resolved ? <ItemTooltipContent name={resolved} info={info} note={note} /> : undefined} className={hasRich ? "is-item" : undefined}>
    <span className={`ui-slot is-${kind}${empty ? " is-empty" : ""}${className ? ` ${className}` : ""}`}
      style={size ? { "--slot": `${size}px` } as CSSProperties : undefined} aria-label={accessible}>
      {!empty && !pending && (kind === "item" ? <ItemIcon id={id} name={resolved} mode="desktop" noTooltip />
        : kind === "spell" ? <SpellIcon id={id} mode="desktop" />
        : kind === "rune" ? <RuneIcon id={id} mode="desktop" />
        : <ChampionIcon id={id} mode="desktop" />)}
    </span>
  </Tooltip>;
}
