import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowDownRight, ArrowUpRight, Minus } from '@/components/icons/lucide';
import { SearchField } from '@/components/ui/search-field';
import { BackIcon } from './ui/icons';
import { ProfileIcon } from './ProfileIcon';
import { queueLabels, splitRiotId, titleCase } from './Dashboard';
import { EmptyState, Notice, Skeleton } from './ui/States';
import { MisoSprite } from './ui/DashboardEmpty';
import { MISO_SIT_CYCLE } from './ui/dashboardEmptyModel';
import { Tooltip } from './ui/Tooltip';
import { Slot } from './ui/Slot';
import { RankCrest } from '../runes/RankCrest';
import { ChampionIcon } from '../runes/ChampionIcon';
import { RoleIcon } from '../runes/RoleIcon';
import { crestForTier } from './buildLogic';
import { MmrLine } from './MmrLine';
import { fmtAgo } from '../runes/types';
import type { Game, Mmr, Snapshot } from './types';
import { championFilterOptions, filterPlayerGames, gamesInQueue, profileGame, profileStats, queueFilters, type PlayerProfile, type PlayerLive, type ProfileChampionOption, type SeasonSummary } from './playerModel';
import { LiveGameContent } from './LiveGame';
import './PlayerPage.css';

const roleNames: Record<string, string> = { top: 'Top', jungle: 'Jungle', mid: 'Mid', adc: 'Bot', support: 'Support' };
const metrics = [['KDA', 2, '', '--ui-champ'], ['Kill participation', 0, '%', '--ui-win'], ['CS / min', 1, '', '--ui-gold'], ['Damage / min', 0, '', '--ui-loss'], ['Vision / min', 2, '', '--ui-tier-s']] as const;
const metricIndexes = [0, 1, 2, 3, 5];
const rate = (wins: number, games: number) => games ? `${Math.round(100 * wins / games)}%` : '–';
/** Sparklines show the latest games only; a season of points is unreadable. */
const TREND_POINTS = 20;

function Trend({ points, average }: { points: number[]; average: number | null }) {
  const fill = useId();
  points = points.slice(-TREND_POINTS);
  if (average == null || points.length < 2) return <span className="player-trend-empty">{points.length ? 'One observed game' : 'No observed data'}</span>;
  const min = Math.min(...points), max = Math.max(...points);
  const y = (v: number) => 30 - (max === min ? 12 : (v - min) / (max - min) * 24);
  const line = points.map((v, i) => `${4 + i * 152 / (points.length - 1)},${y(v)}`).join(' ');
  return <svg className="player-trend" viewBox="0 0 160 36" preserveAspectRatio="none" role="img" aria-label={`${points.length} games, oldest to newest; dashed line is their average`}>
    <defs><linearGradient id={fill} x1="0" y1="0" x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".24" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
    <polygon points={`4,36 ${line} 156,36`} fill={`url(#${fill})`} />
    <line x1="4" y1={y(average)} x2="156" y2={y(average)} className="player-trend-average" />
    <polyline points={line} />
    <circle cx="156" cy={y(points[points.length - 1])} r="2.8" fill="currentColor" />
  </svg>;
}

function RecordBar({ wins, games }: { wins: number; games: number }) {
  return <div className="player-record-bar" aria-hidden="true"><i style={{ width: `${games ? 100 * wins / games : 0}%` }} /></div>;
}

function Ranks({ profile, loading, mmr }: { profile: PlayerProfile | null; loading: boolean; mmr: Mmr | null }) {
  const rank = profile?.solo;
  const record = rank?.recordAvailable === true;
  return <section className="player-standing player-dossier-section" aria-labelledby="player-ranks-title">
    <h2 id="player-ranks-title">Ranked standing</h2>
    <div className="player-rank">
      <RankCrest tier={rank ? crestForTier(rank.tier) : 'unranked'} size={64} mode="desktop" />
      <div><small>Solo/Duo</small>
        <strong>{rank ? `${titleCase(rank.tier)} ${rank.division}`.trim() : loading ? 'Loading…' : profile?.live && !profile.message ? 'Unranked' : 'Unavailable'}</strong>
        {rank && <b className="player-rank-lp">{rank.lp} LP</b>}
      </div>
      {rank && record && <div className="player-rank-rate"><strong className={rank.wins >= rank.losses ? 'up' : 'down'}>{rate(rank.wins, rank.wins + rank.losses)}</strong><small><b className="up">{rank.wins}W</b> <b className="down">{rank.losses}L</b></small></div>}
    </div>
    {rank && <div className="player-rank-progress">
      {rank.division && <><div className="player-lp-caption"><span>Division progress</span><span>{rank.lp} / 100 LP</span></div><meter min={0} max={100} value={Math.min(100, rank.lp)} aria-label="LP toward next division" /></>}
      {record ? rank.recordSource === 'ugg' && <Tooltip label={profile?.source === 'ugg' ? 'League Client is closed, so this rank comes from u.gg.' : "Your League Client didn't return this player's season record."}><small className="player-record-source" tabIndex={0}>Season record from u.gg</small></Tooltip>
        : <p className="player-record-unavailable">Season record unavailable</p>}
    </div>}
    {mmr && <div className="player-rank-mmr"><MmrLine mmr={mmr} explain={`Swapper's estimate, not Riot's: the average current Solo/Duo rank of the other players in this player's last ${mmr.games} ranked ${mmr.games === 1 ? "game" : "games"}.`} /></div>}
  </section>;
}

function Performance({ stats }: { stats: ReturnType<typeof profileStats> }) {
  return <section className="player-perf" aria-labelledby="player-performance-title">
    <div className="player-section-head"><h2 id="player-performance-title">Performance</h2><small>Per-game averages, last {stats.recentGames} games{stats.season ? ', KDA from the season' : ''}</small></div>
    <div className="player-metrics">{metrics.map(([label, digits, unit, accent], i) => {
      const metric = stats.metrics[metricIndexes[i]];
      const delta = metric.delta == null ? null : Number(metric.delta.toFixed(digits));
      const trend = delta == null || delta === 0 ? 'flat' : delta > 0 ? 'up' : 'down';
      const Arrow = trend === 'up' ? ArrowUpRight : trend === 'down' ? ArrowDownRight : Minus;
      const base = i === 0 && stats.season ? `season (${stats.games}-game)` : `${metric.samples}-game observed`;
      return <div className={`player-metric trend-${trend}`} key={label} style={{ '--metric-accent': `var(${accent})` } as CSSProperties}>
        <span className="player-metric-label">{label}</span>
        <strong>{metric.average == null ? '–' : metric.average.toFixed(digits)}<small>{metric.average == null ? '' : unit}</small></strong>
        <Trend points={metric.points} average={metric.average} />
        <Tooltip label={`Recent five games versus the ${base} average. ${metric.samples} of ${stats.recentGames} recent games observed.`}><span className="player-metric-delta" tabIndex={0}>
          {delta != null ? <><Arrow size={14} aria-hidden="true" />{delta > 0 ? '+' : ''}{delta.toFixed(digits)}{unit} <small>vs avg</small></> : 'Unavailable'}
        </span></Tooltip>
      </div>;
    })}</div>
  </section>;
}

export default function PlayerPage({ riotId, snapshot, names, onBack, onOpenMatch, onOpenPlayer }: {
  riotId: string; snapshot: Snapshot | null | undefined; names: Record<string, string>; onBack: () => void;
  onOpenMatch: (game: Game, region?: string | null) => void; onOpenPlayer: (riotId: string) => void;
}) {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [visible, setVisible] = useState(10);
  const [queue, setQueue] = useState('all');
  const [championQuery, setChampionQuery] = useState('');
  const [selectedChampion, setSelectedChampion] = useState<number | null>(null);
  const [championOpen, setChampionOpen] = useState(false);
  const [championActive, setChampionActive] = useState(0);
  const champFilterRef = useRef<HTMLDivElement>(null);
  const champInputRef = useRef<HTMLInputElement>(null);
  const champListId = 'player-champ-list';
  const [mmr, setMmr] = useState<Mmr | null>(null);
  const [live, setLive] = useState<PlayerLive | null>(null);
  const [showLive, setShowLive] = useState(false);
  const [liveLoading, setLiveLoading] = useState(false);
  const [summary, setSummary] = useState<SeasonSummary | null>(null);
  const [summaryStatus, setSummaryStatus] = useState<'loading' | 'done' | 'error' | null>(null);
  const [fallback, setFallback] = useState<Game[]>([]);
  const [fallbackLoading, setFallbackLoading] = useState(false);
  const [fallbackError, setFallbackError] = useState('');
  useEffect(() => {
    setQueue('all'); setSelectedChampion(null); setChampionQuery(''); setChampionOpen(false); setChampionActive(0); setVisible(10);
  }, [riotId]);
  useEffect(() => {
    if (!championOpen) return;
    const onOutside = (event: PointerEvent) => {
      if (!champFilterRef.current?.contains(event.target as Node)) setChampionOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [championOpen]);
  useEffect(() => {
    let active = true;
    setLive(null); setShowLive(false); setLiveLoading(false);
    const check = () => {
      if (document.hidden) return;
      void invoke<PlayerLive>('full_app_player_live', { riotId, details: false })
        .then(next => { if (active) setLive(previous => ({ ...next, view: next.live ? previous?.view ?? null : null })); }).catch(() => {});
    };
    check();
    const timer = setInterval(check, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [riotId, attempt]);
  useEffect(() => {
    if (!showLive) return;
    let active = true;
    setLiveLoading(true);
    invoke<PlayerLive>('full_app_player_live', { riotId, details: true }).then(next => { if (active) setLive(next); })
      .catch(() => { if (active) setLive(previous => ({ live: previous?.live ?? false, view: null, message: 'Live players are unavailable. Try again shortly.' })); })
      .finally(() => { if (active) setLiveLoading(false); });
    return () => { active = false; };
  }, [showLive, riotId]);
  useEffect(() => {
    let active = true;
    setLoading(true); setProfile(null); setError(''); setMmr(null);
    invoke<PlayerProfile>('full_app_player_profile', { riotId }).then(next => {
      if (!active) return;
      setProfile(next);
      // Its rank lookups take a few seconds, so it follows the profile instead of delaying it.
      if (next.live) invoke<Mmr | null>('full_app_player_mmr', { riotId }).then(found => { if (active) setMmr(found); }).catch(() => {});
    })
      .catch(() => { if (active) setError("Couldn't load this profile. Open League Client and retry."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [riotId, attempt]);
  // Season totals from u.gg in one request; the games below stay the client's last 20.
  const region = profile?.region;
  useEffect(() => {
    setSummary(null); setSummaryStatus(null);
    if (!region) return;
    let active = true;
    setSummaryStatus('loading');
    invoke<SeasonSummary>('full_app_player_summary', { riotId, region })
      .then(next => { if (active) { setSummary(next); setSummaryStatus('done'); } })
      .catch(() => { if (active) setSummaryStatus('error'); });
    return () => { active = false; };
  }, [riotId, region]);
  // League Client has no games for this player (closed, another region, an error): u.gg's latest 20.
  const needsFallback = Boolean(region && profile && (!profile.live || !profile.games.length));
  useEffect(() => {
    setFallback([]); setFallbackError('');
    if (!needsFallback || !region) { setFallbackLoading(false); return; }
    let active = true;
    setFallbackLoading(true);
    invoke<Game[]>('full_app_player_season', { riotId, region })
      .then(next => { if (active) setFallback(next); })
      .catch(() => { if (active) setFallbackError("Couldn't load recent games from u.gg."); })
      .finally(() => { if (active) setFallbackLoading(false); });
    return () => { active = false; };
  }, [riotId, region, needsFallback, attempt]);
  const saved = useMemo(() => (snapshot?.games ?? []).map(game => profileGame(game, riotId)).filter((g): g is Game => g !== null), [snapshot, riotId]);
  const games = useMemo(() => [...(fallback.length ? fallback : profile?.games ?? saved)].sort((a, b) => b.createdAt - a.createdAt), [profile, saved, fallback]);
  const stats = useMemo(() => profileStats(games, profile?.profileIcons, summary), [games, profile?.profileIcons, summary]);
  const scope = stats.season ? 'This season' : `Last ${stats.recentGames} games`;
  const filters = useMemo(() => queueFilters(games), [games]);
  const activeQueue = filters.includes(queue) ? queue : 'all';
  const queueGames = useMemo(() => gamesInQueue(games, activeQueue), [games, activeQueue]);
  const championOptions = useMemo(() => championFilterOptions(queueGames, names, selectedChampion != null ? '' : championQuery), [queueGames, names, selectedChampion, championQuery]);
  const listed = useMemo(() => filterPlayerGames(games, activeQueue, selectedChampion), [games, activeQueue, selectedChampion]);
  useEffect(() => { setChampionActive(0); }, [championQuery, activeQueue, championOptions.length]);
  useEffect(() => {
    const activeOption = championOpen ? championOptions[championActive] : undefined;
    if (activeOption && typeof document !== 'undefined') {
      document.getElementById?.(`${champListId}-opt-${activeOption.id}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [championOpen, championActive, championOptions, champListId]);
  const player = profile?.player ?? { riotId, icon: null, level: null };
  const [name, tag] = splitRiotId(player.riotId);
  const championName = (id: number) => names[id] ?? `Champion ${id}`;
  const queueName = (queue: string) => queue === 'all' ? 'All queues' : queueLabels[queue] ?? titleCase(queue);
  const knownRoles = stats.roles.reduce((total, role) => total + role.games, 0);
  const pickQueue = (next: string) => { setQueue(next); setVisible(10); };
  const selectChampion = (option: ProfileChampionOption) => {
    setSelectedChampion(option.id);
    setChampionQuery(option.name);
    setChampionOpen(false);
    setVisible(10);
  };
  const clearChampion = () => {
    setSelectedChampion(null);
    setChampionQuery('');
    setChampionOpen(false);
    setChampionActive(0);
    setVisible(10);
  };
  if (showLive) return <div className="player-live-game">
    <button className="player-back" onClick={() => setShowLive(false)}><BackIcon size={16} />Back to {name}</button>
    <h2>{name}{tag} <span>Live game</span></h2>
    {liveLoading ? <Skeleton label="Loading live players" rows={10} height={54} />
      : live?.view ? <LiveGameContent view={live.view} error="" loaded championNames={new Map(Object.entries(names).map(([id, name]) => [Number(id), name]))} readOnly />
        : <EmptyState artwork={<MisoSprite cycle={MISO_SIT_CYCLE} size="md" />} title={live?.message?.includes("aren't supported") ? 'Game mode not supported' : 'Live players unavailable'}>{live?.message ?? 'The game may have ended. Try again shortly.'}</EmptyState>}
  </div>;
  return <div className="player-page dash-v2">
    <header className="player-head" aria-label="Player profile">
      <button className="player-back" onClick={onBack}><BackIcon size={16} />Back</button>
      <div className="player-head-row">
        <div className="player-hero-identity"><LevelFrame player={player} loading={loading} />
          <div className="player-identity">
            <h2>{name}{tag && <span>{tag}</span>}{live?.live && <button className="nav-badge live player-live-badge" aria-label="Open live game" onClick={() => setShowLive(true)}><i aria-hidden />LIVE</button>}</h2>
            <p className="player-identity-meta">
              {!player.level && <span>Level unavailable</span>}
              {profile?.region && <span>{profile.region}</span>}
            </p>
            <small>{loading ? 'Loading profile…' : profile?.live ? 'From League Client just now' : profile?.source === 'ugg' ? 'From u.gg just now' : `Saved data${profile?.fetchedAt ? `, ${fmtAgo(profile.fetchedAt)}` : ''}`}</small>
          </div>
        </div>
        <dl className="player-head-record">
          <div><dt>Win rate</dt><dd className={stats.games ? stats.wins * 2 >= stats.games ? 'up' : 'down' : ''}>{rate(stats.wins, stats.games)}</dd></div>
          <div><dt>Games</dt><dd>{stats.games}</dd></div>
          <div><dt>{scope}</dt><dd><b className="up">{stats.wins}W</b> <b className="down">{stats.games - stats.wins}L</b></dd></div>
        </dl>
      </div>
    </header>
    <div className="player-notices">
      {!loading && !profile?.live && profile?.source !== 'ugg' && <Notice>Open League Client to load this profile. Saved games show what Swapper recorded.</Notice>}
      {profile?.message && <Notice action={<button disabled={loading} onClick={() => setAttempt(n => n + 1)}>Try again</button>}>{profile.message}</Notice>}
      {fallbackError && !games.length && <Notice action={<button disabled={loading || fallbackLoading} onClick={() => setAttempt(n => n + 1)}>Try again</button>}>{fallbackError}</Notice>}
      {error && <Notice action={<button disabled={loading} onClick={() => setAttempt(n => n + 1)}>Try again</button>}>{error}</Notice>}
    </div>
    <div className="player-body">
      <aside className="player-dossier" aria-label="Scouting dossier">
        <Ranks profile={profile} loading={loading} mmr={mmr} />
        <section className="player-dossier-section" aria-labelledby="player-champions-title">
          <div className="player-section-head"><h2 id="player-champions-title">Top champions</h2><small>{scope}</small></div>
          {stats.champions.length ? <ol className="player-top-champs">{stats.champions.map(c => <li key={c.id}>
            <ChampionIcon id={c.id} name={championName(c.id)} mode="desktop" />
            <span className="player-top-champ-name"><strong>{championName(c.id)}</strong><small><span>{c.games} {c.games === 1 ? 'game' : 'games'}</span><span>{c.kda.toFixed(2)} KDA</span></small></span>
            <span className="player-top-champ-rate"><b className={c.wins >= c.losses ? 'up' : 'down'}>{rate(c.wins, c.games)}</b><RecordBar wins={c.wins} games={c.games} /></span>
          </li>)}</ol> : <p className="player-empty-copy">Champion performance appears after games load.</p>}
        </section>
        <section className="player-dossier-section" aria-labelledby="player-roles-title">
          <div className="player-section-head"><h2 id="player-roles-title">Role split</h2><small>Estimated from {knownRoles} of {stats.recentGames} recent games</small></div>
          <RoleBars roles={stats.roles} known={knownRoles} />
        </section>
        <section className="player-dossier-section player-teammates" aria-labelledby="player-together-title">
          <div className="player-section-head"><h2 id="player-together-title">Played with</h2><small>2+ games together</small></div>
          {stats.playedWith.length ? <ul>{stats.playedWith.map(p => <li key={p.riotId.toLowerCase()}><button onClick={() => onOpenPlayer(p.riotId)}>
            <ProfileIcon player={p} size={32} />
            <span className="player-together-name"><strong>{splitRiotId(p.riotId)[0]}<span>{splitRiotId(p.riotId)[1]}</span></strong><small>{p.games} games together</small></span>
            <span className="player-together-record"><b className={p.wins * 2 >= p.games ? 'up' : 'down'}>{rate(p.wins, p.games)}</b><small>{p.wins}W {p.games - p.wins}L</small></span>
          </button></li>)}</ul> : <p className="player-empty-copy">No recurring teammates in these {stats.recentGames} games.</p>}
        </section>
      </aside>
      <div className="player-main">
        <Performance stats={stats} />
        {(loading || fallbackLoading) && !games.length ? <div className="player-history"><Skeleton label="Loading player games" rows={5} height={54} /></div> : <section className="player-history" aria-labelledby="player-games-title">
          <div className="player-history-head">
            <div className="player-section-head"><h2 id="player-games-title">Match history</h2>
              <small><span>{Math.min(visible, listed.length)} of {listed.length}</span>{fallback.length ? <span>From u.gg</span> : profile?.live || profile?.source === 'ugg' ? null : <span>Saved</span>}{summaryStatus === 'loading' ? <span>Loading season…</span> : summaryStatus === 'error' ? <span>Season stats unavailable</span> : null}</small>
            </div>
            <div className="player-history-controls">
              <div ref={champFilterRef} className={`player-champ-filter${championOpen ? ' is-open' : ''}${selectedChampion != null ? ' is-selected' : ''}`}
                onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setChampionOpen(false); }}>
                <SearchField
                  ref={champInputRef}
                  size="sm"
                  wrapperClassName="player-champ-input-wrap"
                  leading={selectedChampion != null
                    ? <ChampionIcon id={selectedChampion} name={championName(selectedChampion)} mode="desktop" />
                    : undefined}
                  value={championQuery}
                  maxLength={64}
                  placeholder="Filter champion…"
                  aria-label="Filter matches by champion"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={championOpen}
                  aria-controls={champListId}
                  aria-activedescendant={championOpen && championOptions[championActive] ? `${champListId}-opt-${championOptions[championActive].id}` : undefined}
                  onFocus={() => setChampionOpen(true)}
                  onClick={() => setChampionOpen(true)}
                  onChange={event => {
                    const next = event.target.value;
                    setChampionQuery(next);
                    if (selectedChampion != null) setSelectedChampion(null);
                    setChampionOpen(true);
                    setVisible(10);
                  }}
                  onKeyDown={event => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      if (!championOpen) { setChampionOpen(true); setChampionActive(0); }
                      else if (championOptions.length) setChampionActive(i => (i + 1) % championOptions.length);
                    } else if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      if (!championOpen) { setChampionOpen(true); setChampionActive(Math.max(0, championOptions.length - 1)); }
                      else if (championOptions.length) setChampionActive(i => (i - 1 + championOptions.length) % championOptions.length);
                    } else if (event.key === 'Enter') {
                      if (championOpen && championOptions[championActive]) {
                        event.preventDefault();
                        selectChampion(championOptions[championActive]);
                      }
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      if (championOpen) setChampionOpen(false);
                      else if (championQuery || selectedChampion != null) clearChampion();
                    }
                  }}
                  showClear={Boolean(championQuery || selectedChampion != null)}
                  clearLabel="Clear champion filter"
                  clearClassName="player-champ-clear"
                  onClear={() => { clearChampion(); champInputRef.current?.focus(); }}
                />
                {championOpen && <div id={champListId} className="player-champ-dropdown" role="listbox" aria-label="Champion filter suggestions">
                  {championOptions.length ? championOptions.map((option, index) => <div
                    key={option.id}
                    id={`${champListId}-opt-${option.id}`}
                    className="player-champ-option"
                    role="option"
                    aria-selected={index === championActive}
                    data-picked={selectedChampion === option.id ? 'true' : undefined}
                    onPointerDown={event => event.preventDefault()}
                    onPointerEnter={() => setChampionActive(index)}
                    onClick={() => selectChampion(option)}>
                    <ChampionIcon id={option.id} name={option.name} mode="desktop" />
                    <span className="player-champ-option-copy">
                      <strong>{option.name}</strong>
                      <small>{option.games} {option.games === 1 ? 'game' : 'games'}</small>
                    </span>
                    <b className={`player-champ-option-rate ${option.wins >= option.losses ? 'up' : 'down'}`}>{rate(option.wins, option.games)}</b>
                  </div>)
                    : <div className="player-champ-empty" role="status">{queueGames.length ? 'No matching champions in these games' : 'No played champions in this queue'}</div>}
                </div>}
              </div>
              <div className="player-queue-pills" role="group" aria-label="Filter by queue">{filters.map(q =>
                <button key={q} type="button" aria-pressed={q === activeQueue} onClick={() => pickQueue(q)}>{queueName(q)}</button>)}</div>
            </div>
          </div>
          {listed.length ? <>
            <div className="player-match-cols" aria-hidden><span>Result</span><span>Champion</span><span>KDA</span><span>CS</span><span className="player-match-items">Items</span><span>Lane opponent</span></div>
            <ol className="player-match-list">{listed.slice(0, visible).map(game => <MatchRow key={game.id} game={game} championName={championName} queueName={queueName} onOpen={() => onOpenMatch(game, profile?.region ?? null)} />)}</ol>
          </> : games.length && selectedChampion != null ? <EmptyState artwork={<MisoSprite cycle={MISO_SIT_CYCLE} size="md" />} title={activeQueue === 'all' ? `No games on ${championName(selectedChampion)}` : `No ${queueName(activeQueue)} games on ${championName(selectedChampion)}`} action={<button type="button" className="player-more" onClick={clearChampion}>Clear champion filter</button>}>Clear the champion filter or pick All queues to see every recent game.</EmptyState>
            : games.length ? <EmptyState artwork={<MisoSprite cycle={MISO_SIT_CYCLE} size="md" />} title={`No ${queueName(activeQueue)} games`}>Pick All queues to see every recent game.</EmptyState>
            : <EmptyState artwork={<MisoSprite cycle={MISO_SIT_CYCLE} size="md" />} title="No games available">{profile?.source === 'ugg' ? 'No recent ranked games were found on u.gg for this player.' : 'Recent Rift games appear here when League Client or u.gg can provide them.'}</EmptyState>}
          {visible < listed.length && <button className="player-more" onClick={() => setVisible(n => n + 10)}>Show more <span>{listed.length - visible} remaining</span></button>}
        </section>}
      </div>
    </div>
  </div>;
}

/** Role split as one horizontal bar per role: share of the recent games with a known role, then win rate. */
function RoleBars({ roles, known }: { roles: { role: string; games: number; wins: number }[]; known: number }) {
  const rows = Object.keys(roleNames).map(role => roles.find(r => r.role === role) ?? { role, games: 0, wins: 0 })
    .sort((a, b) => b.games - a.games);
  return <ul className="player-role-bars" aria-label="Role split, estimated from spells, items and lane">{rows.map(r => <li key={r.role} className={r.games ? '' : 'is-empty'}>
    <span className="player-role-name"><RoleIcon role={r.role} size={16} mode="desktop" />{roleNames[r.role]}</span>
    <i className="player-role-track" aria-hidden><i style={{ width: `${known ? 100 * r.games / known : 0}%` }} /></i>
    <b className={r.games ? r.wins * 2 >= r.games ? 'up' : 'down' : ''}>{r.games ? rate(r.wins, r.games) : '–'}</b>
    <small>{r.games} {r.games === 1 ? 'game' : 'games'}</small>
  </li>)}</ul>;
}

function MatchRow({ game, championName, queueName, onOpen }: { game: Game; championName: (id: number) => string; queueName: (queue: string) => string; onOpen: () => void }) {
  const opponent = game.opponent == null ? null : game.players[game.opponent];
  return <li className={`player-match ${game.win ? 'is-win' : 'is-loss'}`}>
    <button className="player-match-open" onClick={onOpen} aria-label={`Open ${championName(game.championId)} ${game.win ? 'victory' : 'defeat'} match`}>
      <span className="player-match-result"><strong><span>{game.win ? 'Win' : 'Loss'}</span><small>{Math.floor(game.duration / 60)}:{String(game.duration % 60).padStart(2, '0')}</small></strong>
        <small><span>{queueName(game.queue)}</span><span>{fmtAgo(game.createdAt)}</span></small></span>
      <span className="player-match-champ"><ChampionIcon id={game.championId} name={championName(game.championId)} mode="desktop" /><strong>{championName(game.championId)}</strong></span>
      <span className="player-match-kda"><strong>{game.kills} <i>/</i> <em>{game.deaths}</em> <i>/</i> {game.assists}</strong><small>{((game.kills + game.assists) / Math.max(1, game.deaths)).toFixed(2)} KDA</small></span>
      <span className="player-match-cs"><strong>{game.cs}</strong><small>{game.metrics[2]?.toFixed(1) ?? '–'} / min</small></span>
      <span className="player-match-items" aria-label="Items">{game.items.length > 0 ? Array.from({ length: 7 }, (_, i) => <Slot key={i} kind="item" id={game.items[i] ?? 0} />) : <small>Items not recorded</small>}</span>
      <span className="player-match-opponent">{opponent ? <><ChampionIcon id={opponent.championId} name={championName(opponent.championId)} mode="desktop" /><span><strong>{championName(opponent.championId)}</strong><small>{roleNames[game.role] ?? 'Role unknown'}</small></span></>
        : <span><strong className="is-muted">Unknown</strong><small>{roleNames[game.role] ?? 'Role unknown'}</small></span>}</span>
      <span className="player-match-chevron" aria-hidden>›</span>
    </button>
  </li>;
}

/** The profile icon inside League's level frame (it changes every 25 levels), with the level on the frame's plate. */
function LevelFrame({ player, loading }: { player: { riotId: string; icon: string | null; level: number | null }; loading: boolean }) {
  const [border, setBorder] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setBorder(null);
    if (player.level) void invoke<string>('level_border', { level: player.level }).then(url => { if (live) setBorder(url); }).catch(() => {});
    return () => { live = false; };
  }, [player.level]);
  // Reserve the border's margin while the profile and border load so the header and LIVE badge never jump mid-click.
  const framed = Boolean(border || loading || player.level);
  return <span className={`player-level-frame${border ? ' has-border' : ''}${framed ? ' is-framed' : ''}`}>
    {border && <img className="player-level-border" src={border} alt="" draggable={false} />}
    <ProfileIcon player={player} size={72} />
    {player.level ? <Tooltip label={`Level ${player.level}`}><b className="player-level-plate">{player.level}</b></Tooltip> : null}
  </span>;
}
