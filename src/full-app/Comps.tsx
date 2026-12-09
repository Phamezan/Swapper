import { useEffect, useMemo, useRef, useState } from "react";
import type { CompsReturnState, VodRequest } from "./MatchupVodEntry";
import type { ChampionOption } from "../runes/types";
import { ChampionArt } from "./MatchupStrip";
import { CURRENT_PATCH, PRO_META, VARIATIONS, championId } from "./compsData";
import {
  coverageFor,
  type TeamPlayer,
  type Variation,
} from "./compsModel";
import { CompDetail } from "./CompDetail";
import { CompsList } from "./CompsList";
import type { Snapshot } from "./types";
import "./comps.css";

const EMPTY_TEAM: TeamPlayer[] = [];
const EMPTY_HINTS = new Map<string, { out: TeamPlayer; inn: TeamPlayer } | null>();
const EMPTY_COVER = new Map(VARIATIONS.map(v => [v.id, coverageFor(v, EMPTY_TEAM)]));
const NOOP = () => {};
const NEVER_PLAYABLE = () => false;

export function Comps({
  snapshot,
  champions,
  onOpenVods,
  homeSignal,
  returnState,
  onConsumeReturn,
}: {
  snapshot: Snapshot | null;
  champions: ChampionOption[];
  signedIn?: boolean;
  onOpenVods?: (request: VodRequest) => void;
  homeSignal?: number;
  returnState?: CompsReturnState | null;
  onConsumeReturn?: () => void;
}) {
  const [tab, setTab] = useState<"comps" | "meta">(() => returnState?.tab ?? "comps");
  const [compsFilter, setCompsFilter] = useState(() => returnState?.compsFilter ?? "All");
  const [selected, setSelected] = useState<Variation | null>(() =>
    returnState?.compId ? (VARIATIONS.find(v => v.id === returnState.compId) ?? null) : null,
  );
  const [detailScrollRestore, setDetailScrollRestore] = useState<number | undefined>(() =>
    returnState?.compId ? returnState.scrollTop : undefined,
  );
  const savedScrollRef = useRef(0);
  const scroller = () => document.querySelector<HTMLElement>(".dashboard-main") ?? document.querySelector<HTMLElement>(".full-app-embed .main-panel");

  useEffect(() => {
    if (!returnState) return;
    setTab(returnState.tab);
    if (returnState.compsFilter) setCompsFilter(returnState.compsFilter);
    if (returnState.compId) {
      setSelected(VARIATIONS.find(v => v.id === returnState.compId) ?? null);
      setDetailScrollRestore(returnState.scrollTop);
    } else {
      setSelected(null);
      if (returnState.scrollTop != null) {
        const y = returnState.scrollTop;
        requestAnimationFrame(() => requestAnimationFrame(() => scroller()?.scrollTo({ top: y })));
      }
    }
    onConsumeReturn?.();
  }, [returnState, onConsumeReturn]);

  const champName = useMemo(() => {
    const m = new Map(champions.map(c => [c.id, c.name]));
    if (snapshot) for (const [id, n] of Object.entries(snapshot.championNames)) m.set(Number(id), n);
    return m;
  }, [champions, snapshot]);

  const homeSignalInit = useRef(homeSignal);
  useEffect(() => {
    if (homeSignal === homeSignalInit.current) return;
    homeSignalInit.current = homeSignal;
    setSelected(null);
    setDetailScrollRestore(undefined);
  }, [homeSignal]);

  if (selected) {
    return (
      <CompDetail
        variation={selected}
        cov={EMPTY_COVER.get(selected.id)!}
        team={EMPTY_TEAM}
        poolsLoaded={false}
        names={champName}
        initialScrollTop={detailScrollRestore}
        onBack={() => {
          setSelected(null);
          setDetailScrollRestore(undefined);
          const y = savedScrollRef.current;
          requestAnimationFrame(() => requestAnimationFrame(() => scroller()?.scrollTo({ top: y })));
        }}
        onOpenVods={onOpenVods}
      />
    );
  }

  return <div className="cp-page">
    <header className="cp-page-head">
      <div className="cp-page-title">
        <h1>Comps</h1>
        <p className="cp-page-sub">{VARIATIONS.length} pro-proven team comps with drafts, combos, counters, and VODs.</p>
      </div>
      <nav className="cp-tabs-main" role="tablist" aria-label="Comps sections">
        {([["comps", "Comps"], ["meta", "Pro meta"]] as const).map(([id, label]) =>
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>)}
      </nav>
    </header>
    {tab === "meta" ? <ProMeta /> : (
      <CompsList
        cover={EMPTY_COVER}
        hints={EMPTY_HINTS}
        includedTeam={EMPTY_TEAM}
        tailored={false}
        canJudgeComps={false}
        poolsLoadedCount={0}
        loadingPools={false}
        hasTeam={false}
        hideRest={false}
        onToggleHideRest={NOOP}
        peekLanes={new Set<string>()}
        onPeekLane={NOOP}
        isPlayableComp={NEVER_PLAYABLE}
        playableCount={0}
        names={champName}
        onSelect={v => { savedScrollRef.current = scroller()?.scrollTop ?? 0; setDetailScrollRestore(undefined); setSelected(v); }}
        onApplySwap={NOOP}
        filter={compsFilter}
        onFilterChange={setCompsFilter}
      />
    )}
  </div>;
}

/** Pro meta: the most present champions on the latest pro patch, as ranked cards with pick/ban split. */
function ProMeta() {
  return <section className="cp-meta" aria-label="Pro meta">
    <header className="cp-meta-head"><div><h2>Pro meta</h2><p>Most picked and banned champions across 94 Worlds 2026 games (patch {CURRENT_PATCH}).</p></div>
      <span className="cp-meta-key"><i className="pick" />Pick<i className="ban" />Ban</span></header>
    <div className="cp-meta-grid">{PRO_META.map((e, i) => <article key={e.champion} className="cp-meta-card ui-card">
      <div className="cp-meta-art"><ChampionArt id={championId(e.champion)} name={e.champion} kind="splash" /><span className="cp-meta-rank">{i + 1}</span><strong>{e.champion}</strong></div>
      <div className="cp-meta-body">
        <div className="cp-meta-title"><b>{e.presence}%</b><small>presence</small></div>
        <span className="cp-meta-split" role="img" aria-label={`${e.pickPct}% picked, ${e.banPct}% banned`}><i className="pick" style={{ width: `${e.pickPct}%` }} /><i className="ban" style={{ width: `${e.banPct}%` }} /></span>
        <span className="cp-meta-nums"><span>{e.pickPct}% pick</span><span>{e.banPct}% ban</span></span>
      </div></article>)}</div>
    <p className="cp-muted">Source: Leaguepedia, researched 2026-11-14.</p>
  </section>;
}
