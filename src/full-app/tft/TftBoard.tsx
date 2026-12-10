import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Tooltip } from "../ui/Tooltip";
import { abilityParts, assetName, splashUrl, type Asset, type Assets, type Tier, type TraitRow, type Unit } from "./model";

export function Art({ id, asset }: { id: string; asset?: Asset }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = asset?.icon_url ?? null;
  const showImage = Boolean(url) && failedUrl !== url;
  const name = assetName(id, asset);
  return <span className="tft-art" aria-hidden>
    {showImage
      ? <img key={url} src={url!} alt="" draggable={false} loading="lazy"
          decoding="async" onError={() => setFailedUrl(url)} />
      : <span>{name.slice(0, 2)}</span>}
  </span>;
}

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

function statLine(label: string, value: number | null | undefined, decimals = 0) {
  if (value == null || !Number.isFinite(value)) return null;
  const text = decimals ? value.toFixed(decimals).replace(/\.?0+$/, "") : String(Math.round(value));
  return { label, text };
}

function UnitCard({ unit, assets }: { unit: Unit; assets?: Assets }) {
  const champion = assets?.champions[unit.api_name];
  const name = assetName(unit.api_name, champion);
  const card = assets?.champion_cards?.[unit.api_name];
  const [splash, setSplash] = useState(splashUrl(name));
  const [iconFailed, setIconFailed] = useState(false);
  const cost = assets?.champion_costs[unit.api_name];
  const traits = Object.keys(assets?.champion_traits[unit.api_name] ?? {});
  const recommended = (card?.recommended ?? []).slice(0, 8);
  const ability = card?.ability ? abilityParts(card.ability) : [];
  const showAbility = Boolean(card?.ability_name) || ability.length > 0;
  const showIcon = Boolean(card?.ability_icon) && !iconFailed;
  const stats = [
    statLine("HP", card?.stats?.hp),
    statLine("AD", card?.stats?.ad),
    statLine("Armour", card?.stats?.armor),
    statLine("MR", card?.stats?.mr),
    statLine("AS", card?.stats?.as, 2),
    statLine("Range", card?.stats?.range),
  ].filter(row => row != null);
  return <div className="tft-unit-card">
    <header className="tft-unit-splash">
      {splash && <img src={splash} alt="" onError={() => setSplash(null)} />}
      <div>
        <strong>{name}</strong>
        {(cost != null || card?.role) && <span>
          {cost != null && <b className="tft-unit-cost">{cost} cost</b>}
          {card?.role}
        </span>}
      </div>
    </header>
    {traits.length > 0 && <div className="tft-unit-traits">
      {traits.map(id => <span key={id}><Art id={id} asset={assets?.traits[id]} />{assetName(id, assets?.traits[id])}</span>)}
    </div>}
    {stats.length > 0 && <dl className="tft-unit-stats">
      {stats.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.text}</dd></div>)}
    </dl>}
    {showAbility && <div className="tft-unit-ability" data-icon={showIcon || undefined}>
      {showIcon && <img src={card!.ability_icon!} alt="" draggable={false} onError={() => setIconFailed(true)} />}
      <div>
        <strong>{card?.ability_name ?? "Ability"}{card?.mana != null && <em>{card.mana} mana</em>}</strong>
        {ability.length > 0 && <p>{ability.map((part, index) =>
          <span key={index} data-tone={part.tone}>{part.text}</span>)}</p>}
      </div>
    </div>}
    {recommended.length > 0 && <div className="tft-unit-rec">
      <span>Recommended items</span>
      <div>{recommended.map(id => <span className="tft-unit-item" key={id}>
        <Art id={id} asset={assets?.items[id]} />{assetName(id, assets?.items[id])}
      </span>)}</div>
    </div>}
  </div>;
}

function HexUnit({ unit, assets, board = false, focusable = false, added = false, side = "right" }: {
  unit: Unit; assets?: Assets; board?: boolean; focusable?: boolean; added?: boolean; side?: "left" | "right";
}) {
  const champion = assets?.champions[unit.api_name];
  const items = unit.items.slice(0, 3);
  const description = [
    assetName(unit.api_name, champion),
    unit.stars ? `${unit.stars} stars` : null,
    ...items.map(id => assetName(id, assets?.items[id])),
  ].filter(Boolean).join(", ");
  const face = <HexFace unit={unit} assets={assets} board={board} added={added} />;
  if (!focusable) return board ? <Tooltip label={description}>{face}</Tooltip> : face;
  return <UnitPopover label={description} face={face} side={side} card={<UnitCard unit={unit} assets={assets} />} />;
}

const popupNow: { owner: { close: () => void } | null } = { owner: null };

function UnitPopover({ label, face, card, side }: { label: string; face: ReactNode; card: ReactNode; side: "left" | "right" }) {
  const [open, setOpen] = useState(false);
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
        onPointerEnter={() => claim(false)}
        onPointerLeave={() => { if (!pinnedRef.current) self.current.close(); }}
        onClick={() => claim(true)}>
        {face}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="tft-unit-pop" side={side} sideOffset={10} collisionPadding={16} avoidCollisions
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

export function Board({ units, assets, detail = false, echo = false, id, added }: {
  units: Unit[]; assets?: Assets; detail?: boolean; echo?: boolean; id: string; added?: ReadonlySet<string>;
}) {
  const placed = new Map<number, Unit>();
  const unplaced = units.filter(unit => {
    const index = unit.board_index;
    if (index == null || index < 0 || index >= BOARD_CELLS.length || placed.has(index)) return true;
    placed.set(index, unit);
    return false;
  });
  return <div className={echo ? "tft-board tft-board-echo" : "tft-board"} data-tft-board={echo ? undefined : id} aria-hidden={echo || undefined}>
    {placed.size > 0 && <div className="tft-hex-grid" role={detail ? "group" : undefined}
      aria-label={detail ? "Final board, front row at the top" : undefined}>
      {BOARD_CELLS.map(index => {
        const unit = placed.get(index);
        const row = Math.floor(index / 7);
        const column = index % 7 + (row % 2) / 2;
        return <div className="tft-hex-cell" key={index} style={{ "--row": row, "--column": column } as CSSProperties}>
          {unit && !echo ? <HexUnit unit={unit} assets={assets} board focusable={detail} added={added?.has(unit.api_name)} side={column >= 4 ? "left" : "right"} /> : <i aria-hidden data-filled={unit ? "" : undefined} />}
        </div>;
      })}
    </div>}
    {!echo && unplaced.length > 0 && <div className="tft-roster">
      {unplaced.map((unit, index) => <HexUnit key={index} unit={unit} assets={assets} board focusable={detail} />)}
    </div>}
    {units.length === 0 && <span className="tft-board-empty">Board unavailable</span>}
  </div>;
}

export function TraitChip({ row, asset, compact = false }: { row: TraitRow; asset?: Asset; compact?: boolean }) {
  const name = assetName(row.id, asset);
  return <Tooltip label={compact ? name : undefined}>
    <span className="tft-trait" data-tone={row.tone} tabIndex={compact ? 0 : undefined}
      aria-label={compact ? `${row.count ?? ""} ${name}`.trim() : undefined}>
      <span className="tft-trait-icon"><Art id={row.id} asset={asset} /></span>
      {row.count != null && <strong>{row.count}</strong>}
      {!compact && <span>{name}</span>}
    </span>
  </Tooltip>;
}

export function TierCrest({ tier }: { tier: Tier }) {
  return <svg className="tft-crest" viewBox="0 0 64 56" data-tier={tier} aria-hidden="true">
    <path className="tft-crest-rim" d="M16 0H48L64 28 48 56H16L0 28Z" />
    <path className="tft-crest-face" d="M18 4H46L59 27 41 52H18L4 28Z" />
    <path className="tft-crest-cut" d="M60 30 46 52H43Z" />
    <text x="30" y="29" textAnchor="middle" dominantBaseline="central">{tier}</text>
  </svg>;
}
