import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ArrowRight, ChevronDown, ExternalLink, Minus, Plus, Swords } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchField } from "@/components/ui/search-field";
import { Picker } from "../Picker";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { useRetryableSource } from "../../lib/retryReact";
import { freshFor, tftAssetsOptions } from "./queries";
import { EmblemTables } from "./TftEmblems";
import { AUGMENT_LOOT, LITTLE_BUDDY_DATES } from "./augmentLootData";
import { AugmentLootTable, CHEAT_CODE_TIERS, CheatCodeTable, PlayerDamageTables, SoloCostTable } from "./TftReferenceTables";
import { AugmentCard, CardTip, ItemCard } from "./TftHoverCard";
import { Art, TraitChip } from "./TftBoard";
import { BambooCredit, BambooTipRow, formatTipDate } from "./TftCompDetail";
import { ToolSearch } from "./ToolSearch";
import { AUGMENT_OPENING, AUGMENT_PATHS, AUGMENT_TIERS, secondTierOdds, thirdTierOdds, type AugmentTierName } from "./augmentOdds";
import { assetName, breakpointTone, dataAge, failureCopy, failureKindOf, orderedBoardUnits, SOURCE_ICONS, tierLabel, type Assets, type BambooGuide, type BambooTip, type Comp, type FailureKind, type Source, type Tier } from "./model";
import { augmentIdentity } from "./compAugments";
import { loadPinnedComp } from "./tftGuideData";
import { encounterTip, searchTechVault, TECH_VAULT_CATEGORIES, techVaultRows } from "./bambooModel";
import { rollBudgets, rollHitChances, rollSlots } from "./rollOdds";
import { augmentId, augmentIndex, encounterId, filterSmeech, recipeId, rewardId, smeechId, type SmeechRow, type ToolHit } from "./toolsSearch";
import {
  bundleQty, EIGHT_BIT, EIGHT_BIT_ICON, ENCOUNTERS,
  FACT_SOURCE_ICONS, GOLDEN_EGG, GOLDEN_EGG_ICON, ORB_GROUPS, POOL_ROWS, PRISMATIC, PRISMATIC_ICON,
  PVE_GROUPS, RATING_ICONS, RATING_SOURCES, RECIPE_COMPONENTS, RECIPE_GRID, SHOP_BAG, SHOP_COSTS, SHOP_LEVELS,
  SMEECH_ICON, TOOL_TABLES, TOOL_TABS, TOOLS_PATCH, TRAIT_ICONS, TRUE_DAMAGE, TRUE_DAMAGE_ICON, XP_ROWS,
  type Checkpoint, type FactSource, type LootGroup, type RatingSource, type RewardRow, type ToolTab, type ToolTable,
} from "./toolsData";
import { COST_ICONS, GOLD_ICON } from "./toolIcons";
import "./tft-comps.css";
import "./tft-tools.css";

type Rating = {
  augment_api_name: string;
  provider: string;
  source_url: string;
  tier: string | null;
  avg_placement: number | null;
};

const TIER_ORDER = ["S+", "S", "A", "B", "C", "D", "X"];
const TIER_COLORS = ["splus", "s", "a", "b", "c", "d"];

function readParam(name: string) {
  return new URLSearchParams(location.search).get(name) ?? "";
}

function tabFromParam(value: string): ToolTab {
  return TOOL_TABS.some(tab => tab.id === value) ? value as ToolTab : "odds";
}

function tierFromParam(value: string): AugmentTierName | null {
  return AUGMENT_TIERS.find(tier => tier.toLowerCase() === value.toLowerCase()) ?? null;
}

const REFERENCE_DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

function Sources({ ids, tableId }: { ids: FactSource[]; tableId?: string }) {
  const updated = tableId && LITTLE_BUDDY_DATES[tableId];
  const [openFailed, setOpenFailed] = useState(false);
  const url = `https://www.littlebuddybot.com/en/${tableId}/`;
  return <span className="tool-sources">{ids.map(id => id === "LittleBuddyBot" && updated
    ? <a key={id} className="tool-source-reference" href={url} target="_blank" rel="noreferrer" onClick={event => {
      if (!isTauri()) return;
      event.preventDefault();
      setOpenFailed(false);
      void invoke("open_guide_source", { url }).catch(() => setOpenFailed(true));
    }}>
      <RetryImg src={FACT_SOURCE_ICONS[id]} alt="" />
      <span>{id}<small>Updated <time dateTime={updated}>{REFERENCE_DATE.format(new Date(updated))}</time></small></span>
      <ExternalLink size={14} aria-hidden />
    </a>
    : <Tooltip key={id} label={id}>
    <span className="tool-source" tabIndex={0} role="img" aria-label={id}><RetryImg src={FACT_SOURCE_ICONS[id]} alt="" /></span>
  </Tooltip>)}{openFailed && <small className="tool-source-error" role="status">Couldn’t open the source.</small>}</span>;
}

const HEXCORE = "https://raw.communitydragon.org/16.23/game/assets/maps/tft/icons/augments/hexcore";
const TIER_ICON: Record<AugmentTierName, string> = {
  Silver: `${HEXCORE}/silverdestiny_i.png`,
  Gold: `${HEXCORE}/goldendestiny_ii.png`,
  Prismatic: `${HEXCORE}/prismaticdestiny_iii.png`,
};
const LADDER_TONES = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 7, 7];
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
    <RetryImg className={/champion_icons/.test(src) ? "is-hex" : ""} src={src} alt="" />
    {badges[index] && <i>{badges[index]}</i>}
  </span>)}</span>;
}

function SheetMark({ className, academy, fallback }: { className?: string; academy: string; fallback: string }) {
  const img = useRetryableSource([academy, fallback]);
  return img.src ? <img key={img.key} className={className} src={img.src} alt="" onError={img.onError} onLoad={img.onLoad} /> : null;
}

function markFor(id: string, className?: string) {
  if (id === "player-damage") return <Swords className={className} aria-hidden trigger="manual" />;
  const sheet = AUGMENT_LOOT.find(entry => entry.id === id);
  if (sheet) return <SheetMark className={className} academy={`https://assets.tftacademy.com/augments/${sheet.apiName}.webp`} fallback={TIER_ICON[AUGMENT_TIERS[sheet.tier - 1]]} />;
  const marks: Record<string, string> = {
    shop: COST_ICONS[3], pool: COST_ICONS[2], xp: COST_ICONS[0],
    recipes: "https://assets.tftacademy.com/items/DA_InfinityEdge.webp",
    "augment-odds": TIER_ICON.Prismatic, "augment-list": TIER_ICON.Gold, "golden-egg": GOLDEN_EGG_ICON,
    "cheat-code": CHEAT_CODE_TIERS[0].icon,
    orbs: "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
    pve: "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
    "solo-1-costs": COST_ICONS[0],
    prismatic: PRISMATIC_ICON, "true-damage": TRUE_DAMAGE_ICON, "eight-bit": EIGHT_BIT_ICON,
    "smeech-unlock": SMEECH_ICON,
    "tech-vault": SOURCE_ICONS.Bamboo,
    encounters: "https://assets.tftacademy.com/champions/champion_icons/DA_Sona19.webp",
  };
  return <RetryImg className={className} src={marks[id]} alt="" />;
}

function AugmentIcon({ art, fallback }: { art: string; fallback: string }) {
  const img = useRetryableSource([art, fallback]);
  return img.src ? <img key={img.key} src={img.src} alt="" loading="lazy" onError={img.onError} onLoad={img.onLoad} /> : null;
}

type Matches = ReadonlySet<string> | undefined;

function jumpTo(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start", behavior: "instant" });
}

// A search pick: centre it, so the highlight is not under the window edge.
function reveal(id: string) {
  document.getElementById(id)?.scrollIntoView({ block: "center", behavior: "instant" });
}

function RewardRows({ rows, group, matches, cards = false }: { rows: RewardRow[]; group: string; matches: Matches; cards?: boolean }) {
  return <div className={cards ? "tool-reward-cards" : "tool-reward-ledger"}>{rows.map((row, i) => {
    const id = rewardId(group, i);
    return <div className="tool-option" id={id} key={id} data-match={matches?.has(group) || matches?.has(id)}>
      {row.chance ? <b>{row.chance}</b> : <b aria-hidden />}
      <Icons icons={row.icons} label={row.label} /><span>{row.label}</span>
    </div>;
  })}</div>;
}

function useTracked(ids: string[]) {
  const rail = useRef<HTMLElement>(null);
  const jumped = useRef<{ id: string; top: number } | null>(null);
  const [active, setActive] = useState("");
  const key = ids.join("|");
  useEffect(() => {
    const scroller = rail.current?.closest<HTMLElement>(".dashboard-main");
    const nodes = key.split("|").map(id => document.getElementById(id)).filter((node): node is HTMLElement => Boolean(node));
    if (!scroller || !nodes.length) return;
    // Search centres the match before this effect. Pin its checkpoint just like a rail click.
    const target = nodes.find(node => node.matches('[data-match="true"]') || node.querySelector('[data-match="true"]'));
    if (target) {
      jumped.current = { id: target.id, top: scroller.scrollTop };
      setActive(target.id);
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      if (jumped.current && Math.abs(scroller.scrollTop - jumped.current.top) <= 1) {
        setActive(jumped.current.id);
        return;
      }
      jumped.current = null;
      const line = scroller.getBoundingClientRect().top + 36;
      let nearest = nodes[0];
      for (const node of nodes) {
        if (node.getBoundingClientRect().top > line) break;
        nearest = node;
      }
      setActive(nearest.id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    scroller.addEventListener("scroll", schedule, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(scroller);
    schedule();
    return () => {
      scroller.removeEventListener("scroll", schedule);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [key]);
  function go(id: string) {
    const scroller = rail.current?.closest<HTMLElement>(".dashboard-main");
    jumpTo(id);
    if (scroller) jumped.current = { id, top: scroller.scrollTop };
    setActive(id);
  }
  return { rail, active: ids.includes(active) ? active : ids[0], go };
}

function Groups({ groups, matches }: { groups: LootGroup[]; matches: Matches }) {
  const [expanded, setExpanded] = useState(() => new Set([groups[0].id, ...groups
    .filter(group => [...matches ?? []].some(key => key === group.id || key.startsWith(`${group.id}-reward-`)))
    .map(group => group.id)]));
  return <div className="tool-groups">{groups.map(group => {
    const open = expanded.has(group.id);
    const orb = /^(.*? orb) (Stages? .+)$/.exec(group.title);
    const stage = /^(Stages? \d+\+?) (.+)$/.exec(group.title);
    const icon = group.icon ?? `https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-${["silver", "blue", "blue", "gold", "silver", "prismatic"][groups.indexOf(group)]}.png`;
    return <section className="tool-group" id={group.id} key={group.id} data-match={matches?.has(group.id)}>
      <h3><Button variant="ghost" className="tool-group-toggle" aria-expanded={open}
        aria-controls={`${group.id}-options`} onClick={() => setExpanded(current => {
          const next = new Set(current);
          if (next.has(group.id)) next.delete(group.id);
          else next.add(group.id);
          return next;
        })}>
        <img src={icon} alt="" /><span className={group.id.startsWith("prismatic-") ? "ui-tier-prismatic" : undefined}>{orb?.[1] ?? stage?.[1] ?? group.title}</span><small>{orb?.[2] ?? stage?.[2]}</small><ChevronDown size={16} />
      </Button></h3>
      <div id={`${group.id}-options`} hidden={!open}>
        {open && <><div className="tool-loot-labels"><span>Chance</span><span>Rewards</span></div><RewardRows rows={group.rows} group={group.id} matches={matches} /></>}
      </div>
    </section>;
  })}</div>;
}

function SetRail({ current, jumps, onOpen }: { current: string; jumps: { id: string; label: string }[]; onOpen: (id: string) => void }) {
  const pages = TOOL_TABLES.filter(table => table.tab === "set19");
  const { rail, active, go } = useTracked(jumps.map(jump => jump.id));
  return <nav ref={rail} className="tool-index" aria-label="Set 19 sections">
    <span className="tool-index-k">On this tab</span>
    {pages.map(page => <Button variant="ghost" key={page.id} aria-current={page.id === current ? "page" : undefined} onClick={() => onOpen(page.id)}>{page.title}</Button>)}
    {jumps.length > 1 && <div className="tool-checkpoints" data-long={jumps.some(jump => jump.label.length > 7)}>
      <b>Jump to checkpoint</b>
      {jumps.map(jump => <Button variant="ghost" key={jump.id} aria-current={jump.id === active ? "location" : undefined} onClick={() => go(jump.id)}>{jump.label}</Button>)}
    </div>}
  </nav>;
}

function Track({ rows, current, onOpen, matches }: { rows: Checkpoint[]; current: string; onOpen: (id: string) => void; matches: Matches }) {
  return <div className="tool-layout">
    <div className="lad">{rows.map((row, index) => <section className="ckp" id={row.id} key={row.id}
      data-cost={LADDER_TONES[index]} data-match={matches?.has(row.id)} aria-label={`Checkpoint ${row.value}`}>
      <div className="ckp-node">{index + 1}</div>
      <div className="ckp-value"><strong>{row.value}</strong><span>{current === "true-damage" ? "Bling" : "Score"}</span></div>
      <RewardRows rows={row.rows} group={row.id} matches={matches} />
    </section>)}</div>
    <SetRail current={current} jumps={rows.map(row => ({ id: row.id, label: row.value }))} onOpen={onOpen} />
  </div>;
}

function Stepper({ label, value, max, step = 1, unit, icon, onChange }: {
  label: string; value: number; max: number; step?: number; unit: string; icon: string; onChange: (value: number) => void;
}) {
  // Typed text stays as typed while focused; the clamped value shows again on blur.
  const [draft, setDraft] = useState<string | null>(null);
  return <div className="tool-field" role="group" aria-label={label}>
    <span>{label}</span>
    <div className="tool-stepper">
      <img src={icon} alt="" />
      <label className="tool-stepper-value">
        <Input className="tool-stepper-input" inputMode="numeric" aria-label={label} value={draft ?? String(value)}
          onFocus={event => event.currentTarget.select()}
          onChange={event => {
            const text = event.target.value.replace(/\D/g, "").slice(0, 3);
            setDraft(text);
            if (text) onChange(Math.min(max, Math.floor(Number(text) / step) * step));
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        <span>{unit}</span>
      </label>
      <Button variant="ghost" className="tool-step" aria-label={`Decrease ${label}`} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - step))}><Minus size={14} /></Button>
      <Button variant="ghost" className="tool-step" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}><Plus size={14} /></Button>
    </div>
  </div>;
}

function TierButtons({ value, onChange }: { value: AugmentTierName | null; onChange: (tier: AugmentTierName) => void }) {
  return <div className="tool-tiers" role="group" aria-label="Augment tier">{AUGMENT_TIERS.map(tier => <Button variant="ghost" key={tier} className="tool-tier" data-tier={tier} aria-pressed={value === tier} onClick={() => onChange(tier)}><span className={tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{tier}</span></Button>)}</div>;
}

function TierName({ tier }: { tier: AugmentTierName }) {
  return <strong className={tier === "Prismatic" ? "ui-tier-prismatic" : undefined} data-tier={tier}>{tier}</strong>;
}

function LevelBadge({ level, active }: { level: number; active?: boolean }) {
  return <span className="tool-level-badge" data-active={active} aria-hidden>{level}</span>;
}

function ShopTable({ assets }: { assets: Assets | null }) {
  const queryClient = useQueryClient();
  const [unitId, setUnitId] = useState("");
  const [level, setLevel] = useState(8);
  const [gold, setGold] = useState(40);
  const [owned, setOwned] = useState(0);
  const [taken, setTaken] = useState(0);
  const pinnedQuery = useQuery({
    queryKey: ["tft_pinned_comp"],
    queryFn: loadPinnedComp,
    staleTime: 0,
    retry: false,
  });

  useEffect(() => {
    const stop = listen("tft_pinned_comp_cleared", () => {
      void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp"] });
    });
    return () => { void stop.then(unlisten => unlisten()).catch(() => {}); };
  }, [queryClient]);

  const pinned: Comp | null | undefined = pinnedQuery.isPending ? undefined : pinnedQuery.isError ? null : pinnedQuery.data;
  const error = pinnedQuery.isError ? "Couldn't read the pinned comp." : "";

  const units = useMemo(() => {
    if (!pinned) return [];
    const seen = new Set<string>();
    return orderedBoardUnits(pinned, assets ?? undefined).filter(unit => {
      const cost = assets?.champion_costs[unit.api_name];
      if (cost != null && !(SHOP_COSTS as readonly number[]).includes(cost)) return false;
      if (seen.has(unit.api_name)) return false;
      seen.add(unit.api_name);
      return true;
    });
  }, [pinned, assets]);

  useEffect(() => {
    if (!units.length) { setUnitId(""); return; }
    setUnitId(current => units.some(unit => unit.api_name === current) ? current
      : (units.find(unit => unit.api_name === pinned?.main_champion) ?? units[0]).api_name);
  }, [units, pinned]);

  const target = units.find(unit => unit.api_name === unitId) ?? units[0];
  const targetId = target?.api_name ?? "";
  const cost = (assets?.champion_costs[targetId] ?? 4) as (typeof SHOP_COSTS)[number];
  const costIndex = Math.max(0, (SHOP_COSTS as readonly number[]).indexOf(cost));
  const bag = POOL_ROWS.find(row => row.cost === cost) ?? POOL_ROWS[3];
  const costIcon = COST_ICONS[costIndex] ?? COST_ICONS[3];
  const name = target ? assetName(targetId, assets?.champions[targetId]) : "";
  const odds = SHOP_LEVELS.find(row => row.level === level)?.odds[costIndex] ?? 0;
  const slots = rollSlots(gold);
  const rolls = slots / 5;
  const rollBase = { shopChance: (odds ?? 0) / 100, copies: bag.copies, pool: bag.pool, owned, taken };
  const chances = rollHitChances({ ...rollBase, slots });
  const budgets = rollBudgets(rollBase);

  useEffect(() => { setOwned(0); setTaken(0); }, [targetId]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (pinned === undefined) return <Skeleton label="Loading pinned comp" rows={4} height={64} />;
  if (!pinned || !target) return <EmptyState title="Pin a comp to run roll odds">Units from your pinned comp appear here for the shop odds and roll calculator.</EmptyState>;

  return <div className="tool-odds">
    <section className="tool-odds-target" aria-label="Target unit and roll settings">
      <div className="tool-odds-target-pick">
        <div className="tool-odds-target-head">
          <span>Target unit</span><small>{pinned.name}</small>
          <Picker className="tool-level-picker tool-target-picker tool-odds-target-picker" label="Target unit" hideLabel value={targetId} defaultValue={units.find(unit => unit.api_name === pinned?.main_champion)?.api_name ?? units[0]?.api_name} onChange={setUnitId}
            options={units.map(unit => ({ value: unit.api_name, label: assetName(unit.api_name, assets?.champions[unit.api_name]),
              icon: <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /> }))}
            trigger={<><Art id={targetId} asset={assets?.champions[targetId]} /><span>{name}</span></>} />
        </div>
        <div className="tool-odds-units" role="group" aria-label={`Units in ${pinned.name}`}>
          {units.map(unit => {
            const unitName = assetName(unit.api_name, assets?.champions[unit.api_name]);
            const unitCost = assets?.champion_costs[unit.api_name];
            return <Tooltip key={unit.api_name} label={unitName}>
              <button type="button" className="tool-odds-unit-btn" data-cost={unitCost} aria-pressed={unit.api_name === targetId}
                aria-label={unitName} onClick={() => setUnitId(unit.api_name)}><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></button>
            </Tooltip>;
          })}
        </div>
      </div>
      <div className="tool-odds-controls">
        <div className="tool-field"><span>Shop level</span>
          <Picker className="tool-level-picker" label="Shop level" hideLabel value={String(level)} defaultValue="8" onChange={value => setLevel(Number(value))}
            options={SHOP_LEVELS.map(row => ({ value: String(row.level), label: `Level ${row.level}`, icon: <LevelBadge level={row.level} /> }))}
            trigger={<><LevelBadge level={level} active /><span>Level {level}</span></>} />
        </div>
        <Stepper label="Copies owned" value={owned} max={bag.copies - taken} unit={`of ${bag.copies}`} icon={costIcon} onChange={setOwned} />
        <Stepper label="Other copies out" value={taken} max={bag.copies - owned} unit={`of ${bag.copies}`} icon={costIcon} onChange={setTaken} />
        <Stepper label="Gold to roll" value={gold} max={100} step={2} unit="gold" icon={GOLD_ICON} onChange={setGold} />
      </div>
      <div className="tool-results" data-cost={cost} aria-live="polite">
        {chances.map((chance, index) => <div key={index}>
          <span>{index + 1}+ {index === 0 ? "copy" : "copies"}</span>
          <strong>{chance.toFixed(1)}<small>%</small></strong>
          <div className="tool-meter" aria-hidden><i style={{ width: `${chance}%` }} /></div>
        </div>)}
      </div>
    </section>

    <div className="tool-odds-body">
      <div className="tool-odds-main">
        <header className="tool-head tool-shop-head">
          <div><h2><LevelBadge level={level} active />Shop odds</h2></div>
          <Sources ids={["TFTAcademy", "MetaTFT"]} />
        </header>
        <table className="tool-table tool-shop">
          <thead><tr>
            <th>Level</th>
            {SHOP_COSTS.map((value, index) => <th key={value} data-cost={value}><span className="tool-cost"><img src={COST_ICONS[index]} alt="" />{value}-cost</span></th>)}
            <th>Next level</th>
          </tr><tr className="tool-bag"><th scope="row">Bag size</th>{SHOP_BAG.map((size, i) => <td key={SHOP_COSTS[i]}>{size}<span> copies</span></td>)}<td>-</td></tr></thead>
          <tbody>{SHOP_LEVELS.map(row => <tr key={row.level} data-selected={row.level === level}>
            <th scope="row"><Button variant="ghost" className="tool-level" aria-pressed={row.level === level} onClick={() => setLevel(row.level)}><LevelBadge level={row.level} active={row.level === level} />Level {row.level}</Button></th>
            {row.odds.map((value, index) => <td key={SHOP_COSTS[index]} data-cost={value == null ? undefined : SHOP_COSTS[index]}>{value == null ? "-" : `${value}%`}</td>)}
            <td>{row.xp == null ? "-" : `${row.xp} XP`}</td>
          </tr>)}</tbody>
        </table>
      </div>

      <aside className="tool-odds-side" aria-label="Roll odds for the target unit">
        <header className="tool-odds-unit" data-cost={cost}>
          <span className="tool-odds-art"><Art id={targetId} asset={assets?.champions[targetId]} /></span>
          <div><strong>{name}</strong><small>{cost}-cost</small></div>
          <span className="tool-odds-gold"><img src={GOLD_ICON} alt="" /><b>{gold} gold</b><small>{rolls} rolls</small></span>
        </header>
        <div className="tool-budgets-head"><h3>Compare budgets</h3><small>{slots} slots at {gold} gold</small></div>
        <table className="tool-table tool-budgets" aria-label="Copy odds by roll budget">
          <thead><tr><th>Roll gold</th><th>1+ copy</th><th>2+ copies</th><th>3+ copies</th></tr></thead>
          <tbody>{budgets.map(row => <tr key={row.gold} data-selected={row.gold === gold}>
            <th scope="row"><img src={GOLD_ICON} alt="" />{row.gold}</th>
            {row.chances.map((chance, index) => <td key={index}>{chance.toFixed(1)}%</td>)}
          </tr>)}</tbody>
        </table>
        <p className="tool-odds-foot">{bag.copies} {name} copies in a pool of {bag.pool}. Each hit is bought.</p>
      </aside>
    </div>
  </div>;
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
    <tbody>{rows.map(path => <tr className="tool-path" key={`${path.first}-${path.second}-${path.third}`} data-on={path.first === first && (!second || path.second === second)}>
      {[path.first, path.second, path.third].map((tier, i) => <td data-tier={tier} key={i}><TierName tier={tier} /></td>)}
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
        <header><b>3-2</b> {second ? "Second augment" : "Second augment odds"}{second && <Button variant="ghost" onClick={() => onSecond(null)}>Clear</Button>}</header>
        {second ? <div className="odds-face" data-tier={second}><img src={TIER_ICON[second]} alt="" /><TierName tier={second} /></div>
          : first ? <OddsAnswer rows={next} /> : <div className="odds-wait">Pick your 2-1 tier</div>}
        {first && <TierButtons value={second} onChange={onSecond} />}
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
    <p className="tool-open-line">2-1 odds {AUGMENT_TIERS.map(tier => <b key={tier} data-tier={tier}><span className={tier === "Prismatic" ? "ui-tier-prismatic" : undefined}>{tier} {AUGMENT_OPENING[tier]}</span></b>)}</p>
    <div className="tool-paths">
      <PathColumn rows={AUGMENT_PATHS.slice(0, mid)} first={first} second={second} />
      <PathColumn rows={AUGMENT_PATHS.slice(mid)} first={first} second={second} />
    </div>
  </>;
}

function useRatings() {
  const query = useQuery({
    queryKey: ["tft_augment_ratings"],
    queryFn: () => invoke<Rating[]>("tft_augment_ratings"),
    staleTime: freshFor,
  });
  return { rows: query.data ?? null, error: query.isError ? "Augment tiers are unavailable." : "" };
}

function AugmentList({ augments, matches, data }: {
  augments: Assets["augments"]; matches: Matches; data: ReturnType<typeof useRatings>;
}) {
  const { rows, error } = data;
  const [source, setSource] = useState<RatingSource>("TFTAcademy");
  const mine = new Map((rows ?? []).filter(row => row.provider === source).map(row => [row.augment_api_name, row]));
  // A searched augment shows even when this source does not rate it.
  const picked = [...matches ?? []][0]?.slice("augment-".length);
  useEffect(() => { if (rows && picked) reveal(augmentId(picked)); }, [rows, picked]);
  const rawIds = picked && !mine.has(picked) ? [...mine.keys(), picked] : [...mine.keys()];
  const displayKey = (id: string) => augmentIdentity(id, augments[id]);
  const pickedKey = picked ? displayKey(picked) : null;
  const seen = new Set<string>();
  const deduped = rawIds.filter(id => {
    if (id === picked) return false;
    const key = displayKey(id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const ids = picked && rawIds.includes(picked)
    ? [picked, ...deduped.filter(id => displayKey(id) !== pickedKey)]
    : deduped;
  const groups = TIER_ORDER.map(tier => ({ tier, ids: ids.filter(id => (mine.get(id)?.tier ?? "X").toUpperCase() === tier) }));
  const ratings = new Map<string, Rating[]>();
  for (const row of rows ?? []) {
    const list = ratings.get(row.augment_api_name) ?? [];
    list.push(row);
    ratings.set(row.augment_api_name, list);
  }
  return <>
    <div className="tool-switch" role="group" aria-label="Augment source">{RATING_SOURCES.map(value => <Button variant="ghost" key={value} aria-pressed={value === source} onClick={() => setSource(value)}>
      <img src={RATING_ICONS[value]} alt="" />{value}
    </Button>)}</div>
    {error && <Notice tone="error">{error}</Notice>}
    {rows === null && !error && <Skeleton label="Loading augment tiers" rows={4} height={48} />}
    {rows && !ids.length && !error && <EmptyState title="No augments from this source">Try another source.</EmptyState>}
    <div className="tool-tier-board">{groups.map(({ tier, ids }, index) => ids.length > 0 && <section className="tool-tier-block" key={tier}
      style={{ "--tier-tone": TIER_COLORS[index] ? `var(--ui-tier-${TIER_COLORS[index]})` : "var(--ui-text-2)" } as CSSProperties}>
      <h3 aria-label={tier === "X" ? "Unrated" : `${tier} tier`}>{tier === "X" ? "—" : tier}</h3>
      <div className="tool-augs">{ids.map(id => {
        const asset = augments[id];
        const name = assetName(id, asset);
        const art = asset?.icon_url ?? `https://assets.tftacademy.com/augments/${id}.webp`;
        const fallback = TIER_ICON[AUGMENT_TIERS[(asset?.tier ?? 2) - 1]] ?? TIER_ICON.Gold;
        const nameClass = asset?.tier === 3 ? "ui-tier-prismatic" : undefined;
        return <CardTip key={id} label={name} card={<AugmentCard id={id} asset={{ ...asset, name, icon_url: art }} fallbackIcon={fallback}>
          {(ratings.get(id) ?? []).map(row => {
            const ratingTier = row.tier && row.tier.toUpperCase() !== "X" ? row.tier.toUpperCase() as Tier : null;
            return <div className="tool-aug-rating" key={row.provider}>
              <img src={RATING_ICONS[row.provider as RatingSource]} alt="" /><span>{row.provider}</span>
              <strong data-tier={ratingTier ?? undefined}>{ratingTier ? tierLabel(ratingTier, row.provider as Source)
                : row.tier ? "Unrated" : row.avg_placement != null ? `Avg ${row.avg_placement.toFixed(2)}` : "Unrated"}</strong>
            </div>;
          })}
        </AugmentCard>}>
          <span className="tool-aug" tabIndex={0} id={augmentId(id)} data-match={matches?.has(augmentId(id))}><AugmentIcon art={art} fallback={fallback} /><span className={nameClass}>{name}</span></span>
        </CardTip>;
      })}</div>
    </section>)}</div>
  </>;
}

const recipeItem = (assets: Assets | null, name: string) =>
  Object.values(assets?.items ?? {}).find(item => item.name.toLowerCase() === name.toLowerCase());

function Recipes({ assets, matches }: { assets: Assets | null; matches: Matches }) {
  const [[r, c], setSelection] = useState(() => {
    const found = /^recipe-(\d)-(\d)$/.exec([...matches ?? []][0] ?? "");
    return found ? [Number(found[1]), Number(found[2])] : [1, 2];
  });
  const selected = RECIPE_GRID[r][c];

  function move(event: ReactKeyboardEvent, row: number, column: number) {
    switch (event.key) {
      case "ArrowUp": row--; break;
      case "ArrowDown": row++; break;
      case "ArrowLeft": column--; break;
      case "ArrowRight": column++; break;
      default: return;
    }
    event.preventDefault();
    if (!RECIPE_GRID[row]?.[column]) return;
    setSelection([row, column]);
    document.getElementById(recipeId(row, column))?.focus();
  }

  return <div id="recipes" tabIndex={-1} className="tool-matrix">
    <div className="tool-formula" aria-live="polite">
      <img src={selected.icon} alt="" /><strong>{selected.name}</strong>
      {[r, c].map((index, i) => <span key={i}>{i > 0 && <Plus size={14} />}<img src={RECIPE_COMPONENTS[index].icon} alt="" />{RECIPE_COMPONENTS[index].name}</span>)}
    </div>
    <table className="tool-recipe" aria-label="Item recipes">
      <thead><tr><td />{RECIPE_COMPONENTS.map(component => <th scope="col" key={component.name}><img src={component.icon} alt="" />{component.name}</th>)}</tr></thead>
      <tbody>{RECIPE_GRID.map((row, rowIndex) => <tr key={RECIPE_COMPONENTS[rowIndex].name}>
        <th scope="row"><img src={RECIPE_COMPONENTS[rowIndex].icon} alt="" />{RECIPE_COMPONENTS[rowIndex].name}</th>
        {row.map((cell, column) => {
          const id = recipeId(rowIndex, column);
          const picked = rowIndex === r && column === c;
          return <td key={id} data-cross={rowIndex === r || column === c}>
            <CardTip label={cell.name} side="top" card={<ItemCard id={cell.name} assets={assets} asset={recipeItem(assets, cell.name)
              ?? { name: cell.name, icon_url: cell.icon, description: `${RECIPE_COMPONENTS[rowIndex].name} + ${RECIPE_COMPONENTS[column].name}` }} />}>
              <Button variant="ghost" id={id} aria-label={cell.name} aria-pressed={picked} tabIndex={picked ? 0 : -1}
                onKeyDown={event => move(event, rowIndex, column)} onClick={() => setSelection([rowIndex, column])}>
                <img src={cell.icon} alt="" />
              </Button>
            </CardTip>
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function TableBody({ table, assets, matches, first, second, onFirst, onSecond, onOpen }: {
  table: ToolTable; assets: Assets | null; matches: Matches; first: AugmentTierName | null; second: AugmentTierName | null;
  onFirst: (tier: AugmentTierName | null) => void; onSecond: (tier: AugmentTierName | null) => void; onOpen: (id: string) => void;
}) {
  if (table.id === "player-damage") return <PlayerDamageTables />;
  if (table.id === "cheat-code") return <CheatCodeTable />;
  if (table.id === "solo-1-costs") return <SoloCostTable assets={assets} matches={matches} />;
  if (table.id === "tech-vault") return <TechVault assets={assets} />;
  const sheet = AUGMENT_LOOT.find(entry => entry.id === table.id);
  if (sheet) return <AugmentLootTable sheet={sheet} assets={assets} matches={matches} />;
  if (table.id === "pool") return <>
    <table className="tool-table tool-pool"><thead><tr><th>Cost</th><th>Copies each</th><th>Base units</th><th>Unlocks</th><th>Base pool</th><th>With unlocks</th></tr></thead>
      <tbody>{POOL_ROWS.map(row => <tr key={row.cost} data-cost={row.cost} data-selected={row.cost === 4}>
        <th scope="row"><span className="tool-cost">{row.cost <= 5 ? <img src={COST_ICONS[row.cost - 1]} alt="" /> : <LevelBadge level={row.cost} />}{row.cost}-cost</span></th>
        <td>{row.copies}</td><td>{row.units}</td><td>{row.unlocks}</td>
        <td className="tool-pool-bar"><span className="tool-meter" aria-hidden><i style={{ width: `${row.pool / POOL_ROWS[0].pool * 100}%` }} /></span><b>{row.pool}</b></td><td>{row.max}</td>
      </tr>)}</tbody></table>
    <p className="tool-note">Pool counts base units only. Each unlock adds its copies, up to {POOL_ROWS.map(row => row.max).join(", ")}.</p>
  </>;
  if (table.id === "xp") return <ol className="tool-xp" aria-label="Experience by level">
    {XP_ROWS.map(row => <li key={row.level} data-active={!!row.note}>
      <span>Level {row.level}</span><LevelBadge level={row.level} active={!!row.note} />
      <strong>+{row.gain} XP</strong><small>{row.total} total</small>{row.note && <small>{row.note}</small>}
    </li>)}
  </ol>;
  if (table.id === "recipes") return <>
    <Recipes assets={assets} matches={matches} />
    <EmblemTables matches={matches} />
  </>;
  if (table.id === "augment-odds") return <AugmentOdds first={first} second={second} onFirst={onFirst} onSecond={onSecond} />;
  if (table.id === "golden-egg") return <div className="tool-egg">
    <aside><img src={GOLDEN_EGG_ICON} alt="" /><strong>The Golden Egg</strong><span>11 rounds to hatch</span>
      <p>Gain a golden egg that hatches in 11 rounds for a huge amount of loot. Winning a player combat takes an extra round off the timer. Since 19.1, PvE wins also count for 2.</p>
    </aside>
    <RewardRows rows={GOLDEN_EGG} group={table.id} matches={matches} cards />
  </div>;
  if (table.id === "orbs") return <>
    <Groups key="orbs" groups={ORB_GROUPS} matches={matches} />
    <p className="tool-note">Gold orb sources differ on some amounts.</p>
  </>;
  if (table.id === "pve") return <>
    <Groups key="pve" groups={PVE_GROUPS} matches={matches} />
    <p className="tool-note">Stage 4 totals include a component anvil.</p>
  </>;
  if (table.id === "prismatic") return <PrismaticBoard onOpen={onOpen} matches={matches} />;
  if (table.id === "true-damage") return <>
    <Track rows={TRUE_DAMAGE} current="true-damage" onOpen={onOpen} matches={matches} />
    <p className="tool-note">Sources disagree on the 300+ gold amount. Shown without one.</p>
  </>;
  if (table.id === "eight-bit") return <Track rows={EIGHT_BIT} current="eight-bit" onOpen={onOpen} matches={matches} />;
  return <Encounters onOpen={onOpen} matches={matches} />;
}

function PrismaticBoard({ onOpen, matches }: { onOpen: (id: string) => void; matches: Matches }) {
  return <div className="tool-layout">
    <div className="tool-groups">{PRISMATIC.map(quest => <section className="quest" id={quest.id} key={quest.id} data-match={matches?.has(quest.id)}>
      <div className="quest-copy"><img src={TRAIT_ICONS[quest.name] ?? PRISMATIC_ICON} alt="" /><h3>{quest.name}</h3><p>{quest.blurb}</p></div>
      <div className="quest-bundles">{quest.bundles.map(bundle => <div className="quest-bundle" key={bundle.when}><b>{bundle.when}</b><Icons icons={bundle.icons} label={bundleQty(quest.name, bundle.when)} />{bundle.note && <span>{bundle.note}</span>}</div>)}</div>
    </section>)}</div>
    <SetRail current="prismatic" jumps={PRISMATIC.map(quest => ({ id: quest.id, label: quest.name }))} onOpen={onOpen} />
  </div>;
}

type BambooGuideState = {
  status: "loading" | "ready" | "error";
  tips: BambooTip[];
  retrying: boolean;
  stale: boolean;
  fetchedAt?: number;
  oldSet?: boolean;
  set?: number | null;
  failure: FailureKind | null;
};

function useBambooGuide() {
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const forceRef = useRef(false);
  const query = useQuery({
    queryKey: ["tft_bamboo_tips"],
    queryFn: () => {
      const refresh = forceRef.current;
      forceRef.current = false;
      return invoke<BambooGuide>("tft_bamboo_tips", refresh ? { refresh: true } : {});
    },
    staleTime: freshFor,
    retry: false,
  });
  useEffect(() => {
    if (query.error) setFailed(true);
    else if (query.isSuccess) setFailed(false);
  }, [query.error, query.isSuccess]);
  const status: BambooGuideState["status"] = query.error || (failed && !query.isSuccess) ? "error" : query.data === undefined ? "loading" : "ready";
  const failure = query.error ? failureKindOf(query.error) : query.data?.failure ?? null;
  return {
    status,
    tips: query.data?.tips ?? [],
    retrying,
    stale: Boolean(query.data?.stale),
    fetchedAt: query.data?.fetched_at,
    oldSet: Boolean(query.data?.old_set),
    set: query.data?.set ?? null,
    failure,
    reload: () => {
      forceRef.current = true;
      setRetrying(true);
      void query.refetch().finally(() => setRetrying(false));
    },
  };
}

function TechVault({ assets }: { assets: Assets | null }) {
  const guide = useBambooGuide();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [sourceError, setSourceError] = useState("");
  const rows = useMemo(
    () => guide.status === "ready" ? searchTechVault(techVaultRows(guide.tips), query, category, assets) : [],
    [guide.status, guide.tips, query, category, assets],
  );
  const filters = ["All", ...TECH_VAULT_CATEGORIES];
  return <section className="tool-vault" aria-label="Tech Vault">
    <div className="tool-vault-bar">
      <SearchField aria-label="Search Tech Vault tips" placeholder="Search by subject, category or tip text" value={query}
        onClear={() => setQuery("")} onChange={event => setQuery(event.target.value)} />
      <BambooCredit onAttempt={() => setSourceError("")} onError={setSourceError} />
    </div>
    <div className="tool-switch tool-vault-filters" role="group" aria-label="Filter tips by category">
      {filters.map(value => <Button variant="ghost" key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>{value}</Button>)}
    </div>
    {sourceError && <p className="tool-note" role="status">{sourceError}</p>}
    {guide.status === "ready" && guide.stale && <Notice tone="warn" action={<Button type="button" variant="outline" className="tft-button"
      aria-disabled={guide.retrying || undefined} onClick={() => { if (!guide.retrying) guide.reload(); }}>{guide.retrying ? "Retrying…" : "Retry"}</Button>}>
      {/* Mirrors tech_vault banner in src-tauri/src/overlay/render/tft/paint/sheets.rs. */}
      {guide.oldSet && guide.set != null
        ? `Showing saved Set ${guide.set} tips${guide.fetchedAt ? ` from ${dataAge(guide.fetchedAt)}` : ""}.`
        : guide.tips.length === 0
          ? `${guide.failure && guide.failure !== "bad_data" ? failureCopy("Bamboo", guide.failure) : "Bamboo's reply had no tips"}.`
          : `${guide.failure && guide.failure !== "bad_data" ? failureCopy("Bamboo", guide.failure) : "Bamboo's reply had no tips"}. Showing saved tips${guide.fetchedAt ? ` from ${dataAge(guide.fetchedAt)}` : ""}.`}
    </Notice>}
    {guide.status === "error"
      ? <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button"
        aria-disabled={guide.retrying || undefined} onClick={() => { if (!guide.retrying) guide.reload(); }}>{guide.retrying ? "Retrying…" : "Retry"}</Button>}>{failureCopy("Bamboo", guide.failure)}.</Notice>
      : guide.status === "loading"
        ? <p className="tft-bamboo-empty" role="status">Loading Tech Vault tips…</p>
        : rows.length > 0
          ? <div className="tool-vault-list">
            {rows.map((tip, index) => <BambooTipRow key={`${tip.subject ?? "none"}-${tip.date}-${index}`} tip={tip} assets={assets ?? undefined} textFallback />)}
          </div>
          : guide.tips.length > 0
            ? <p className="tft-bamboo-empty" role="status">No Tech Vault tips match that search.</p>
            : guide.stale ? null : <p className="tft-bamboo-empty" role="status">No Tech Vault tips yet.</p>}
  </section>;
}

function Encounters({ onOpen, matches }: { onOpen: (id: string) => void; matches: Matches }) {
  const bands = ENCOUNTERS.map((band, index) => ({
    ...band, index, rows: band.rows.map((row, i) => ({ ...row, id: encounterId(band.chance, i) })),
  }));
  const guide = useBambooGuide();
  const tips = guide.status === "ready" ? guide.tips : [];
  const [selected, setSelected] = useState<string | null>(() =>
    [...matches ?? []].find(key => key.startsWith("encounter-")) ?? null);
  const [sourceError, setSourceError] = useState("");
  return <div className="tool-layout"><div className="lad">{bands.map(band => <section className="ckp" id={`encounters-${band.chance}`} key={band.chance} data-cost={[1, 2, 3, 4, 5, 7][band.index]}>
    <div className="ckp-node">{band.index + 1}</div>
    <div className="ckp-value"><strong>{band.chance}</strong><span>Each</span></div>
    <div className="enc-grid">{band.rows.map(row => {
      const active = selected === row.id;
      const tip = active ? encounterTip(tips, row.host) : null;
      return <div className="enc-item" key={row.id}>
        <button type="button" className="enc-card" id={row.id} data-match={matches?.has(row.id)} aria-pressed={active}
          onClick={() => setSelected(row.id)}>
          {row.icon && <img className="is-hex" src={row.icon} alt="" />}<span>{row.name}</span>
        </button>
        {tip && <aside className="enc-note" aria-label={`Bamboo note for ${row.name}`}>
          <p>{tip.text}</p>
          <footer>
            <time dateTime={tip.date}>{formatTipDate(tip.date)}</time>
            <BambooCredit compact onAttempt={() => setSourceError("")} onError={setSourceError} />
          </footer>
        </aside>}
      </div>;
    })}</div>
  </section>)}</div>
  <SetRail current="encounters" jumps={bands.map(band => ({ id: `encounters-${band.chance}`, label: band.chance }))} onOpen={onOpen} />
  {sourceError && <p className="tool-note" role="status">{sourceError}</p>}
  <p className="tool-note">MetaTFT lists 4% for every encounter. These odds are TFTAcademy, matched by LittleBuddyBot.</p></div>;
}

type SmeechData = { rule: string | null; rows: SmeechRow[] };

function SmeechBoards({ data, failed, pin, assets, anchor }: {
  data: SmeechData | null; failed: boolean; pin: string | null; assets: Assets | null; anchor: string;
}) {
  const [query, setQuery] = useState("");
  const [sourceError, setSourceError] = useState("");
  if (failed) return <p className="tool-note" role="status">Couldn’t load the Smeech boards.</p>;
  if (!data || !assets) return <Skeleton label="Loading Smeech boards" rows={3} height={100} />;
  const rows = filterSmeech(data.rows, query, assets).sort((a, b) => Number(b.comp_id === pin) - Number(a.comp_id === pin));
  const champion = (id: string) => assetName(id, assets.champions[id]);
  const unitChip = (id: string) => <span className="tft-var-chip smeech-chip" key={id}>
    <Art id={id} asset={assets.champions[id]} />{champion(id)}
  </span>;
  return <section className="smeech-boards" aria-label="Smeech boards">
    <SearchField aria-label="Find a Smeech board by unit or trait" placeholder="Find a unit or trait" value={query}
      onClear={() => setQuery("")} onChange={event => setQuery(event.target.value)} />
    {sourceError && <p className="tool-note" role="status">{sourceError}</p>}
    {rows.length ? <div className="smeech-ledger">{rows.map(row => <article className="smeech-row" key={row.id}
      id={smeechId(row.id)} data-match={anchor === smeechId(row.id)}>
      <header className="smeech-comp"><h3>{row.title}</h3>
        {row.source === "Bamboo" ? <BambooCredit compact onAttempt={() => setSourceError("")} onError={setSourceError} /> : <span>{row.source}</span>}
        {row.comp_id === pin && <strong>Pinned</strong>}
      </header>
      <div className="smeech-board">
        <div className="smeech-units">{row.units.map(({ api_name: id }) => <Tooltip key={id} label={champion(id)}>
          <span tabIndex={0} role="img" aria-label={champion(id)}><Art id={id} asset={assets.champions[id]} /></span>
        </Tooltip>)}</div>
        <div className="smeech-traits" aria-label="Active non-unique traits">{row.traits.map(trait => <TraitChip compact key={trait.id}
          row={{ id: trait.id, tone: breakpointTone(trait.tone, 0), active: true }} asset={assets.traits[trait.id]} assets={assets} />)}</div>
      </div>
      <div className="smeech-swaps">
        <div className="smeech-diff" aria-label="Unit changes">
          {row.removed.length ? <>{row.removed.map(unitChip)}<ArrowRight size={14} aria-label="Replace with" /></> : <span>{row.added.length ? "Add" : "Keep this board"}</span>}
          {row.added.map(unitChip)}
        </div>
        {row.emblems.length > 0 && <div className="smeech-diff">{row.emblems.map(({ item, unit }) => <span className="tft-var-chip smeech-chip" key={`${item}-${unit}`}>
          <Art id={item} asset={assets.items[item]} />{assetName(item, assets.items[item])} on {champion(unit)}
        </span>)}</div>}
        <p>{row.note && row.note.trim() ? row.note : row.emblems.length ? "Keep the emblem holders fielded for the unlock." : row.added.length ? "Field the additions when you reach level 9." : "This board already meets the trait requirement."}</p>
      </div>
    </article>)}</div> : <p className="tool-note" role="status">{query.trim() ? "No boards match that unit or trait." : "No qualifying boards in the available guides."}</p>}
  </section>;
}

export default function TftTools() {
  const page = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<ToolTab>(() => tabFromParam(readParam("tft-tab")));
  const [tableId, setTableId] = useState<string | null>(() => readParam("tft-table") || null);
  // The searched entry to highlight; `n` re-runs the scroll when the same entry is picked again.
  const [picked, setPicked] = useState(() => ({ anchor: readParam("tft-anchor"), n: 0 }));
  const [first, setFirst] = useState<AugmentTierName | null>(() => tierFromParam(readParam("tft-first")) ?? "Silver");
  const [second, setSecond] = useState<AugmentTierName | null>(() => new URLSearchParams(location.search).has("tft-second") ? tierFromParam(readParam("tft-second")) : "Silver");
  const assetsQuery = useQuery(tftAssetsOptions());
  const smeechQuery = useQuery({
    queryKey: ["tft_smeech_unlock"],
    queryFn: () => invoke<SmeechData>("tft_smeech_unlock"),
    staleTime: freshFor,
  });
  const pinQuery = useQuery({
    queryKey: ["tft_pinned_comp_get"],
    queryFn: () => invoke<string | null>("tft_pinned_comp_get"),
    staleTime: 0,
    retry: false,
  });
  const assets = assetsQuery.data ?? null;
  const smeech = smeechQuery.data ?? null;
  const smeechFailed = Boolean(smeechQuery.error || assetsQuery.error);
  const pin = pinQuery.data ?? null;
  const ratings = useRatings();
  const augments = useMemo(() => augmentIndex(assets?.augments, ratings.rows ?? []), [assets, ratings.rows]);
  const tables = TOOL_TABLES.filter(table => table.tab === tab);
  const table = tables.find(item => item.id === tableId) ?? (tab === "augments" ? tables.find(item => item.id === "augment-list") : tab === "odds" || tables.length === 1 ? tables[0] : undefined);
  const sheet = AUGMENT_LOOT.find(entry => entry.id === table?.id);
  const matches = picked.anchor ? new Set([picked.anchor]) : undefined;
  const activeTab = TOOL_TABS.find(item => item.id === tab);

  useEffect(() => {
    const refreshPin = () => {
      void queryClient.invalidateQueries({ queryKey: ["tft_pinned_comp_get"] });
    };
    const clear = listen("tft_pinned_comp_cleared", refreshPin);
    window.addEventListener("focus", refreshPin);
    return () => {
      window.removeEventListener("focus", refreshPin);
      void clear.then(unlisten => unlisten()).catch(() => {});
    };
  }, [queryClient]);
  useLayoutEffect(() => {
    if (picked.anchor === "roll-calculator") jumpTo(picked.anchor);
    else if (picked.anchor) reveal(picked.anchor);
  }, [picked, smeech]);

  function show(next: ToolTab, id: string | null, anchor = "") {
    setTab(next);
    setTableId(id);
    setPicked(current => ({ anchor, n: current.n + 1 }));
    page.current?.closest(".dashboard-main")?.scrollTo({ top: 0 });
  }

  function openTab(next: ToolTab) {
    show(next, null);
  }

  function pick(hit: ToolHit) {
    show(hit.table.tab, hit.table.id, hit.anchor);
  }

  function openTable(id: string) {
    const next = TOOL_TABLES.find(item => item.id === id);
    if (next) show(next.tab, id);
  }

  function onTabKey(event: ReactKeyboardEvent) {
    const index = TOOL_TABS.findIndex(item => item.id === tab);
    const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!move) return;
    event.preventDefault();
    const next = TOOL_TABS[(index + move + TOOL_TABS.length) % TOOL_TABS.length];
    openTab(next.id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[(index + move + TOOL_TABS.length) % TOOL_TABS.length]?.focus();
  }

  const subnav = tables.length > 1 && table
    ? <nav className={tab === "augments" ? "tool-switch tool-augment-index" : "tool-switch tool-subnav"} aria-label={`${activeTab?.label} tables`}>
      {tables.map(item => <Button variant="ghost" key={item.id} aria-current={item === table ? "page" : undefined} onClick={() => openTable(item.id)}>
        {markFor(item.id)}{item.title}
      </Button>)}
    </nav>
    : null;
  const inlineSub = tab === "odds" && Boolean(subnav);

  return <div ref={page} className="tft-tools">
    <header className="tool-page-head">
      <h1>Tools</h1>
      <div className="tool-page-search">
        <small>Patch {TOOLS_PATCH}</small>
        <ToolSearch augments={augments} initialQuery={readParam("tft-search")} markFor={markFor} onPick={pick} smeech={smeech?.rows} assets={assets} />
      </div>
    </header>
    <div className={inlineSub ? "tool-top-row" : undefined}>
      <div className="tool-tabs" role="tablist" aria-label="TFT tools" onKeyDown={onTabKey}>
        {TOOL_TABS.map(item => <Button variant="ghost" key={item.id} type="button" role="tab" aria-selected={item.id === tab} tabIndex={item.id === tab ? 0 : -1} onClick={() => openTab(item.id)}>
          {item.label}
        </Button>)}
      </div>
      {inlineSub && subnav}
    </div>
    {!inlineSub && subnav}
    {table ? <>
      {table.id !== "shop" && <header className="tool-head">
        <div><h2>
          {table.id === "cheat-code" ? <span className="tool-code-tiers">{CHEAT_CODE_TIERS.map(({ label, icon }) =>
            <img key={label} src={icon} alt="" />)}</span> : table.id !== "recipes" && markFor(table.id)}
          <span data-augment-tier={sheet?.tier}
            className={table.id === "prismatic" || sheet?.tier === 3 ? "ui-tier-prismatic" : undefined}>{table.title}</span>
          {sheet && <span className="tool-loot-round">{sheet.rounds.join(", ")}</span>}
        </h2>{table.id !== "golden-egg" && table.blurb && <p>{table.id === "smeech-unlock" ? smeech?.rule || table.blurb : table.blurb}</p>}</div>
        {table.id === "recipes" && <nav className="tool-switch tool-item-jumps" aria-label="Item tables">
          <Button variant="ghost" onClick={() => jumpTo("recipes")}>Recipes</Button>
          <Button variant="ghost" onClick={() => jumpTo("emblems-origin")}>Origin emblems</Button>
          <Button variant="ghost" onClick={() => jumpTo("emblems-class")}>Class emblems</Button>
        </nav>}
        {table.id !== "augment-list" && <Sources key={table.id} ids={table.sources} tableId={table.id} />}
      </header>}
      {table.id === "shop" ? <ShopTable assets={assets} />
        : table.id === "augment-list" ? <AugmentList augments={augments} matches={matches} data={ratings} />
        : table.id === "smeech-unlock" ? <SmeechBoards key={picked.n} data={smeech} failed={smeechFailed} pin={pin} assets={assets} anchor={picked.anchor} />
        : <TableBody key={`${table.id}:${picked.n}`} table={table} assets={assets} matches={matches} first={first} second={second}
        onFirst={tier => { if (first !== tier) { setFirst(tier); setSecond(null); } }} onSecond={setSecond} onOpen={openTable} />}
    </> : <>
      <h2 className="tool-overview-title">{activeTab?.label} tables</h2>
      <div className="tool-grid">{tables.map(item => <article className="tool-card" key={item.id}>
        <Button variant="ghost" className="tool-card-action" onClick={() => openTable(item.id)}>
          {markFor(item.id, "tool-mark")}
          <span><strong>{item.title}</strong><span>{item.blurb}</span></span><ArrowRight size={16} />
        </Button>
        <Sources ids={item.sources} />
      </article>)}</div>
    </>}
  </div>;
}
