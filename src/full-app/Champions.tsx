import { displayPatch } from "../patchDisplay";
import { AbilityHover } from "./AbilityHover";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { ChampionIcon } from "../runes/ChampionIcon";
import { MatchupGuideCarousel } from "./MatchupGuideCarousel";
import { MatchupVodEntry, type VodRequest } from "./MatchupVodEntry";
import type { GuideSectionId } from "./matchupGuide";
import { GuideSourcesPopover } from "./GuideSourcesPopover";
import { useMatchupGuide } from "./useMatchupGuide";
import { MatchupTabs, useSlidingInk, type MatchupTab } from "./MatchupTabs";
import { MatchupItemization } from "./MatchupItemization";
import { BuildPanel } from "./BuildPanel";
import { ChampionDetail } from "./ChampionDetail";
import { ChampionTierList, type TierSort } from "./ChampionTierList";
import { DuoTable } from "./DuoTable";
import { MatchupStrip, ChampionArt } from "./MatchupStrip";
import { ChampionSlot } from "./ChampionSlot";
import { RankPicker, ChampionPicker } from "./Picker";
import { NearViewport } from "./NearViewport";
import { CachedBadge } from "../runes/CachedBadge";
import { RoleIcon } from "../runes/RoleIcon";
import { TIER_OPTIONS, fmtPct, isLowSample, tierClass, wrTone } from "../runes/types";
import type { ChampionOption, ChampionOverviewView, ChampionCountersView, TierListView, TierRow, MatchupView } from "../runes/types";
import { useChampionArt } from "./art";
import { useAmbientChampion } from './AmbientArt';
import { autoRows, championPool, mainRoles, mostPlayed, ROLES } from "./championsModel";
import { championKey, championList, counterViews, overviews, roleLists, tierLists } from "./championsCache";
import { useRetry } from "../lib/retryReact";
import type { DashboardView } from "./types";
import { Notice, Skeleton } from "./ui/States";
import { fmtCount } from "./ui/format";
import { Tooltip } from "./ui/Tooltip";
import "../runes/runes.css";
import "./champions.css";

const lanes = [["top", "Top"], ["jungle", "Jungle"], ["mid", "Mid"], ["adc", "Bot"], ["support", "Support"]] as const;
const laneLabel = (lane: string) => lane === "auto" ? "Auto" : lanes.find(([value]) => value === lane)?.[1] ?? lane;
const tierLabel = (tier: string) => TIER_OPTIONS.find(option => option.value === tier)?.label ?? tier;
const loadMatchup = (championId: number, enemyChampionId: number, position: string, tier: string) => invoke<MatchupView | null>("get_matchup", { championId, enemyChampionId, position, tier });
// The five role tier lists share one cached u.gg file per rank, so loading all of them is cheap.
const loadRoleLists = (tier: string) => roleLists.load(tier, () => Promise.all(ROLES.map(role =>
  invoke<TierListView>("get_tier_list", { position: role, tier }).then(view => [role, view.rows] as const).catch(() => [role, []] as const)))
  .then(entries => Object.fromEntries(entries)));
const autoList = (lists: Record<string, TierRow[]>): TierListView =>
  ({ rows: autoRows(lists), unavailable: !Object.values(lists).some(rows => rows.length), stale: false, updatedAt: null });
const peekList = (lane: string, tier: string) => {
  if (lane !== "auto") return tierLists.peek(`${lane}|${tier}`) ?? null;
  const lists = roleLists.peek(tier);
  return lists ? autoList(lists) : null;
};
const loadList = (lane: string, tier: string) => lane === "auto" ? loadRoleLists(tier).then(autoList)
  : tierLists.load(`${lane}|${tier}`, () => invoke<TierListView>("get_tier_list", { position: lane, tier }));
const loadOverview = (championId: number, position: string, tier: string) =>
  overviews.load(championKey(championId, position, tier), () => invoke<ChampionOverviewView>("get_champion_overview", { championId, position, tier }));
const loadCounters = (championId: number, position: string, tier: string) =>
  counterViews.load(championKey(championId, position, tier), () => invoke<ChampionCountersView>("full_app_matchups", { championId, position, tier }));
// The tier list renders this many rows at first, then more as the page is scrolled.
const ROW_STEP = 40;
const shortRole = { top: "Top", jungle: "Jng", mid: "Mid", adc: "Bot", support: "Sup" };

export type ChampionFocus = { champion: ChampionOption | null; matchup?: { enemy: number; lane: string; section?: GuideSectionId } };

export default function Champions({ matchups, focus, patch, onSelectionChange, onOpenVods, onOpenMatchup }: {
  matchups: boolean; focus?: ChampionFocus | null; patch?: string | null;
  onSelectionChange: (champion: ChampionOption | null) => void; onOpenVods?: (request: VodRequest) => void;
  onOpenMatchup?: (champion: ChampionOption, enemy: number, lane: string) => void;
}) {
  const initialMatchup = matchups ? focus?.matchup : undefined;
  // The list's role filter; "auto" lists every champion at its main role.
  const [lane, setLane] = useState("auto");
  const [duos, setDuos] = useState(false);
  // The opened champion's role: the filter's, or its main role under Auto.
  const [role, setRole] = useState(initialMatchup?.lane ?? "mid");
  const [tier, setTier] = useState("emerald_plus");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<TierSort>("rank");
  const [list, setList] = useState<TierListView | null>(() => matchups ? null : peekList(lane, tier));
  const [champions, setChampions] = useState<ChampionOption[]>(() => championList.peek("all") ?? []);
  const [selected, setSelected] = useState<ChampionOption | null>(initialMatchup ? focus?.champion ?? null : null);
  useEffect(() => { onSelectionChange(selected); }, [selected, onSelectionChange]);
  useEffect(() => () => onSelectionChange(null), [onSelectionChange]);
  useAmbientChampion('champion', matchups ? selected?.id : null);
  const allySplash = useChampionArt(matchups ? selected?.id : null, "splash");
  const [enemy, setEnemy] = useState(initialMatchup?.enemy ?? 0);
  const enemySplash = useChampionArt(matchups && enemy > 0 ? enemy : null, "splash");
  const hasEnemy = enemy > 0;
  const [matchupTab, setMatchupTab] = useState<MatchupTab>(initialMatchup ? "guide" : "build");
  const [guideSection, setGuideSection] = useState<GuideSectionId | undefined>(initialMatchup?.section);
  const guideState = useMatchupGuide(matchups ? selected?.id ?? 0 : 0, matchups ? enemy : 0, role);
  const pairKey = `${selected?.id}-${enemy}-${role}`;
  const previousPair = useRef(pairKey);
  useEffect(() => {
    if (previousPair.current === pairKey) return;
    previousPair.current = pairKey;
    setMatchupTab("build"); setGuideSection(undefined);
  }, [pairKey]);
  const search = useRef<HTMLInputElement>(null);
  const backToOpponents = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (matchups) (hasEnemy ? backToOpponents.current : search.current)?.focus();
  }, [matchups, selected, hasEnemy]);
  const [detail, setDetail] = useState<MatchupView | null>(null);
  const [overview, setOverview] = useState<ChampionOverviewView | null>(null);
  const [counters, setCounters] = useState<ChampionCountersView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(ROW_STEP);
  const [recent, setRecent] = useState<{ championId: number; role: string }[]>([]);
  const [matchupRoles, setMatchupRoles] = useState<Record<string, TierRow[]> | null>(() => matchups ? roleLists.peek(tier) ?? null : null);
  const [showAll, setShowAll] = useState(false);
  const selectionRequest = useRef(0);
  const retry = useRetry();
  // A recently opened champion renders from the session cache without a skeleton.
  const showCached = (championId: number, forRole: string, forTier: string) => {
    const key = championKey(championId, forRole, forTier), cached = overviews.peek(key);
    setOverview(cached ?? null); setCounters(counterViews.peek(key) ?? null); setLoading(!cached);
  };
  const open = async (champion: ChampionOption | null, filter = lane, forTier = tier) => {
    const request = ++selectionRequest.current;
    if (!champion) { setSelected(null); setEnemy(0); setQuery(""); setDuos(false); return; }
    const next = filter !== "auto" ? filter : mainRoles(await loadRoleLists(forTier)).get(champion.id) ?? "mid";
    if (request !== selectionRequest.current) return;
    if (!matchups && (selected?.id !== champion.id || role !== next)) showCached(champion.id, next, forTier);
    setRole(next); setSelected(champion);
    if (matchups && !enemy) { setShowAll(false); setQuery(""); }
    if (!matchups) document.querySelector(".dashboard-main")?.scrollTo({ top: 0 });
  };
  useEffect(() => () => { ++selectionRequest.current; }, []);
  useEffect(() => { if (focus && !initialMatchup) void open(focus.champion); }, [focus]);
  // Hovering a row starts its downloads; the session cache dedupes them, so the click finds them ready.
  const prefetch = (championId: number, role: string) => {
    if (role === "auto") return;
    void loadOverview(championId, role, tier).catch(() => {});
    void loadCounters(championId, role, tier).catch(() => {});
  };
  useEffect(() => {
    let live = true;
    void championList.load("all", () => invoke<ChampionOption[]>("get_champion_list"))
      .then(value => { retry.settled(); if (live) setChampions(value); }).catch(reason => { retry.retry("champion_list"); if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [retry.tick]);
  // Quick picks on the Matchups page come from the champions in the player's own recent games.
  useEffect(() => {
    if (!matchups) return;
    let live = true;
    // Recent games give roles; League Client's mastery fills in the rest of the pool (empty while the client is closed).
    void Promise.all([
      invoke<DashboardView>("dashboard_snapshot").then(view => { retry.settled(); return mostPlayed(view.snapshot?.games ?? [], 6); }).catch(() => { retry.retry("recent"); return []; }),
      invoke<{ championId: number; lastPlayed: number }[]>("full_app_champion_pool").catch(() => []),
    ]).then(([recent, mastery]) => { if (live) setRecent(championPool(recent, mastery)); });
    return () => { live = false; };
  }, [matchups, retry.tick]);
  useEffect(() => {
    let live = true; setError("");
    if (matchups) {
      setList(null); setMatchupRoles(roleLists.peek(tier) ?? null);
      void loadRoleLists(tier).then(lists => {
        if (!Object.values(lists).some(rows => rows.length > 0)) retry.retry("role_lists");
        else retry.settled();
        if (live) setMatchupRoles(lists);
      });
      return () => { live = false; };
    }
    const cached = peekList(lane, tier);
    setList(cached);
    if (!cached) void loadList(lane, tier).then(value => { retry.settled(); if (live) setList(value); }).catch(reason => { retry.retry("tier_list"); if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [lane, tier, matchups, retry.tick]);
  useEffect(() => {
    let live = true; setOverview(null); setCounters(null); setError("");
    if (selected && (!matchups || hasEnemy)) {
      showCached(selected.id, role, tier);
      // The build shows as soon as it arrives; the matchup strip fills in on its own. Cached loads resolve without IPC.
      void loadOverview(selected.id, role, tier)
        .then(overview => { retry.settled(); if (live) setOverview(overview); }).catch(reason => { retry.retry("overview"); if (live) setError(String(reason)); }).finally(() => { if (live) setLoading(false); });
      void loadCounters(selected.id, role, tier)
        .then(counters => { retry.settled(); if (live) setCounters(counters); }).catch(reason => { retry.retry("counters"); if (live) setError(String(reason)); });
    }
    return () => { live = false; };
  }, [selected, role, tier, matchups, hasEnemy, retry.tick]);
  useEffect(() => {
    let live = true; setDetail(null);
    if (selected && enemy && selected.id !== enemy) void loadMatchup(selected.id, enemy, role, tier).then(value => { retry.settled(); if (live) setDetail(value); }).catch(reason => { retry.retry("matchup"); if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [selected, enemy, role, tier, retry.tick]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ranked = (list?.rows ?? []).map((row, index) => ({ row, rank: index + 1 }));
    const filtered = ranked.filter(({ row }) => row.name.toLowerCase().includes(q));
    return sort === "rank" ? filtered : [...filtered].sort((a, b) => b.row[sort] - a.row[sort]);
  }, [list, query, sort]);
  useEffect(() => setLimit(ROW_STEP), [list, query, sort]);
  // Pick and ban bars are drawn against the highest rate in the list.
  const peak = useMemo(() => ({ pick: Math.max(1, ...(list?.rows ?? []).map(row => row.pickPct)), ban: Math.max(1, ...(list?.rows ?? []).map(row => row.banPct)) }), [list]);

  const pickLane = (value: string) => {
    ++selectionRequest.current;
    if (duos) { setDuos(false); setQuery(""); }
    setLane(value);
    if (selected) void open(selected, value);
  };
  const pickTier = (value: string) => {
    if (value === tier) return;
    ++selectionRequest.current;
    if (!matchups && selected) showCached(selected.id, role, value);
    setTier(value);
    if (matchups && selected) void open(selected, lane, value);
  };
  const pickDetailRole = (value: string) => {
    if (value === role) return;
    if (selected) showCached(selected.id, value, tier);
    setRole(value);
  };
  const picking = matchups && (!selected || !enemy);
  const suggested = new Set((matchupRoles?.[role] ?? []).map(row => row.championId));
  const cards = champions.filter(champion => champion.id !== selected?.id && champion.name.toLowerCase().includes(query.trim().toLowerCase())
    && (!selected || showAll || !suggested.size || suggested.has(champion.id))).sort((a, b) => a.name.localeCompare(b.name));
  const clearPick = () => { void open(null); search.current?.focus(); };
  const pickOpponent = () => { setEnemy(0); setQuery(""); setShowAll(false); };
  const filters = <>
    <div className="fa-seg role-tabs" role="group" aria-label="Role">
      <Tooltip label="Auto: each champion at its most played role"><button aria-pressed={lane === "auto"} onClick={() => pickLane("auto")}><RoleIcon role="auto" size={16} mode="desktop" />Auto</button></Tooltip>
      {lanes.map(([value, label]) => <button key={value} aria-pressed={lane === value} onClick={() => pickLane(value)}><RoleIcon role={value} size={16} mode="desktop" />{label}</button>)}
    </div>
    <RankPicker value={tier} onChange={pickTier} />
  </>;
  const roleInk = useSlidingInk<HTMLDivElement>(lane);
  const v4Filters = (inDetail: boolean) => <>
    <div ref={inDetail ? undefined : roleInk} className="cv-role-tabs" role="group" aria-label="Role">
      {!inDetail && <button type="button" aria-pressed={lane === "auto"} onClick={() => pickLane("auto")}>All</button>}
      {lanes.map(([value, label]) => <button type="button" key={value} aria-label={label} aria-pressed={(inDetail ? role : lane) === value}
        onClick={() => inDetail ? pickDetailRole(value) : pickLane(value)}><RoleIcon role={value} size={15} mode="desktop" />{shortRole[value]}</button>)}
      {!inDetail && <span className="ink" aria-hidden />}
    </div>
    {!inDetail && (lane === "adc" || lane === "support") && <button type="button" className="cv-duos-toggle" aria-pressed={duos}
      onClick={() => { setDuos(!duos); setQuery(""); }}>Duos</button>}
    <RankPicker value={tier} onChange={pickTier} />
  </>;
  if (!matchups) {
    if (selected) return <ChampionDetail key={selected.id} champion={selected} roleLabel={laneLabel(role)} filters={v4Filters(true)}
      {...{ champions, role, tier, patch, overview, counters, loading, error }}
      onBack={() => { void open(null); document.querySelector(".dashboard-main")?.scrollTo({ top: 0 }); }} onMatchup={id => {
        if (onOpenMatchup) onOpenMatchup(selected, id, role);
        else {
          const champion = champions.find(champion => champion.id === id);
          if (champion) void open(champion, role);
        }
      }} />;
    return <ChampionTierList {...{ list, lane, tier, patch, query, sort, peak, error, loadCounters }}
      duos={duos ? <div className="champion-tools runes-panel"><DuoTable tier={tier} query={query} /></div> : null}
      rows={rows.slice(0, limit)} filters={v4Filters(false)} onQuery={setQuery} onSort={setSort}
      onOpen={(champion, lane) => void open(champion, lane)} onIntent={prefetch}
      onMore={limit < rows.length ? () => setLimit(current => current + ROW_STEP) : undefined} />;
  }
  const statContent = <>{loading && !overview ? <TableSkeleton /> : overview?.stats ? <>
        <div className={`fa-stat-strip ${tierClass(overview.stats.tier ?? "")}`}>
          <div><small>Tier</small><strong className="fa-tier-big">{overview.stats.tier ?? "–"}</strong></div>
          <div><small>Rank</small><strong className={`wr-${rankTone(overview.stats.rank, overview.stats.rankTotal)}`}>{overview.stats.rank ?? "–"}{overview.stats.rank ? <i> / {overview.stats.rankTotal}</i> : null}</strong></div>
          <div><small><span>{selected?.name} overall</span><span>{laneLabel(role)}</span></small><span className="fa-stat-value"><strong className={`wr-${stripWinTone(overview.stats.winPct)}`}><StatPct value={overview.stats.winPct} /></strong><em>{fmtCount(overview.stats.games)} games</em></span></div>
          {([["Pick rate", overview.stats.pickPct], ["Ban rate", overview.stats.banPct]] as const).map(([label, value]) => <div key={label}><small>{label}</small><strong><StatPct value={value} /></strong></div>)}
        </div>
      </> : <Notice>No stats for this role and rank.</Notice>}</>;
  const itemization = matchups && <MatchupItemization detail={detail} usual={overview?.build ?? null} guide={guideState.guide} abilities={guideState.abilities} />;
  const buildContent = selected && <BuildPanel key={`build-${selected.id}-${role}-${tier}`} championId={selected.id} name={selected.name} lane={role} tier={tier} build={overview?.build ?? null} loading={loading && !overview} matchups={matchups && detail ? [detail] : []} preferMatchup={matchups} preview />;
  const counterContent = selected && <>{counters?.stale && <CachedBadge stale updatedAt={counters.updatedAt} />}
      <MatchupStrip key={`matchups-${selected.id}-${role}-${tier}`} championId={selected.id} name={selected.name} lane={role} tier={tier} counters={counters} onPick={setEnemy} /></>;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!matchups || event.key !== "Escape" || event.defaultPrevented || (event.target as HTMLElement).closest('[data-radix-popper-content-wrapper]')) return;
    event.preventDefault(); event.stopPropagation();
    if (enemy) pickOpponent();
    else if (query) setQuery("");
    else clearPick();
  };
  const opponentName = champions.find(c => c.id === enemy)?.name ?? detail?.enemyName ?? "Opponent";
  const vodEntry = matchups && selected && enemy > 0 && !picking && onOpenVods && <MatchupVodEntry champion={selected}
    enemy={{ id: enemy, name: opponentName }} lane={role} compact={matchupTab !== "build"} onWatch={onOpenVods} />;
  // The tabs share the page title's row; matchup-guide.css hides the shell's own "Matchups" header while this row shows.
  const viewTabs = matchups && !picking && <div className="mg-title-row"><h1>Matchups</h1>
    <MatchupTabs value={matchupTab} onChange={tab => { setGuideSection(undefined); setMatchupTab(tab); }} /></div>;
  if (matchups && selected && !picking && matchupTab !== "build") return <div className={`champion-tools runes-panel is-matchup-guide is-matchup-${matchupTab}`} onKeyDown={onKeyDown}>
    {viewTabs}
    <div className="is-matchup-workspace">
      <header className="mg-context mg-hero" style={{ "--ally-art": allySplash ? `url("${allySplash}")` : undefined, "--enemy-art": enemySplash ? `url("${enemySplash}")` : undefined } as CSSProperties}>
        <div className="mg-hero-copy">
          <div className="mg-hero-title">
            <strong>{selected.name}<span className="mg-vs"> vs </span>{opponentName}</strong>
            <p className="mg-hero-meta"><span>{laneLabel(role)}</span>{guideState.guide && <span>Patch {displayPatch(guideState.guide.patch)}</span>}
              {guideState.guide?.enemy !== undefined && <span className="mg-difficulty">{guideState.guide.difficulty}</span>}
              {guideState.guide?.fixture && <span className="mg-fixture">Fixture content</span>}</p>
          </div>
          <div className="mg-hero-actions">
            {guideState.guide && <GuideSourcesPopover sources={guideState.guide.sources} />}
            {vodEntry && <div className="mg-hero-vod">{vodEntry}</div>}
          </div>
        </div>
      </header>
    {matchupTab === "guide" && <div id="matchup-view" role="tabpanel" aria-label="Guide" className="mg-guide-view"><MatchupGuideCarousel key={`${selected.id}-${enemy}-${role}`} {...guideState} champion={selected} enemy={{ id: enemy, name: opponentName }} lane={role} tier={tier} matchup={detail} initialSection={guideSection} /></div>}
    </div>
  </div>;
  return <div className="champion-tools runes-panel" onKeyDown={onKeyDown}>
    {viewTabs}
    <div className="tool-bar">
      {filters}
      {matchups && !picking ? <div className="mg-pickers">
        <ChampionPicker label="Your champion" value={selected?.id ?? 0} champions={champions} onChange={id => { void open(champions.find(c => c.id === id) ?? null); if (enemy === id) setEnemy(0); }} />
        <span className="versus">vs</span>
        <ChampionPicker label="Opponent" value={enemy} champions={champions.filter(c => c.id !== selected?.id)} onChange={setEnemy} />
        <button ref={backToOpponents} type="button" className="back-to-list mg-back" aria-label="Back to opponents" onClick={pickOpponent}>← Opponents</button>
      </div> : <SearchField ref={search} size="sm" wrapperClassName="search-pill" placeholder={selected ? "Search opponent" : "Search champion"} aria-label="Search champion" value={query} onChange={e => setQuery(e.target.value)} onClear={() => setQuery("")} clearOnEscape />}
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    {selected && !picking && <section className="selected-champion" id={matchups ? "matchup-view" : undefined} role={matchups ? "tabpanel" : undefined} aria-label={matchups ? "Build" : undefined}>
      {/* On Matchups the versus banner is the hero once both champions are picked; the pickers above change or clear them. */}
      {!(enemy > 0 && enemy !== selected.id) && <ChampionHeader champion={selected} lane={role} tier={tier} onBack={() => setSelected(null)} backLabel="Clear champion" patch={overview?.stats?.patch} />}
      {matchups && enemy > 0 && enemy !== selected.id && (detail ? <section className="matchup-banner fa-versus" aria-label="Matchup">
        <VersusFrame />
        <VersusSide id={selected.id} name={selected.name} label="Your champion" />
        <div className="fa-versus-stat">
          {detail.stats ? <><small>Vs {detail.enemyName}</small><span className="fa-versus-rate"><strong className={detail.stats.winPct >= 50 ? "up" : "down"}>{fmtPct(detail.stats.winPct)}</strong><em>{fmtCount(detail.stats.games)} games</em></span>
            <span className="fa-versus-bar" role="img" aria-label={`${selected.name} ${fmtPct(detail.stats.winPct)}, ${detail.enemyName} ${fmtPct(100 - detail.stats.winPct)}`}><i style={{ width: `${detail.stats.winPct}%` }} /></span>
            <span className="fa-versus-meta">{isLowSample(detail.stats.games) && <Tooltip label="Under 100 games here: treat this win rate as a rough guide."><em className="fa-low-sample">Low sample</em></Tooltip>}<span>{laneLabel(role)}</span><b className={detail.stats.delta >= 0 ? "up" : "down"}>{detail.stats.delta >= 0 ? "+" : "−"}{Math.abs(detail.stats.delta).toFixed(1)} vs avg</b></span></>
            : <><small><span>{laneLabel(role)}</span><span>{tierLabel(tier)}</span></small><span>Too few games.</span></>}
        </div>
        <VersusSide id={enemy} name={detail.enemyName} label="Opponent" end />
      </section> : <Skeleton label="Loading matchup" rows={2} height={72} />)}
      {matchups && guideState.record && guideState.record.wins + guideState.record.losses > 0 && <div className="mg-record" aria-label="Your matchup record"><small>Your record</small><strong><span>{guideState.record.wins}W</span> – <span>{guideState.record.losses}L</span></strong>{guideState.guide?.fixture && <small>Fixture</small>}</div>}
      {/* Without an authored guide, the VOD line and the item comparison share one compact strip. */}
      {guideState.guide ? <>{itemization}{vodEntry}</> : <div className="mg-strip">{vodEntry}{itemization}</div>}
      {buildContent}{statContent}{counterContent}
    </section>}
    {picking && <section className="fa-matchup-empty">
      {selected ? <div className="fa-matchup-selection">
        <div className="fa-matchup-picks" role="group" aria-label="Matchup picks">
          <div className="fa-repick-slot">
            <ChampionSlot championId={selected.id} name={selected.name} role={role} state="Your champion" className="is-you" />
            <button type="button" className="fa-repick" aria-label="Change your champion" onClick={clearPick}><RefreshCw size={28} aria-hidden /><span>Change</span></button>
          </div>
          <span className="fa-matchup-vs" aria-hidden>VS</span>
          <ChampionSlot championId={0} role={role} state="Pick your opponent" emptyLabel={laneLabel(role)} />
        </div>
        <p className="fa-matchup-context" aria-live="polite"><RoleIcon role={role} size={16} mode="desktop" /> <span>{laneLabel(role)}</span><span>{tierLabel(tier)}</span></p>
      </div> : <div className="fa-matchup-prompt" aria-live="polite">
        <h2>Pick your champion</h2><p>Choose your champion, then who you’re playing against.</p>
      </div>}
      {!selected && recent.length > 0 && <><h3>Your recent champions</h3><div className="fa-quick-picks">{recent.map(pick => {
        const champion = champions.find(c => c.id === pick.championId);
        return champion && <button key={pick.championId} className="fa-quick-pick" onClick={() => void open(champion)}><NearViewport className="fa-featured-art"><ChampionArt id={pick.championId} name={champion.name} /></NearViewport><span><strong>{champion.name}</strong>{pick.role !== "auto" && <small>{laneLabel(pick.role)}</small>}</span></button>;
      })}</div></>}
      <div className="fa-opponent-options">
        <h3>{selected ? showAll || !suggested.size ? "All opponents" : `${laneLabel(role)} opponents` : "All champions"}</h3>
        {selected && <button className="fa-show-all" aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>Show all champions</button>}
      </div>
      {selected && !matchupRoles && <p role="status">Loading role suggestions…</p>}
      {selected && matchupRoles && !suggested.size && <p>Role suggestions unavailable. Showing all champions.</p>}
      <div className="fa-champion-grid" role="group" aria-label={selected ? "Choose opponent" : "Choose your champion"}>
        {cards.map(champion => <button key={champion.id} className="fa-champion-card" data-champion-id={champion.id}
            aria-label={`${champion.name}, ${selected ? "choose as opponent" : "choose as your champion"}`}
            onClick={() => selected ? setEnemy(champion.id) : void open(champion)}>
            <NearViewport className="fa-champion-card-art"><ChampionArt id={champion.id} name={champion.name} /></NearViewport>
            <span><strong>{champion.name}</strong></span>
          </button>)}
      </div>
      {!cards.length && <p>No {selected ? "opponent" : "champion"} matches{query ? ` “${query}”` : " this role"}.{selected && !showAll && " Try Show all champions."}</p>}
    </section>}
  </div>;
}

const VERSUS_PANELS = [["2,2 522,2 472,98 2,98", "blue", "#51a2e6"], ["528,2 998,2 998,98 478,98", "red", "#e83d32"]] as const;

/** The banner's two outlined panels, yours blue and theirs red, split by a slanted seam through the win rate:
 *  the fills sit behind the splash art, the glowing outlines in front of it. */
function VersusFrame() {
  return <><svg className="fa-versus-frame is-fill" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
    <defs>
      <linearGradient id="fa-versus-blue" gradientUnits="userSpaceOnUse" x1="0" x2="520"><stop offset="0" stopColor="#51a2e6" stopOpacity=".32" /><stop offset="1" stopColor="#51a2e6" stopOpacity=".03" /></linearGradient>
      <linearGradient id="fa-versus-red" gradientUnits="userSpaceOnUse" x1="480" x2="1000"><stop offset="0" stopColor="#e83d32" stopOpacity=".03" /><stop offset="1" stopColor="#e83d32" stopOpacity=".32" /></linearGradient>
      {/* Blur in viewBox units, pre-stretched for the wide banner so the glow stays about 3px all round. */}
      <filter id="fa-versus-glow" x="-5%" y="-30%" width="110%" height="160%"><feGaussianBlur stdDeviation="1.6 1.2" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
    </defs>
    {VERSUS_PANELS.map(([points, side]) => <polygon key={side} points={points} fill={`url(#fa-versus-${side})`} />)}
  </svg>
  <svg className="fa-versus-frame is-outline" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
    {VERSUS_PANELS.map(([points, side, color]) => <polygon key={side} points={points} fill="none" stroke={color} />)}
  </svg>
  {/* Each letter is clipped to its own panel, so it never crosses the seam or a border at any width. */}
  <span className="fa-versus-letter is-v" aria-hidden><i>V</i></span>
  <span className="fa-versus-letter is-s" aria-hidden><i>S</i></span></>;
}

function VersusSide({ id, name, label, end }: { id: number; name: string; label: string; end?: boolean }) {
  return <div className={`fa-versus-side${end ? " is-end" : ""}`}><NearViewport className="fa-versus-art"><ChampionArt id={id} name={name} /></NearViewport><span><small>{label}</small><strong>{name}</strong></span></div>;
}

function TableSkeleton() {
  return <div className="tier-table-wrap is-loading" role="status" aria-label="Loading tier list">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton-row" />)}</div>;
}

/** A percentage as a big number with a small, lighter percent sign. */
/** The app's win-rate colours (54%+ teal, 52%+ green); 48–52% reads as plain average, red only below 48%. */
function stripWinTone(winPct: number | null | undefined) {
  if (winPct == null) return "mid";
  return winPct >= 50 ? wrTone(winPct) : winPct < 48 ? "low" : "mid";
}

/** Rank in its lane: top 3 or top 10% teal, top quarter green, the rest plain. */
function rankTone(rank: number | null | undefined, total: number | null | undefined) {
  if (!rank || !total) return "mid";
  return rank <= Math.max(3, total * .1) ? "high" : rank <= total * .25 ? "good" : "mid";
}

export function StatPct({ value }: { value: number | null | undefined }) {
  return value === null || value === undefined || Number.isNaN(value) ? <>–</> : <>{value.toFixed(1)}<i>%</i></>;
}

function ChampionHeader({ champion, lane, tier, patch, onBack, backLabel, children }: { champion: ChampionOption; lane: string; tier: string; patch?: string; onBack: () => void; backLabel: string; children?: ReactNode }) {
  const splash = useChampionArt(champion.id, "splash");
  const [abilities, setAbilities] = useState<{ key: string; name: string; icon: string | null }[]>([]);
  useEffect(() => {
    let live = true;
    void invoke<typeof abilities>("full_app_abilities", { championId: champion.id }).then(value => { if (live) setAbilities(value.filter(ability => ability.key !== "P")); }).catch(() => {});
    return () => { live = false; };
  }, [champion.id]);
  return <header className="champion-hero">
    {splash && <img className="hero-art" src={splash} alt="" draggable={false} />}
    <button className="back-to-list" onClick={onBack}>← {backLabel}</button>
    <div className="champion-hero-title"><ChampionIcon id={champion.id} name={champion.name} mode="desktop" /><div>
      <p className="fa-eyebrow"><RoleIcon role={lane} size={14} mode="desktop" /> <span>{laneLabel(lane)}</span><span>{tierLabel(tier)}</span>{patch && <span>Patch {displayPatch(patch)}</span>}</p>
      <h2>{champion.name}</h2>
      <p className="fa-hero-sub">Build, runes, counters</p>
      {abilities.length > 0 && <div className="fa-hero-abilities">{abilities.map(ability => <AbilityHover key={ability.key} championId={champion.id} abilityKey={ability.key} icon={ability.icon}><span>{ability.icon && <img src={ability.icon} alt="" />}<kbd>{ability.key}</kbd></span></AbilityHover>)}</div>}
    </div></div>
    {children && <div className="fa-hero-filters">{children}</div>}
  </header>;
}
