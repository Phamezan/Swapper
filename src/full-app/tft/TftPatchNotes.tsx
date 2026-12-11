import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Collapsible } from "radix-ui";
import { Button } from "@/components/ui/button";
import { bugfixLines, formatPatchDate, sectionId, type ChangeKind } from "../PatchNotesModel";
import { RefreshIcon, WrenchIcon } from "../ui/icons";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Puffball } from "../ui/Puffball";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { SOURCE_ICONS, type Assets } from "./model";
import {
  classifyTftChange, entryAnchor, entryIcon, isPrismatic, rewardParts, tftChangeSegments, tftOverview, tftPatchTabs, tftPatchView,
  type TftEntry, type TftLine, type TftNotes, type TftOverview, type TftOverviewLink,
} from "./tftPatchModel";
import "../patch-notes.css";
import "../patch-overview.css";
import "./tft-patch-notes.css";

const KIND_LABEL: Record<ChangeKind, string> = { buff: "Buff", nerf: "Nerf", adjust: "Adjustment" };
const KIND_SYMBOL: Record<ChangeKind, string> = { buff: "↗", nerf: "↘", adjust: "↔" };
const OVERVIEW_SYMBOL: Record<ChangeKind, string> = { buff: "▲", nerf: "▼", adjust: "↻" };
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

type RailIcon = { url: string | null; cost: number | null; trait: boolean };
type Checkpoint = { id: string; label: string; icons: RailIcon[]; bug?: boolean };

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
  const checkpoints = useMemo(() => railStops(notes, patchAssets), [notes, patchAssets]);

  if (!article || !notes || !overview) return <div className="pn-page tft-pn">
    {error ? <EmptyState artwork={<Puffball state="error" size={108} />} title="Couldn't load patch notes"><p>{error}</p>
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
        <PatchHero notes={notes} article={article} choices={choices} overview={overview} refreshing={refreshing} onSelect={select} />
        <div key={notes.patch}>
          {notes.sections.map(section => {
            if (section.title === "Bugfixes") return <Collapsible.Root key={section.title} id={sectionId(section.title)} className="pn-bugfixes" tabIndex={-1}>
              <Collapsible.Trigger asChild><Button variant="ghost" className="pn-bugfix-toggle">Bug fixes</Button></Collapsible.Trigger>
              <Collapsible.Content><ul className="pn-bugfix-list">{bugfixLines(section).map((text, index) => <li key={index}><WrenchIcon size={18} className="pn-bugfix-wrench" /><span>{text}</span></li>)}</ul></Collapsible.Content>
            </Collapsible.Root>;
            const named = section.entries.filter(entry => entry.name);
            return <section key={section.title} id={sectionId(section.title)} className="pn-section" aria-labelledby={`${sectionId(section.title)}-title`} tabIndex={-1}>
              <h2 id={`${sectionId(section.title)}-title`} className="pn-section-title">{section.title}<span>{named.length || ""}</span></h2>
              <div className="pn-cards">
                {section.paragraphs.length > 0 && <article className="pn-entry tft-pn-prose">
                  {section.paragraphs.map((para, index) => <p key={index} className="pn-note">{para}</p>)}
                </article>}
                {section.entries.map((entry, index) => <Fragment key={index}>
                  {entry.heading && entry.heading !== section.entries[index - 1]?.heading && entry.heading !== section.entries[index - 1]?.name
                    && <h3 className="tft-pn-subheading">{entry.heading}</h3>}
                  <EntryCard id={entryAnchor(section.title, index)} section={section.title} entry={entry} assets={patchAssets} />
                </Fragment>)}
              </div>
            </section>;
          })}
        </div>
      </div>
      {checkpoints.length > 0 && <ScrollRail key={notes.patch} checkpoints={checkpoints} />}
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

function PatchHero({ notes, article, choices, overview, refreshing, onSelect }: {
  notes: TftNotes; article: TftNotes; choices: TftNotes["availablePatches"]; overview: TftOverview; refreshing: boolean; onSelect: (version: string) => void;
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
    <Overview overview={overview} />
  </section>;
}

function Mark({ icon, cost, trait, name, description }: { icon: string | null; cost: number | null; trait?: boolean; name?: string; description?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!icon || failed === icon) return null;
  const art = <img src={icon} alt="" draggable={false} onError={() => setFailed(icon)} />;
  const mark = <span className={trait ? "tft-pn-hex" : "tft-pn-face"} data-cost={cost ?? undefined}>{art}</span>;
  if (!description || !name) return mark;
  return <Tooltip label={name} content={description}>
    <span className="tft-pn-icon-trigger" tabIndex={0} role="img" aria-label={name}>{mark}</span>
  </Tooltip>;
}

function railStops(notes: TftNotes | null, assets: Assets | null): Checkpoint[] {
  if (!notes) return [];
  const iconFor = (section: string, entry: TftEntry): RailIcon => {
    const icon = entryIcon(section, entry, assets);
    return { url: icon.url, cost: icon.cost, trait: section === "Traits" };
  };
  const stops: Checkpoint[] = [];
  const traits = notes.sections.find(section => section.title === "Traits");
  const firstTrait = traits?.entries.find(entry => entry.name);
  if (firstTrait) stops.push({ id: sectionId("Traits"), label: "Traits", icons: [iconFor("Traits", firstTrait)] });
  const units = notes.sections.find(section => section.title === "Units");
  const byCost = new Map<number, { id: string; icon: RailIcon }>();
  units?.entries.forEach((entry, index) => {
    if (!entry.name || entry.editorial) return;
    const icon = iconFor("Units", entry);
    const bucket = icon.cost == null ? 5 : icon.cost >= 5 ? 5 : icon.cost;
    if (!byCost.has(bucket)) byCost.set(bucket, { id: entryAnchor("Units", index), icon });
  });
  for (const cost of [1, 2, 3, 4, 5]) {
    const group = byCost.get(cost);
    if (!group) continue;
    stops.push({ id: group.id, label: cost === 5 ? "5-cost + units" : `${cost}-cost units`, icons: [group.icon] });
  }
  for (const title of ["Augments", "Items"] as const) {
    const section = notes.sections.find(item => item.title === title);
    const first = section?.entries.find(entry => entry.name && !entry.editorial);
    if (first) stops.push({ id: sectionId(title), label: title, icons: [iconFor(title, first)] });
  }
  if (notes.sections.some(section => section.title === "Bugfixes")) stops.push({ id: sectionId("Bugfixes"), label: "Bug fixes", icons: [], bug: true });
  return stops;
}

function jump(anchor: string) {
  const target = document.getElementById(anchor);
  const scroller = target?.closest<HTMLElement>(".dashboard-main");
  if (!target || !scroller) return;
  target.querySelector<HTMLButtonElement>(".pn-bugfix-toggle[aria-expanded=false]")?.click();
  target.focus({ preventScroll: true });
  const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight * .27;
  scroller.scrollTo({ top: Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, top)), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

function UnitButton({ row }: { row: TftOverviewLink }) {
  return <li><Tooltip label={row.icon && row.description ? row.name : undefined} content={row.description}><Button variant="ghost" type="button" className="pov-champion" onClick={() => jump(row.anchor)} aria-label={`${row.name}: jump to changes`}>
    {row.icon && <span className="pov-portrait" data-cost={row.cost ?? undefined}><Mark icon={row.icon} cost={null} /></span>}
    <span className="tft-pn-overview-name">{row.name}</span>
  </Button></Tooltip></li>;
}

function IconLinks({ title, rows }: { title: string; rows: TftOverviewLink[] }) {
  if (!rows.length) return null;
  return <div className="pov-links"><h3>{title}</h3><ul>{rows.map(row => <li key={row.anchor}>
    <Tooltip label={row.icon && row.description ? row.name : undefined} content={row.description}><Button variant="ghost" type="button" className="tft-pn-icon-btn" onClick={() => jump(row.anchor)} aria-label={`${row.name} (${KIND_LABEL[row.kind]}): jump to changes`}>
      <Mark icon={row.icon} cost={null} trait={title === "Traits" && !row.prismatic} />
      <span className={`tft-pn-overview-name${row.prismatic ? " ui-tier-prismatic" : ""}`}>{row.name}</span>
      <span className={`tft-pn-verdict is-${row.kind}`} aria-hidden>{OVERVIEW_SYMBOL[row.kind]}</span>
    </Button></Tooltip>
  </li>)}</ul></div>;
}

function Overview({ overview }: { overview: TftOverview }) {
  const units = GROUPS.some(group => overview[group.key].length);
  const side = overview.traits.length + overview.items.length + overview.augments.length + overview.bugFixes > 0;
  if (!units && !side) return null;
  return <div className="pov is-embedded" aria-labelledby="tft-pov-title">
    <h2 id="tft-pov-title" className="pov-title">Patch overview</h2>
    <div className="pov-body">
      {units && <div className="pov-champions">{GROUPS.map(group => overview[group.key].length > 0 && <div key={group.key} className={`pov-group ${group.tone}`}>
        <h3><span aria-hidden>{group.mark}</span>{group.title}<small>{overview[group.key].length}</small></h3>
        <ul>{overview[group.key].map(row => <UnitButton key={row.anchor} row={row} />)}</ul>
      </div>)}</div>}
      {side && <div className="pov-side">
        <IconLinks title="Traits" rows={overview.traits} />
        <IconLinks title="Items" rows={overview.items} />
        <IconLinks title="Augments" rows={overview.augments} />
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

function ChangeLine({ line }: { line: TftLine }) {
  if (line.before == null || line.after == null) {
    // Older saved notes contain label/after pairs even for prose, including quoted colons.
    const text = line.text ?? (line.label && line.after
      ? `${line.label}:${/^[”’"']/.test(line.after) ? "" : " "}${line.after}`
      : line.after ?? line.before ?? "");
    return <span className="pn-line-text"><RewardText parts={rewardParts(text)} /></span>;
  }
  const after = rewardParts(line.after);
  return <>
    {line.label && <span className="pn-line-label">{line.label}</span>}
    <span className="pn-change">
      <span className="pn-before"><span className="pn-sr">Before: </span><RewardText parts={rewardParts(line.before)} /></span>
      <span className="pn-arrow" aria-hidden>→</span>
      <strong className="pn-after"><span className="pn-sr">After: </span>
        {after.some(part => part.icon) ? <RewardText parts={after} /> : tftChangeSegments(line).map((part, index) =>
          <span key={index} className={`pn-number is-${part.tone}`}>{part.text}</span>
        )}
      </strong>
    </span>
  </>;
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
        <Mark icon={icon.url} cost={section === "Units" ? icon.cost : null} trait={section === "Traits" && !prismatic} name={entry.name} description={icon.description} />
        <Heading className={prismatic ? "ui-tier-prismatic" : undefined}>{entry.name}</Heading>
        {rated && <span className={`pn-tag is-${kind}`}><span aria-hidden>{KIND_SYMBOL[kind]}</span> {KIND_LABEL[kind]}</span>}
      </div>
      {entry.context && <p className="pn-context">{entry.context}</p>}
    </header>}
    {(entry.groups.length > 0 || entry.notes.length > 0 || !!entry.names?.length) && <div className="pn-entry-body">
      {entry.names && <ul className="tft-pn-names">{entry.names.map(name => {
        const chip = entryIcon(section, { name }, assets);
        return <li key={name}><Mark icon={chip.url} cost={chip.cost} name={name} description={chip.description} />{name}</li>;
      })}</ul>}
      {entry.groups.map((group, index) => <div key={index} className="pn-group">
        {group.title && <h4>{group.title}</h4>}
        <ul>{group.lines.map((line, lineIndex) => <li key={lineIndex} className="pn-line">
          <ChangeLine line={line} />
        </li>)}</ul>
      </div>)}
      {entry.notes.map((note, index) => <p key={index} className="pn-note">{note}</p>)}
    </div>}
  </article>;
}

function ScrollRail({ checkpoints }: { checkpoints: Checkpoint[] }) {
  const rail = useRef<HTMLElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const nav = rail.current;
    const page = nav?.closest<HTMLElement>(".pn-page");
    const scroller = nav?.closest<HTMLElement>(".dashboard-main");
    const track = nav?.querySelector<HTMLElement>(".pn-rail-track");
    const viewport = nav?.querySelector<HTMLElement>(".pn-rail-viewport");
    if (!page || !scroller || !track || !viewport) return;
    const targets = checkpoints.map(point => document.getElementById(point.id));
    const buttons = Array.from(track.querySelectorAll<HTMLButtonElement>("button"));
    let frame = 0;
    let last = -1;
    const update = () => {
      frame = 0;
      const readingLine = scroller.getBoundingClientRect().top + scroller.clientTop + scroller.clientHeight * .4;
      const tops = targets.map(target => (target?.getBoundingClientRect().top ?? Infinity) - readingLine);
      let index = 0;
      tops.forEach((top, i) => { if (top <= 0) index = i; });
      if (scroller.scrollTop <= 1) index = 0;
      else if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) index = checkpoints.length - 1;
      if (!buttons[index]) return;
      const start = buttons[index].offsetTop + buttons[index].offsetHeight / 2;
      const next = buttons[index + 1];
      const y = start + (next ? (next.offsetTop + next.offsetHeight / 2 - start) * Math.max(0, Math.min(1, index < tops.length - 1 ? -tops[index] / Math.max(1, tops[index + 1] - tops[index]) : 0)) : 0);
      if (marker.current) marker.current.style.transform = `translateY(${y - 5}px)`;
      if (index !== last) { setActive(index); last = index; }
      if (y < viewport.scrollTop + 12 || y > viewport.scrollTop + viewport.clientHeight - 12) viewport.scrollTop = y - viewport.clientHeight / 2;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    resize.observe(page);
    resize.observe(scroller);
    scroller.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => { resize.disconnect(); scroller.removeEventListener("scroll", schedule); cancelAnimationFrame(frame); };
  }, [checkpoints]);

  const go = (point: Checkpoint, keyboard: boolean) => {
    const target = document.getElementById(point.id);
    const scroller = rail.current?.closest<HTMLElement>(".dashboard-main");
    if (!target || !scroller) return;
    target.querySelector<HTMLButtonElement>(".pn-bugfix-toggle[aria-expanded=false]")?.click();
    if (keyboard) target.focus({ preventScroll: true });
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - scroller.clientHeight * .27;
    scroller.scrollTo({ top: Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, top)), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  return <nav ref={rail} className="pn-rail" aria-label="Navigate patch changes">
    <p className="pn-rail-heading">In this patch</p>
    <div className="pn-rail-viewport"><div className="pn-rail-track">
      <span ref={marker} className="pn-rail-marker" aria-hidden />
      {checkpoints.map((point, index) => <Tooltip key={point.id} label={point.label}><Button variant="ghost" type="button" className={`pn-checkpoint${index === active ? " is-current" : ""}`}
        aria-label={`Read ${point.label} changes`} aria-controls={point.id} aria-current={index === active ? "location" : undefined}
        onClick={event => go(point, event.detail === 0)}>
        <span className="pn-checkpoint-art" aria-hidden>
          {point.bug ? <WrenchIcon size={18} /> : point.icons[0] && <Mark icon={point.icons[0].url} cost={point.icons[0].cost} trait={point.icons[0].trait} />}
        </span>
        <span className="pn-checkpoint-name">{point.label}</span>
        <i className="pn-checkpoint-tick" aria-hidden />
      </Button></Tooltip>)}
    </div></div>
    <p className="pn-rail-position"><span>{String(active + 1).padStart(2, "0")}</span> / {String(checkpoints.length).padStart(2, "0")}</p>
  </nav>;
}
