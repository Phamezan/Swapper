import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Tooltip } from "../ui/Tooltip";
import { assetName, isBoardChampion, type Asset, type Assets, type Tier, type TraitRow, type Unit } from "./model";
import { Art, CardTip, UnitCard, cardFor } from "./TftHoverCard";

export { Art };

function HexFace({ unit, assets, board, added = false }: {
  unit: Unit; assets?: Assets; board: boolean; added?: boolean;
}) {
  const champion = assets?.champions[unit.api_name];
  const items = unit.items.slice(0, 3);
  return <span className="tft-unit" data-cost={assets?.champion_costs[unit.api_name]} data-added={added || undefined}>
    <span className="tft-unit-frame"><Art id={unit.api_name} asset={champion} /></span>
    {board && unit.stars != null && unit.stars > 2 && <span className="tft-unit-stars" aria-hidden>
      {Array.from({ length: Math.min(unit.stars, 4) }, (_, index) => <i key={index} />)}
    </span>}
    {items.length > 0 && <span className="tft-unit-items">
      {items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}
    </span>}
  </span>;
}

function HexUnit({ unit, assets, board = false, focusable = false, added = false, side = "right", altItems }: {
  unit: Unit; assets?: Assets; board?: boolean; focusable?: boolean; added?: boolean; side?: "left" | "right"; altItems?: string[];
}) {
  const champion = assets?.champions[unit.api_name];
  const items = unit.items.slice(0, 3);
  const description = [
    assetName(unit.api_name, champion),
    unit.stars ? `${unit.stars} stars` : null,
    ...items.map(id => assetName(id, assets?.items[id])),
  ].filter(Boolean).join(", ");
  const face = <HexFace unit={unit} assets={assets} board={board} added={added} />;
  if (!isBoardChampion(unit.api_name, assets)) return face;
  if (!focusable) return board ? <Tooltip label={description}>{face}</Tooltip> : face;
  return <UnitPopover label={description} face={face} side={side} card={<UnitCard id={unit.api_name} assets={assets} altItems={altItems} />} />;
}

const popupNow: { owner: { close: () => void } | null } = { owner: null };

function UnitPopover({ label, face, card, side }: { label: string; face: ReactNode; card: ReactNode; side: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const boundary = useRef<Element | null>(null);
  const pinnedRef = useRef(false);
  const held = useRef(0);
  const self = useRef({ close: () => {} });
  self.current.close = () => {
    pinnedRef.current = false;
    setOpen(false);
    if (popupNow.owner === self.current) popupNow.owner = null;
  };
  const claim = (pin: boolean) => {
    held.current = performance.now();
    if (popupNow.owner && popupNow.owner !== self.current) popupNow.owner.close();
    popupNow.owner = self.current;
    if (pin) pinnedRef.current = true;
    setOpen(true);
  };
  return <Popover.Root open={open} onOpenChange={next => {
    if (next) { claim(pinnedRef.current); return; }
    if (performance.now() - held.current < 350) return;
    self.current.close();
  }}>
    <Popover.Trigger asChild>
      <button type="button" className="tft-unit-hit" aria-label={label} aria-expanded={open}
        ref={node => { boundary.current = node?.closest(".dashboard-main") ?? null; }}
        onPointerEnter={() => claim(false)}
        onPointerLeave={() => { if (!pinnedRef.current) self.current.close(); }}
        onClick={() => claim(true)}>
        {face}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="tft-unit-pop" side={side} sideOffset={10} avoidCollisions
        collisionBoundary={boundary.current ?? undefined} collisionPadding={12}
        onOpenAutoFocus={event => event.preventDefault()}
        onPointerEnter={() => setOpen(true)}
        onPointerLeave={() => { if (!pinnedRef.current) self.current.close(); }}
        onEscapeKeyDown={() => self.current.close()}>
        {card}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function CarryLayer({ units, assets }: { units: Unit[]; assets?: Assets }) {
  if (!units.length) return null;
  const [main, left, right] = units;
  return <div className="tft-carry-layer" aria-hidden data-count={units.length}>
    {([["left", left], ["main", main], ["right", right]] as const).map(([slot, unit]) => unit &&
      <div className="tft-carry" data-slot={slot} key={slot}><HexUnit unit={unit} assets={assets} /></div>)}
  </div>;
}

const BOARD_CELLS = Array.from({ length: 28 }, (_, index) => index);

export function Board({ units, assets, detail = false, id, added, altFor }: {
  units: Unit[]; assets?: Assets; detail?: boolean; id: string; added?: ReadonlySet<string>;
  altFor?: (unitId: string) => string[];
}) {
  const placed = new Map<number, Unit>();
  const unplaced = units.filter(unit => {
    const index = unit.board_index;
    if (index == null || index < 0 || index >= BOARD_CELLS.length || placed.has(index)) return true;
    placed.set(index, unit);
    return false;
  });
  return <div className="tft-board" data-tft-board={id}>
    {placed.size > 0 && <div className="tft-hex-grid" role={detail ? "group" : undefined}
      aria-label={detail ? "Final board, front row at the top" : undefined}>
      {BOARD_CELLS.map(index => {
        const unit = placed.get(index);
        const row = Math.floor(index / 7);
        const column = index % 7 + (row % 2) / 2;
        return <div className="tft-hex-cell" key={index} style={{ "--row": row, "--column": column } as CSSProperties}>
          {unit ? <HexUnit unit={unit} assets={assets} board focusable={detail} added={added?.has(unit.api_name)} side={column >= 4 ? "left" : "right"}
            altItems={detail ? altFor?.(unit.api_name) : undefined} /> : <i aria-hidden />}
        </div>;
      })}
    </div>}
    {unplaced.length > 0 && <div className="tft-roster">
      {unplaced.map((unit, index) => <HexUnit key={index} unit={unit} assets={assets} board focusable={detail} added={added?.has(unit.api_name)}
        altItems={detail ? altFor?.(unit.api_name) : undefined} />)}
    </div>}
    {units.length === 0 && <span className="tft-board-empty">Board unavailable</span>}
  </div>;
}

/** The shared trait hex: icon or count inside a breakpoint-coloured hexagon. */
export function TraitHex({ tone, className, children }: { tone: string; className?: string; children: ReactNode }) {
  return <span className={className ? `tft-trait-icon ${className}` : "tft-trait-icon"} data-trait-tone={tone}>{children}</span>;
}

/** `assets` upgrades the plain name tooltip to the trait card. */
export function TraitChip({ row, asset, assets, compact = false, focusable = true }: { row: TraitRow; asset?: Asset; assets?: Assets; compact?: boolean; focusable?: boolean }) {
  const name = assetName(row.id, asset);
  const card = cardFor("trait", row.id, assets, row.count);
  const canFocus = focusable && (compact || card != null);
  const chip = <span className="tft-trait" data-tone={row.tone} tabIndex={canFocus ? 0 : undefined}
    aria-label={compact || canFocus ? `${row.count ?? ""} ${name}`.trim() : undefined}>
    <TraitHex tone={row.tone}><Art id={row.id} asset={asset} /></TraitHex>
    {row.count != null && <strong>{row.count}</strong>}
    {!compact && <span>{name}</span>}
  </span>;
  return card ? <CardTip label={name} card={card}>{chip}</CardTip>
    : <Tooltip label={compact ? name : undefined}>{chip}</Tooltip>;
}

export function TierCrest({ tier, label = tier }: { tier: Tier | "S+"; label?: string }) {
  return <svg className="tft-crest" viewBox="0 0 64 56" data-tier={tier} aria-hidden="true">
    <path className="tft-crest-rim" d="M16 0H48L64 28 48 56H16L0 28Z" />
    <path className="tft-crest-face" d="M18 4H46L59 27 41 52H18L4 28Z" />
    <path className="tft-crest-cut" d="M60 30 46 52H43Z" />
    <text x="30" y="29" textAnchor="middle" dominantBaseline="central">{label}</text>
  </svg>;
}
