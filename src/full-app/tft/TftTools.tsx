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

const HEXCORE = "https://raw.communitydragon.org/16.23/game/assets/maps/tft/icons/augments/hexcore";
const TIER_ICON: Record<AugmentTierName, string> = {
  Silver: `${HEXCORE}/silverdestiny_i.png`,
  Gold: `${HEXCORE}/goldendestiny_ii.png`,
  Prismatic: `${HEXCORE}/prismaticdestiny_iii.png`,
};
const NODE = ["#9aa3ad", "#3cc47c", "#2fbfb3", "#6ea8ff", "#74a9ff", "#c552ec", "#e0a04a", "#e08cff", "#f0b45a", "#ff8f6b", "#5fcfb4", "#e9c27a"];
const TRAIT_ICON: Record<string, string> = {
  Heartsteel: "https://assets.tftacademy.com/traits/DA_Heartsteel19.webp",
  "Ionic Spark": "https://assets.tftacademy.com/traits/DA_IonicSpark19.webp",
  "K/DA": "https://assets.tftacademy.com/traits/DA_KDA19.webp",
  Pentakill: "https://assets.tftacademy.com/traits/DA_Pentakill19.webp",
  "True Damage": "https://assets.tftacademy.com/traits/DA_TrueDamage19.webp",
};
const PLACEHOLDER: Record<ToolTab, string> = {
  odds: "Search odds, pool and XP",
  items: "Search items or components",
  augments: "Search augments, tiers or rewards",
  loot: "Search drops or rounds",
  set19: "Find a checkpoint, e.g. True Damage 60 or 8-Bit",
  explorer: "",
};

function badgesFor(label: string, icons: string[]) {
  const badges = icons.map(() => "");
  const stamp = (pattern: RegExp, test: RegExp) => {
    const count = label.match(pattern);
    const index = icons.findIndex(src => test.test(src));
    if (count && index >= 0 && !badges[index]) badges[index] = `×${count[1]}`;
  };
  stamp(/(\d+)\s*gold/i, /gold|coin/i);
  stamp(/(\d+)\s*(?:champion )?duplicators/i, /duplicator/i);
  stamp(/(\d+)\s*reforgers/i, /reforger/i);
  stamp(/(\d+)\s*components/i, /component/i);
  stamp(/(\d+)\s*random\s+\d-costs/i, /cost\.png|Cost\.png|champ_/i);
  if (icons.length === 1 && !badges[0]) {
    const lead = label.match(/^(\d+)\s/);
    if (lead) badges[0] = `×${lead[1]}`;
  }
  return badges;
}

function Icons({ icons, label = "" }: { icons: string[]; label?: string }) {
  const badges = badgesFor(label, icons);
  return <span className="tool-icons">{icons.map((src, index) => <span className="tool-ico" key={`${src}-${index}`}>
    <img className={/champion_icons/.test(src) ? "is-hex" : ""} src={src} alt="" />
    {badges[index] && <i>{badges[index]}</i>}
  </span>)}</span>;
}

function markFor(id: string) {
  const marks: Record<string, string> = {
    shop: COST_ICONS[3], pool: COST_ICONS[2], xp: COST_ICONS[0],
    recipes: "https://assets.tftacademy.com/items/DA_InfinityEdge.webp",
    "augment-odds": TIER_ICON.Prismatic, "augment-list": TIER_ICON.Gold, "golden-egg": GOLDEN_EGG_ICON,
    orbs: "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
    pve: "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
    prismatic: PRISMATIC_ICON, "true-damage": TRUE_DAMAGE_ICON, "eight-bit": EIGHT_BIT_ICON,
    encounters: "https://assets.tftacademy.com/champions/champion_icons/DA_Sona19.webp",
  };
  return marks[id] ?? "";
}

function Rows({ rows }: { rows: RewardRow[] }) {
  return <div className="tool-slab">{rows.map(row => <div className="tool-option" key={`${row.chance}-${row.label}`}>
    {row.chance ? <b>{row.chance}</b> : <b />}
    <span className="tool-reward"><Icons icons={row.icons} label={row.label} /><span>{row.label}</span></span>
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

function SetRail({ current, jumps, active, onOpen }: { current: string; jumps: { id: string; label: string }[]; active: string; onOpen: (id: string) => void }) {
  const pages = TOOL_TABLES.filter(table => table.tab === "set19");
  return <nav className="tool-index" aria-label="Set 19 sections">
    <span className="tool-index-k">On this tab</span>
    {pages.map(page => <button key={page.id} type="button" aria-current={page.id === current ? "true" : undefined} onClick={() => onOpen(page.id)}>{page.title}</button>)}
    {jumps.length > 0 && <span className="tool-index-k">Jump to checkpoint</span>}
    {jumps.map(jump => <button key={jump.id} type="button" aria-current={jump.id === active ? "true" : undefined} onClick={() => document.getElementById(jump.id)?.scrollIntoView({ block: "start" })}>{jump.label}</button>)}
  </nav>;
}

function Track({ rows, current, onOpen }: { rows: Checkpoint[]; current: string; onOpen: (id: string) => void }) {
  const active = useTracked(rows.map(row => row.id));
  return <div className="tool-layout">
    <div className="lad">{rows.map((row, index) => <section className="ckp" id={row.id} key={row.id} style={{ ["--node" as string]: NODE[index % NODE.length] }}>
      <div className="ckp-node"><b>{row.value}</b></div>
      <div className="ckp-hang">
        {row.note && <small>{row.note}</small>}
        {row.rows.map(reward => <div className="rew" key={`${reward.chance}-${reward.label}`}>
          {reward.chance && <b>{reward.chance}</b>}
          <Icons icons={reward.icons} label={reward.label} />
          <span>{reward.label}</span>
        </div>)}
      </div>
    </section>)}</div>
    <SetRail current={current} jumps={rows.map(row => ({ id: row.id, label: row.value }))} active={active} onOpen={onOpen} />
  </div>;
}

function Stepper({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
  return <label>{label}<span className="tool-stepper">
    <button type="button" className="tool-step" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}><Minus size={14} /></button>
    <b>{value}</b>
    <button type="button" className="tool-step" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}><Plus size={14} /></button>
  </span></label>;
}

function TierButtons({ value, onChange }: { value: AugmentTierName | null; onChange: (tier: AugmentTierName) => void }) {
  return <div className="tool-tiers" role="group">{AUGMENT_TIERS.map(tier => <button key={tier} type="button" className={tier === "Prismatic" ? "tool-tier ui-tier-prismatic" : "tool-tier"} data-tier={tier} aria-pressed={value === tier} onClick={() => onChange(tier)}>{tier}</button>)}</div>;
}

function TierName({ tier }: { tier: AugmentTierName }) {
  return <strong className={tier === "Prismatic" ? "ui-tier-prismatic" : undefined} data-tier={tier}>{tier}</strong>;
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
        {SHOP_COSTS.map((value, index) => <th key={value} data-cost={value}><span className="tool-cost"><img src={COST_ICONS[index]} alt="" />{value}-cost<small> {SHOP_BAG[index]}</small></span></th>)}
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

function OddsAnswer({ rows }: { rows: { tier: AugmentTierName; percent: number }[] }) {
  return <div className="odds-answers">{rows.map(row => <article key={row.tier} data-tier={row.tier}>
    <img src={TIER_ICON[row.tier]} alt="" />
    <strong className={row.tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{row.percent}%</strong>
    <span className={row.tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{row.tier}</span>
  </article>)}</div>;
}

function PathColumn({ rows, first, second }: { rows: typeof AUGMENT_PATHS; first: AugmentTierName | null; second: AugmentTierName | null }) {
  return <table className="tool-table"><thead><tr><th>2-1</th><th>3-2</th><th>4-2</th><th>Full chance</th></tr></thead>
    <tbody>{rows.map(path => <tr className="tool-path" key={`${path.first}-${path.second}-${path.third}`} data-on={Boolean(second) && path.first === first && path.second === second}>
      <td data-tier={path.first}>{path.first}</td>
      <td data-tier={path.second}>{path.second}</td>
      <td data-tier={path.third} className={path.third === "Prismatic" ? "ui-tier-prismatic" : undefined}>{path.third}</td>
      <td>{path.chance}</td>
    </tr>)}</tbody></table>;
}

function AugmentOdds({ first, second, onFirst, onSecond }: { first: AugmentTierName | null; second: AugmentTierName | null; onFirst: (tier: AugmentTierName | null) => void; onSecond: (tier: AugmentTierName | null) => void }) {
  const next = first ? secondTierOdds(first) : [];
  const third = first && second ? thirdTierOdds(first, second) : [];
  const mid = Math.ceil(AUGMENT_PATHS.length / 2);
  return <>
    <div className="odds-row" aria-live="polite">
      <section className="odds-slot" data-on={!first}>
        <header><b>2-1</b> First augment</header>
        {first ? <div className="odds-face" data-tier={first}><img src={TIER_ICON[first]} alt="" /><TierName tier={first} /></div> : <div className="odds-wait">Pick your 2-1 tier</div>}
        <TierButtons value={first} onChange={onFirst} />
      </section>
      <section className="odds-slot" data-on={Boolean(first && !second)}>
        <header><b>3-2</b> {second ? "Second augment" : "Second augment odds"}{second && <button type="button" onClick={() => onSecond(null)}>Clear</button>}</header>
        {second ? <div className="odds-face" data-tier={second}><img src={TIER_ICON[second]} alt="" /><TierName tier={second} /></div>
          : first ? <OddsAnswer rows={next} /> : <div className="odds-wait">Pick your 2-1 tier</div>}
        <TierButtons value={second} onChange={onSecond} />
        {first && !second && <small>Second-augment odds round to whole percentages.</small>}
      </section>
      <section className="odds-slot" data-on={Boolean(first && second)}>
        <header><b>4-2</b> {second ? "Third augment odds" : "Third augment"}</header>
        {first && second ? <>
          <OddsAnswer rows={third} />
          <small>After {first}, then {second}</small>
        </> : <div className="odds-wait">Pick your 3-2 tier</div>}
      </section>
    </div>
    <h2>Full augment paths</h2>
    <div className="tool-paths">
      <PathColumn rows={AUGMENT_PATHS.slice(0, mid)} first={first} second={second} />
      <PathColumn rows={AUGMENT_PATHS.slice(mid)} first={first} second={second} />
    </div>
    <p className="tool-open-line">2-1 odds {AUGMENT_TIERS.map(tier => <b key={tier} data-tier={tier} className={tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{tier} {AUGMENT_OPENING[tier]}</b>)}</p>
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

function TableBody({ table, assets, first, second, onFirst, onSecond, onOpen }: {
  table: ToolTable; assets: Assets | null; first: AugmentTierName | null; second: AugmentTierName | null;
  onFirst: (tier: AugmentTierName | null) => void; onSecond: (tier: AugmentTierName | null) => void; onOpen: (id: string) => void;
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
  if (table.id === "prismatic") return <PrismaticBoard onOpen={onOpen} />;
  if (table.id === "true-damage") return <>
    <Track rows={TRUE_DAMAGE} current="true-damage" onOpen={onOpen} />
    <p className="tool-note">Sources disagree on the 300+ gold amount. Shown without one.</p>
  </>;
  if (table.id === "eight-bit") return <Track rows={EIGHT_BIT} current="eight-bit" onOpen={onOpen} />;
  return <Encounters onOpen={onOpen} />;
}

function bundleQty(name: string, when: string) {
  const known: Record<string, string> = {
    "Heartsteel|2-1 Base": "7 gold",
    "Heartsteel|Plus 3-2, 4-2": "2 gold",
    "Ionic Spark|2-1 Base": "7 gold",
    "Ionic Spark|Plus 3-2, 4-2": "10 gold",
    "K/DA|2-1 Base": "2 duplicators 10 gold",
    "Pentakill|2-1 Base": "7 gold",
    "True Damage|4-2 Base": "2 gold",
  };
  return known[`${name}|${when}`] ?? "";
}

function PrismaticBoard({ onOpen }: { onOpen: (id: string) => void }) {
  const active = useTracked(PRISMATIC.map(quest => quest.id));
  return <div className="tool-layout">
    <div className="tool-groups">{PRISMATIC.map(quest => <section className="quest" id={quest.id} key={quest.id}>
      <div className="quest-copy"><img src={TRAIT_ICON[quest.name] ?? PRISMATIC_ICON} alt="" onError={event => { event.currentTarget.src = PRISMATIC_ICON; }} /><div><h3>{quest.name}</h3><p>{quest.blurb}</p></div></div>
      <div className="quest-bundles">{quest.bundles.map(bundle => <div className="quest-bundle" key={bundle.when}><b>{bundle.when}</b><Icons icons={bundle.icons} label={bundleQty(quest.name, bundle.when)} />{bundle.note && <span>{bundle.note}</span>}</div>)}</div>
    </section>)}</div>
    <SetRail current="prismatic" jumps={PRISMATIC.map(quest => ({ id: quest.id, label: quest.name }))} active={active} onOpen={onOpen} />
  </div>;
}

function Encounters({ onOpen }: { onOpen: (id: string) => void }) {
  const active = useTracked(ENCOUNTERS.map(band => band.chance));
  return <div className="tool-layout"><div className="lad">{ENCOUNTERS.map((band, index) => <section className="ckp" id={band.chance} key={band.chance} style={{ ["--node" as string]: NODE[index % NODE.length] }}>
    <div className="ckp-node"><b>{index + 1}</b></div>
    <div className="ckp-hang">
      <strong style={{ color: NODE[index % NODE.length] }}>{band.chance} each</strong>
      <div className="enc-grid">{band.rows.map(row => <article className="enc-card" key={row.name}>{row.icon && <img className="is-hex" src={row.icon} alt="" />}<span>{row.name}{row.icon ? null : <small>no portrait</small>}</span></article>)}</div>
    </div>
  </section>)}</div>
  <SetRail current="encounters" jumps={ENCOUNTERS.map(band => ({ id: band.chance, label: band.chance }))} active={active} onOpen={onOpen} />
  <p className="tool-note">MetaTFT lists 4% for every encounter. These odds are TFTAcademy, matched by LittleBuddyBot.</p></div>;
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
    {tab !== "explorer" && <SearchField wrapperClassName="tool-search" aria-label="Search tables and checkpoints" placeholder={PLACEHOLDER[tab]} value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} clearOnEscape />}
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
      <TableBody table={table} assets={assets} first={first} second={second} onFirst={setFirst} onSecond={setSecond} onOpen={id => { setTableId(id); setAnchor(""); }} />
    </> : <div className="tool-grid">{tables.map(item => <button key={item.id} type="button" className="tool-card" onClick={() => setTableId(item.id)}>
      <span className="tool-card-top">{markFor(item.id) && <img className="tool-mark" src={markFor(item.id)} alt="" />}<h3>{item.title}</h3><Sources ids={item.sources} /></span>
      <p>{item.blurb}</p>
    </button>)}</div>}
  </div>;
}
