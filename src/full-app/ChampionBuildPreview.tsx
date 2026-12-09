import { Fragment, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, ChevronLeft, ChevronRight } from "@/components/icons/lucide";
import { Popover } from "radix-ui";
import { CachedBadge } from "../runes/CachedBadge";
import { fmtPct, selectionFromPreset, TIER_OPTIONS, type ChampionBuild, type HighestWinView, type ItemView, type PresetBuildView, type Selection } from "../runes/types";
import { overviewSelection } from "./buildLogic";
import { isBoots, type BuildVariant } from "./champ-select-pro";
import { maxOrder, skillGrid } from "./champ-select-model";
import { ChampionSkill, SkillPriority, runeNames, spellName, type ChampionRuneCatalog } from "./ChampionBuildParts";
import type { BuildKeystone, ChampionAbility, ChampionItemStats } from "./types";
import { fmtCompact } from "./ui/format";
import { Notice, Skeleton } from "./ui/States";
import { Slot } from "./ui/Slot";
import { Tooltip } from "./ui/Tooltip";

export type ChampionPreviewData = {
  abilities: ChampionAbility[];
  catalog: ChampionRuneCatalog | null;
  stats?: ChampionItemStats | null;
  keystones?: BuildKeystone[];
};

const itemName = (item: ItemView) => item.name || `Item ${item.id}`;
// Below these a keystone is noise (one-off games), not an alternative build worth loading.
const MIN_KEYSTONE_GAMES = 50;
const MIN_KEYSTONE_SHARE_PCT = 1;
// Width of one inline keystone pill plus its gap; past what fits in the switcher row they move into a menu.
const KEYSTONE_PILL = 196;

/** Real keystones only (the runes table also lists minor runes and stat shards), most played first,
 *  minus tiny samples and the keystones the switcher already shows. */
export function otherKeystones(shares: BuildKeystone[], catalog: ChampionRuneCatalog | null, shown: (number | undefined)[]) {
  const keystones = new Set(catalog?.trees.flatMap(tree => tree.keystones.map(rune => rune.id)) ?? []);
  const real = shares.filter(rune => keystones.has(rune.id)).sort((a, b) => b.games - a.games);
  const total = real.reduce((sum, rune) => sum + rune.games, 0);
  return real.filter(rune => !shown.includes(rune.id) && rune.games >= MIN_KEYSTONE_GAMES && rune.games * 100 >= total * MIN_KEYSTONE_SHARE_PCT);
}
const asVariant = ({ preset, build }: HighestWinView): BuildVariant => ({
  label: preset.title, selection: selectionFromPreset(preset), items: build, spells: preset.spells,
  order: build.skillOrder ?? null, winPct: build.coreWinPct, games: build.coreGames,
});

export function ChampionBuildPreview({ championId, lane, tier, build, loading, data }: {
  championId: number; lane: string; tier: string; build: ChampionBuild | null; loading?: boolean; data: ChampionPreviewData;
}) {
  const [other, setOther] = useState<BuildVariant | null>(null);
  const [choice, setChoice] = useState<"main" | "other" | BuildVariant>("main");
  const [menu, setMenu] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const rail = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Infinity);
  const keystone = build?.runes?.keystone;
  const extra = otherKeystones(data.keystones ?? [], data.catalog, [keystone, other?.selection?.keystone]);
  // Room left in the switcher row beside the fixed options, for the inline keystone pills.
  useEffect(() => {
    const node = rail.current;
    if (!node || !extra.length) return;
    const measure = () => {
      const fixed = [...node.children].filter(child => !child.classList.contains("cv-build-extra"));
      setRoom(node.clientWidth - fixed.reduce((sum, child) => sum + child.getBoundingClientRect().width + 7, 0));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [extra.length, other]);
  useEffect(() => {
    let active = true;
    if (keystone) void invoke<HighestWinView | null>("get_other_build", { championId, position: lane, tier, exclude: [keystone] })
      .then(value => { if (active && value) setOther(asVariant(value)); }).catch(() => {});
    return () => { active = false; ++request.current; };
  }, [championId, lane, tier, keystone]);

  if (!build) return loading ? <Skeleton label="Loading build" rows={4} height={64} /> : <Notice>Build unavailable for this role and rank.</Notice>;

  const names = runeNames(data.catalog);
  const nameOf = (id: number) => names.get(id) ?? `Rune ${id}`;
  const fromTier = build.fromTier && (TIER_OPTIONS.find(option => option.value === build.fromTier)?.label ?? build.fromTier);
  const main: BuildVariant = {
    label: "Most played", selection: overviewSelection(build, data.catalog?.trees ?? []),
    items: build.items, spells: build.spells, order: build.skillOrder, winPct: build.items.coreWinPct, games: build.items.coreGames,
  };
  const selected = choice === "main" ? main : choice === "other" ? other ?? main : choice;
  const inline = extra.length * KEYSTONE_PILL <= room;
  const select = (value: "main" | "other") => {
    ++request.current;
    setPending(false);
    setError("");
    setChoice(value);
  };
  const loadKeystone = async (id: number) => {
    const token = ++request.current;
    if (!inline) setMenu(false);
    setPending(true);
    setError("");
    try {
      const details = await invoke<PresetBuildView | null>("get_keystone_build", { championId, position: lane, tier, keystone: id });
      if (token !== request.current) return;
      if (!details?.pickPreset) {
        setError(`Build unavailable for ${nameOf(id)}.`);
        return;
      }
      setChoice(asVariant({ preset: details.pickPreset, build: details }));
    } catch {
      if (token === request.current) setError(`Could not load the ${nameOf(id)} build.`);
    } finally {
      if (token === request.current) setPending(false);
    }
  };
  const switcher = (variant: BuildVariant, key: "main" | "other") => {
    const rune = variant.selection?.keystone ?? (key === "main" ? keystone : undefined);
    return <button className="cv-build-option" type="button" aria-pressed={choice === key} onClick={() => select(key)}>
      {rune && <Slot kind="rune" id={rune} label={nameOf(rune)} size={26} />}
      <strong>{variant.label}</strong>
      <span className="cv-build-icons">{variant.items.items.filter(item => !isBoots(item)).slice(0, 2).map(item =>
        <Slot key={item.id} kind="item" id={item.id} label={itemName(item)} size={23} />)}</span>
      {variant.games > 0 && <span className="cv-build-sample"><b>{fmtPct(variant.winPct)}</b><small>{fmtCompact(variant.games)}</small></span>}
    </button>;
  };
  const more = <button type="button" className="cv-build-more" aria-label="Other keystones" aria-expanded={menu} data-selected={typeof choice === "object"}
    onClick={inline ? () => setMenu(!menu) : undefined}>
    {menu && inline ? <ChevronLeft size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
  </button>;
  const pill = (rune: BuildKeystone) => <button key={rune.id} type="button" className="cv-build-keystone"
    aria-pressed={typeof choice === "object" && choice.selection?.keystone === rune.id} onClick={() => void loadKeystone(rune.id)}>
    <Slot kind="rune" id={rune.id} size={24} /><strong>{nameOf(rune.id)}</strong><small>{fmtCompact(rune.games)}</small>
  </button>;
  const selectedExtra = !inline && typeof choice === "object"
    ? extra.find(rune => rune.id === choice.selection?.keystone) ?? null
    : null;
  return <div className="cv-build">
    <div className="cv-build-switcher" role="group" aria-label="Builds" ref={rail}>
      {switcher(main, "main")}
      {other && switcher(other, "other")}
      {inline && menu && extra.length > 0 && <div className="cv-build-extra" role="group" aria-label="Other keystones">{extra.map(pill)}</div>}
      {selectedExtra && <div className="cv-build-extra">{pill(selectedExtra)}</div>}
      {extra.length > 0 && (inline ? <Tooltip label={menu ? "Hide keystones" : "Other keystones"}>{more}</Tooltip> : <Popover.Root open={menu} onOpenChange={setMenu}>
        <Tooltip label="Other keystones"><Popover.Trigger asChild>{more}</Popover.Trigger></Tooltip>
        <Popover.Portal><Popover.Content className="cv-keystones" align="start" sideOffset={6} aria-label="Other keystones">
          {extra.map(pill)}
        </Popover.Content></Popover.Portal>
      </Popover.Root>)}
      {pending && <small role="status">Loading build…</small>}
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    {fromTier && choice === "main" && <p className="cv-muted">Build from {fromTier}</p>}
    <ItemRunway variant={selected} stats={choice === "main" && (data.stats?.fromTier ?? null) === (build.fromTier ?? null) ? data.stats : undefined} />
    <div className="cv-build-details">
      <BuildSkills variant={selected} championId={championId} abilities={data.abilities} />
      <BuildRunes selection={selected.selection ?? (choice === "main" ? build.runes : null)} names={names} />
    </div>
  </div>;
}

function ItemRunway({ variant, stats }: { variant: BuildVariant; stats?: ChampionItemStats | null }) {
  const items = variant.items;
  const boots = items.items.filter(isBoots);
  const core = items.items.filter(item => !isBoots(item)).slice(0, 3);
  const coreIds = new Set([...boots, ...core].map(item => item.id));
  const later = [4, 5, 6].map(slot => {
    const rows = stats?.slots[slot - 2];
    return (rows?.length ? rows : items.options.filter(item => item.slot === slot))
      .filter(item => item.winPct != null && !coreIds.has(item.id)).slice(0, 3);
  });
  return <section className="cv-runway cv-surface">
    <header><h2>Item path</h2><div>{items.stale && <CachedBadge stale updatedAt={items.updatedAt} />}<small>Win rate by slot</small></div></header>
    <div className="cv-runway-body">
      <div className="cv-runway-path">
        <div><h3>Start</h3><div className="cv-runway-icons">{items.starters.map(item => <span className="cv-stack" key={item.id}>
          <Slot kind="item" id={item.id} label={itemName(item)} size={34} />{item.count > 1 && <b>×{item.count}</b>}
        </span>)}</div><small>{items.starters.map(itemName).join(" + ") || "Unavailable"}</small></div>
        <ArrowRight size={15} aria-hidden /><div><h3>Boots</h3><div className="cv-runway-icons">{boots.map(item =>
          <Slot key={item.id} kind="item" id={item.id} label={itemName(item)} size={38} />)}</div><small>{boots.map(itemName).join(", ") || "Unavailable"}</small></div>
        <ArrowRight size={15} aria-hidden />
        <div className="cv-runway-core"><h3>Core</h3><div>{core.map((item, index) => <Fragment key={item.id}>
          {index > 0 && <ArrowRight size={14} aria-hidden />}
          <span><Slot kind="item" id={item.id} label={itemName(item)} size={48} /><strong>{itemName(item)}</strong></span>
        </Fragment>)}</div>{!core.length && <small>Unavailable</small>}</div>
      </div>
      <div className="cv-runway-later">{later.map((rows, index) => <div key={index}><h3>{index + 4}th</h3>
        {rows.map(item => <div className="cv-later-item" key={item.id}>
          <Slot kind="item" id={item.id} label={itemName(item)} size={26} /><b>{fmtPct(item.winPct)}</b>
        </div>)}{!rows.length && <small>Unavailable</small>}
      </div>)}</div>
    </div>
  </section>;
}

function BuildSkills({ variant, championId, abilities }: { variant: BuildVariant; championId: number; abilities: ChampionAbility[] }) {
  const skillProps = { championId, abilities };
  const order = maxOrder(variant.order, variant.items.skillPriority);
  return <section className="cv-build-skills">
    <div className="cv-skill-head">
      <div><h3>Summoners</h3><div className="cv-summoners" role="group" aria-label="Summoner spells">{variant.spells.map((id, index) => (
        <Slot key={index} kind="spell" id={id} label={`${spellName(id)} (${index ? "F" : "D"})`} size={36} />
      ))}{!variant.spells.length && <small>Unavailable</small>}</div></div>
      <div><h3>Skill max</h3><SkillPriority {...skillProps} order={order} /></div>
    </div>
    {variant.order ? <div className="cv-level-scroll"><table className="cv-levels" aria-label="Skill order by level">
      <thead><tr><th scope="col">Level</th>{Array.from({ length: 15 }, (_, index) => <th scope="col" key={index}>{index + 1}</th>)}</tr></thead>
      <tbody>{skillGrid(variant.order, 15).map(row => <tr key={row.skill}>
        <th scope="row"><ChampionSkill {...skillProps} skill={row.skill} /></th>
        {row.cells.map((level, index) => <td key={index} data-filled={level !== null}>{level}</td>)}
      </tr>)}</tbody>
    </table></div> : <p className="cv-muted">Level order unavailable.</p>}
  </section>;
}

function BuildRunes({ selection, names }: {
  selection: ChampionBuild["runes"] | Selection; names: Map<number, string>;
}) {
  const rune = (id: number, size: number, named = false) => {
    const name = names.get(id);
    return <span className="cv-rune-entry" key={id}><Slot kind="rune" id={id} size={size} label={name} />
      {named && name && <strong>{name}</strong>}</span>;
  };
  return <section className="cv-build-runes"><h2>Runes</h2>
    {selection ? <div className="cv-rune-card">
      <div className="cv-keystone-card">{rune(selection.keystone, 42)}<div><small>Keystone</small><strong>{names.get(selection.keystone) ?? "Keystone"}</strong></div></div>
      <div className="cv-rune-trees">{([["Primary", selection.primaryRunes], ["Secondary", selection.secondaryRunes]] as const).map(([label, ids], index) => {
        const tree = "primaryPageId" in selection ? index ? selection.secondaryPageId : selection.primaryPageId : null;
        return <section key={label}><h3>{tree && <Slot kind="rune" id={tree} size={19} />}<small>{label}</small>{tree && names.get(tree)}</h3>
          <div>{ids.map(id => rune(id, 24, true))}</div></section>;
      })}</div>
      {selection.shards.length > 0 && <div className="cv-shards"><small>Stat shards</small>{selection.shards.map((id, index) => <Fragment key={index}>{rune(id, 22, true)}</Fragment>)}</div>}
    </div> : <Notice>Runes unavailable.</Notice>}
  </section>;
}
