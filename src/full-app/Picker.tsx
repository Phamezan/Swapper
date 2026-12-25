import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Check, ChevronDown } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RankCrest } from "../runes/RankCrest";
import { TIER_OPTIONS, type ChampionOption } from "../runes/types";
import { searchKey } from "./champ-select-model";
import { NearViewport } from "./NearViewport";
import { Tooltip } from "./ui/Tooltip";
import "./picker.css";

/** `accent` tints the option (and the trigger while it is chosen), e.g. a rune tree's colour. `count` shows right-aligned in the menu only. */
export type PickOption = { value: string; label: string; icon?: ReactNode; disabled?: boolean; accent?: string; count?: number; detail?: string };
const accented = (accent?: string) => accent ? { "--accent": accent } as CSSProperties : undefined;
export function Picker({ label, value, selected, options, onChange, grid = false, searchable = false, selectFirstOnEnter = false, disabled = false, hideLabel = false, className = "", trigger, ariaLabel, searchPlaceholder = "Search champions…", searchLabel, emptyLabel = "No champions found.", closeOnSelect = true, hideChevron = false, triggerClassName, contentClassName, tooltip, defaultValue }: {
  label: string; value?: string; selected?: readonly string[]; options: PickOption[]; onChange: (value: string) => void;
  defaultValue?: string;
  grid?: boolean; searchable?: boolean;
  /** Enter in the search field picks the first visible enabled option. */
  selectFirstOnEnter?: boolean;
  disabled?: boolean;
  /** Drop the visible heading in the menu; it stays the accessible name. */
  hideLabel?: boolean; className?: string;
  trigger?: ReactNode;
  ariaLabel?: string;
  searchPlaceholder?: string;
  searchLabel?: string;
  emptyLabel?: string;
  closeOnSelect?: boolean;
  hideChevron?: boolean;
  triggerClassName?: string;
  contentClassName?: string;
  tooltip?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = selected ?? (value === undefined ? [] : [value]);
  const selectedOption = value !== undefined ? options.find(option => option.value === value) : options.find(option => selected?.includes(option.value));
  const needle = searchKey(query);
  const visible = needle ? options.filter(option => searchKey(option.label).includes(needle)) : options;
  const select = (optionValue: string) => { onChange(optionValue); if (closeOnSelect) setOpen(false); };
  const applied = defaultValue !== undefined
    ? chosen.some(value => value !== defaultValue)
    : chosen.some(value => options.findIndex(option => option.value === value) > 0);
  const triggerButton = <Popover.Trigger className={`fa-picker${selectedOption?.accent ? " is-accented" : ""} ${triggerClassName ?? className}`.trim()} style={accented(selectedOption?.accent)} data-control="picker" data-selected={applied ? "true" : undefined} disabled={disabled} aria-label={ariaLabel ?? `${label}: ${selectedOption?.label ?? "Choose"}`}>
    {trigger ?? <>{selectedOption?.icon}<span>{selectedOption?.label ?? label}</span></>}{!hideChevron && <ChevronDown size={16} data-chevron />}
  </Popover.Trigger>;
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    {tooltip ? <Tooltip label={tooltip}>{triggerButton}</Tooltip> : triggerButton}
    <Popover.Portal><Popover.Content className={`fa-picker-popover${grid ? " is-grid" : ""} ${contentClassName ?? className}`.trim()} data-control="menu" sideOffset={6} collisionPadding={12} aria-label={label} onKeyDown={event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".fa-picker-option:not(:disabled)"));
      if (!buttons.length) return;
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }}>
      {!hideLabel && <p className="fa-picker-label">{label}</p>}
      {searchable && <SearchField size="sm" wrapperClassName="fa-picker-search" aria-label={searchLabel ?? `Search ${label.toLowerCase()}`} placeholder={searchPlaceholder} value={query} onChange={e => setQuery(e.target.value)} onClear={() => setQuery("")} clearOnEscape
        onKeyDown={event => {
          if (!selectFirstOnEnter || event.key !== "Enter") return;
          const first = visible.find(option => !option.disabled);
          if (!first) return;
          event.preventDefault();
          select(first.value);
        }} />}
      <div className="fa-picker-options" role="group" aria-label={label}>{visible.map(option => <button type="button" className={`fa-picker-option${option.accent ? " is-accented" : ""}`} style={accented(option.accent)} data-control="option" key={option.value} disabled={option.disabled} aria-pressed={chosen.includes(option.value)} onClick={() => select(option.value)}>
        {option.icon && <NearViewport className="fa-option-icon">{option.icon}</NearViewport>}<span>{option.label}</span>{option.count !== undefined && <span className="fa-picker-count">{option.count.toLocaleString("en")}</span>}{option.detail !== undefined && <span className="fa-picker-count">{option.detail}</span>}{chosen.includes(option.value) && <Check size={16} className="fa-picker-check" />}
      </button>)}</div>
      {!visible.length && <p className="fa-picker-label">{emptyLabel}</p>}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}

export const ROLES = [["top", "Top"], ["jungle", "Jungle"], ["mid", "Mid"], ["adc", "Bot"], ["support", "Support"]] as const;

const TIER_ACCENT: Record<string, string> = {
  all: "#d9dde4",
  gold_plus: "#e6b45a",
  platinum_plus: "#7fd4cf",
  emerald_plus: "#4ee09e",
  diamond_plus: "#a29bfe",
  master_plus: "#c6a1e9",
  challenger: "#f0c46c",
};
const tierAccent = (tier: string) => ({ "--tier-accent": TIER_ACCENT[tier] }) as CSSProperties;

export function RankPicker({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(0, TIER_OPTIONS.findIndex(option => option.value === value));
  const selected = TIER_OPTIONS[selectedIndex];
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="fa-picker fa-rank-trigger" style={tierAccent(selected.value)} aria-label={`Rank: ${selected.label}`} disabled={disabled}>
      <RankCrest key={selected.value} tier={selected.value} size={18} mode="desktop" /><span>{selected.label}</span><ChevronDown size={16} data-chevron />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="center" sideOffset={8} collisionPadding={12} className="fa-picker-popover fa-rank-dock" aria-label="Rank">
        <RankDock selectedIndex={selectedIndex} onSelect={tier => { onChange(tier); setOpen(false); }} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function RankDock({ selectedIndex, onSelect }: { selectedIndex: number; onSelect: (tier: string) => void }) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const well = useRef<HTMLDivElement>(null);
  const keys = useRef<(HTMLButtonElement | null)[]>([]);
  const focusIndex = keyboardIndex ?? selectedIndex;
  const previewIndex = hoveredIndex ?? focusIndex;
  const preview = TIER_OPTIONS[previewIndex];

  useLayoutEffect(() => {
    const element = well.current;
    const key = keys.current[previewIndex];
    if (!element || !key) return;
    const measure = () => {
      element.style.setProperty("--spot-x", `${key.offsetLeft}px`);
      element.style.setProperty("--spot-w", `${key.offsetWidth}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [previewIndex]);

  useLayoutEffect(() => {
    const element = well.current;
    if (!element) return;
    const frame = requestAnimationFrame(() => {
      // Resolve the initial position before enabling transitions.
      element.querySelector(".fa-rank-spot")?.getBoundingClientRect();
      element.dataset.ready = "true";
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    let next;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = TIER_OPTIONS.length - 1; break;
      case "ArrowRight":
      case "ArrowDown": next = (focusIndex + 1) % TIER_OPTIONS.length; break;
      case "ArrowLeft":
      case "ArrowUp": next = (focusIndex + TIER_OPTIONS.length - 1) % TIER_OPTIONS.length; break;
      default: return;
    }
    event.preventDefault();
    setHoveredIndex(null);
    setKeyboardIndex(next);
    keys.current[next]?.focus();
  }

  return <div className="fa-rank-well" ref={well} role="radiogroup" aria-label="Rank bracket" onKeyDown={navigate}>
    <span className="fa-rank-spot" style={tierAccent(preview.value)} aria-hidden />
    {TIER_OPTIONS.map((option, index) => <Fragment key={option.value}>
      {index === 1 && <span className="fa-rank-vsep" aria-hidden />}
      <button type="button" ref={key => { keys.current[index] = key; }}
        className={`fa-picker-option fa-rank-key${index > 0 && index < previewIndex ? " is-excluded" : ""}`}
        style={tierAccent(option.value)} role="radio" aria-checked={index === selectedIndex} aria-label={option.label} title={option.label}
        data-tier={option.value} data-preview={index === previewIndex} tabIndex={index === focusIndex ? 0 : -1}
        onMouseEnter={() => setHoveredIndex(index)} onMouseLeave={() => setHoveredIndex(null)} onClick={() => onSelect(option.value)}>
        <RankCrest tier={option.value} size={28} mode="desktop" /><span className="fa-sr-only">{option.label}</span>
      </button>
    </Fragment>)}
  </div>;
}

export function ChampionPicker({ label, value, champions, onChange, allowClear = true }: { label: string; value: number; champions: ChampionOption[]; onChange: (value: number) => void; allowClear?: boolean }) {
  const items = champions.map(champion => ({ value: String(champion.id), label: champion.name, icon: <ChampionIcon id={champion.id} name={champion.name} mode="desktop" /> }));
  return <Picker label={label} value={String(value)} defaultValue={allowClear ? "0" : undefined} onChange={value => onChange(Number(value))} searchable options={allowClear ? [{ value: "0", label }, ...items] : items} />;
}
