import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { assetName, type Assets } from "./model";
import type { Unit } from "./dashboardModel";

export function unitLabel(unit: Unit, assets?: Assets) {
  const stars = Math.min(unit.stars ?? 0, 4);
  const items = (unit.items ?? []).slice(0, 3);
  const champion = assets?.champions[unit.api_name];
  return [assetName(unit.api_name, champion), stars > 0 && `${stars} stars`, ...items.map(id => assetName(id, assets?.items[id]))].filter(Boolean).join(", ");
}

export function Portrait({ unit, assets, tips = false }: { unit: Unit; assets?: Assets; tips?: boolean }) {
  const stars = Math.min(unit.stars ?? 0, 4);
  const items = (unit.items ?? []).slice(0, 3);
  const champion = assets?.champions[unit.api_name];
  const label = unitLabel(unit, assets);
  const face = <span className="tft-unit" data-cost={assets?.champion_costs[unit.api_name]} data-stars={stars} role="img"
    aria-label={label} onPointerMove={tips ? event => event.stopPropagation() : undefined}>
    <span className="tft-unit-frame"><Art id={unit.api_name} asset={champion} /></span>
    {stars > 1 && <span className="tft-unit-stars" aria-hidden>{Array.from({ length: stars }, (_, index) => <i key={index} />)}</span>}
    {items.length > 0 && <span className="tft-unit-items">{items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}</span>}
  </span>;
  return tips ? <Tooltip label={label}>{face}</Tooltip> : face;
}

export function BoardUnits({ units, assets, tips = false, className = "tft-match-board" }: {
  units?: Unit[] | null; assets?: Assets; tips?: boolean; className?: string;
}) {
  return <span className={className}>{(units ?? []).map((unit, index) =>
    <Portrait key={`${unit.api_name}-${index}`} unit={unit} assets={assets} tips={tips} />)}</span>;
}

export function ItemIcons({ items, assets }: { items?: string[]; assets?: Assets }) {
  const shown = (items ?? []).slice(0, 3);
  if (!shown.length) return null;
  const label = shown.map(id => assetName(id, assets?.items[id])).join(", ");
  return <span className="tft-match-items" role="img" aria-label={label}>
    {shown.map((id, index) => <span className="tft-match-item" key={index}><Art id={id} asset={assets?.items[id]} /></span>)}
  </span>;
}
