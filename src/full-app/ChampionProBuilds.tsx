import { Fragment, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, ChevronDown } from "@/components/icons/lucide";
import { CachedBadge } from "../runes/CachedBadge";
import { TeamLogo } from "../runes/TeamLogo";
import type { ChampionOption, ProBuild, ProBuildsView } from "../runes/types";
import { displayPatch } from "../patchDisplay";
import { maxOrder, skillGrid } from "./champ-select-model";
import { mergeProPage } from "./champ-select-pro";
import { ChampionSkill, runeNames, SkillPriority, spellName, type ChampionRuneCatalog } from "./ChampionBuildParts";
import { ProAvatar } from "./ProAvatar";
import type { ChampionAbility } from "./types";
import { SearchField } from "@/components/ui/search-field";
import { Slot } from "./ui/Slot";
import { Notice, Skeleton } from "./ui/States";

type Kind = "All" | "Pro" | "OTP";
const kinds = ["Pro", "OTP"] as const;
const matchKey = (match: ProBuild) => `${match.region}-${match.matchId}`;

function useProFeed(championId: number, lane: string, isOtp: boolean) {
  const query = useInfiniteQuery({
    queryKey: ["get_pro_builds", championId, lane, isOtp],
    queryFn: async ({ pageParam }) => {
      const view = await invoke<ProBuildsView>("get_pro_builds", { championId, position: lane, page: pageParam, isOtp });
      if (view.unavailable) throw new Error(view.message || "Pro builds are unavailable. Try again shortly.");
      return view;
    },
    initialPageParam: 1,
    getNextPageParam: (last, pages) => last.hasMore ? pages.length + 1 : undefined,
  });
  const view = useMemo(() => query.data
    ? query.data.pages.reduce<ProBuildsView | null>((merged, page) => mergeProPage(merged, page), null)
    : null, [query.data]);
  return {
    page: view?.page ?? 1,
    view,
    pending: query.isFetching,
    error: query.isError || query.isFetchNextPageError,
    loadMore: () => {
      if (query.isFetching) return;
      if (query.isFetchNextPageError) void query.fetchNextPage();
      else if (query.isError) void query.refetch();
      else if (query.hasNextPage) void query.fetchNextPage();
    },
  };
}

export function ChampionProBuilds({ championId, lane, champions, abilities, catalog }: {
  championId: number; lane: string; champions: ChampionOption[]; abilities: ChampionAbility[]; catalog: ChampionRuneCatalog | null;
}) {
  const [kind, setKind] = useState<Kind>("All");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const pro = useProFeed(championId, lane, false);
  const otp = useProFeed(championId, lane, true);
  const championNames = useMemo(() => new Map(champions.map(champion => [champion.id, champion.name])), [champions]);
  const names = useMemo(() => runeNames(catalog), [catalog]);

  const feeds = (kind === "All" ? kinds : [kind]).map(source => [source, source === "Pro" ? pro : otp] as const);
  const matches = new Map(feeds.flatMap(([, feed]) => feed.view?.matches.map(match => [matchKey(match), match] as const) ?? []));
  const search = query.trim().toLowerCase();
  const visible = [...matches.values()]
    .filter(match => [match.proName, championNames.get(match.opponentChampionId ?? 0)].some(name => name?.toLowerCase().includes(search)))
    .sort((a, b) => (b.matchTimestamp ?? 0) - (a.matchTimestamp ?? 0));
  const loading = feeds.some(([, feed]) => feed.pending);
  const stale = feeds.find(([, feed]) => feed.view?.stale)?.[1].view;

  return <section className="cv-pro-view" aria-label="Pro and OTP builds">
    <header className="cv-section-head">
      <div className="cv-segment" role="group" aria-label="Player type">{(["All", ...kinds] as const).map(value =>
        <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{value}</button>)}</div>
      <SearchField wrapperClassName="cv-search" aria-label="Search player or matchup" placeholder="Search player or matchup…" value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} clearOnEscape />
    </header>
    {stale && <CachedBadge stale updatedAt={stale.updatedAt} />}
    <div className="cv-pro-list">{visible.map(match => <ProRow key={matchKey(match)} match={match} open={expanded === matchKey(match)}
      onToggle={() => setExpanded(expanded === matchKey(match) ? null : matchKey(match))}
      name={championNames.get(match.opponentChampionId ?? 0)} {...{ names, abilities, championId, catalog }} />)}</div>
    {loading && !visible.length && <Skeleton label="Loading pro builds" rows={5} height={52} />}
    {!loading && !visible.length && !feeds.every(([, feed]) => feed.error) && <Notice>{query.trim() ? "No loaded matches for this search." : "No recent builds for this role."}</Notice>}
    <div className="cv-pro-actions">{feeds.map(([source, feed]) => feed.error || feed.view?.hasMore ? <button type="button" key={source}
      disabled={feed.pending} onClick={feed.loadMore}>
      {feed.pending ? "Loading…" : feed.error ? `Retry ${source} builds` : `More ${source} builds`}
    </button> : null)}</div>
  </section>;
}

function ProRow({ match, open, onToggle, name, names, abilities, championId, catalog }: {
  match: ProBuild; open: boolean; onToggle: () => void; name?: string; names: Map<number, string>;
  abilities: ChampionAbility[]; championId: number; catalog: ChampionRuneCatalog | null;
}) {
  const { matchDuration: seconds, opponentChampionId: opponent } = match;
  const duration = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : null;
  const kda = `${match.kills} / ${match.deaths} / ${match.assists}`;
  const rune = (id: number, size = 27, key = id) => <Slot key={key} kind="rune" id={id} size={size} label={names.get(id)} />;
  const itemKey = `pro-build-${matchKey(match)}`;
  const skillProps = { championId, abilities };
  const affiliation = match.otp ? "" : match.team || match.league;
  return <article className="cv-pro-card" data-open={open} data-win={match.win}>
    <button className="cv-pro-row" type="button" onClick={onToggle} aria-expanded={open} aria-controls={open ? itemKey : undefined}>
      <ProAvatar match={match} />
      <span className="cv-pro-meta"><strong>{match.proName}<span className="sr-only">, {match.win ? "win" : "loss"}</span></strong>
        {affiliation && <small className="cv-pro-team">{match.team && <TeamLogo team={match.team} size={16} mode="desktop" />}{affiliation}</small>}</span>
      <span className="cv-pro-meta"><b>{match.playedAgo}</b><small>{displayPatch(match.patch)}</small></span>
      <span className="cv-pro-spells">
        {match.keystone > 0 && rune(match.keystone, 32)}
        {match.secondaryPageId > 0 && rune(match.secondaryPageId, 20)}
        {match.spells.map((id, index) => <Slot key={index} kind="spell" id={id} label={spellName(id)} size={22} />)}
      </span>
      <span className="cv-pro-items">{match.finalItems.slice(0, 6).map((item, index) => <Slot key={index} kind="item" id={item.id} label={item.name} />)}</span>
      <span className="cv-pro-opponent">
        {!!opponent && <><small>vs</small><Slot kind="champion" id={opponent} label={name} size={32} /></>}
        <span className="cv-pro-meta"><b>{kda}</b>{name && <small>{name}</small>}</span>
      </span>
      <small className="cv-pro-duration">{duration}</small>
      <ChevronDown size={16} aria-hidden />
    </button>
    {open && <div className="cv-pro-drawer" id={itemKey}>
      <section className="cv-pro-order"><h3>Build order</h3>
        {match.itemPath.length ? <div className="cv-purchase-path">{match.itemPath.map((group, index) => <Fragment key={group.minute}>
          {index > 0 && <ArrowRight size={14} aria-hidden />}
          <div className="cv-purchase-group"><b>{group.minute}m</b><div>{group.items.map(item => <span className="cv-stack" key={item.id}>
            <Slot kind="item" id={item.id} size={28} label={item.name} />{item.count > 1 && <b>×{item.count}</b>}
          </span>)}</div></div>
        </Fragment>)}</div> : <small>Purchase times unavailable.</small>}
      </section>
      <section className="cv-pro-runes-col"><h3>Runes</h3>
        <ProRuneTree match={match} catalog={catalog} names={names} />
      </section>
      <section className="cv-pro-skills"><header><h3>Skill order</h3><SkillPriority {...skillProps} order={maxOrder(match.skillOrder)} /></header>
        {match.skillOrder.length ? <div className="cv-level-scroll"><table className="cv-levels" aria-label="Skill order by level">
          <tbody>{skillGrid(match.skillOrder, Math.max(15, match.skillOrder.length)).map(row => <tr key={row.skill} data-skill={row.skill}>
            <th scope="row"><ChampionSkill {...skillProps} skill={row.skill} /></th>
            {row.cells.map((level, index) => <td key={index} data-filled={level !== null}>{level}</td>)}
          </tr>)}</tbody>
        </table></div> : <small>Skill order unavailable.</small>}
      </section>
    </div>}
  </article>;
}

function ProRuneTree({ match, catalog, names }: { match: ProBuild; catalog: ChampionRuneCatalog | null; names: Map<number, string> }) {
  const primary = catalog?.trees.find(tree => tree.id === match.primaryPageId || tree.keystones.some(k => k.id === match.keystone));
  const secondary = catalog?.trees.find(tree => tree.id === match.secondaryPageId);
  if (!primary) {
    const rune = (id: number, size = 30, key = id) => <Slot key={key} kind="rune" id={id} size={size} label={names.get(id)} />;
    return <div className="cv-pro-runes" aria-label="Runes">
      {[match.keystone, ...match.primaryRunes].map(id => rune(id))}
      {match.secondaryRunes.length > 0 && <span>{match.secondaryRunes.map(id => rune(id))}</span>}
      {match.shards.length > 0 && <span>{match.shards.map((id, index) => rune(id, 26, index))}</span>}
    </div>;
  }
  const primaryPicked = new Set([match.keystone, ...match.primaryRunes]);
  const secondaryPicked = new Set(match.secondaryRunes);
  return <div className="cv-pro-rune-tree" aria-label="Runes">
    <div className="cv-tree-col">
      <div className="cv-tree-head"><Slot kind="rune" id={primary.id} size={20} label={primary.name} /><strong>{primary.name}</strong></div>
      <div className="cv-tree-row is-keystone">{primary.keystones.map(r => (
        <span key={r.id} className="cv-tree-node" data-picked={primaryPicked.has(r.id)}><Slot kind="rune" id={r.id} size={34} label={r.name} /></span>
      ))}</div>
      {primary.rows.map((row, idx) => <div key={idx} className="cv-tree-row">{row.runes.map(r => (
        <span key={r.id} className="cv-tree-node" data-picked={primaryPicked.has(r.id)}><Slot kind="rune" id={r.id} size={26} label={r.name} /></span>
      ))}</div>)}
    </div>
    <div className="cv-tree-col">
      {secondary && <>
        <div className="cv-tree-head"><Slot kind="rune" id={secondary.id} size={20} label={secondary.name} /><strong>{secondary.name}</strong></div>
        {secondary.rows.map((row, idx) => <div key={idx} className="cv-tree-row">{row.runes.map(r => (
          <span key={r.id} className="cv-tree-node" data-picked={secondaryPicked.has(r.id)}><Slot kind="rune" id={r.id} size={24} label={r.name} /></span>
        ))}</div>)}
      </>}
      {catalog && catalog.shards.length > 0 && <div className="cv-tree-shards">{catalog.shards.map((row, rowIdx) => (
        <div key={rowIdx} className="cv-tree-row is-shard">{row.runes.map(r => (
          <span key={r.id} className="cv-tree-node" data-picked={match.shards[rowIdx] === r.id}><Slot kind="rune" id={r.id} size={20} label={r.name} /></span>
        ))}</div>
      ))}</div>}
    </div>
  </div>;
}
