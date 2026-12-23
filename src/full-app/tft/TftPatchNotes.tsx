import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Collapsible } from "radix-ui";
import { Button } from "@/components/ui/button";
import { bugfixLines, formatPatchDate, sectionId, type ChangeKind } from "../PatchNotesModel";
import { RefreshIcon, WrenchIcon } from "../ui/icons";
import { RetryImg } from "../ui/RetryImg";
import { MAX_RETRIES } from "../../lib/retry";
import { useRetryableSource } from "../../lib/retryReact";
import { DATA_STALE_MS, isDegradedQuery } from "../../lib/queryClient";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { MisoSprite } from "../ui/DashboardEmpty";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { SOURCE_ICONS, type Assets } from "./model";
import { CardTip, cardFor, type CardKind } from "./TftHoverCard";
import { scrollToStop, useRailMarker, useScrollSpy } from "./scrollRail";
import {
  cardWidth, classifyTftChange, entryAnchor, fitLines, entryIcon, isPrismatic, labelStats, rewardParts, splitUnit, tftChangeSegments, tftOverview, tftPatchTabs, tftPatchView, tftRail, unitOrder,
  type DevNote, type StatKey, type TftEntry, type TftLine, type TftNotes, type TftOverview, type TftOverviewLink, type TftRailSection, type TftRailStop,
} from "./tftPatchModel";
import { STAT_ICONS } from "./statIcons";
import { NoteScope, NoteShelf, NoteToggle, RiotBubble, shelfId, useNotes } from "./TftDevNote";
import "../patch-notes.css";
import "../patch-overview.css";
import "./tft-patch-notes.css";

const KIND_LABEL: Record<ChangeKind, string> = { buff: "Buff", nerf: "Nerf", adjust: "Adjustment" };
const KIND_SYMBOL: Record<ChangeKind, string> = { buff: "↗", nerf: "↘", adjust: "↔" };
const OVERVIEW_SYMBOL: Record<ChangeKind, string> = { buff: "▲", nerf: "▼", adjust: "↻" };
const KIND_OF: Record<string, CardKind> = { Units: "unit", Traits: "trait", Items: "item", Augments: "augment" };
// Sections drawn as rows of content-sized cards; the rest keep the full-width article.
const CARD_SECTIONS = new Set(["Units", "Traits", "Augments", "Items", "Systems"]);
const CARD_GAP = 12;
const STAT_NAMES: Record<StatKey, string> = {
  hp: "Health", ar: "Armor", mr: "Magic resist", ad: "AD", ap: "AP", as: "Attack speed", crit: "Crit chance",
  mana: "Mana", manaRegen: "Mana regen", ov: "Omnivamp", dr: "Durability",
};
// Past this many characters a value no longer fits beside its label.
const WIDE_VALUE = 28;
// A trait quest article borrows an augment's catalog entry, so augments are the second table to try.
const patchCard = (kind: CardKind, id: string | undefined, assets: Assets | null) => cardFor(kind, id, assets) ?? cardFor("augment", id, assets);
const GROUPS = [
  { key: "nerfs", title: "Nerfs", mark: "▼", tone: "is-nerf" },
  { key: "buffs", title: "Buffs", mark: "▲", tone: "is-buff" },
  { key: "adjusted", title: "Adjusted", mark: "↻", tone: "is-adjust" },
] as const;
const countLabel = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
const freshFor = (query: { state: { data: unknown } }) => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS;
const permanentNotesError = (error: unknown) => String(error).includes("Only the current and previous patches are available.");
const SET_SPLASH = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/tft/outofgame/backgrounds/ranked-reward-celebration-evergreen.jpg";
const PATCH_ART: Record<string, { name: string; url: string }> = {
  "19.1": { name: "Prismatic Tour", url: "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/yone/skins/skin45/images/yone_splash_centered_45.jpg" },
  "18.7": { name: "Enchanted Wilds", url: "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/kennen/skins/base/images/kennen_splash_centered_0.jpg" },
};


export default function TftPatchNotes() {
  const queryClient = useQueryClient();
  const [version, setVersion] = useState<string>();
  const [remoteVersion, setRemoteVersion] = useState<string>();
  const [lastArticle, setLastArticle] = useState<TftNotes | null>(null);
  const [refreshError, setRefreshError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const notesKey = ["tft_patch_notes", remoteVersion ?? ""];
  const notesQuery = useQuery({
    queryKey: notesKey,
    queryFn: () => invoke<TftNotes>("tft_patch_notes", { force: false, version: remoteVersion }),
    staleTime: freshFor,
    retry: (failureCount, error) => !permanentNotesError(error) && failureCount < MAX_RETRIES,
  });
  useEffect(() => { if (notesQuery.data) setLastArticle(notesQuery.data); }, [notesQuery.data]);
  const article = notesQuery.data ?? lastArticle;
  const busy = refreshing || notesQuery.isFetching;
  const error = refreshError || (notesQuery.error ? String(notesQuery.error) : "");
  useEffect(() => { setRefreshError(""); }, [notesQuery.data]);

  const load = async (force: boolean, version?: string) => {
    if (!force) {
      const next = version;
      setVersion(undefined);
      if (next === remoteVersion) void queryClient.invalidateQueries({ queryKey: ["tft_patch_notes", next ?? ""] });
      else setRemoteVersion(next);
      return;
    }
    setRefreshing(true);
    setRefreshError("");
    try {
      const value = await invoke<TftNotes>("tft_patch_notes", { force: true, version });
      queryClient.setQueryData(["tft_patch_notes", remoteVersion ?? ""], value);
      setRefreshError("");
    } catch (reason) {
      setRefreshError(String(reason));
    } finally {
      setRefreshing(false);
    }
  };
  const refreshNotes = () => load(true, remoteVersion ?? article?.patch);

  const notes = useMemo(() => article ? tftPatchView(article, version) : null, [article, version]);
  const set = article ? Number(article.patch.split(".")[0]) : null;
  const assetsQuery = useQuery({
    queryKey: ["tft_assets", set],
    queryFn: () => invoke<Assets>("tft_assets", { set }),
    enabled: Boolean(set),
    staleTime: freshFor,
  });
  const assets = assetsQuery.data ?? null;
  const patchAssets = assets?.set === set ? assets : null;
  useEffect(() => {
    page.current?.closest<HTMLElement>(".dashboard-main")?.scrollTo({ top: 0, behavior: "instant" });
  }, [notes?.patch]);

  const overview = useMemo(() => notes ? tftOverview(notes.sections, patchAssets) : null, [notes, patchAssets]);
  const rail = useMemo(() => tftRail(notes?.sections ?? [], patchAssets), [notes, patchAssets]);

  if (!article || !notes || !overview) return <div className="pn-page tft-pn">
    {error ? <EmptyState artwork={<MisoSprite state="sad" size="md" />} title="Couldn't load patch notes"><p>{error}</p>
      <Button variant="ghost" className="pn-refresh" onClick={() => void refreshNotes()} disabled={busy}>Try again</Button>
    </EmptyState> : <Skeleton label="Loading patch notes" rows={3} height={170} />}
  </div>;

  const date = formatPatchDate(notes.date);
  const sourceLabel = `Riot TFT patch ${notes.patch} notes`;
  const choices = tftPatchTabs(article);
  const select = (patch: string) => {
    if (patch === notes.patch || busy) return;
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
            <RetryImg src={SOURCE_ICONS.Riot} alt="" draggable={false} />
          </span>
        </Tooltip>
        <Tooltip label="Refresh patch notes"><Button variant="ghost" type="button" className="pn-refresh" aria-label="Refresh patch notes" onClick={() => void refreshNotes()} disabled={busy}>
          <RefreshIcon size={16} aria-hidden />
        </Button></Tooltip>
      </div>
    </header>
    {notes.stale && <Notice tone="warn">Showing saved notes. New notes couldn't load.</Notice>}
    {error && <Notice tone="warn" action={<Button variant="ghost" className="pn-refresh" onClick={() => void refreshNotes()} disabled={busy}>Retry</Button>}>Couldn't refresh notes. {error}</Notice>}
    <div className="pn-layout">
      <div className="pn-content">
        <PatchHero notes={notes} article={article} choices={choices} overview={overview} assets={patchAssets} refreshing={busy} onSelect={select} />
        <div key={notes.patch}>
          {notes.sections.map(section => {
            if (section.title === "Bugfixes") return <Collapsible.Root key={section.title} id={sectionId(section.title)} className="pn-bugfixes" tabIndex={-1}>
              <Collapsible.Trigger asChild><Button variant="ghost" className="pn-bugfix-toggle">Bug fixes</Button></Collapsible.Trigger>
              <Collapsible.Content><DevNotes notes={section.devNotes} /><ul className="pn-bugfix-list">{bugfixLines(section).map((text, index) => <li key={index}><WrenchIcon size={18} className="pn-bugfix-wrench" /><span>{text}</span></li>)}</ul></Collapsible.Content>
            </Collapsible.Root>;
            const named = section.entries.filter(entry => entry.name && !isNoteOnly(entry));
            return <section key={section.title} id={sectionId(section.title)} className="pn-section" aria-labelledby={`${sectionId(section.title)}-title`} tabIndex={-1}>
              <h2 id={`${sectionId(section.title)}-title`} className="pn-section-title">{section.title}<span>{named.length || ""}</span></h2>
              <SectionBody section={section} assets={patchAssets} />
            </section>;
          })}
        </div>
      </div>
      {rail.length > 0 && <ScrollRail key={notes.patch} sections={rail} />}
    </div>
  </div>;
}

function useBanners(versions: string[]) {
  const results = useQueries({
    queries: versions.map(version => ({
      queryKey: ["tft_patch_banner", version],
      queryFn: () => invoke<string | null>("tft_patch_banner", { version }),
    })),
  });
  const banners: Record<string, string | null> = {};
  versions.forEach((version, index) => {
    const result = results[index];
    if (result?.isSuccess) banners[version] = result.data ?? null;
  });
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
    {art && <div className="pn-hero-backdrop" aria-hidden><RetryImg className="pn-hero-art" src={art} alt="" draggable={false} /></div>}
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
          <span className="pn-hero-kicker"><span>{activeIndex <= 0 ? "Current patch" : hasSteps && notes.patch === article.patch ? "Base patch" : hasSteps ? "Balance update" : "Previous patch"}</span>{patchArt && <span>{patchArt.name}</span>}</span>
          <strong>{notes.patch}</strong>
        </div>
      </div>
    </div>
    <Overview overview={overview} assets={assets} />
  </section>;
}

function Mark({ icon, cost, trait, name, card }: { icon: string | null; cost: number | null; trait?: boolean; name?: string; card?: ReactNode }) {
  const img = useRetryableSource([icon]);
  if (!img.src) return null;
  const art = <img key={img.key} src={img.src} alt="" draggable={false} onError={img.onError} onLoad={img.onLoad} />;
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
          <Button variant="ghost" type="button" onClick={() => jump(sectionId("Bugfixes"))}>Bug fixes</Button>
        </div>}
      </div>}
    </div>
  </div>;
}

function RewardText({ parts }: { parts: ReturnType<typeof rewardParts> }) {
  return parts.map((part, index) => part.icon
    ? <span key={index} className="tft-pn-reward" data-cost={part.cost}>
      <RetryImg src={part.icon} alt="" draggable={false} />{part.text}
    </span>
    : part.text);
}

function StatIcons({ stats }: { stats: StatKey[] }) {
  return stats.map(stat => <Tooltip key={stat} label={STAT_NAMES[stat]}>
    <img className="tft-pn-stat" src={STAT_ICONS[stat]} alt={` ${STAT_NAMES[stat]}`} draggable={false} />
  </Tooltip>);
}

/** `icons` draws named stats and AD/AP units as their icons. */
function ChangeLine({ line, group, icons, action }: { line: TftLine; group: string | null; icons?: boolean; action?: ReactNode }) {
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
    {line.label && <span className="pn-line-label"><span>{label.text}<StatIcons stats={label.stats.filter(stat => !toStats.includes(stat))} /></span>{action}</span>}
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
  const img = useRetryableSource([icon]);
  return <p className="tft-pn-ability">
    {img.src && <img key={img.key} src={img.src} alt="" draggable={false} onError={img.onError} onLoad={img.onLoad} />}
    <span><span className="pn-sr">Ability: </span>{name}</span>
  </p>;
}

/** The flow's width, and `open`'s shelf placed after the last card sharing its line. */
function useCardFlow(open: string | null) {
  const flow = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const box = flow.current;
    if (!box) return;
    const measure = () => setRoom(box.clientWidth);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(box);
    return () => resize.disconnect();
  }, []);
  useLayoutEffect(() => {
    const box = flow.current;
    if (!box || !open) return;
    const cards = [...box.querySelectorAll<HTMLElement>(":scope > .tft-pn-card")];
    const card = cards.find(card => card.id === open);
    const shelf = box.querySelector<HTMLElement>(`:scope > #${CSS.escape(shelfId(open))}`);
    if (!card || !shelf) return;
    const place = () => {
      const line = cards.filter(other => other.offsetTop === card.offsetTop);
      const last = line[line.length - 1] ?? card;
      shelf.style.order = String(Number(last.style.order) + 1);
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(box);
    return () => resize.disconnect();
  }, [open, room]);
  return { flow, room };
}

const isCard = (section: string, entry: TftEntry) => CARD_SECTIONS.has(section) && !!entry.name && !entry.editorial && entry.groups.length > 0;

/** Each card's flex basis, fitted per run: a heading or article between cards always starts a new line. */
function cardBases(section: string, rows: Row[], room: number) {
  const bases = new Map<number, number>();
  let run: Row[] = [];
  const flush = () => {
    fitLines(run.map(row => cardWidth(row.entry, section === "Units")), room, CARD_GAP).forEach((basis, i) => bases.set(run[i].index, basis));
    run = [];
  };
  rows.forEach(row => {
    const headed = section !== "Units" && row.entry.heading !== rows[row.index - 1]?.entry.heading;
    if (headed || !isCard(section, row.entry)) flush();
    if (isCard(section, row.entry)) run.push(row);
  });
  flush();
  return bases;
}

type Row = { entry: TftEntry; index: number; tier: number };

/** A note with no card of its own: nothing to show but Riot's reasoning. */
const isNoteOnly = (entry: TftEntry) => !!entry.editorial && !!entry.devNotes?.length && !entry.context && !entry.notes.length && !entry.groups.length && !entry.names?.length;

function SectionBody({ section, assets }: { section: TftNotes["sections"][number]; assets: Assets | null }) {
  const rows: Row[] = section.title === "Units" ? unitOrder(section.entries, assets)
    : section.entries.map((entry, index) => ({ entry, index, tier: 0 }));
  const tiers = [...new Set(rows.map(row => row.tier))];
  return <NoteScope>
    <div className="pn-cards">
      <DevNotes notes={section.devNotes} />
      {section.paragraphs.length > 0 && <article className="pn-entry tft-pn-prose">
        {section.paragraphs.map((para, index) => <p key={index} className="pn-note">{para}</p>)}
      </article>}
      {tiers.map(tier => <Tier key={tier} tier={tier} section={section} rows={rows.filter(row => row.tier === tier)} assets={assets} />)}
    </div>
  </NoteScope>;
}

function Tier({ tier, section, rows, assets }: { tier: number; section: TftNotes["sections"][number]; rows: Row[]; assets: Assets | null }) {
  const { open } = useNotes();
  const { flow, room } = useCardFlow(open);
  const bases = cardBases(section.title, rows, room);
  // Commentary shared by several units sits behind a button on the tier heading.
  const shared = tier > 0 ? rows.filter(row => isNoteOnly(row.entry)).flatMap(row => row.entry.devNotes ?? []) : [];
  const names = shared.length === 1 ? /^([^:.!?]{2,60}):\s/.exec(shared[0].text)?.[1] : undefined;
  const title = `${tier === 5 ? "5-cost +" : `${tier}-cost`} units`;
  const noteId = `${sectionId(section.title)}-tier-${tier}`;
  return <>
    {tier > 0 && <div className="tft-pn-tierhead">
      <h3 className="pn-section-title tft-pn-tier" data-cost={tier}>{title}<span>{rows.filter(row => !row.entry.editorial).length}</span></h3>
      {shared.length > 0 && <NoteToggle id={noteId} label={names ? `${names} dev note` : "Dev note"} subject={title} />}
    </div>}
    {shared.length > 0 && <NoteShelf id={noteId} title={names ?? title} notes={shared} />}
    <div ref={flow} className={`tft-pn-flow${section.title === "Units" ? " is-units" : ""}`}>
      {rows.map(({ entry, index }, row) => {
        const id = entryAnchor(section.title, index);
        const heading = section.title !== "Units" && entry.heading && entry.heading !== section.entries[index - 1]?.heading && entry.heading !== section.entries[index - 1]?.name
          && <h3 className="tft-pn-subheading" style={{ order: row * 2 }}>{entry.heading}</h3>;
        if (isCard(section.title, entry)) {
          return <Fragment key={index}>{heading}<ChangeCard id={id} order={row * 2} basis={bases.get(index) ?? 0} section={section.title} entry={entry} assets={assets} /></Fragment>;
        }
        if (tier > 0 && isNoteOnly(entry)) return null;
        return <Fragment key={index}>{heading}<div className="tft-pn-full" style={{ order: row * 2 }}>
          {isNoteOnly(entry) ? <DevNotes notes={entry.devNotes} /> : <EntryCard id={id} section={section.title} entry={entry} assets={assets} />}
        </div></Fragment>;
      })}
    </div>
  </>;
}

/** Identity and one row per change. Riot's reasoning opens in a shelf under the card's line. */
function ChangeCard({ id, order, basis, section, entry, assets }: { id: string; order: number; basis: number; section: string; entry: TftEntry; assets: Assets | null }) {
  const { open } = useNotes();
  const icon = entryIcon(section, entry, assets);
  const kind = classifyTftChange(entry);
  const prismatic = isPrismatic(entry);
  const unit = section === "Units";
  const ability = unit && icon.id ? assets?.champion_cards?.[icon.id] : undefined;
  const reasons: DevNote[] = [...(entry.context ? [{ text: entry.context }] : []), ...(entry.devNotes ?? [])];
  const toggle = reasons.length > 0 && <NoteToggle id={id} subject={entry.name} />;
  // On a unit the button shares the first stat's label line.
  const host = unit ? entry.groups.flatMap(group => group.lines).find(line => line.label && line.before != null && line.after != null) : undefined;
  const Heading = entry.heading && !unit ? "h4" : "h3";
  const mark = (card: boolean) => <Mark icon={icon.url} cost={unit ? icon.cost : null} trait={section === "Traits" && !prismatic}
    name={card ? entry.name : undefined} card={card ? patchCard(KIND_OF[section], icon.id, assets) : undefined} />;
  const style = { order, "--tft-basis": basis } as CSSProperties;
  return <>
    <article id={id} style={style} className={`pn-entry tft-pn-card is-${kind}${open === id ? " is-open" : ""}`} tabIndex={-1} aria-label={entry.name}>
      <header className="tft-pn-card-head">
        {mark(true)}
        <div className="tft-pn-card-title">
          <Heading className={prismatic ? "ui-tier-prismatic" : undefined}>{entry.name}</Heading>
          <div className="tft-pn-kind">
            <span className={`pn-tag is-${kind}`}><span aria-hidden>{KIND_SYMBOL[kind]}</span> {KIND_LABEL[kind]}</span>
            {unit && icon.cost && <span className="tft-pn-cost"><RewardText parts={rewardParts(`${icon.cost}-cost`)} /></span>}
          </div>
        </div>
        {ability?.ability_name && <AbilityBadge name={ability.ability_name} icon={ability.ability_icon} />}
        {!unit && toggle}
      </header>
      <div className="tft-pn-card-body">
        {entry.groups.map((group, index) => <div key={index}>
          {group.title && <p className="tft-pn-group-title">{group.title}</p>}
          <ul>{group.lines.map((line, lineIndex) => <li key={lineIndex} className={`tft-pn-row${isWideLine(line) ? " is-wide" : ""}`}>
            <ChangeLine line={line} group={group.title} icons action={line === host ? toggle : undefined} />
          </li>)}</ul>
        </div>)}
        {entry.notes.map((note, index) => <p key={index} className="tft-pn-row is-wide pn-line-text">{note}</p>)}
        {unit && !host && toggle && <div className="tft-pn-note-end">{toggle}</div>}
      </div>
    </article>
    {reasons.length > 0 && <NoteShelf id={id} title={entry.name} art={mark(false)} notes={reasons} />}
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
  return <blockquote className="tft-pn-voice tft-pn-dev"><RiotBubble>
    <p className="tft-pn-dev-label">Riot dev note{designers && <span>{designers}</span>}</p>
    {notes.map((note, index) => <p key={index}>{note.text}</p>)}
  </RiotBubble></blockquote>;
}
