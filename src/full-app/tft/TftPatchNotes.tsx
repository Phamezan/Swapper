import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Collapsible } from "radix-ui";
import { Button } from "@/components/ui/button";
import { bugfixLines, formatPatchDate, sectionId, type ChangeKind } from "../PatchNotesModel";
import { RefreshIcon, WrenchIcon } from "../ui/icons";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { MisoSprite } from "../ui/DashboardEmpty";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { SOURCE_ICONS, type Assets } from "./model";
import { CardTip, cardFor, type CardKind } from "./TftHoverCard";
import { scrollToStop, useRailMarker, useScrollSpy } from "./scrollRail";
import {
  classifyTftChange, entryAnchor, entryIcon, isPrismatic, labelStats, rewardParts, splitUnit, tftChangeSegments, tftOverview, tftPatchTabs, tftPatchView, tftRail, unitOrder,
  type DevNote, type StatKey, type TftEntry, type TftLine, type TftNotes, type TftOverview, type TftOverviewLink, type TftRailSection, type TftRailStop,
} from "./tftPatchModel";
import { STAT_ICONS } from "./statIcons";
import "../patch-notes.css";
import "../patch-overview.css";
import "./tft-patch-notes.css";

const KIND_LABEL: Record<ChangeKind, string> = { buff: "Buff", nerf: "Nerf", adjust: "Adjustment" };
const KIND_SYMBOL: Record<ChangeKind, string> = { buff: "↗", nerf: "↘", adjust: "↔" };
const OVERVIEW_SYMBOL: Record<ChangeKind, string> = { buff: "▲", nerf: "▼", adjust: "↻" };
const KIND_OF: Record<string, CardKind> = { Units: "unit", Traits: "trait", Items: "item", Augments: "augment" };
// Sections drawn as compact cards in a grid; the rest keep the full-width article.
const GRID_OF: Record<string, string> = { Units: "is-units", Traits: "is-tiles", Items: "is-tiles" };
const STAT_NAMES: Record<StatKey, string> = {
  hp: "Health", ar: "Armor", mr: "Magic resist", ad: "AD", ap: "AP", as: "Attack speed", crit: "Crit chance",
  mana: "Mana", manaRegen: "Mana regen", ov: "Omnivamp", dr: "Durability",
};
// Past this many characters a value no longer fits beside its label.
const WIDE_VALUE = 14;
// A trait quest article borrows an augment's catalog entry, so augments are the second table to try.
const patchCard = (kind: CardKind, id: string | undefined, assets: Assets | null) => cardFor(kind, id, assets) ?? cardFor("augment", id, assets);
const GROUPS = [
  { key: "nerfs", title: "Nerfs", mark: "▼", tone: "is-nerf" },
  { key: "buffs", title: "Buffs", mark: "▲", tone: "is-buff" },
  { key: "adjusted", title: "Adjusted", mark: "↻", tone: "is-adjust" },
] as const;
const countLabel = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
const bannerCache = new Map<string, string | null>();
const SET_SPLASH = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/tft/outofgame/backgrounds/ranked-reward-celebration-evergreen.jpg";
const PATCH_ART: Record<string, { name: string; url: string }> = {
  "19.1": { name: "Prismatic Tour", url: "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/yone/skins/skin45/images/yone_splash_centered_45.jpg" },
  "18.7": { name: "Enchanted Wilds", url: "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/kennen/skins/base/images/kennen_splash_centered_0.jpg" },
};


export default function TftPatchNotes() {
  const [article, setArticle] = useState<TftNotes | null>(null);
  const [version, setVersion] = useState<string>();
  const [assets, setAssets] = useState<Assets | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(false);
  const page = useRef<HTMLDivElement>(null);

  const load = useCallback(async (force: boolean, version?: string) => {
    setRefreshing(true);
    try {
      const value = await invoke<TftNotes>("tft_patch_notes", { force, version });
      if (mounted.current) { setArticle(value); setError(""); }
    } catch (reason) {
      if (mounted.current) setError(String(reason));
    } finally {
      if (mounted.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load(false);
    return () => { mounted.current = false; };
  }, [load]);
  const notes = useMemo(() => article ? tftPatchView(article, version) : null, [article, version]);
  const set = article ? Number(article.patch.split(".")[0]) : null;
  useEffect(() => {
    if (!set) return;
    let active = true;
    void invoke<Assets>("tft_assets", { set }).then(value => { if (active) setAssets(value); })
      .catch(() => { if (active) setAssets(null); });
    return () => { active = false; };
  }, [set]);
  const patchAssets = assets?.set === set ? assets : null;
  useEffect(() => {
    page.current?.closest<HTMLElement>(".dashboard-main")?.scrollTo({ top: 0, behavior: "instant" });
  }, [notes?.patch]);

  const overview = useMemo(() => notes ? tftOverview(notes.sections, patchAssets) : null, [notes, patchAssets]);
  const rail = useMemo(() => tftRail(notes?.sections ?? [], patchAssets), [notes, patchAssets]);

  if (!article || !notes || !overview) return <div className="pn-page tft-pn">
    {error ? <EmptyState artwork={<MisoSprite state="sad" size="md" />} title="Couldn't load patch notes"><p>{error}</p>
      <Button variant="ghost" className="pn-refresh" onClick={() => void load(true)} disabled={refreshing}>Try again</Button>
    </EmptyState> : <Skeleton label="Loading patch notes" rows={3} height={170} />}
  </div>;

  const date = formatPatchDate(notes.date);
  const sourceLabel = `Riot TFT patch ${notes.patch} notes`;
  const choices = tftPatchTabs(article);
  const select = (patch: string) => {
    if (patch === notes.patch || refreshing) return;
    if (patch === article.patch || article.steps?.some(step => step.version === patch)) {
      setVersion(patch);
    } else {
      setVersion(undefined);
      void load(false, patch);
    }
  };
  return <div ref={page} className="pn-page tft-pn">
    <PageHeader title="Patch notes" />
    <header className="pn-header">
      <div className="pn-header-copy">
        <div className="pn-patch-line"><h2>Patch {notes.patch}</h2>{date && <time className="pn-edition" dateTime={notes.date ?? undefined}>{date}</time>}</div>
        <p className="pn-summary"><span className="pn-summary-counts">
          {overview.counts.buff > 0 && <span className="is-buff">{countLabel(overview.counts.buff, "buff")}</span>}
          {overview.counts.nerf > 0 && <span className="is-nerf">{countLabel(overview.counts.nerf, "nerf")}</span>}
          {overview.counts.adjust > 0 && <span>{countLabel(overview.counts.adjust, "adjustment")}</span>}
        </span></p>
      </div>
      <div className="pn-header-actions">
        <Tooltip label={sourceLabel}>
          <span className="tft-pn-source" tabIndex={0} role="img" aria-label={sourceLabel}>
            <img src={SOURCE_ICONS.Riot} alt="" draggable={false} />
          </span>
        </Tooltip>
        <Tooltip label="Refresh patch notes"><Button variant="ghost" type="button" className="pn-refresh" aria-label="Refresh patch notes" onClick={() => void load(true, article.patch)} disabled={refreshing}>
          <RefreshIcon size={16} aria-hidden />
        </Button></Tooltip>
      </div>
    </header>
    {notes.stale && <Notice tone="warn">Showing saved notes. New notes couldn't load.</Notice>}
    {error && <Notice tone="warn">Couldn't refresh notes. {error}</Notice>}
    <div className="pn-layout">
      <div className="pn-content">
        <PatchHero notes={notes} article={article} choices={choices} overview={overview} assets={patchAssets} refreshing={refreshing} onSelect={select} />
        <div key={notes.patch}>
          {notes.sections.map(section => {
            if (section.title === "Bugfixes") return <Collapsible.Root key={section.title} id={sectionId(section.title)} className="pn-bugfixes" tabIndex={-1}>
              <Collapsible.Trigger asChild><Button variant="ghost" className="pn-bugfix-toggle">Bug fixes</Button></Collapsible.Trigger>
              <Collapsible.Content><DevNotes notes={section.devNotes} /><ul className="pn-bugfix-list">{bugfixLines(section).map((text, index) => <li key={index}><WrenchIcon size={18} className="pn-bugfix-wrench" /><span>{text}</span></li>)}</ul></Collapsible.Content>
            </Collapsible.Root>;
            const named = section.entries.filter(entry => entry.name);
            return <section key={section.title} id={sectionId(section.title)} className="pn-section" aria-labelledby={`${sectionId(section.title)}-title`} tabIndex={-1}>
              <h2 id={`${sectionId(section.title)}-title`} className="pn-section-title">{section.title}<span>{named.length || ""}</span></h2>
              <div className={`pn-cards ${GRID_OF[section.title] ?? ""}`}>
                <DevNotes notes={section.devNotes} />
                {section.paragraphs.length > 0 && <article className="pn-entry tft-pn-prose">
                  {section.paragraphs.map((para, index) => <p key={index} className="pn-note">{para}</p>)}
                </article>}
                {(section.title === "Units" ? unitOrder(section.entries, patchAssets) : section.entries.map((entry, index) => ({ entry, index, tier: 0 }))).map(({ entry, index, tier }, row, rows) => <Fragment key={index}>
                  {tier > 0 && tier !== rows[row - 1]?.tier && <h3 className="pn-section-title tft-pn-tier" data-cost={tier}>{tier === 5 ? "5-cost +" : `${tier}-cost`} units<span>{rows.filter(other => other.tier === tier && !other.entry.editorial).length}</span></h3>}
                  {section.title !== "Units" && entry.heading && entry.heading !== section.entries[index - 1]?.heading && entry.heading !== section.entries[index - 1]?.name
                    && <h3 className="tft-pn-subheading">{entry.heading}</h3>}
                  {GRID_OF[section.title] && entry.name && !entry.editorial && entry.groups.length > 0
                    ? <ChangeCard id={entryAnchor(section.title, index)} section={section.title} entry={entry} assets={patchAssets} />
                    : entry.editorial && entry.devNotes?.length && !entry.context && !entry.notes.length && !entry.groups.length && !entry.names?.length
                    // Commentary with no card of its own is a quiet note under its title.
                    ? <DevNotes notes={entry.devNotes} />
                    : <EntryCard id={entryAnchor(section.title, index)} section={section.title} entry={entry} assets={patchAssets} />}
                </Fragment>)}
              </div>
            </section>;
          })}
        </div>
      </div>
      {rail.length > 0 && <ScrollRail key={notes.patch} sections={rail} />}
    </div>
  </div>;
}

function useBanners(versions: string[]) {
  const key = versions.join(",");
  const [banners, setBanners] = useState<Record<string, string | null>>(() => {
    const initial: Record<string, string | null> = {};
    for (const version of versions) if (bannerCache.has(version)) initial[version] = bannerCache.get(version) ?? null;
    return initial;
  });
  useEffect(() => {
    let live = true;
    for (const version of versions) {
      if (bannerCache.has(version)) continue;
      void invoke<string>("tft_patch_banner", { version }).then(url => {
        bannerCache.set(version, url);
        if (live) setBanners(prev => ({ ...prev, [version]: url }));
      }).catch(() => { bannerCache.set(version, null); });
    }
    return () => { live = false; };
  }, [key]);
  return banners;
}

function PatchHero({ notes, article, choices, overview, assets, refreshing, onSelect }: {
  notes: TftNotes; article: TftNotes; choices: TftNotes["availablePatches"]; overview: TftOverview; assets: Assets | null; refreshing: boolean; onSelect: (version: string) => void;
}) {
  const versions = useMemo(() => {
    return article.availablePatches.map(patch => patch.version);
  }, [article]);
  const banners = useBanners(versions);
  const patchArt = PATCH_ART[article.patch];
  // Riot's own masthead art first; the hard-coded splash is only a fallback.
  const art = notes.bannerUrl || banners[article.patch] || patchArt?.url || SET_SPLASH;
  const activeIndex = choices.findIndex(patch => patch.version === notes.patch);
  const hasSteps = choices[0]?.version !== article.availablePatches[0]?.version;
  return <section className={`pn-hero${art ? " has-art" : ""}`} aria-label={`Patch ${notes.patch} overview`}>
    {art && <div className="pn-hero-backdrop" aria-hidden><img className="pn-hero-art" src={art} alt="" draggable={false} /></div>}
    <div className="pn-hero-stage">
      <div className="pn-hero-copy">
        {choices.length > 0 && <div className="pn-patch-tabs pn-patch-switch" role="group" aria-label="Patch version" onKeyDown={event => {
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          const next = event.key === "ArrowRight" ? (index + 1) % buttons.length
            : event.key === "ArrowLeft" ? (index + buttons.length - 1) % buttons.length
            : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
          if (index < 0 || next < 0 || refreshing) return;
          event.preventDefault();
          buttons[next].focus();
          buttons[next].click();
        }}>
          {choices.map(({ version, bannerUrl }, index) => {
            const selected = version === notes.patch;
            const base = hasSteps ? article.patch : version;
            const thumb = banners[base] ?? bannerUrl ?? PATCH_ART[base]?.url;
            const role = index === 0 ? "Current" : !hasSteps ? "Previous" : base === version ? "Base patch" : "Balance update";
            return <Button variant="ghost" key={version} type="button" className="pn-patch-tab" aria-pressed={selected} aria-disabled={refreshing} tabIndex={selected ? 0 : -1} onClick={() => onSelect(version)} aria-label={`Patch ${version}, ${role}`}>
              {selected && <span className="pn-patch-tab-bg" aria-hidden />}
              {thumb && <span className="pn-patch-tab-thumb" aria-hidden><span className="pn-patch-tab-thumb-img" style={{ "--pn-art": `url("${thumb}")` } as CSSProperties} /></span>}
              <span className="pn-patch-tab-copy"><span className="pn-patch-tab-role">{role}</span><strong>{version}</strong></span>
            </Button>;
          })}
        </div>}
        <div className="pn-hero-number">
          <span className="pn-hero-kicker">{activeIndex <= 0 ? "Current patch" : hasSteps && notes.patch === article.patch ? "Base patch" : hasSteps ? "Balance update" : "Previous patch"}{patchArt && <> · {patchArt.name}</>}</span>
          <strong>{notes.patch}</strong>
        </div>
      </div>
    </div>
    <Overview overview={overview} assets={assets} />
  </section>;
}

function Mark({ icon, cost, trait, name, card }: { icon: string | null; cost: number | null; trait?: boolean; name?: string; card?: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!icon || failed === icon) return null;
  const art = <img src={icon} alt="" draggable={false} onError={() => setFailed(icon)} />;
  const mark = <span className={trait ? "tft-pn-hex" : "tft-pn-face"} data-cost={cost ?? undefined}>{art}</span>;
  if (!card || !name) return mark;
  return <CardTip label={name} card={card}>
    <span className="tft-pn-icon-trigger" tabIndex={0} role="img" aria-label={name}>{mark}</span>
  </CardTip>;
}

function jump(anchor: string) {
  const target = document.getElementById(anchor);
  if (!target) return;
  target.querySelector<HTMLButtonElement>(".pn-bugfix-toggle[aria-expanded=false]")?.click();
  target.focus({ preventScroll: true });
  scrollToStop(target, .27);
}

/** The catalog card, else the patch catalog's description as plain text. */
function Hover({ row, kind, assets, children }: { row: TftOverviewLink; kind: CardKind; assets: Assets | null; children: ReactNode }) {
  const card = patchCard(kind, row.id, assets);
  if (card) return <CardTip label={row.name} card={card}>{children}</CardTip>;
  return <Tooltip label={row.icon && row.description ? row.name : undefined} content={row.description}>{children}</Tooltip>;
}

function UnitButton({ row, assets }: { row: TftOverviewLink; assets: Assets | null }) {
  return <li><Hover row={row} kind="unit" assets={assets}><Button variant="ghost" type="button" className="pov-champion" onClick={() => jump(row.anchor)} aria-label={`${row.name}: jump to changes`}>
    {row.icon && <span className="pov-portrait" data-cost={row.cost ?? undefined}><Mark icon={row.icon} cost={null} /></span>}
    <span className="tft-pn-overview-name">{row.name}</span>
  </Button></Hover></li>;
}

function IconLinks({ title, kind, rows, assets }: { title: string; kind: CardKind; rows: TftOverviewLink[]; assets: Assets | null }) {
  if (!rows.length) return null;
  return <div className="pov-links"><h3>{title}</h3><ul>{rows.map(row => <li key={row.anchor}>
    <Hover row={row} kind={kind} assets={assets}><Button variant="ghost" type="button" className="tft-pn-icon-btn" onClick={() => jump(row.anchor)} aria-label={`${row.name} (${KIND_LABEL[row.kind]}): jump to changes`}>
      <Mark icon={row.icon} cost={null} trait={title === "Traits" && !row.prismatic} />
      <span className={`tft-pn-overview-name${row.prismatic ? " ui-tier-prismatic" : ""}`}>{row.name}</span>
      <span className={`tft-pn-verdict is-${row.kind}`} aria-hidden>{OVERVIEW_SYMBOL[row.kind]}</span>
    </Button></Hover>
  </li>)}</ul></div>;
}

function Overview({ overview, assets }: { overview: TftOverview; assets: Assets | null }) {
  const units = GROUPS.some(group => overview[group.key].length);
  const side = overview.traits.length + overview.items.length + overview.augments.length + overview.bugFixes > 0;
  if (!units && !side) return null;
  return <div className="pov is-embedded" aria-labelledby="tft-pov-title">
    <h2 id="tft-pov-title" className="pov-title">Patch overview</h2>
    <div className="pov-body">
      {units && <div className="pov-champions">{GROUPS.map(group => overview[group.key].length > 0 && <div key={group.key} className={`pov-group ${group.tone}`}>
        <h3><span aria-hidden>{group.mark}</span>{group.title}<small>{overview[group.key].length}</small></h3>
        <ul>{overview[group.key].map(row => <UnitButton key={row.anchor} row={row} assets={assets} />)}</ul>
      </div>)}</div>}
      {side && <div className="pov-side">
        <IconLinks title="Traits" kind="trait" rows={overview.traits} assets={assets} />
        <IconLinks title="Items" kind="item" rows={overview.items} assets={assets} />
        <IconLinks title="Augments" kind="augment" rows={overview.augments} assets={assets} />
        {overview.bugFixes > 0 && <div className="pov-links"><h3>Systems</h3>
          <Button variant="ghost" type="button" onClick={() => jump(sectionId("Bugfixes"))}>Bug fixes · {overview.bugFixes}</Button>
        </div>}
      </div>}
    </div>
  </div>;
}

function RewardText({ parts }: { parts: ReturnType<typeof rewardParts> }) {
  return parts.map((part, index) => part.icon
    ? <span key={index} className="tft-pn-reward" data-cost={part.cost}>
      <img src={part.icon} alt="" draggable={false} onError={event => { event.currentTarget.hidden = true; }} />{part.text}
    </span>
    : part.text);
}

function StatIcons({ stats }: { stats: StatKey[] }) {
  return stats.map(stat => <Tooltip key={stat} label={STAT_NAMES[stat]}>
    <img className="tft-pn-stat" src={STAT_ICONS[stat]} alt={` ${STAT_NAMES[stat]}`} draggable={false} />
  </Tooltip>);
}

/** `icons` draws named stats and AD/AP units as their icons. */
function ChangeLine({ line, group, icons }: { line: TftLine; group: string | null; icons?: boolean }) {
  if (line.before == null || line.after == null) {
    // Older saved notes contain label/after pairs even for prose, including quoted colons.
    const text = line.text ?? (line.label && line.after
      ? `${line.label}:${/^[”’"']/.test(line.after) ? "" : " "}${line.after}`
      : line.after ?? line.before ?? "");
    return <span className="pn-line-text"><RewardText parts={rewardParts(text)} /></span>;
  }
  const from = icons ? splitUnit(line.before) : { value: line.before, stats: [] };
  const to = icons ? splitUnit(line.after) : { value: line.after, stats: [] };
  // Riot sometimes writes the unit on one side only; it applies to both.
  const fromStats = from.stats.length ? from.stats : to.stats;
  const toStats = to.stats.length ? to.stats : to.value ? from.stats : [];
  const label = icons && line.label ? labelStats(line.label) : { text: line.label, stats: [] };
  const after = rewardParts(to.value);
  return <>
    {line.label && <span className="pn-line-label">{label.text}<StatIcons stats={label.stats.filter(stat => !toStats.includes(stat))} /></span>}
    <span className="pn-change">
      <span className="pn-before"><span className="pn-sr">Before: </span><RewardText parts={rewardParts(from.value)} /><StatIcons stats={fromStats} /></span>
      <span className="pn-arrow" aria-hidden>→</span>
      <strong className="pn-after"><span className="pn-sr">After: </span>
        {after.some(part => part.icon) ? <RewardText parts={after} /> : tftChangeSegments({ ...line, before: from.value, after: to.value }, group).map((part, index) =>
          <span key={index} className={`pn-number is-${part.tone}`}>{part.text}</span>
        )}
        <StatIcons stats={toStats} />
      </strong>
    </span>
  </>;
}

/** A line stacks its label over the change when either value is too long to sit beside it. */
function isWideLine(line: TftLine) {
  return !line.label || line.before == null || line.after == null || Math.max(line.before.length, line.after.length) > WIDE_VALUE;
}

function AbilityBadge({ name, icon }: { name: string; icon?: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  return <p className="tft-pn-ability">
    {icon && failed !== icon && <img src={icon} alt="" draggable={false} onError={() => setFailed(icon)} />}
    <span><span className="pn-sr">Ability: </span>{name}</span>
  </p>;
}

/** Unit card or trait/item tile: identity, one row per change, then Riot's reasoning. */
function ChangeCard({ id, section, entry, assets }: { id: string; section: string; entry: TftEntry; assets: Assets | null }) {
  const icon = entryIcon(section, entry, assets);
  const kind = classifyTftChange(entry);
  const prismatic = isPrismatic(entry);
  const ability = section === "Units" && icon.id ? assets?.champion_cards?.[icon.id] : undefined;
  const lines = entry.groups.flatMap(group => group.lines);
  const wide = section !== "Units" && (entry.notes.length > 0 || lines.some(line => Math.max(line.text?.length ?? 0, line.before?.length ?? 0, line.after?.length ?? 0) > WIDE_VALUE * 2));
  // Riot opens a note with "Name:", which the card header already says.
  const reasons: DevNote[] = [...(entry.context ? [{ text: entry.context }] : []), ...(entry.devNotes ?? [])]
    .map(note => note.text.startsWith(`${entry.name}: `) ? { ...note, text: note.text.slice(entry.name.length + 2) } : note);
  const Heading = entry.heading && section !== "Units" ? "h4" : "h3";
  return <article id={id} className={`pn-entry tft-pn-card is-${kind}${wide ? " is-wide" : ""}`} tabIndex={-1} aria-label={entry.name}>
    <header className="tft-pn-card-head">
      <Mark icon={icon.url} cost={section === "Units" ? icon.cost : null} trait={section === "Traits" && !prismatic} name={entry.name} card={patchCard(KIND_OF[section], icon.id, assets)} />
      <div className="tft-pn-card-title">
        <Heading className={prismatic ? "ui-tier-prismatic" : undefined}>{entry.name}</Heading>
        <span className={`pn-tag is-${kind}`}><span aria-hidden>{KIND_SYMBOL[kind]}</span> {KIND_LABEL[kind]}</span>
        {section === "Units" && icon.cost && <span className="tft-pn-cost"><RewardText parts={rewardParts(`${icon.cost}-cost`)} /></span>}
      </div>
      {ability?.ability_name && <AbilityBadge name={ability.ability_name} icon={ability.ability_icon} />}
    </header>
    <div className="tft-pn-card-body">
      {entry.groups.map((group, index) => <div key={index}>
        {group.title && <p className="tft-pn-group-title">{group.title}</p>}
        <ul>{group.lines.map((line, lineIndex) => <li key={lineIndex} className={`tft-pn-row${isWideLine(line) ? " is-wide" : ""}`}>
          <ChangeLine line={line} group={group.title} icons />
        </li>)}</ul>
      </div>)}
      {entry.notes.map((note, index) => <p key={index} className="tft-pn-row is-wide pn-line-text">{note}</p>)}
    </div>
    {reasons.length > 0 && <div className="tft-pn-reason">
      {reasons.map((note, index) => <p key={index}><span className="pn-sr">Dev note: </span>{note.text}{note.designer && <cite>{note.designer}</cite>}</p>)}
    </div>}
  </article>;
}

function EntryCard({ id, section, entry, assets }: { id: string; section: string; entry: TftEntry; assets: Assets | null }) {
  if (!entry.name && entry.groups.length === 0) return null;
  const icon = entryIcon(section, entry, assets);
  const kind = classifyTftChange(entry);
  const rated = !entry.editorial && entry.groups.length > 0;
  const prismatic = isPrismatic(entry);
  const Heading = entry.heading ? "h4" : "h3";
  return <article id={id} className={`pn-entry is-${kind}`} tabIndex={-1} aria-label={entry.name || "Change"}>
    {entry.name && <header className="pn-entry-head">
      <div className="pn-entry-identity">
        <Mark icon={icon.url} cost={section === "Units" ? icon.cost : null} trait={section === "Traits" && !prismatic} name={entry.name} card={patchCard(KIND_OF[section], icon.id, assets)} />
        <Heading className={prismatic ? "ui-tier-prismatic" : undefined}>{entry.name}</Heading>
        {rated && <span className={`pn-tag is-${kind}`}><span aria-hidden>{KIND_SYMBOL[kind]}</span> {KIND_LABEL[kind]}</span>}
      </div>
      {entry.context && <p className="pn-context">{entry.context}</p>}
    </header>}
    {(entry.groups.length > 0 || entry.notes.length > 0 || !!entry.names?.length || !!entry.devNotes?.length) && <div className="pn-entry-body">
      <DevNotes notes={entry.devNotes} />
      {entry.names && <ul className="tft-pn-names">{entry.names.map(name => {
        const chip = entryIcon(section, { name }, assets);
        return <li key={name}><Mark icon={chip.url} cost={chip.cost} name={name} card={patchCard(KIND_OF[section], chip.id, assets)} />{name}</li>;
      })}</ul>}
      {entry.groups.map((group, index) => <div key={index} className="pn-group">
        {group.title && <h4>{group.title}</h4>}
        <ul>{group.lines.map((line, lineIndex) => <li key={lineIndex} className="pn-line">
          <ChangeLine line={line} group={group.title} />
        </li>)}</ul>
      </div>)}
      {entry.notes.map((note, index) => <p key={index} className="pn-note">{note}</p>)}
    </div>}
  </article>;
}

function ScrollRail({ sections }: { sections: TftRailSection[] }) {
  const rail = useRef<HTMLElement>(null);
  const aimed = useRef<string | null>(null);
  const active = useScrollSpy(rail, sections, .4, aimed);
  // Keyboard focus opens a section too. CSS focus selectors drop out mid-Tab and lose the next stop.
  const [peek, setPeek] = useState(-1);
  // The marker follows the active stop after its section has expanded.
  useRailMarker(rail, active);

  const go = (stop: TftRailStop, keyboard: boolean) => {
    const target = document.getElementById(stop.id);
    if (!target) return;
    aimed.current = stop.id;
    target.querySelector<HTMLButtonElement>(".pn-bugfix-toggle[aria-expanded=false]")?.click();
    if (keyboard) target.focus({ preventScroll: true });
    scrollToStop(target, .27);
  };
  const stopButton = (stop: TftRailStop, className: string, expanded?: boolean) => <Tooltip label={stop.label}>
    <Button variant="ghost" type="button" className={className} aria-label={`Read ${stop.label} changes`} aria-controls={stop.id}
      aria-current={stop.id === active.id ? "location" : undefined} aria-expanded={expanded} onClick={event => go(stop, event.detail === 0)}>
      <span className="pn-checkpoint-art" aria-hidden>
        {stop.id === sectionId("Bugfixes") ? <WrenchIcon size={18} /> : stop.icon?.url ? <Mark icon={stop.icon.url} cost={stop.icon.cost} trait={stop.trait} /> : stop.label.slice(0, 1)}
      </span>
      <span className="pn-checkpoint-name">{stop.label}</span>
      <i className="pn-checkpoint-tick" aria-hidden />
    </Button>
  </Tooltip>;
  return <nav ref={rail} className="pn-rail" aria-label="Navigate patch changes">
    <p className="pn-rail-heading">In this patch</p>
    <div className="pn-rail-viewport"><div className="pn-rail-track">
      <span className="pn-rail-marker" aria-hidden />
      <ul className="tft-pn-rail-list">{sections.map((section, index) => {
        const open = index === active.section;
        return <li key={section.id} className={open || index === peek ? "is-open" : undefined}
          onFocus={event => { if (event.target.matches(":focus-visible")) setPeek(index); }}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPeek(-1); }}>
          {stopButton(section, `pn-checkpoint${open ? " is-current" : ""}`, section.children.length ? open || index === peek : undefined)}
          {section.children.length > 0 && <ul className="tft-pn-rail-sub">{section.children.map(child =>
            <li key={child.id}>{stopButton(child, `pn-checkpoint is-child${child.id === active.id ? " is-current" : ""}`)}</li>)}</ul>}
        </li>;
      })}</ul>
    </div></div>
    <p className="pn-rail-position"><span>{String(active.section + 1).padStart(2, "0")}</span> / {String(sections.length).padStart(2, "0")}</p>
  </nav>;
}

function DevNotes({ notes }: { notes?: DevNote[] }) {
  if (!notes?.length) return null;
  const designers = [...new Set(notes.flatMap(note => note.designer ?? []))].join(", ");
  return <blockquote className="tft-pn-dev">
    <p className="tft-pn-dev-label">Dev note{designers && <span>{designers}</span>}</p>
    {notes.map((note, index) => <p key={index}>{note.text}</p>)}
  </blockquote>;
}
