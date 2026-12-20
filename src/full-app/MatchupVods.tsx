import { PageHeader } from "./ui/PageHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, ChevronRight, Flag, Play, Plus, Scissors, Globe, X } from "@/components/icons/lucide";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { VodMomentArt } from "./VodMomentArt";
import type { VodRequest, VodReturnOrigin } from "./MatchupVodEntry";
import type { ChampionOption } from "../runes/types";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RankCrest } from "../runes/RankCrest";
import { RoleIcon } from "../runes/RoleIcon";
import { TeamLogo } from "../runes/TeamLogo";
import { RegionFlag } from "./RegionFlag";
import { GuideSourceButton } from "./GuideSourceButton";
import { loadAllVods, loadChampionVods } from "./loadMatchupVods";
import { GUIDE_SECTIONS, type GuideSectionId, type MatchupVod } from "./matchupGuide";
import { ANY_VOD, facetCounts, playerInitials, vodLabel, vodThumbnail, type VodRow, comparePatch, filterVods, formatVodTime, RANK_TIERS, segmentOf, uploadAge, vodKey, vodMatches, vodPlayerName, vodRow, vodUrl, type RankTier, type VodFilters, teamName } from "./matchupVodModel";
import { NearEnd } from "./NearViewport";
import { Picker, ROLES } from "./Picker";
import { VodPlayer } from "./VodPlayer";
import { YoutubeVodPlayer, type VodSeek } from "./YoutubeVodPlayer";
import { usePlayerPhoto } from "./PlayerPhoto";
import { useChampionArt } from "./art";
import { useRetryableSource } from "../lib/retryReact";
import { Skeleton, Notice } from "./ui/States";
import { Tooltip } from "./ui/Tooltip";
import "./matchup-vods.css";
// Rows render in steps as the list scrolls, so a 1,000-VOD library opens as fast as a short one.
const ROW_STEP = 60;
const LANES: Record<string, string> = Object.fromEntries(ROLES);
function Segment<T>({ label, value, options, onChange, className = "segmented" }: { label: string; value: T; options: [T, string, number | null, string?][]; onChange: (value: T) => void; className?: string }) {
  return <div className={`${className} mv-segment`} role="group" aria-label={label}>{options.map(([option, text, count, hint]) =>
    <Tooltip key={text} label={hint}><button type="button" className={option === value ? "is-on" : undefined} aria-pressed={option === value} disabled={count === 0} onClick={() => onChange(option)}>{text}{count !== null && <small>{count.toLocaleString("en")}</small>}</button></Tooltip>)}</div>;
}
function RowAvatar({ vod }: { vod: MatchupVod }) {
  const name = vodPlayerName(vod.player), photo = usePlayerPhoto(name);
  return photo ? <img className="mv-row-photo" src={photo} alt="" draggable={false} /> : <span className={`mv-row-initials${name ? "" : " is-unnamed"}`}>{name ? playerInitials(name) : "?"}</span>;
}
function RowThumb({ vod, row }: { vod: MatchupVod; row: VodRow }) {
  const src = vodThumbnail(vod);
  const img = useRetryableSource([src]);
  const seg = segmentOf(vod);
  const splash = useChampionArt(img.src ? null : vod.enemy || vod.champion, "splash");
  return <span className="mv-thumb" aria-hidden>
    {img.src ? <img key={img.key} src={img.src} alt="" loading="lazy" decoding="async" draggable={false} width={320} height={180} onError={img.onError} onLoad={event => { img.onLoad(); if (event.currentTarget.naturalWidth <= 120) img.onError(); }} /> : <>
      {splash && <img className="mv-thumb-splash" src={splash} alt="" loading="lazy" decoding="async" draggable={false} width={320} height={180} />}
      <span className="mv-thumb-shade" />
    </>}
    <span className="mv-thumb-play"><Play size={12} fill="currentColor" /></span>
    {row.result && <span className={`mv-thumb-result is-${row.result}`}>{row.result === "win" ? "W" : "L"}</span>}
    {row.moments && <span className="mv-thumb-moments"><Flag size={10} />{row.moments}</span>}
    <Tooltip label={row.segment ? `Game from ${formatVodTime(row.segment.start)} to ${formatVodTime(row.segment.end)} of the stream` : undefined}><span className="mv-cell-length">{row.segment && <Scissors size={10} aria-hidden />}{formatVodTime(seg.end - seg.start)}</span></Tooltip>
  </span>;
}
/** Patch and upload date follow the player identity in the header. */
function VodFacts({ vod }: { vod: MatchupVod }) {
  const age = uploadAge(vod.uploaded, new Date());
  return <span className="mv-facts"><span>Patch {vodRow(vod).patch}{vod.patchEstimated && <Tooltip label="Estimated from the upload date"><span className="mv-patch-estimate">est.</span></Tooltip>}</span>
    {age && <Tooltip label={vod.uploaded}><span>{age}</span></Tooltip>}
  </span>;
}

export function MatchupVods({ request, onChampionChange, onGuideSection, onReturn, active = true, onReopen, onPlaybackChange }: {
  request: VodRequest;
  onChampionChange?: (champion: ChampionOption | null) => void; onGuideSection: (section: GuideSectionId, watch: VodRequest) => void;
  onReturn?: (origin: VodReturnOrigin) => void;
  active?: boolean; onReopen?: () => void; onPlaybackChange?: (open: boolean) => void;
}) {
  const { champion, enemy, lane } = request;
  const splash = useChampionArt(champion?.id, "splash");
  const queryClient = useQueryClient();
  const [selection, setSelection] = useState<{ vod: MatchupVod; fromOtherSide: boolean; watch: VodRequest } | null>(null);
  const [seek, setSeek] = useState<VodSeek | null>(null);
  const [activeMoment, setActiveMoment] = useState(-1);
  const [fromOtherSide, setFromOtherSide] = useState(false);
  const [filters, setFilters] = useState<VodFilters>({ ...ANY_VOD, enemy: enemy?.id ?? null, lane: lane ?? null });
  const [limit, setLimit] = useState(ROW_STEP);
  const momentList = useRef<HTMLOListElement>(null);
  const lastOpened = useRef("");
  const sourceRow = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  // Register before the first reads so a library change during startup is not missed.
  useEffect(() => {
    const stop = listen("vod_library_changed", () => {
      void queryClient.invalidateQueries({ queryKey: ["all_vods"] });
      void queryClient.invalidateQueries({ queryKey: ["champion_vods"] });
    }).catch(() => () => {});
    return () => { void stop.then(unlisten => unlisten()); };
  }, [queryClient]);
  const championsQuery = useQuery({
    queryKey: ["get_champion_list"],
    queryFn: () => invoke<ChampionOption[]>("get_champion_list"),
  });
  const champions = championsQuery.data ?? [];
  const allVodsQuery = useQuery({
    queryKey: ["all_vods"],
    queryFn: loadAllVods,
    staleTime: 0,
  });
  const all = allVodsQuery.data ?? null;
  const error = allVodsQuery.isError || (allVodsQuery.isSuccess && allVodsQuery.data == null);
  useEffect(() => {
    setFilters({ ...ANY_VOD, enemy: enemy?.id ?? null, lane: lane ?? null });
    setFromOtherSide(false); setLimit(ROW_STEP);
    // Opening the browser resets filters while an already playing video keeps its own context.
    if (champion) { setSelection(null); setSeek(null); setActiveMoment(-1); }
    if (request.play) { setSelection({ vod: request.play, fromOtherSide: false, watch: request }); setSeek(null); setActiveMoment(-1); }
  }, [request]);
  const enemyId = filters.enemy;
  const reverseQuery = useQuery({
    queryKey: ["champion_vods", enemyId],
    queryFn: () => loadChampionVods(enemyId!),
    enabled: Boolean(champion && enemyId),
    staleTime: 0,
  });
  // A failed opponent read resolves to null; show no rows instead of a skeleton forever.
  const reverseVods = champion && enemyId && (reverseQuery.data !== undefined || reverseQuery.isError)
    ? (reverseQuery.data ?? []).map(vod => ({ ...vod, champion: enemyId }))
    : null;
  const library = useMemo(() => all ? all.filter(vod => !champion || vod.champion === champion.id) : null, [all, champion?.id]);
  const otherSide = useMemo(() => champion && reverseVods ? reverseVods.filter(vod => vod.enemy === champion.id) : null, [champion?.id, reverseVods]);
  const pool = useMemo(() => (fromOtherSide ? otherSide : library) ?? [], [fromOtherSide, otherSide, library]);
  const effectiveFilters = useMemo(() => fromOtherSide ? { ...filters, enemy: null } : filters, [fromOtherSide, filters]);
  const counts = useMemo(() => facetCounts(pool, effectiveFilters), [pool, effectiveFilters]);
  const libraryCounts = useMemo(() => facetCounts(library ?? [], filters), [library, filters]);
  const shown = useMemo(() => filterVods(pool, effectiveFilters), [pool, effectiveFilters]);
  const championCounts = useMemo(() => { const result = new Map<number | undefined, number>(); for (const vod of all ?? []) result.set(vod.champion, (result.get(vod.champion) ?? 0) + 1); return result; }, [all]);
  const selected = selection?.vod;
  const playable = !!selected && !!vodUrl(selected);
  useEffect(() => {
    if (!active) return;
    if (selected) backButton.current?.focus({ preventScroll: true });
    else sourceRow.current?.focus();
  }, [selected, active]);
  useEffect(() => {
    const list = momentList.current, row = list?.children[activeMoment] as HTMLElement | undefined;
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;
    if (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTo({ top: row.offsetTop - (list.clientHeight - row.offsetHeight) / 2, behavior: "smooth" });
  }, [activeMoment]);
  useEffect(() => {
    onPlaybackChange?.(playable);
    return () => onPlaybackChange?.(false);
  }, [playable, onPlaybackChange]);
  if (!active && !selected) return null;
  if (!selected) {
    const filter = (next: Partial<VodFilters>) => { setFilters(previous => ({ ...previous, ...next })); setLimit(ROW_STEP); };
    const count = (next: Partial<VodFilters>) => { const key = Object.keys(next)[0] as keyof VodFilters; const value = next[key]; return counts[key].get(value === false ? null : value) ?? 0; };
    const patches = [...new Set(pool.map(vod => vod.patch))].sort((a, b) => comparePatch(b, a));
    const championName = (id?: number) => champions.find(c => c.id === id)?.name ?? "Champion";
    const enemyName = (id?: number) => champions.find(c => c.id === id)?.name ?? "Opponent";
    const opponents = [...new Set(library?.flatMap(vod => vod.enemy ? [vod.enemy] : []) ?? [])].map(id => ({ id, name: enemyName(id),
      games: libraryCounts.enemy.get(id) ?? 0 }))
      .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
    const anyOpponentCount = libraryCounts.enemy.get(null) ?? 0;
    const clear = () => { filter(ANY_VOD); setFromOtherSide(false); };
    const wide = !(champion && filters.enemy && !fromOtherSide), now = new Date();
    // The Result column only exists when some VOD in view has a result.
    const hasResult = shown.some(vod => vodRow(vod).result);
    return <div className="mv-library">
      <PageHeader title="VODs" actions={pool.some(vod => vod.fixture) && <span className="mv-preview">Preview data</span>} />
      {(filters.enemy || filters.lane) && <div className="mv-matchup-scope"><span className="mv-scope-label"><span>{champion?.name ?? "All champions"}{filters.enemy ? ` vs ${enemyName(filters.enemy)}` : ""}</span>{" "}{filters.lane && <span>{LANES[filters.lane] ?? filters.lane}</span>}</span>
        <button type="button" className="mv-text-button" onClick={clear}>{champion ? `Browse all ${champion.name} VODs` : "Clear filters"}</button></div>}
      {error ? <Notice tone="error" action={<button onClick={() => void allVodsQuery.refetch()}>Retry</button>}>Couldn't load VODs.</Notice> : !library || (fromOtherSide && !otherSide) ? <Skeleton label="Loading VODs" rows={6} height={40} /> : <>
        <section className="mv-filters" aria-label="Filter VODs">
          {champion && splash && <img className="mv-banner-art" src={splash} alt="" draggable={false} />}
          <div className="mv-banner-top">
            <div className="mv-banner-matchup">
              <Picker label="Champion" className="mv-champion-picker" trigger={champion?.name ?? "Choose champion"} searchable defaultValue="0" value={String(champion?.id ?? 0)} onChange={id => {
                onChampionChange?.(champions.find(c => c.id === Number(id)) ?? null);
              }} options={[{ value: "0", label: "All champions", count: all?.length, disabled: all?.length === 0 }, ...champions.map(c => {
                const games = championCounts.get(c.id) ?? 0;
                return { value: String(c.id), label: c.name, count: games, disabled: games === 0, icon: <ChampionIcon id={c.id} name={c.name} mode="desktop" /> };
              })]} />
              <span className="mv-banner-vs">vs</span>
              <Picker label="Opponent" className={`mv-opponent-picker${filters.enemy ? "" : " is-any"}`} trigger={filters.enemy ? undefined : <><Plus size={15} aria-hidden />Any opponent</>}
                searchable defaultValue="0" value={String(filters.enemy ?? 0)} onChange={id => { filter({ enemy: Number(id) || null }); setFromOtherSide(false); }}
                options={[{ value: "0", label: "Any opponent", count: anyOpponentCount, disabled: !anyOpponentCount },
                  ...opponents.map(({ id, name, games }) => ({ value: String(id), label: name, count: games, disabled: !games, icon: <ChampionIcon id={id} name={name} mode="desktop" /> }))]} />
            </div>
            <Segment className="mv-player-tabs" label="Players" value={filters.named} onChange={named => filter({ named })}
              options={[[false, "All", count({ named: false })], [true, "Pros", count({ named: true }), "Pros and well-known streamers"]]} />
          </div>
          <div className="mv-banner-bottom">
            <div className="mv-lanes" role="group" aria-label="Lane">
              <Tooltip label="Any lane"><button type="button" aria-label="Any lane" aria-pressed={!filters.lane} onClick={() => filter({ lane: null })}><RoleIcon role="all" size={20} mode="desktop" /></button></Tooltip>
              {ROLES.map(([value, label]) => <Tooltip key={value} label={`${label}, ${count({ lane: value })} VODs`}><button type="button" aria-label={label} aria-pressed={filters.lane === value}
                disabled={filters.lane !== value && !count({ lane: value })} onClick={() => filter({ lane: filters.lane === value ? null : value })}><RoleIcon role={value} size={20} mode="desktop" /></button></Tooltip>)}
            </div>
            <div className="mv-filter-chips">
              <Picker label="Rank" className={`mv-filter-chip${filters.tier ? " is-active" : ""}`} trigger={filters.tier ? undefined : "Rank"} defaultValue="" value={filters.tier ?? ""} onChange={tier => filter({ tier: (tier || null) as RankTier | null })}
                options={[{ value: "", label: "Any rank", count: count({ tier: null }), disabled: !count({ tier: null }) },
                  ...RANK_TIERS.map(([value, label]) => { const games = count({ tier: value }); return { value, label, count: games, disabled: !games, icon: <RankCrest tier={value} size={22} mode="desktop" /> }; })]} />
              <Picker label="Patch" className={`mv-filter-chip${filters.patch ? " is-active" : ""}`} trigger={filters.patch ?? "Patch"} defaultValue="" value={filters.patch ?? ""} onChange={patch => filter({ patch: patch || null })}
                options={[{ value: "", label: "Any patch", count: count({ patch: null }), disabled: !count({ patch: null }) },
                  ...patches.map(patch => { const games = count({ patch }); return { value: patch, label: `Patch ${patch}`, count: games, disabled: !games }; })]} />
              <Picker label="Region" className={`mv-filter-chip${filters.region ? " is-active" : ""}`} trigger={filters.region ? <><RegionFlag region={filters.region} />{filters.region}</> : "Region"} defaultValue="" value={filters.region ?? ""} onChange={region => filter({ region: region || null })}
                options={[{ value: "", label: "Any region", icon: <Globe size={16} aria-hidden />, count: count({ region: null }) }, ...["KR", "EUW", "NA", "EUNE"].map(value => ({ value, label: value, icon: <RegionFlag region={value} />, count: count({ region: value }) }))]} />
              <Picker label="Result" className={`mv-filter-chip${filters.result ? " is-active" : ""}`} trigger={filters.result ? (filters.result === "win" ? "Wins" : "Losses") : "Result"} defaultValue="" value={filters.result ?? ""} onChange={result => filter({ result: (result || null) as VodFilters["result"] })}
                options={[{ value: "", label: "Any result", count: count({ result: null }), disabled: !count({ result: null }) },
                  { value: "win", label: "Wins", count: count({ result: "win" }), disabled: !count({ result: "win" }) },
                  { value: "loss", label: "Losses", count: count({ result: "loss" }), disabled: !count({ result: "loss" }) }]} />
              <button type="button" className="mv-filter-chip" aria-label="Streamers" aria-pressed={filters.streamer}
                disabled={!filters.streamer && !count({ streamer: true })} onClick={() => filter({ streamer: !filters.streamer })}>Streamers <small>{count({ streamer: true }).toLocaleString("en")}</small><X size={13} strokeWidth={1.8} aria-hidden="true" /></button>
            </div>
            {(filters.named || filters.streamer || filters.tier || filters.patch || filters.region || filters.result) && <button className="mv-text-button" onClick={clear}>Clear filters</button>}
            <span className="mv-match-count" role="status">{shown.length.toLocaleString("en")} VODs</span>
          </div>
        </section>
        {champion && filters.enemy && !!otherSide?.length && <Segment label="Perspective" value={fromOtherSide} onChange={value => { setFromOtherSide(value); filter({ named: false, streamer: false, tier: null, patch: null }); }}
          options={[[false, `As ${champion.name}`, library?.filter(vod => vodMatches(vod, { ...ANY_VOD, enemy: filters.enemy, lane: filters.lane })).length ?? null],
            [true, `From ${enemyName(filters.enemy)}’s side`, otherSide?.filter(vod => !filters.lane || vod.lane === filters.lane).length ?? null]]} />}
        {!shown.length ? <div className="mv-empty"><p>{!library.length && !fromOtherSide ? (champion ? `No ${champion.name} VODs yet.` : "No VODs available yet. Try again later.") : fromOtherSide ? `No VODs from ${enemyName(filters.enemy ?? undefined)}’s side match these filters` : "No VODs match these filters"}</p>
          {!library.length && champion && <button className="mv-text-button" onClick={() => onChampionChange?.(null)}>Browse all champions</button>}
          {(pool.length > 0 || filters.enemy || filters.lane) && <button type="button" className="mv-text-button" onClick={clear}>Clear filters</button>}</div>
          : <div className={`mv-table${wide ? " is-wide" : ""}${hasResult ? " has-result" : ""}`}><div className="mv-vod-head" aria-hidden><span />{wide && <span>Matchup</span>}<span>Player</span><span>Rank</span><span>Patch</span>{hasResult && <span className="is-end">Result</span>}</div><ul className="mv-vod-list" aria-label={fromOtherSide ? `From ${enemyName(filters.enemy ?? undefined)}’s side` : champion ? `Every ${champion.name} VOD` : "All champion VODs"}>{shown.slice(0, limit).map(vod => {
            const row = vodRow(vod), age = uploadAge(vod.uploaded, now), rowKey = `${vod.champion}-${vodKey(vod)}`;
            return <li key={rowKey}><Tooltip label={vod.title}><button type="button" className="mv-vod-row" data-vod-id={vodKey(vod)} data-result={row.result ?? undefined} data-recent={rowKey === lastOpened.current || undefined}
              ref={rowKey === lastOpened.current ? sourceRow : undefined} aria-label={vodLabel(vod, { champion: championName(vod.champion), enemy: vod.enemy ? enemyName(vod.enemy) : null, lane: LANES[vod.lane ?? ""] ?? null }, now)}
              onClick={() => { lastOpened.current = rowKey; setSelection({ vod, fromOtherSide, watch: request }); setActiveMoment(-1); }}>
              <RowThumb vod={vod} row={row} />
              {wide && <span className="mv-cell-matchup"><span className="mv-pair" aria-hidden><ChampionIcon id={vod.champion ?? 0} name="" mode="desktop" /><span className="mv-vs">vs</span><ChampionIcon id={vod.enemy ?? -1} name={vod.enemy ? "" : "Unknown opponent"} mode="desktop" /></span><span className="mv-lines"><strong>{championName(vod.champion)} <span className="mv-vs-word">vs</span> {vod.enemy ? enemyName(vod.enemy) : <span className="is-any">any</span>}</strong>{vod.lane && <small>{LANES[vod.lane]}</small>}</span></span>}
              <span className="mv-cell-who"><RowAvatar vod={vod} /><span className="mv-who-line"><strong className={row.named ? undefined : "is-unnamed"}>{row.named ? row.primary : "Ranked replay"}</strong>{vod.team && <Tooltip label={teamName(vod.team)}><span className="mv-team-tag"><TeamLogo team={teamName(vod.team)} size={16} mode="desktop" />{vod.team}</span></Tooltip>}{vod.format === "stream" && <span className="mv-stream-tag">Streamer{vod.cam && <Tooltip label="Facecam"><span className="mv-cam-dot" role="img" aria-label="Facecam" /></Tooltip>}</span>}</span></span>
              <Tooltip label={[row.rank, row.region].filter(Boolean).join(", ")}><span className="mv-cell-rank">{row.crest ? <RankCrest tier={row.crest} size={26} mode="desktop" /> : <span />}<span className="mv-lines"><span className="mv-rank-tier">{row.rank}</span>{row.region && <small>{row.region}</small>}</span></span></Tooltip>
              <span className="mv-cell-patch"><span>{row.patch}{vod.patchEstimated && <Tooltip label="Estimated from the upload date"><span className="mv-patch-estimate">est.</span></Tooltip>}</span>{age && <Tooltip label={vod.uploaded}><small>{age}</small></Tooltip>}</span>
              {hasResult && <span className="mv-cell-chips">{row.result ? <span className={`mv-result-badge is-${row.result}`}>{row.result === "win" ? "Win" : "Loss"}</span> : <span className="mv-result-none" aria-hidden>—</span>}</span>}
            </button></Tooltip></li>;
          })}{limit < shown.length && <li className="mv-more"><NearEnd onNear={() => setLimit(current => current + ROW_STEP)} /></li>}</ul></div>}
      </>}
    </div>;
  }
  // Guide sections belong to the open matchup; a VOD from another one cannot link to them.
  const watch = selection!.watch;
  const sameMatchup = !selection?.fromOtherSide && !!watch.champion && !!watch.enemy && selected.champion === watch.champion.id && selected.enemy === watch.enemy.id && selected.lane === watch.lane;
  const close = () => { setSelection(null); setSeek(null); };
  const returnOrigin = watch.returnTo && onReturn ? watch.returnTo : null;
  const goBack = () => {
    close();
    if (returnOrigin) onReturn!(returnOrigin);
  };
  return <div className={`mv-player-view${active ? "" : " is-mini"}`} aria-label={active ? "VOD player" : "Mini player"} onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault(); event.stopPropagation();
    if (active) goBack(); else close();
  }}>
    {active && <h1 className="sr-only">VOD player</h1>}

    <YoutubeVodPlayer key={vodKey(selected)} vod={selected} seek={seek} mini={!active} miniName={vodPlayerName(selected.player) ?? `${selected.rankClaim} replay`} onReopen={onReopen} onClose={close} onNextGame={(() => { const next = (all ?? []).filter(v => v.videoId === selected.videoId && (v.startSec ?? 0) > (selected.startSec ?? 0)).sort((a,b) => (a.startSec ?? 0) - (b.startSec ?? 0))[0]; return next ? () => { setSelection({ ...selection!, vod: next }); setSeek(null); } : undefined; })()} champions={champions} onMomentChange={setActiveMoment}
      header={<>
        <button type="button" className="mv-back" ref={backButton} onClick={goBack}><ArrowLeft size={15} aria-hidden />{returnOrigin ? returnOrigin.label : "Back to VODs"}</button>
        <Tooltip label={selected.title}><span className="mv-game-info">
          <span className="mv-header-game">
            {selected.champion == null ? <strong className="mv-header-title">{selected.title}</strong> : <><span className="mv-header-length" aria-label="Video length">{formatVodTime(segmentOf(selected).end - segmentOf(selected).start)}</span>
            <span className="mv-header-matchup" role="group" aria-label={`${champions.find(c => c.id === selected.champion)?.name ?? 'Champion'} vs ${selected.enemy ? champions.find(c => c.id === selected.enemy)?.name ?? 'Opponent' : 'unknown opponent'}`}>
              <ChampionIcon id={selected.champion ?? 0} name="" mode="desktop" /><strong>{champions.find(c => c.id === selected.champion)?.name ?? 'Champion'}</strong>
              <span>vs</span><ChampionIcon id={selected.enemy ?? -1} name="" mode="desktop" /><strong>{selected.enemy ? champions.find(c => c.id === selected.enemy)?.name ?? 'Opponent' : '?'}</strong>
            </span>
            <span>{LANES[selected.lane ?? '']}</span>
            <span className="mv-header-rank">{vodRow(selected).crest && <RankCrest tier={vodRow(selected).crest!} size={30} mode="desktop" />}{vodRow(selected).rank}</span></>}
          </span>
          <span className="mv-header-meta"><VodPlayer key={vodKey(selected)} vod={selected} />{selection?.fromOtherSide && <span className="mv-perspective-label">From {champions.find(c => c.id === selected.champion)?.name ?? "opponent"}’s side</span>}<VodFacts vod={selected} /></span>
        </span></Tooltip>
        {vodUrl(selected) && <GuideSourceButton url={vodUrl(selected)!} className="mv-youtube-link" label="Open on YouTube">Open on YouTube<ArrowUpRight size={14} /></GuideSourceButton>}
      </>}>
      {selected.moments.length > 0 && <section className="mv-chapters" aria-label="Key moments"><header><h3>Key moments</h3><small><span>{selected.moments.length}</span>{" "}<span>[ ] jump</span>{" "}<span>F fullscreen</span></small></header>
        <ol className="mv-moments" ref={momentList}>{selected.moments.map((moment, i) => {
          const section = GUIDE_SECTIONS.find(([id]) => id === moment.section);
          return <li key={`${vodKey(selected)}-${i}`} data-kind={moment.kind} className={i === activeMoment ? "is-active" : undefined}>
            <button type="button" disabled={!playable} className="mv-moment" aria-current={i === activeMoment || undefined} aria-label={`Watch ${moment.label} at ${formatVodTime(moment.atSec)}`} onClick={() => setSeek({ moment, serial: (seek?.serial ?? 0) + 1 })}>
              <span className="mv-moment-time">{formatVodTime(moment.atSec)}</span><VodMomentArt moment={moment} champions={champions} index={i} /><span className="mv-moment-label">{moment.label}</span>
            </button>
            {section && sameMatchup && <button type="button" className="mv-section-link" onClick={() => onGuideSection(section[0], watch)} aria-label={`Open ${section[1]} guide section`}>{section[1]}<ChevronRight size={12} aria-hidden /></button>}
          </li>; })}</ol>
      </section>}
    </YoutubeVodPlayer>
  </div>;
}
