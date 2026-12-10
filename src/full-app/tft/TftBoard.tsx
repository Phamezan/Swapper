import { useState, type CSSProperties } from "react";
import { Tooltip } from "../ui/Tooltip";
import { assetName, type Asset, type Assets, type Tier, type TraitRow, type Unit } from "./model";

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

function HexUnit({ unit, assets, board = false, focusable = false }: {
  unit: Unit; assets?: Assets; board?: boolean; focusable?: boolean;
}) {
  const champion = assets?.champions[unit.api_name];
  const items = unit.items.slice(0, 3);
  const description = [
    assetName(unit.api_name, champion),
    unit.stars ? `${unit.stars} stars` : null,
    ...items.map(id => assetName(id, assets?.items[id])),
  ].filter(Boolean).join(", ");
  const hex = <span className="tft-unit" data-cost={assets?.champion_costs[unit.api_name]}
    role={focusable ? "img" : undefined} aria-label={focusable ? description : undefined} tabIndex={focusable ? 0 : undefined}>
    <span className="tft-unit-frame"><Art id={unit.api_name} asset={champion} /></span>
    {board && unit.stars != null && unit.stars > 2 && <span className="tft-unit-stars" aria-hidden>
      {Array.from({ length: Math.min(unit.stars, 4) }, (_, index) => <i key={index} />)}
    </span>}
    {items.length > 0 && <span className="tft-unit-items">
      {items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}
    </span>}
  </span>;
  return board ? <Tooltip label={description}>{hex}</Tooltip> : hex;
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

export function Board({ units, assets, detail = false, id }: {
  units: Unit[]; assets?: Assets; detail?: boolean; id: string;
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
          {unit ? <HexUnit unit={unit} assets={assets} board focusable={detail} /> : <i aria-hidden />}
        </div>;
      })}
    </div>}
    {unplaced.length > 0 && <div className="tft-roster">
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
