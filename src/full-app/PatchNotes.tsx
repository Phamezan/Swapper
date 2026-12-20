import { displayPatch } from "../patchDisplay";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { motion } from "motion/react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { ItemIcon } from "../runes/ItemIcon";
import type { ChampionOption } from "../runes/types";
import { loadIcon } from "../runes/iconLoader";
import { useChampionArt } from "./art";
import type { Abilities } from "./cooldownModel";
import { RefreshIcon, WrenchIcon } from "./ui/icons";
import { RetryImg } from "./ui/RetryImg";
import { EmptyState, Notice, Skeleton } from "./ui/States";
import { MAX_RETRIES, onRetryClear } from "../lib/retry";
import { DATA_STALE_MS, isDegradedQuery } from "../lib/queryClient";
import { MisoSprite } from "./ui/DashboardEmpty";
import { Tooltip } from "./ui/Tooltip";
import {
  abilityHeading, bugfixLines, championIdFor, championIdInText, changeSegments, classifyChange, formatPatchDate, patchCounts, riftSections, sectionId,
  type ChangeKind, type PatchAbility, type PatchEntry, type PatchNotes as Notes,
} from "./PatchNotesModel";
import "./patch-notes.css";
import { PatchOverview } from "./PatchOverview";

const KIND_LABEL: Record<ChangeKind, string> = { buff: "Buff", nerf: "Nerf", adjust: "Adjustment" };
const KIND_SYMBOL: Record<ChangeKind, string> = { buff: "↗", nerf: "↘", adjust: "↔" };
type Checkpoint = { id: string; label: string; championId: number | null; kind?: ChangeKind; itemIds?: number[] };
const countLabel = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
const entryId = (section: string, index: number) => `${sectionId(section)}-${index}`;
const bannerCache = new Map<string, string | null>();
onRetryClear(() => bannerCache.clear());
const freshFor = (query: { state: { data: unknown } }) => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS;
const notesKey = (version?: string) => ["get_latest_patch_notes", version ?? null] as const;
const loadNotes = (force: boolean, version?: string) =>
  invoke<Notes>("get_latest_patch_notes", { force, version }).then(value => ({ ...value, sections: riftSections(value.sections) }));

export default function PatchNotes() {
  const queryClient = useQueryClient();
  const [version, setVersion] = useState<string | undefined>(undefined);
  const [refreshError, setRefreshError] = useState("");
  const [forcing, setForcing] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const lastGood = useRef<Notes | null>(null);
  const notesQuery = useQuery({
    queryKey: notesKey(version),
    queryFn: () => loadNotes(false, version),
    placeholderData: keepPreviousData,
    retry: (failureCount, error) => {
      if (String(error).includes("Only the current and previous patches are available")) return false;
      return failureCount < MAX_RETRIES;
    },
    staleTime: freshFor,
  });
  const championsQuery = useQuery({
    queryKey: ["get_champion_list"],
    queryFn: () => invoke<ChampionOption[]>("get_champion_list"),
    staleTime: freshFor,
  });
  if (notesQuery.isSuccess && notesQuery.data) lastGood.current = notesQuery.data;
  const notes = notesQuery.data ?? lastGood.current;
  const champions = championsQuery.data ?? [];
  const error = refreshError || (notesQuery.isError ? String(notesQuery.error) : "");
  const refreshing = forcing || notesQuery.isFetching;

  const refresh = async () => {
    setForcing(true);
    setRefreshError("");
    try {
      const value = await loadNotes(true, version);
      queryClient.setQueryData(notesKey(version), value);
    } catch (reason) {
      setRefreshError(String(reason));
    } finally {
      setForcing(false);
    }
  };
  const selectVersion = (next: string) => {
    if (next === notes?.patch && (version === undefined || version === next)) return;
    setRefreshError("");
    setVersion(next);
  };
  useEffect(() => {
    page.current?.closest<HTMLElement>(".dashboard-main")?.scrollTo({ top: 0, behavior: "instant" });
  }, [notes?.patch]);

  const counts = useMemo(() => notes ? patchCounts(notes) : null, [notes]);
  const checkpoints = useMemo(() => (notes?.sections ?? []).flatMap<Checkpoint>(section =>
    section.title === "Champions"
      ? section.entries.map((entry, i) => ({ id: entryId(section.title, i), label: entry.name,
        championId: championIdFor(entry.name, champions), kind: classifyChange(entry) }))
      : [{ id: sectionId(section.title), label: section.title, championId: null,
        itemIds: section.title === "Items" ? section.entries.flatMap(entry => entry.itemId ?? []).slice(0, 4) : undefined }]
  ), [notes, champions]);

  if (!notes) return <div className="pn-page">
    {error ? <EmptyState artwork={<MisoSprite state="sad" size="md" />} title="Couldn't load patch notes"><p>{error}</p>
      <button className="pn-refresh" onClick={() => void refresh()} disabled={refreshing}>Try again</button>
    </EmptyState> : <Skeleton label="Loading patch notes" rows={3} height={170} />}
  </div>;

  const date = formatPatchDate(notes.date);
  return <div ref={page} className="pn-page">
    <header className="pn-header">
      <div className="pn-header-copy">
        <div className="pn-patch-line"><h2>Patch {displayPatch(notes.patch)}</h2>{date && <time className="pn-edition" dateTime={notes.date ?? undefined}>{date}</time>}</div>
        <p className="pn-summary">
          {counts && <span className="pn-summary-counts">
            <span className="is-buff">{countLabel(counts.buffs, "buff")}</span><span className="is-nerf">{countLabel(counts.nerfs, "nerf")}</span><span>{countLabel(counts.adjusts, "adjustment")}</span>
          </span>}
        </p>
      </div>
      <div className="pn-header-actions">
        <Tooltip label="Refresh patch notes"><button type="button" className="pn-refresh" aria-label="Refresh patch notes" onClick={() => void refresh()} disabled={refreshing}>
          <RefreshIcon size={16} aria-hidden />
        </button></Tooltip>
      </div>
    </header>
    {notes.stale && <Notice tone="warn">Showing saved notes. New notes couldn't load.</Notice>}
    {error && <Notice tone="warn">Couldn't refresh notes. {error}</Notice>}

    <div className="pn-layout">
      <div className="pn-content">
        <PatchHero
          patch={notes.patch}
          availablePatches={notes.availablePatches}
          sections={notes.sections}
          champions={champions}
          refreshing={refreshing}
          onSelect={selectVersion}
        />
        <div key={notes.patch}>
        {notes.sections.map(section => {
          if (section.title === "Bugfixes") return <details key={section.title} id={sectionId(section.title)} className="pn-bugfixes" tabIndex={-1}>
            <summary>Bugfixes</summary>
            <ul className="pn-bugfix-list">{bugfixLines(section).map((text, i) => {
              const championId = championIdInText(text, champions);
              return <li key={i}>{championId != null
                ? <ChampionIcon id={championId} mode="desktop" />
                : <WrenchIcon size={18} className="pn-bugfix-wrench" />}<span>{text}</span></li>;
            })}</ul>
          </details>;
          const body = <>
            {section.paragraphs.map((para, i) => <p key={i} className="pn-prose">{para}</p>)}
            <div className="pn-cards">{section.entries.map((entry, i) => <EntryCard key={i} id={entryId(section.title, i)}
              entry={entry} championId={section.title === "Champions" ? championIdFor(entry.name, champions) : null}
              itemId={section.title === "Items" ? entry.itemId : null} />)}</div>
          </>;
          return <section key={section.title} id={sectionId(section.title)} className="pn-section" aria-labelledby={`${sectionId(section.title)}-title`} tabIndex={-1}>
              <h2 id={`${sectionId(section.title)}-title`} className="pn-section-title">{section.title}<span>{section.entries.filter(e => e.name).length || ""}</span></h2>
              {body}
            </section>;
        })}
        {!notes.sections.length && <EmptyState title="No Rift changes found">Read Riot’s full notes for this patch.</EmptyState>}
        {notes.sections.length > 0 && <p className="pn-end">You’re up to date. <span>See you on the Rift.</span></p>}
        </div>
      </div>
      {checkpoints.length > 0 && <ScrollRail key={notes.patch} checkpoints={checkpoints} />}
    </div>
  </div>;
}

function usePatchBanners(versions: string[]) {
  const query = useQuery({
    queryKey: ["patch_banner", ...versions],
    queryFn: async () => {
      const entries = await Promise.all(versions.map(async version => {
        if (bannerCache.has(version)) return [version, bannerCache.get(version) ?? null] as const;
        const url = await invoke<string | null>("patch_banner", { version });
        bannerCache.set(version, url ?? null);
        return [version, url ?? null] as const;
      }));
      return Object.fromEntries(entries) as Record<string, string | null>;
    },
  });
  return query.data ?? {};
}

/** Combined patch hero: full-width key art stage with version switcher on top and patch overview below. */
function PatchHero({ patch, availablePatches, sections, champions, refreshing, onSelect }: {
  patch: string;
  availablePatches: { version: string }[];
  sections: Notes["sections"];
  champions: ChampionOption[];
  refreshing: boolean;
  onSelect: (version: string) => void;
}) {
  const versions = useMemo(() => {
    const list = availablePatches.map(p => p.version);
    return list.includes(patch) ? list : [patch, ...list];
  }, [availablePatches, patch]);
  const banners = usePatchBanners(versions);
  const activeArt = banners[patch] ?? null;
  const activeIndex = availablePatches.findIndex(p => p.version === patch);
  const activeRole = activeIndex <= 0 ? "Current patch" : "Previous patch";

  return <section className={`pn-hero${activeArt ? " has-art" : ""}`} aria-label={`Patch ${displayPatch(patch)} overview`}>
    {activeArt && <motion.div
      key={patch}
      className="pn-hero-backdrop"
      initial={{ opacity: 0.3, scale: 1.03 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      aria-hidden
    >
      <RetryImg className="pn-hero-art" src={activeArt} alt="" draggable={false} />
    </motion.div>}
    <div className="pn-hero-stage">
      <div className="pn-hero-copy">
        {availablePatches.length > 0 && <div className="pn-patch-tabs pn-patch-switch" role="group" aria-label="Patch version">
          {availablePatches.map(({ version }, i) => {
            const selected = version === patch;
            const thumb = banners[version];
            const role = i === 0 ? "Current" : "Previous";
            return <motion.button
              key={version}
              type="button"
              className="pn-patch-tab"
              aria-pressed={selected}
              disabled={refreshing}
              onClick={() => onSelect(version)}
              aria-label={`Patch ${displayPatch(version)}, ${role}`}
              whileHover={refreshing ? undefined : { y: -2, scale: 1.02 }}
              whileTap={refreshing ? undefined : { scale: 0.97, y: 0 }}
              transition={{ type: "spring", stiffness: 440, damping: 26 }}
            >
              {selected && <motion.span
                layoutId="pn-patch-active"
                className="pn-patch-tab-bg"
                transition={{ type: "spring", stiffness: 380, damping: 30 }}
                aria-hidden
              />}
              {thumb && <span className="pn-patch-tab-thumb" aria-hidden>
                <span className="pn-patch-tab-thumb-img" style={{ "--pn-art": `url("${thumb}")` } as CSSProperties} />
              </span>}
              <span className="pn-patch-tab-copy">
                <span className="pn-patch-tab-role">{role}</span>
                <strong>{displayPatch(version)}</strong>
              </span>
            </motion.button>;
          })}
        </div>}
        <motion.div
          key={patch}
          className="pn-hero-number"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        >
          <span className="pn-hero-kicker">{activeRole}</span>
          <strong>{displayPatch(patch)}</strong>
        </motion.div>
      </div>
    </div>
    <PatchOverview sections={sections} champions={champions} embedded />
  </section>;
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
    let lastActive = -1;
    const update = () => {
      frame = 0;
      const readingLine = scroller.getBoundingClientRect().top + scroller.clientTop + scroller.clientHeight * .4;
      const tops = targets.map(target => (target?.getBoundingClientRect().top ?? Infinity) - readingLine);
      let index = 0;
      tops.forEach((top, i) => { if (top <= 0) index = i; });
      const atStart = scroller.scrollTop <= 1;
      if (atStart) index = 0;
      else if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) index = checkpoints.length - 1;
      const fraction = !atStart && index < tops.length - 1 ? Math.max(0, Math.min(1, -tops[index] / Math.max(1, tops[index + 1] - tops[index]))) : 0;
      if (!buttons[index]) return;
      const start = buttons[index].offsetTop + buttons[index].offsetHeight / 2;
      const next = buttons[index + 1];
      const y = start + (next ? next.offsetTop + next.offsetHeight / 2 - start : 0) * fraction;
      if (marker.current) marker.current.style.transform = `translateY(${y - 5}px)`;
      if (index !== lastActive) {
        setActive(index);
        lastActive = index;
      }
      // Keep the current checkpoint in view even on patches with many champions.
      if (y < viewport.scrollTop + 12 || y > viewport.scrollTop + viewport.clientHeight - 12) {
        viewport.scrollTop = y - viewport.clientHeight / 2;
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    resize.observe(page);
    resize.observe(scroller);
    scroller.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => { resize.disconnect(); scroller.removeEventListener("scroll", schedule); cancelAnimationFrame(frame); };
  }, [checkpoints]);

  const jump = (point: Checkpoint, keyboard: boolean) => {
    const target = document.getElementById(point.id);
    const scroller = rail.current?.closest<HTMLElement>(".dashboard-main");
    if (!target || !scroller) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    if (keyboard) target.focus({ preventScroll: true });
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - scroller.clientHeight * .27;
    scroller.scrollTo({ top: Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, top)),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  return <nav ref={rail} className="pn-rail" aria-label="Navigate patch changes">
    <p className="pn-rail-heading">In this patch</p>
    <div className="pn-rail-viewport"><div className="pn-rail-track">
      <span ref={marker} className="pn-rail-marker" aria-hidden />
      {checkpoints.map((point, i) => <Tooltip key={point.id} label={point.label}><button type="button" className={`pn-checkpoint${i === active ? " is-current" : ""}`}
        aria-label={`Read ${point.label} changes`} aria-controls={point.id} aria-current={i === active ? "location" : undefined}
        onClick={event => jump(point, event.detail === 0)}>
        <CheckpointArt point={point} />
        <span className="pn-checkpoint-name">{point.label}</span>
        <i className={`pn-checkpoint-tick${point.kind ? ` is-${point.kind}` : ""}`} aria-hidden />
      </button></Tooltip>)}
    </div></div>
    <p className="pn-rail-position"><span>{String(active + 1).padStart(2, "0")}</span> / {String(checkpoints.length).padStart(2, "0")}</p>
  </nav>;
}

function CheckpointArt({ point }: { point: Checkpoint }) {
  const art = useChampionArt(point.championId, "tile");
  return <span className="pn-checkpoint-art" aria-hidden>
    {point.itemIds?.length ? <span className="pn-item-mosaic">{point.itemIds.map(id => <ItemIcon key={id} id={id} name="" mode="desktop" />)}</span>
      : art ? <RetryImg src={art} alt="" draggable={false} />
      : point.championId != null ? <ChampionIcon id={point.championId} name={point.label} mode="desktop" />
      : <span className="pn-section-mark">{point.label === "Bugfixes" ? <WrenchIcon size={18} /> : point.label.slice(0, 1)}</span>}
  </span>;
}

function EntryCard({ id, entry, championId, itemId }: { id: string; entry: PatchEntry; championId: number | null; itemId?: number | null }) {
  const art = useChampionArt(championId, "splash");
  const keys = entry.groups.map(group => abilityHeading(group.title)?.key);
  const hasSpells = keys.some(key => key && key !== "P");
  const hasPassive = keys.includes("P");
  const spellsQuery = useQuery({
    queryKey: ["patch_entry_spells", championId],
    queryFn: () => invoke<PatchAbility[]>("full_app_abilities", { championId }),
    enabled: championId != null && hasSpells,
    staleTime: freshFor,
  });
  // full_app_abilities also lists the passive; the existing sheet supplies it here.
  const passiveQuery = useQuery({
    queryKey: ["patch_entry_passive", championId],
    queryFn: async () => {
      const sheet = await invoke<Abilities>("champion_abilities", { championId });
      return { key: "P", name: sheet.passive.name,
        icon: sheet.passive.iconPath ? await loadIcon(`ability:${sheet.passive.iconPath}`,
          () => invoke<string>("ability_icon", { path: sheet.passive.iconPath })).catch(() => null) : null };
    },
    enabled: championId != null && hasPassive,
    staleTime: freshFor,
  });
  const abilities = useMemo<PatchAbility[]>(() => {
    const active = (spellsQuery.data ?? []).filter(spell => spell.key !== "P");
    return passiveQuery.data ? [...active, passiveQuery.data] : active;
  }, [spellsQuery.data, passiveQuery.data]);
  const kind = classifyChange(entry);
  return <article id={id} className={`pn-entry is-${kind}${championId != null ? " is-champion" : ""}`} tabIndex={-1} aria-label={entry.name || "Change"}>
    {(entry.name || entry.context) && <header className="pn-entry-head">
      {art && <RetryImg className="pn-entry-art" src={art} alt="" draggable={false} />}
      <div className="pn-entry-identity">
        {championId != null && <ChampionIcon id={championId} name={entry.name} mode="desktop" />}
        {championId == null && itemId != null && <ItemIcon id={itemId} name={entry.name} mode="desktop" />}
        {championId == null && itemId == null && entry.name && <span className="pn-entry-letter" aria-hidden>{entry.name.slice(0, 1)}</span>}
        {entry.name && <h3>{entry.name}</h3>}
        {entry.name && <span className={`pn-tag is-${kind}`}><span aria-hidden>{KIND_SYMBOL[kind]}</span> {KIND_LABEL[kind]}</span>}
      </div>
      {entry.context && <p className="pn-context">{entry.context}</p>}
    </header>}
    <div className="pn-entry-body">
      {entry.groups.map((group, gi) => {
        const ability = abilityHeading(group.title, abilities);
        return <div key={gi} className="pn-group">
          {group.title && <h4>{ability?.icon && <RetryImg className="pn-ability-icon" src={ability.icon} alt="" draggable={false} />}<span>{ability?.text ?? group.title}</span></h4>}
          <ul>{group.lines.map((line, li) => <li key={li} className="pn-line">
            {line.label && <span className="pn-line-label">{line.label}</span>}
            {line.before != null || line.after != null ? <span className="pn-change">
              {line.before?.trim() && <span className="pn-before"><span className="pn-sr">Before: </span>{line.before}</span>}
              {line.before?.trim() && line.after != null && <span className="pn-arrow" aria-hidden>→</span>}
              {line.after != null && <strong className="pn-after"><span className="pn-sr">After: </span>{changeSegments(line).map((part, i) =>
                <Tooltip key={i} label={part.tone === "buff" ? "Better" : part.tone === "nerf" ? "Worse" : undefined}><span className={`pn-number is-${part.tone}`}>{part.text}</span></Tooltip>
              )}</strong>}
              {line.note && <span className="pn-line-note">{line.note}</span>}
            </span> : <span className="pn-line-text">{line.text}</span>}
          </li>)}</ul>
        </div>;
      })}
      {entry.notes.length > 0 && <details className="pn-extra"><summary>More context from Riot</summary>{entry.notes.map((note, i) => <p key={i} className="pn-note">{note}</p>)}</details>}
    </div>
  </article>;
}
