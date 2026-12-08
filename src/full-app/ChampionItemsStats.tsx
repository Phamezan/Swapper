import { useState } from "react";
import { fmtPct, TIER_OPTIONS, type ItemView } from "../runes/types";
import type { ChampionItemStats, SlotItemStat } from "./types";
import { fmtCompact } from "./ui/format";
import { resolveItemName, useItemInfo } from "./itemDetails";
import { Slot } from "./ui/Slot";
import { Notice, Skeleton } from "./ui/States";
import { Tooltip } from "./ui/Tooltip";

const itemName = ({ id, name }: ItemView) => name || `Item ${id}`;
const slotLabels = ["1st item", "Boots", "2nd item", "3rd item", "4th item", "5th item"];
const TOP_PATHS = 6;
// Paths under this pick rate are one-off noise; kept only when fewer than TOP_PATHS clear it.
const MIN_PATH_PICK_PCT = 0.5;

function Item({ item, size = 28 }: { item: ItemView; size?: number }) {
  const info = useItemInfo(item.id);
  const name = resolveItemName(item.id, item.name, info);
  return <span className="cv-stat-item"><Slot kind="item" id={item.id} size={size} label={name} /><strong>{name}</strong></span>;
}

export function ChampionItemsStats({ stats, loading }: { stats?: ChampionItemStats | null; loading: boolean }) {
  const [length, setLength] = useState<2 | 3>(3);
  const [first, setFirst] = useState(0);
  const [all, setAll] = useState(false);
  if (!stats) return loading ? <Skeleton label="Loading item statistics" rows={6} height={46} /> : <Notice>Item statistics unavailable for this role and rank.</Notice>;
  const cores = length === 3 ? stats.cores3 : stats.cores2;
  const matching = first ? cores.filter(path => path.firstItemId === first) : cores;
  const common = matching.filter(path => path.pickPct >= MIN_PATH_PICK_PCT);
  const paths = common.length >= TOP_PATHS ? common : matching.slice(0, TOP_PATHS);
  const shown = all ? paths : paths.slice(0, TOP_PATHS);
  const peak = Math.max(1, ...paths.map(path => path.pickPct));
  const slots = [stats.slots[0], stats.boots, ...stats.slots.slice(1)];
  const source = stats.fromTier && (TIER_OPTIONS.find(option => option.value === stats.fromTier)?.label ?? stats.fromTier);
  return <div className="cv-items-view">
    <section className="cv-core-paths cv-surface">
      <header className="cv-section-head"><h2>Core paths</h2><div>
        <small>{paths.length} {paths.length === 1 ? "path" : "paths"}</small>
        <div className="cv-segment" role="group" aria-label="Core size">{([2, 3] as const).map(size =>
          <button type="button" key={size} aria-pressed={length === size} onClick={() => setLength(size)}>{size} items</button>)}</div>
      </div></header>
      {source && <small>Item stats from {source}</small>}
      {stats.firstItems.length > 0 && <div className="cv-first-items" role="group" aria-label="First item">
        <strong>1st item</strong>
        <button type="button" className="cv-first-all" aria-pressed={!first} onClick={() => setFirst(0)}>All</button>
        {stats.firstItems.map(item => {
          const active = first === item.id;
          return <Tooltip key={item.id} label={itemName(item)}>
            <button type="button" className="cv-first-chip" aria-label={itemName(item)} aria-pressed={active} onClick={() => setFirst(active ? 0 : item.id)}>
              <Slot kind="item" id={item.id} size={24} />{active && <strong>{itemName(item)}</strong>}
            </button>
          </Tooltip>;
        })}
      </div>}
      {paths.length > 0 ? <div className="cv-table-scroll"><table className="cv-core-table" data-length={length}>
        <thead><tr>{["Completed core", "Win rate", "Pick", "Games"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{shown.map(path => <tr key={path.items.map(item => item.id).join("-")}>
          <td><div className="cv-completed-core">{path.items.map(item => <Item key={item.id} item={item} />)}</div></td>
          <td><b>{fmtPct(path.winPct)}</b></td>
          <td><span className="cv-pick-cell">{fmtPct(path.pickPct)} <meter min={0} max={peak} value={path.pickPct} aria-label="Pick rate relative to the most picked shown path" /></span></td>
          <td>{fmtCompact(path.games)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="cv-muted">No core paths for this selection.</p>}
      {paths.length > TOP_PATHS && <button type="button" className="cv-more-paths" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? `Show top ${TOP_PATHS}` : `Show all ${paths.length}`}
      </button>}
    </section>
    <section className="cv-by-slot"><h2>By slot</h2><div className="cv-slot-grid">
      {slots.map((rows, index) => <SlotTable key={slotLabels[index]} label={slotLabels[index]} rows={rows} />)}
    </div></section>
  </div>;
}

function SlotTable({ label, rows }: { label: string; rows: SlotItemStat[] }) {
  return <section className="cv-slot-table"><h3>{label}</h3>
    {rows.length ? <table>
      <thead><tr>{["Item", "Win rate", "Pick", "Games"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.slice(0, 6).map(item => <tr key={item.id}>
        <th scope="row"><Item item={item} /></th><td><b>{fmtPct(item.winPct)}</b></td><td>{fmtPct(item.pickPct)}</td><td>{fmtCompact(item.games)}</td>
      </tr>)}</tbody>
    </table> : <p className="cv-muted">No stats for this slot.</p>}
  </section>;
}
