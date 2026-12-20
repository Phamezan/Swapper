import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "@/components/icons/lucide";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { CachedBadge } from "../runes/CachedBadge";
import { fmtPct, fmtDelta, type ChampionCountersView, type ChampionOption, type TierListView, type TierRow } from "../runes/types";
import { displayPatch } from "../patchDisplay";
import { stripRows } from "./buildLogic";
import type { AutoRow } from "./championsModel";
import { ChampionArt } from "./MatchupStrip";
import { NearEnd, NearViewport } from "./NearViewport";
import { fmtCount } from "./ui/format";
import { Notice, Skeleton } from "./ui/States";
import { PageHeader } from "./ui/PageHeader";
import { Tooltip } from "./ui/Tooltip";
import { SearchField } from "@/components/ui/search-field";
import { DATA_STALE_MS, isDegradedQuery } from "../lib/queryClient";

export type TierSort = "rank" | "winPct" | "pickPct" | "banPct" | "games";
const columns: [TierSort | null, string, string][] = [
  ["rank", "Rank", "rank"], [null, "Champion", "champ"], [null, "Tier", "tier"], ["winPct", "Win rate", "wr"],
  ["pickPct", "Pick", "pick"], ["banPct", "Ban", "ban"], [null, "Counters", "counters"], ["games", "Games", "games"],
];
type Enqueue = (job: () => Promise<unknown>) => () => void;
// Row counters are background work: a few at a time, so they never crowd out the tier list or a champion's build.
const COUNTER_LOADS = 2;

/** A FIFO of jobs run `COUNTER_LOADS` at a time. Enqueuing returns a cancel that drops the job if it has not started. */
export function counterQueue(limit = COUNTER_LOADS): Enqueue {
  let active = 0;
  const waiting: (() => void)[] = [];
  const pump = () => { while (active < limit && waiting.length) waiting.shift()!(); };
  return job => {
    const start = () => { active++; void job().finally(() => { active--; pump(); }); };
    waiting.push(start);
    pump();
    return () => { const index = waiting.indexOf(start); if (index >= 0) waiting.splice(index, 1); };
  };
}

const spotlightLabels: Record<string, string> = { auto: "Top champions", top: "Top laners", jungle: "Top junglers", mid: "Top mid laners", adc: "Top bot laners", support: "Top supports" };

export function ChampionTierList({ list, rows, lane, tier, filters, duos, patch, query, sort, peak, error, onQuery, onSort, onOpen, onIntent, loadCounters, onMore }: {
  list: TierListView | null; rows: { row: TierRow; rank: number }[]; lane: string; tier: string; filters: ReactNode; patch?: string | null;
  duos?: ReactNode;
  query: string; sort: TierSort; peak: { pick: number; ban: number }; error: string;
  onQuery: (query: string) => void; onSort: (key: TierSort) => void;
  onOpen: (champion: ChampionOption, role: string) => void; onIntent: (id: number, role: string) => void;
  loadCounters: (id: number, role: string, tier: string) => Promise<ChampionCountersView>;
  onMore?: () => void;
}) {
  const roleOf = (row: TierRow) => (row as Partial<AutoRow>).role ?? lane;
  const enqueue = useMemo(() => counterQueue(), []);
  const open = (row: TierRow) => onOpen({ id: row.championId, name: row.name }, roleOf(row));
  return <div className="cv-page cv-tier-page" data-ui>
    <div className="cv-tier-head">
      <PageHeader title="Tier list" actions={<>
        {filters}
        {patch && <span className="cv-patch"><span className="sr-only">Patch </span>{displayPatch(patch)}</span>}
        <SearchField wrapperClassName="cv-search" aria-label={duos ? "Search duo" : "Search champions"} placeholder={duos ? "Search duos…" : "Search champions…"} value={query} onChange={event => onQuery(event.target.value)} onClear={() => onQuery("")} clearOnEscape />
      </>} />
    </div>
    {duos || <>
    {error && <Notice tone="error">{error}</Notice>}
    {!!list?.rows.length && !query.trim() && <section className="cv-spotlight"><h2>{spotlightLabels[lane]}</h2><div>
      {list.rows.slice(0, 3).map((row, index) => <button key={row.championId} type="button" className="cv-spotlight-card" onClick={() => open(row)}>
        <div className="cv-spotlight-art"><ChampionArt id={row.championId} name={row.name} kind="splash" /></div>
        <span className="cv-spotlight-name">{row.name}</span>
        <span className="cv-spotlight-tier"><strong data-tier={row.tier}>{row.tier}</strong><small>#{index + 1}</small></span>
        <dl>{([["Win rate", row.winPct], ["Pick", row.pickPct], ["Ban", row.banPct]] as const).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{fmtPct(value)}</dd></div>)}</dl>
      </button>)}
    </div></section>}
    {list?.stale && <CachedBadge stale updatedAt={list.updatedAt} />}
    {list?.unavailable ? <Notice tone="warn">Tier list unavailable for this role and rank.</Notice> : !list
      ? !error && <Skeleton label="Loading tier list" rows={8} height={48} /> : <div className="cv-tier-table-frame">
        <div className="cv-table-scroll"><table className="cv-tier-table">
          <thead><tr>{columns.map(([key, label, name]) => <th className={`cv-col-${name}`} key={label} scope="col"
            aria-sort={key === sort ? key === "rank" ? "ascending" : "descending" : undefined}>
            {key ? <button type="button" onClick={() => onSort(key)}>{label}</button> : label}
          </th>)}</tr></thead>
          <tbody>{rows.map(({ row, rank }) => <TierLine key={row.championId} {...{ row, rank, tier, peak, loadCounters, enqueue }}
            role={roleOf(row)} showRole={lane === "auto"} onOpen={() => open(row)} onIntent={() => onIntent(row.championId, roleOf(row))} />)}</tbody>
        </table></div>
        {!rows.length && <p className="cv-muted">No champion matches “{query}”.</p>}
        {onMore && <NearEnd onNear={onMore} />}
      </div>}
    </>}
  </div>;
}

function TierLine({ row, rank, role, tier, showRole, peak, onOpen, onIntent, loadCounters, enqueue }: {
  row: TierRow; rank: number; role: string; tier: string; showRole: boolean; peak: { pick: number; ban: number }; enqueue: Enqueue;
  onOpen: () => void; onIntent: () => void; loadCounters: (id: number, role: string, tier: string) => Promise<ChampionCountersView>;
}) {
  const dwell = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(dwell.current), []);
  return <tr onClick={onOpen} onPointerEnter={() => { dwell.current = window.setTimeout(onIntent, 120); }} onPointerLeave={() => window.clearTimeout(dwell.current)} onFocus={onIntent}>
    <td className="cv-col-rank">#{rank}</td>
    <td><button className="cv-tier-champ" type="button" onClick={event => { event.stopPropagation(); onOpen(); }}>
      <NearViewport className="cv-tier-portrait"><ChampionIcon id={row.championId} name={row.name} mode="desktop" /></NearViewport>
      <strong>{row.name}</strong>{showRole && <Tooltip label={role === "adc" ? "Bot" : role === "support" ? "Support" : role[0].toUpperCase() + role.slice(1)}>
        <span className="cv-tier-role"><RoleIcon role={role} size={14} mode="desktop" /></span>
      </Tooltip>}<ArrowRight className="cv-tier-arrow" size={15} aria-hidden />
    </button></td>
    <td><strong className="cv-tier-letter" data-tier={row.tier}>{row.tier}</strong></td>
    <td className="cv-col-wr"><b data-leading={rank <= 3}>{fmtPct(row.winPct)}</b></td>
    <td className="cv-col-pick"><Rate value={row.pickPct} peak={peak.pick} /></td>
    <td className="cv-col-ban"><Rate value={row.banPct} peak={peak.ban} /></td>
    <td><NearViewport className="cv-counter-cell"><TierCounters {...{ id: row.championId, role, tier, loadCounters, enqueue }} /></NearViewport></td>
    <td className="cv-col-games">{fmtCount(row.games)}</td>
  </tr>;
}

function Rate({ value, peak }: { value: number; peak: number }) {
  return <>{fmtPct(value)}<span className="cv-rate-bar" style={{ "--cv-rate": `${Math.min(100, value / peak * 100)}%` } as CSSProperties} aria-hidden /></>;
}

const toughest = (view: ChampionCountersView) => stripRows(view, true).filter(row => row.delta < 0).slice(0, 3);

export function TierCounters({ id, role, tier, loadCounters, enqueue }: {
  id: number; role: string; tier: string; enqueue: Enqueue;
  loadCounters: (id: number, role: string, tier: string) => Promise<ChampionCountersView>;
}) {
  const query = useQuery({
    queryKey: ["full_app_matchups", id, role, tier],
    queryFn: (context?: { signal?: AbortSignal }) => new Promise<ChampionCountersView>((resolve, reject) => {
      const signal = context?.signal;
      let settled = false;
      const finish = (done: (value: any) => void) => (value: any) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", abort);
        done(value);
      };
      const cancel = enqueue(() => {
        if (signal?.aborted) return Promise.resolve();
        return loadCounters(id, role, tier).then(finish(resolve), finish(reject));
      });
      const abort = () => { cancel(); finish(reject)(new Error("Counters query cancelled")); };
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    }),
    staleTime: query => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS,
  });
  const rows = query.data ? toughest(query.data) : query.isError ? [] : null;
  return rows?.length ? rows.map(row => <Tooltip key={row.championId} label={`${row.name}: ${fmtDelta(row.delta)}% against this matchup`}>
    <span><ChampionIcon id={row.championId} name={row.name} mode="desktop" /></span>
  </Tooltip>) : <span className="cv-muted" aria-label={rows ? "No reliable counters" : "Loading counters"}>–</span>;
}
