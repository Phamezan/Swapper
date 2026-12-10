import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronLeft, ExternalLink, Minus, Plus } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { PageHeader } from "../ui/PageHeader";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { AUGMENT_OPENING, AUGMENT_PATHS, AUGMENT_TIERS, secondTierOdds, thirdTierOdds, type AugmentTierName } from "./augmentOdds";
import { assetName, type Assets } from "./model";
import { rollHitChances, rollSlots } from "./rollOdds";
import {
  COST_ICONS, EIGHT_BIT, EIGHT_BIT_ICON, ENCOUNTERS,
  FACT_SOURCE_ICONS, GOLDEN_EGG, GOLDEN_EGG_ICON, META_EXPLORER, ORB_GROUPS, POOL_ROWS, PRISMATIC, PRISMATIC_ICON,
  PVE_GROUPS, RATING_ICONS, RATING_SOURCES, RECIPE_COMPONENTS, RECIPE_GRID, SHOP_BAG, SHOP_COSTS, SHOP_LEVELS,
  TOOL_TABLES, TOOL_TABS, TOOLS_PATCH, TRUE_DAMAGE, TRUE_DAMAGE_ICON, XP_ROWS,
  type Checkpoint, type FactSource, type LootGroup, type RatingSource, type RewardRow, type ToolTab, type ToolTable,
} from "./toolsData";
import "./tft-tools.css";

type Rating = {
  augment_api_name: string;
  provider: string;
  source_url: string;
  tier: string | null;
  avg_placement: number | null;
};

type Hit = { key: string; tab: ToolTab; table: string; anchor?: string; label: string; where: string };

const TIER_ORDER = ["S+", "S", "A", "B", "C", "D", "X"];

function readParam(name: string) {
  return new URLSearchParams(location.search).get(name) ?? "";
}

function tabFromParam(value: string): ToolTab {
  return TOOL_TABS.some(tab => tab.id === value) ? value as ToolTab : "odds";
}

function tierFromParam(value: string): AugmentTierName | null {
  return AUGMENT_TIERS.find(tier => tier.toLowerCase() === value.toLowerCase()) ?? null;
}

function tokenHit(label: string, token: string) {
  if (/^\d+$/.test(token)) return label.toLowerCase().split(/[^0-9]+/).includes(token);
  return label.toLowerCase().includes(token);
}

function matches(label: string, tokens: string[]) {
  return tokens.every(token => tokenHit(label, token));
}

function searchHits(query: string): Hit[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const hits: Hit[] = [];
  const add = (hit: Hit, label: string) => { if (matches(label, tokens)) hits.push(hit); };
  for (const table of TOOL_TABLES) add({ key: table.id, tab: table.tab, table: table.id, label: table.title, where: TOOL_TABS.find(tab => tab.id === table.tab)?.label ?? "" }, `${table.title} ${table.blurb}`);
  for (const row of TRUE_DAMAGE) add({ key: row.id, tab: "set19", table: "true-damage", anchor: row.id, label: `True Damage ${row.value}`, where: "True Damage" }, `True Damage ${row.value}`);
  for (const row of EIGHT_BIT) add({ key: row.id, tab: "set19", table: "eight-bit", anchor: row.id, label: `8-Bit ${row.value}`, where: "8-Bit" }, `8-Bit ${row.value}`);
  for (const group of [...ORB_GROUPS, ...PVE_GROUPS]) add({ key: group.id, tab: "loot", table: group.id.startsWith("stage") || group.title.startsWith("Stage") ? "pve" : "orbs", anchor: group.id, label: group.title, where: "Loot" }, group.title);
  for (const quest of PRISMATIC) add({ key: quest.id, tab: "set19", table: "prismatic", anchor: quest.id, label: quest.name, where: "Prismatic Tour" }, `${quest.name} Prismatic`);
  for (const band of ENCOUNTERS) for (const row of band.rows) add({ key: row.name, tab: "set19", table: "encounters", label: row.name, where: "Encounters" }, row.name);
  return hits.slice(0, 14);
}

function Sources({ ids }: { ids: FactSource[] }) {
  return <span className="tool-sources">{ids.map(id => <Tooltip key={id} label={id}>
    <span className="tool-source" tabIndex={0}>{FACT_SOURCE_ICONS[id] ? <img src={FACT_SOURCE_ICONS[id]} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : id.slice(0, 1)}</span>
  </Tooltip>)}</span>;
}

function Icons({ icons }: { icons: string[] }) {
  return <span className="tool-icons">{icons.map((src, index) => <img key={`${src}-${index}`} src={src} alt="" />)}</span>;
}

function Rows({ rows }: { rows: RewardRow[] }) {
  return <div className="tool-slab">{rows.map(row => <div className="tool-option" key={`${row.chance}-${row.label}`}>
    {row.chance ? <b>{row.chance}</b> : <b />}
    <span className="tool-reward"><Icons icons={row.icons} /><span>{row.label}</span></span>
  </div>)}</div>;
}

function Index({ items, active }: { items: { id: string; label: string }[]; active: string }) {
  if (items.length < 4) return null;
  return <nav className="tool-index" aria-label="Sections">{items.map(item =>
    <button key={item.id} type="button" aria-current={item.id === active ? "true" : undefined} onClick={() => document.getElementById(item.id)?.scrollIntoView({ block: "start" })}>{item.label}</button>
  )}</nav>;
}

function useTracked(ids: string[]) {
  const [active, setActive] = useState(ids[0] ?? "");
  const key = ids.join("|");
  useEffect(() => {
    const nodes = ids.map(id => document.getElementById(id)).filter((node): node is HTMLElement => Boolean(node));
    if (!nodes.length) return;
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (visible?.target.id) setActive(visible.target.id);
    }, { rootMargin: "-15% 0px -65% 0px" });
    nodes.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [key]);
  return active;
}

function Groups({ groups }: { groups: LootGroup[] }) {
  const active = useTracked(groups.map(group => group.id));
  return <div className="tool-layout">
    <div className="tool-groups">{groups.map(group => <section className="tool-group" id={group.id} key={group.id}>
      <h3>{group.icon && <img src={group.icon} alt="" width={22} height={22} />}{group.title}</h3>
      <Rows rows={group.rows} />
    </section>)}</div>
    <Index items={groups.map(group => ({ id: group.id, label: group.title.replace(/ orb.*/, "").replace(/Stage /, "S") }))} active={active} />
  </div>;
}

function Ladder({ rows, icon }: { rows: Checkpoint[]; icon?: string }) {
  const active = useTracked(rows.map(row => row.id));
  return <div className="tool-layout">
    <div className="tool-ladder">{rows.map(row => <section className="tool-checkpoint" id={row.id} key={row.id}>
      <h3>{icon && <img src={icon} alt="" width={22} height={22} />}{row.value}{row.note && <small>{row.note}</small>}</h3>
      <Rows rows={row.rows} />
    </section>)}</div>
    <Index items={rows.map(row => ({ id: row.id, label: row.value }))} active={active} />
  </div>;
}

function Stepper({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
  return <label>{label}<span className="tool-stepper">
    <button type="button" className="tool-step" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}><Minus size={14} /></button>
    <b>{value}</b>
    <button type="button" className="tool-step" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}><Plus size={14} /></button>
  </span></label>;
}

function TierPick({ label, value, onChange }: { label: string; value: AugmentTierName | null; onChange: (tier: AugmentTierName | null) => void }) {
  return <div className="tool-pick-row"><span>{label}</span>
    {AUGMENT_TIERS.map(tier => <button key={tier} type="button" className={tier === "Prismatic" ? "tool-tier ui-tier-prismatic" : "tool-tier"} data-tier={tier} aria-pressed={value === tier} onClick={() => onChange(value === tier ? null : tier)}>{tier}</button>)}
  </div>;
}

function ShopTable() {
  const [level, setLevel] = useState(8);
  const [cost, setCost] = useState<(typeof SHOP_COSTS)[number]>(4);
  const [gold, setGold] = useState(40);
  const [owned, setOwned] = useState(0);
  const [taken, setTaken] = useState(0);
  const bag = POOL_ROWS.find(row => row.cost === cost) ?? POOL_ROWS[3];
  const odds = SHOP_LEVELS.find(row => row.level === level)?.odds[SHOP_COSTS.indexOf(cost)] ?? 0;
  const [one, two, three] = rollHitChances({
    shopChance: (odds ?? 0) / 100,
    copies: bag.copies,
    pool: bag.pool,
    owned,
    taken,
    slots: rollSlots(gold),
  });
  return <>
    <table className="tool-table">
      <thead><tr>
        <th>Level</th>
        {SHOP_COSTS.map((value, index) => <th key={value}><span className="tool-cost"><img src={COST_ICONS[index]} alt="" />{value}-cost<small>{SHOP_BAG[index]}</small></span></th>)}
        <th>XP to next</th>
      </tr></thead>
      <tbody>{SHOP_LEVELS.map(row => <tr key={row.level} data-selected={row.level === level}>
        <td><button type="button" className="tool-level" aria-pressed={row.level === level} onClick={() => setLevel(row.level)}>Level {row.level}</button></td>
        {row.odds.map((value, index) => <td key={SHOP_COSTS[index]} data-cost={value == null ? undefined : SHOP_COSTS[index]}>{value == null ? "—" : `${value}%`}</td>)}
        <td>{row.xp == null ? "—" : `${row.xp} XP`}</td>
      </tr>)}</tbody>
    </table>
    <section className="tool-calc" aria-label="Roll odds calculator">
      <h3>Roll odds calculator</h3>
      <div className="tool-controls">
        <label>Level<span className="tool-tiers">{SHOP_LEVELS.map(row => <button key={row.level} type="button" className="tool-tier" aria-pressed={row.level === level} onClick={() => setLevel(row.level)}>{row.level}</button>)}</span></label>
        <label>Unit cost<span className="tool-tiers">{SHOP_COSTS.map(value => <button key={value} type="button" className="tool-tier" data-cost={value} aria-pressed={value === cost} onClick={() => { setCost(value); setOwned(0); setTaken(0); }}>{value}</button>)}</span></label>
        <Stepper label="Gold to roll" value={gold} min={0} max={100} step={2} onChange={setGold} />
        <Stepper label="Copies you own" value={owned} min={0} max={bag.copies} step={1} onChange={setOwned} />
        <Stepper label="Taken by others" value={taken} min={0} max={Math.max(0, bag.copies - owned)} step={1} onChange={setTaken} />
      </div>
      <div className="tool-results">
        <div><span>Hit 1+ copy</span><strong>{one.toFixed(1)}%</strong></div>
        <div><span>Hit 2+ copies</span><strong>{two.toFixed(1)}%</strong></div>
        <div><span>Hit 3+ copies</span><strong>{three.toFixed(1)}%</strong></div>
      </div>
      <p>{Math.floor(gold / 2)} rolls, {rollSlots(gold)} shop slots. {bag.units} base {cost}-costs, {bag.copies} copies each, {bag.pool} in the pool. Each hit is bought.</p>
    </section>
  </>;
}

function AugmentOdds({ first, second, onFirst, onSecond }: { first: AugmentTierName | null; second: AugmentTierName | null; onFirst: (tier: AugmentTierName | null) => void; onSecond: (tier: AugmentTierName | null) => void }) {
  const secondOdds = first ? secondTierOdds(first) : [];
  const third = first && second ? thirdTierOdds(first, second) : [];
  return <>
    <div className="tool-pick">
      <TierPick label="2-1" value={first} onChange={tier => { onFirst(tier); if (!tier) onSecond(null); }} />
      <TierPick label="3-2" value={second} onChange={onSecond} />
    </div>
    <div className="tool-odds" aria-live="polite">
      {AUGMENT_TIERS.map(tier => <article key={tier}><span>2-1 {tier}</span><strong className={tier === "Prismatic" ? "ui-tier-prismatic" : undefined} data-tier={tier}>{AUGMENT_OPENING[tier]}</strong></article>)}
      {first && secondOdds.map(row => <article key={`s-${row.tier}`}><span>3-2 {row.tier}</span><strong className={row.tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{row.percent}%</strong></article>)}
      {third.map(row => <article key={`t-${row.tier}`}><span>4-2 {row.tier}</span><strong className={row.tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{row.percent}%</strong></article>)}
    </div>
    {first && !second && <p className="tool-note">Pick the 3-2 tier. Second-augment odds round to whole percentages.</p>}
    <h2>Full augment paths</h2>
    <div className="tool-paths"><table className="tool-table"><tbody>{AUGMENT_PATHS.map(path => <tr className="tool-path" key={`${path.first}-${path.second}-${path.third}`} data-on={path.first === first && path.second === second}>
      <td>{path.first}</td><td>{path.second}</td><td className={path.third === "Prismatic" ? "ui-tier-prismatic" : undefined}>{path.third}</td><td>{path.chance}</td>
    </tr>)}</tbody></table></div>
  </>;
}

function AugmentList({ assets }: { assets: Assets | null }) {
  const [source, setSource] = useState<RatingSource>("TFTAcademy");
  const [rows, setRows] = useState<Rating[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void invoke<Rating[]>("tft_augment_ratings").then(ratings => { if (live) setRows(ratings); }, () => { if (live) setError("Augment tiers are unavailable."); });
    return () => { live = false; };
  }, []);
  const mine = (rows ?? []).filter(row => row.provider === source);
  const groups = TIER_ORDER.map(tier => mine.filter(row => (row.tier ?? "X").toUpperCase() === tier)).filter(group => group.length);
  return <>
    <div className="tool-switch" role="group" aria-label="Augment source">{RATING_SOURCES.map(value => <button key={value} type="button" aria-pressed={value === source} onClick={() => setSource(value)}>
      <img src={RATING_ICONS[value]} alt="" onError={event => { event.currentTarget.hidden = true; }} />{value}
    </button>)}</div>
    {error && <Notice tone="error">{error}</Notice>}
    {rows === null && !error && <Skeleton label="Loading augment tiers" rows={4} height={48} />}
    {rows && !mine.length && !error && <EmptyState title="No augments from this source">Try another source.</EmptyState>}
    {groups.map(group => <section className="tool-tier-block" key={group[0].tier ?? "X"}>
      <h3 className={(group[0].tier ?? "") === "Prismatic" ? "ui-tier-prismatic" : undefined}>{group[0].tier ?? "Other"}</h3>
      <div className="tool-augs">{group.map(row => {
        const asset = assets?.augments[row.augment_api_name];
        return <Tooltip key={row.augment_api_name} label={row.avg_placement != null ? `Avg ${row.avg_placement.toFixed(2)}` : assetName(row.augment_api_name, asset)}>
          <span className="tool-aug" tabIndex={0}>{asset?.icon_url && <img src={asset.icon_url} alt="" />}{assetName(row.augment_api_name, asset)}</span>
        </Tooltip>;
      })}</div>
    </section>)}
  </>;
}

function TableBody({ table, assets, first, second, onFirst, onSecond }: {
  table: ToolTable; assets: Assets | null; first: AugmentTierName | null; second: AugmentTierName | null;
  onFirst: (tier: AugmentTierName | null) => void; onSecond: (tier: AugmentTierName | null) => void;
}) {
  if (table.id === "shop") return <ShopTable />;
  if (table.id === "pool") return <>
    <table className="tool-table"><thead><tr><th>Cost</th><th>Copies</th><th>Units</th><th>Unlocks</th><th>Pool</th><th>With unlocks</th></tr></thead>
      <tbody>{POOL_ROWS.map(row => <tr key={row.cost}><td data-cost={row.cost}>{row.cost}-cost</td><td>{row.copies}</td><td>{row.units}</td><td>{row.unlocks}</td><td>{row.pool}</td><td>{row.max}</td></tr>)}</tbody></table>
    <p className="tool-note">Pool counts base units only. Each unlock adds its copies, up to {POOL_ROWS.map(row => row.max).join(", ")}.</p>
  </>;
  if (table.id === "xp") return <table className="tool-table"><thead><tr><th>Level</th><th>XP gained</th><th>Total</th><th></th></tr></thead>
    <tbody>{XP_ROWS.map(row => <tr key={row.level}><td>{row.level}</td><td>+{row.gain} XP</td><td>{row.total}</td><td>{row.note}</td></tr>)}</tbody></table>;
  if (table.id === "recipes") return <div className="tool-recipe" role="grid" aria-label="Item recipes">
    <span />
    {RECIPE_COMPONENTS.map(component => <Tooltip key={component.name} label={component.name}><span className="tool-axis" tabIndex={0}><img src={component.icon} alt={component.name} /></span></Tooltip>)}
    {RECIPE_GRID.map((row, rowIndex) => <span key={RECIPE_COMPONENTS[rowIndex].name} style={{ display: "contents" }}>
      <Tooltip label={RECIPE_COMPONENTS[rowIndex].name}><span className="tool-axis" tabIndex={0}><img src={RECIPE_COMPONENTS[rowIndex].icon} alt={RECIPE_COMPONENTS[rowIndex].name} /></span></Tooltip>
      {row.map((cell, column) => <Tooltip key={`${rowIndex}-${column}`} label={`${RECIPE_COMPONENTS[rowIndex].name} + ${RECIPE_COMPONENTS[column].name}`}><button type="button"><img src={cell.icon} alt={cell.name} /></button></Tooltip>)}
    </span>)}
  </div>;
  if (table.id === "augment-odds") return <AugmentOdds first={first} second={second} onFirst={onFirst} onSecond={onSecond} />;
  if (table.id === "augment-list") return <AugmentList assets={assets} />;
  if (table.id === "golden-egg") return <Rows rows={GOLDEN_EGG} />;
  if (table.id === "orbs") return <>
    <Groups groups={ORB_GROUPS} />
    <p className="tool-note">Gold orb sources differ on some amounts.</p>
  </>;
  if (table.id === "pve") return <>
    <Groups groups={PVE_GROUPS} />
    <p className="tool-note">Stage 4 totals include a component anvil.</p>
  </>;
  if (table.id === "prismatic") return <div className="tool-groups">{PRISMATIC.map(quest => <section className="tool-group" id={quest.id} key={quest.id}>
    <h3><img src={PRISMATIC_ICON} alt="" width={22} height={22} />{quest.name} <small>{quest.stages.join(" ")}</small></h3>
    <p className="tool-note">{quest.blurb}</p>
    {quest.bundles.map(bundle => <div className="tool-option" key={bundle.when}><b>{bundle.when}</b><span className="tool-reward"><Icons icons={bundle.icons} />{bundle.note && <span>{bundle.note}</span>}</span></div>)}
  </section>)}</div>;
  if (table.id === "true-damage") return <>
    <Ladder rows={TRUE_DAMAGE} icon={TRUE_DAMAGE_ICON} />
    <p className="tool-note">Sources disagree on the 300+ gold amount. Shown without one.</p>
  </>;
  if (table.id === "eight-bit") return <Ladder rows={EIGHT_BIT} icon={EIGHT_BIT_ICON} />;
  return <div className="tool-groups">{ENCOUNTERS.map(band => <section key={band.chance}>
    <h3>{band.chance} each</h3>
    <div className="tool-slab">{band.rows.map(row => <div className="tool-option" key={row.name}><span className="tool-encounter">{row.icon && <img src={row.icon} alt="" />}{row.name}</span></div>)}</div>
  </section>)}<p className="tool-note">MetaTFT lists 4% for every encounter. These odds are TFTAcademy, matched by LittleBuddyBot.</p></div>;
}

export default function TftTools() {
  const [tab, setTab] = useState<ToolTab>(() => tabFromParam(readParam("tft-tab")));
  const [tableId, setTableId] = useState<string | null>(() => readParam("tft-table") || null);
  const [query, setQuery] = useState(() => readParam("tft-search"));
  const [anchor, setAnchor] = useState(() => readParam("tft-anchor"));
  const [first, setFirst] = useState<AugmentTierName | null>(() => tierFromParam(readParam("tft-first")) ?? "Silver");
  const [second, setSecond] = useState<AugmentTierName | null>(() => tierFromParam(readParam("tft-second")));
  const [assets, setAssets] = useState<Assets | null>(null);
  const hits = useMemo(() => searchHits(query), [query]);
  const tables = TOOL_TABLES.filter(table => table.tab === tab);
  const table = TOOL_TABLES.find(item => item.id === tableId && item.tab === tab) ?? null;

  useEffect(() => { void invoke<Assets>("tft_assets").then(setAssets, () => setAssets(null)); }, []);
  useEffect(() => {
    if (!anchor || !table) return;
    document.getElementById(anchor)?.scrollIntoView({ block: "start" });
  }, [anchor, table]);

  function openTab(next: ToolTab) {
    setTab(next);
    setTableId(null);
    setAnchor("");
  }

  function openHit(hit: Hit) {
    setTab(hit.tab);
    setTableId(hit.table);
    setAnchor(hit.anchor ?? "");
    setQuery("");
  }

  function onTabKey(event: ReactKeyboardEvent) {
    const index = TOOL_TABS.findIndex(item => item.id === tab);
    const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!move) return;
    event.preventDefault();
    const next = TOOL_TABS[(index + move + TOOL_TABS.length) % TOOL_TABS.length];
    openTab(next.id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button")[(index + move + TOOL_TABS.length) % TOOL_TABS.length]?.focus();
  }

  return <div className="tft-tools">
    <PageHeader title="Tools" actions={<small className="updated">Patch {TOOLS_PATCH}</small>} />
    <div className="tool-tabs" role="tablist" aria-label="TFT tools" onKeyDown={onTabKey}>
      {TOOL_TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={item.id === tab} tabIndex={item.id === tab ? 0 : -1} onClick={() => openTab(item.id)}>{item.label}</button>)}
    </div>
    {tab !== "explorer" && <SearchField wrapperClassName="tool-search" aria-label="Search tables and checkpoints" placeholder="Search tables and checkpoints" value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} clearOnEscape />}
    {query && <div className="tool-jump">{hits.length ? hits.map(hit => <button key={hit.key} type="button" onClick={() => openHit(hit)}>{hit.label}<small>{hit.where}</small></button>) : <EmptyState title="No tables match">Try a checkpoint, like True Damage 60.</EmptyState>}</div>}
    {tab === "explorer" ? <section className="tool-explorer">
      <div className="tool-explorer-bar">
        <Sources ids={["MetaTFT"]} />
        <button type="button" className="tool-open" onClick={() => { void invoke("open_guide_source", { url: META_EXPLORER }).catch(() => {}); }}>Open in browser <ExternalLink size={14} /></button>
      </div>
      <iframe className="tool-frame" title="MetaTFT Explorer" src={META_EXPLORER} />
    </section> : query ? null : table ? <>
      <button type="button" className="tool-back" onClick={() => { setTableId(null); setAnchor(""); }}><ChevronLeft size={16} />All {TOOL_TABS.find(item => item.id === tab)?.label} tables</button>
      <header className="tool-head"><div><h2>{table.id === "golden-egg" && <img src={GOLDEN_EGG_ICON} alt="" width={28} height={28} />} {table.title}</h2><p>{table.blurb}</p></div><Sources ids={table.sources} /></header>
      <TableBody table={table} assets={assets} first={first} second={second} onFirst={setFirst} onSecond={setSecond} />
    </> : <div className="tool-grid">{tables.map(item => <button key={item.id} type="button" className="tool-card" onClick={() => setTableId(item.id)}>
      <span className="tool-card-top"><h3>{item.title}</h3><Sources ids={item.sources} /></span>
      <p>{item.blurb}</p>
    </button>)}</div>}
  </div>;
}
