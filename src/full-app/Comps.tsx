import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { CompsReturnState, VodRequest } from "./MatchupVodEntry";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ChampionIcon } from "../runes/ChampionIcon";
import { ChampionPicker } from "./Picker";
import type { ChampionOption, TierListView } from "../runes/types";
import { mainRoles, ROLES as TIER_ROLES } from "./championsModel";
import { ChampionArt } from "./MatchupStrip";
import { EmptyState, Notice, Skeleton } from "./ui/States";
import { Tooltip } from "./ui/Tooltip";
import { CURRENT_PATCH, PRO_META, VARIATIONS, championId } from "./compsData";
import {
  addedChampionRole,
  applyOverrides,
  assignRoles,
  compPlayable,
  coverageFor,
  isTailored,
  lobbyActive,
  playerLabel,
  subHintFor,
  ROLES,
  ROLE_LABEL,
  type PoolEntry,
  type Role,
  type RosterMember,
  type TeamPlayer,
  type Variation,
} from "./compsModel";
import { CompDetail } from "./CompDetail";
import { CompsList } from "./CompsList";
import { CompsTeamBar } from "./CompsTeamBar";
import type { Snapshot } from "./types";
import "./comps.css";

type Member = { puuid: string; riotId: string; games?: number };
type Context = { me: Member | null; lobby: Member[]; roster: RosterMember[]; suggested: { puuid: string; riotId: string; games: number }[]; overrides: { added: { championId: number; role: string }[]; hidden: number[] } };
type PoolResp = { puuid: string; entries: PoolEntry[]; error: string | null; profileIconId?: number | null };
const CDRAGON = "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-shared-components/global/default";
/** Mastery crest art from CommunityDragon; levels above 10 reuse the level-10 crest. */
const masteryCrest = (level: number) => `${CDRAGON}/mastery-${Math.min(10, Math.max(1, level))}.png`;
const profileIcon = (id: number) => `https://cdn.communitydragon.org/latest/profile-icon/${id}`;

export function Comps({
  snapshot,
  champions,
  signedIn,
  onOpenVods,
  homeSignal,
  returnState,
  onConsumeReturn,
}: {
  snapshot: Snapshot | null;
  champions: ChampionOption[];
  signedIn: boolean;
  onOpenVods?: (request: VodRequest) => void;
  homeSignal?: number;
  returnState?: CompsReturnState | null;
  onConsumeReturn?: () => void;
}) {
  const [tab, setTab] = useState<"comps" | "meta">(() => returnState?.tab ?? "comps");
  const [hideRest, setHideRest] = useState(false);
  const [peekLanes, setPeekLanes] = useState<Set<string>>(new Set());
  const [compsFilter, setCompsFilter] = useState(() => returnState?.compsFilter ?? "All");
  const [selected, setSelected] = useState<Variation | null>(() =>
    returnState?.compId ? (VARIATIONS.find(v => v.id === returnState.compId) ?? null) : null,
  );
  const [detailScrollRestore, setDetailScrollRestore] = useState<number | undefined>(() =>
    returnState?.compId ? returnState.scrollTop : undefined,
  );
  const savedScrollRef = useRef(0);
  const scroller = () => document.querySelector<HTMLElement>(".dashboard-main") ?? document.querySelector<HTMLElement>(".full-app-embed .main-panel");
  const [poolsOpen, setPoolsOpen] = useState(false);
  const poolsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [rosterMembers, setRosterMembers] = useState<RosterMember[]>([]);
  const [activePuuids, setActivePuuids] = useState<string[]>([]);
  const [roleOverrides, setRoleOverrides] = useState<Record<string, Role>>({});
  const [pools, setPools] = useState<Map<string, PoolResp>>(new Map());
  const [loadingPools, setLoadingPools] = useState(false);
  const activeInit = useRef(false);
  const lastLobbyKey = useRef("");
  const [overrides, setOverrides] = useState<Context["overrides"]>({ added: [], hidden: [] });
  const [teamLoading, setTeamLoading] = useState(isTauri());
  const [saveError, setSaveError] = useState("");
  const overrideSaveChain = useRef<Promise<unknown>>(Promise.resolve());
  const accountKey = snapshot?.summoner.riotId ?? "";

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

  useEffect(() => {
    if (!isTauri()) { setTeamLoading(false); return; }
    let live = true;
    const load = () => { setTeamLoading(true); return invoke<Context>("comps_team").then(c => { if (live) { setCtx(c); setOverrides(c.overrides); } }).catch(() => { if (live) setCtx({ me: null, lobby: [], roster: [], suggested: [], overrides: { added: [], hidden: [] } }); }).finally(() => { if (live) setTeamLoading(false); }); };
    void load();
    const onFocus = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("focus", onFocus); document.addEventListener("visibilitychange", onFocus);
    return () => { live = false; window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [signedIn, accountKey]);
  // Roster comes from the backend store; You are active by default.
  useEffect(() => { if (ctx) setRosterMembers(ctx.roster ?? []); }, [ctx]);
  useEffect(() => { if (ctx?.me && !activeInit.current) { activeInit.current = true; setActivePuuids([ctx.me.puuid]); } }, [ctx]);
  // Lobby merge: roster members in a new lobby become active; manual toggles win until the lobby changes.
  useEffect(() => {
    if (!ctx) return;
    const key = ctx.lobby.map(m => m.puuid).sort().join(",");
    if (!key || key === lastLobbyKey.current) return;
    lastLobbyKey.current = key;
    setActivePuuids(prev => lobbyActive(rosterMembers.map(r => r.puuid), ctx.lobby.map(m => m.puuid), prev.length ? prev : (ctx.me ? [ctx.me.puuid] : [])));
  }, [ctx, rosterMembers]);

  useEffect(() => {
    const puuids = [...(ctx?.me ? [ctx.me.puuid] : []), ...rosterMembers.map(m => m.puuid)];
    if (!puuids.length || !isTauri()) return;
    let live = true; setLoadingPools(true);
    void invoke<PoolResp[]>("comps_pools", { puuids }).then(rows => { if (live) setPools(new Map(rows.map(r => [r.puuid, r]))); })
      .catch(() => { if (live) setPools(new Map(puuids.map(id => [id, { puuid: id, entries: [], error: "Pool unavailable" }]))); })
      .finally(() => { if (live) setLoadingPools(false); });
    return () => { live = false; };
  }, [rosterMembers, ctx?.me?.puuid]);

  const [champRoles, setChampRoles] = useState<Map<number, Role>>(new Map());
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    void Promise.all(TIER_ROLES.map(r => invoke<TierListView>("get_tier_list", { position: r, tier: "emerald_plus" }).then(v => [r, v.rows] as const).catch(() => [r, []] as const)))
      .then(entries => { if (live) setChampRoles(new Map([...mainRoles(Object.fromEntries(entries))].map(([id, r]) => [id, (r === "adc" ? "bot" : r) as Role]))); });
    return () => { live = false; };
  }, []);
  const champName = useMemo(() => { const m = new Map(champions.map(c => [c.id, c.name])); if (snapshot) for (const [id, n] of Object.entries(snapshot.championNames)) m.set(Number(id), n); return m; }, [champions, snapshot]);
  // Full roster plus You; `included` marks the active five for coverage and the Counters tab.
  const teamBase: TeamPlayer[] = useMemo(() => {
    const members: (RosterMember & { isSelf: boolean })[] = [...(ctx?.me ? [{ puuid: ctx.me.puuid, riotId: ctx.me.riotId, nickname: null, roles: [] as Role[], isSelf: true }] : []), ...rosterMembers.map(m => ({ ...m, isSelf: false }))];
    return members.map(m => {
      const resp = pools.get(m.puuid);
      let pool: PoolEntry[] | null = resp ? (resp.error && !resp.entries.length ? null : resp.entries.map(e => e.role ? e : { ...e, role: champRoles.get(e.championId) ?? e.role })) : null;
      if (m.isSelf && pool) pool = applyOverrides(pool, overrides.added.map(a => ({ championId: a.championId, role: (a.role || "mid") as Role })), overrides.hidden);
      const roleCounts = new Map<string, number>();
      for (const e of pool ?? []) if (e.role) roleCounts.set(e.role, (roleCounts.get(e.role) ?? 0) + (e.games ?? 1));
      const poolRoles = [...roleCounts.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r as Role);
      const roles = m.isSelf ? poolRoles : (m.roles.length ? m.roles : poolRoles);
      return { puuid: m.puuid, riotId: m.riotId, nickname: m.nickname, roles, profileIconId: resp?.profileIconId ?? undefined, isSelf: m.isSelf, included: activePuuids.includes(m.puuid), pool, mainRole: poolRoles[0] ?? null, inLobby: (ctx?.lobby ?? []).some(x => x.puuid === m.puuid), poolError: resp?.error ?? null } as TeamPlayer & { poolError?: string | null };
    });
  }, [rosterMembers, pools, activePuuids, ctx, overrides, champRoles]);
  const roleAssign = useMemo(() => assignRoles(teamBase.filter(t => t.included).map(t => ({ puuid: t.puuid, roles: t.roles ?? [] })), roleOverrides), [teamBase, roleOverrides]);
  const team: TeamPlayer[] = useMemo(() => teamBase.map(t => ({ ...t, assignedRole: roleAssign.assigned[t.puuid] ?? null })), [teamBase, roleAssign]);
  const tailored = isTailored(activePuuids.length);
  const cover = useMemo(() => new Map(VARIATIONS.map(v => [v.id, coverageFor(v, team)])), [team]);
  const hints = useMemo(() => tailored ? new Map(VARIATIONS.map(v => [v.id, subHintFor(v, team)])) : new Map<string, { out: TeamPlayer; inn: TeamPlayer } | null>(), [team, tailored]);
  const includedTeam = team.filter(p => p.included);
  const poolsLoadedCount = includedTeam.filter(p => p.pool != null).length;
  const poolsLoaded = !loadingPools && poolsLoadedCount > 0;
  const canJudgeComps = poolsLoaded && includedTeam.length > 0;
  const isPlayableComp = (v: Variation) => canJudgeComps && compPlayable(cover.get(v.id)!, !!hints.get(v.id), includedTeam.length);
  const playableCount = VARIATIONS.filter(isPlayableComp).length;
  const saveRoster = (next: RosterMember[]) => { setRosterMembers(next); if (!isTauri()) return; setSaveError(""); void invoke<RosterMember[]>("comps_roster_save", { members: next }).then(saved => setRosterMembers(saved)).catch(() => setSaveError("Couldn't save your roster. Try again.")); };
  const applySwap = (outPuuid: string, inPuuid: string) => { setActivePuuids(prev => prev.map(id => id === outPuuid ? inPuuid : id)); setRoleOverrides(prev => { const n = { ...prev }; delete n[outPuuid]; return n; }); };
  const saveOverrides = (next: Context["overrides"]) => { setOverrides(next); const puuid = ctx?.me?.puuid; if (!puuid) return; setSaveError(""); overrideSaveChain.current = overrideSaveChain.current.then(() => invoke("comps_save_overrides", { ...next, expectedPuuid: puuid }).catch(() => setSaveError("Couldn't save pool changes. Try again."))); };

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
        cov={cover.get(selected.id)!}
        team={team}
        poolsLoaded={poolsLoaded}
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
        <p className="cp-page-sub">{VARIATIONS.length} pro-proven team comps matched to your squad&apos;s champion pools.</p>
      </div>
      <nav className="cp-tabs-main" role="tablist" aria-label="Comps sections">
        {([["comps", "Comps"], ["meta", "Pro meta"]] as const).map(([id, label]) =>
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>)}
      </nav>
    </header>
    <CompsTeamBar
      me={ctx?.me ?? null}
      roster={rosterMembers}
      lobby={ctx?.lobby ?? []}
      suggested={ctx?.suggested ?? []}
      team={team}
      active={activePuuids}
      onActiveChange={setActivePuuids}
      roleAssign={roleAssign}
      roleOverrides={roleOverrides}
      onRoleOverride={(puuid, role) => setRoleOverrides(prev => { const n = { ...prev }; if (role) n[puuid] = role; else delete n[puuid]; return n; })}
      onRosterChange={saveRoster}
      onOpenPools={trigger => { poolsTriggerRef.current = trigger; setPoolsOpen(true); }}
      poolsLoadedCount={poolsLoadedCount}
      teamLoading={teamLoading}
      signedIn={signedIn}
    />
    {saveError && !poolsOpen && <Notice tone="error">{saveError}</Notice>}
    {tab === "meta" ? <ProMeta /> : (
      <CompsList
        cover={cover}
        hints={hints}
        includedTeam={includedTeam}
        tailored={tailored}
        canJudgeComps={canJudgeComps}
        poolsLoadedCount={poolsLoadedCount}
        loadingPools={loadingPools}
        hasTeam={team.length > 0}
        hideRest={hideRest}
        onToggleHideRest={() => { setHideRest(prev => !prev); setPeekLanes(new Set()); }}
        peekLanes={peekLanes}
        onPeekLane={name => setPeekLanes(prev => new Set(prev).add(name))}
        isPlayableComp={isPlayableComp}
        playableCount={playableCount}
        names={champName}
        onSelect={v => { savedScrollRef.current = scroller()?.scrollTop ?? 0; setDetailScrollRestore(undefined); setSelected(v); }}
        onApplySwap={applySwap}
        filter={compsFilter}
        onFilterChange={setCompsFilter}
      />
    )}
    {poolsOpen && (
      <PoolsDrawer
        team={team}
        champName={champName}
        champions={champions}
        champRoles={champRoles}
        overrides={overrides}
        saveOverrides={saveOverrides}
        loadingPools={loadingPools}
        saveError={saveError}
        onClose={() => {
          setPoolsOpen(false);
          requestAnimationFrame(() => poolsTriggerRef.current?.focus());
        }}
      />
    )}
  </div>;
}

/** Pro meta: the most present champions on the latest pro patch, as ranked cards with pick/ban split. */
function ProMeta() {
  return <section className="cp-meta" aria-label="Pro meta">
    <header className="cp-meta-head"><div><h2>Pro meta</h2><p>Most picked and banned champions in pro play · Patch {CURRENT_PATCH} · Worlds 2026, 94 games</p></div>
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

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function PoolsDrawer({
  team,
  champName,
  champions,
  champRoles,
  overrides,
  saveOverrides,
  loadingPools,
  saveError,
  onClose,
}: {
  team: TeamPlayer[];
  champName: Map<number, string>;
  champions: ChampionOption[];
  champRoles: Map<number, Role>;
  overrides: Context["overrides"];
  saveOverrides: (o: Context["overrides"]) => void;
  loadingPools: boolean;
  saveError: string;
  onClose: () => void;
}) {
  const [tabPuuid, setTabPuuid] = useState(team.find(p => p.isSelf)?.puuid ?? team[0]?.puuid ?? "");
  const drawerRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Let any portalled picker/listbox dismiss before closing the sheet.
        if (document.querySelector('[data-radix-popper-content-wrapper], [role="listbox"]')) return;
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const root = drawerRef.current;
      if (!root) return;
      const focusables = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !root.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !root.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const player = team.find(p => p.puuid === tabPuuid) ?? team[0];
  const playerError = (player as (TeamPlayer & { poolError?: string | null }) | undefined)?.poolError ?? null;
  const hasPersonalOverrides = overrides.added.length > 0 || overrides.hidden.length > 0;
  const entries = player?.pool ?? [];
  const listedIds = new Set(entries.map(e => e.championId));
  const addableChampions = champions.filter(c => !listedIds.has(c.id));
  const grouped: { role: Role | null; entries: PoolEntry[] }[] = ROLES.map(role => ({ role, entries: entries.filter(e => e.role === role) })).filter(g => g.entries.length);
  const unroled = entries.filter(e => !e.role || !ROLES.includes(e.role));
  if (unroled.length) grouped.push({ role: null, entries: unroled });

  return <div className="cp-drawer-wrap" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <aside ref={drawerRef} className="cp-drawer" role="dialog" aria-modal="true" aria-label="Team pools">
      <div className="cp-drawer-head">
        <header>
          <h2>Team pools</h2>
          {hasPersonalOverrides && <span className="cp-pill lime">Personal changes</span>}
          <button ref={closeRef} type="button" className="cp-btn" onClick={onClose} aria-label="Close pools">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <p>Built from each player&apos;s last 20 games and champion mastery. Teammates update automatically.</p>
        {team.length > 0 && (
          <div className="cp-tabs">
            {team.map(p => (
              <button key={p.puuid} type="button" className={p.puuid === player?.puuid ? "on" : ""} onClick={() => setTabPuuid(p.puuid)}>
                {p.profileIconId != null && <img className="cp-tab-icon" src={profileIcon(p.profileIconId)} alt="" />}
                {playerLabel(p)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="cp-drawer-body">
        {saveError && <Notice tone="error">{saveError}</Notice>}
        {!player ? (
          <EmptyState title="No players yet">Sign in to League Client or add friends to your roster to view pools.</EmptyState>
        ) : playerError && !player.pool ? (
          <Notice tone="warn">Pool unavailable for this player. The rest of the team still works.</Notice>
        ) : player.pool == null ? (
          loadingPools ? <Skeleton label="Loading player pool" rows={3} height={56} />
            : <Notice tone="info">No pool loaded for this player yet.</Notice>
        ) : grouped.length === 0 ? (
          <EmptyState title="No champions in pool">
            {player.isSelf ? "Play games or add a champion below to tailor your comps." : "Recent ranked and mastery champions appear here automatically."}
          </EmptyState>
        ) : (
          grouped.map(g => (
            <div key={g.role ?? "other"}>
              <div className="cp-role-h">
                <span className="cp-role">{g.role ? ROLE_LABEL[g.role] : "?"}</span>
                <small>{!g.role ? "Role unknown" : player.mainRole === g.role ? "Main role" : "Other role"}</small>
              </div>
              <div className="cp-pool">
                {g.entries.map(e => {
                  const name = champName.get(e.championId) ?? `#${e.championId}`;
                  return (
                    <div key={e.championId} className={`cp-pc${e.added ? " added" : ""}${e.hidden ? " hidden" : ""}`}>
                      <ChampionIcon id={e.championId} name={champName.get(e.championId)} mode="desktop" />
                      <span>
                        <strong>{name}</strong>
                        <small>{e.hidden ? "Hidden by you" : e.added ? "Added by you" : e.reason}</small>
                      </span>
                      {e.masteryLevel ? (
                        <Tooltip label={`Mastery level ${e.masteryLevel}${e.masteryPoints ? ` · ${Math.round(e.masteryPoints / 1000)}k points` : ""}`}>
                          <img className="cp-mastery" src={masteryCrest(e.masteryLevel)} alt={`Mastery ${e.masteryLevel}`} />
                        </Tooltip>
                      ) : <span />}
                      {player.isSelf ? (
                        e.hidden ? (
                          <button
                            type="button"
                            className="cp-link"
                            onClick={() => saveOverrides({ ...overrides, hidden: overrides.hidden.filter(id => id !== e.championId) })}
                          >
                            Show
                          </button>
                        ) : (
                          <Tooltip label={e.added ? `Remove added ${name}` : `Hide ${name}`}>
                            <button
                              type="button"
                              className="cp-link"
                              aria-label={e.added ? `Remove added ${name}` : `Hide ${name}`}
                              onClick={() => saveOverrides(e.added ? { ...overrides, added: overrides.added.filter(a => a.championId !== e.championId) } : { ...overrides, hidden: [...overrides.hidden, e.championId] })}
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          </Tooltip>
                        )
                      ) : <span />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {player && (
        <div className="cp-foot">
          {player.isSelf && (
            <div className="cp-add">
              <ChampionPicker
                label="Add a champion"
                value={0}
                allowClear={false}
                champions={addableChampions}
                onChange={id => {
                  if (id && !overrides.added.some(a => a.championId === id)) {
                    saveOverrides({
                      ...overrides,
                      added: [...overrides.added, { championId: id, role: addedChampionRole(champRoles.get(id), player.mainRole) }],
                      hidden: overrides.hidden.filter(x => x !== id),
                    });
                  }
                }}
              />
            </div>
          )}
          <div className="cp-foot-row">
            <span>{player.isSelf ? "Only your pool is editable." : "Read-only · automatic"}</span>
            {player.isSelf && hasPersonalOverrides && (
              <button type="button" className="cp-btn" onClick={() => saveOverrides({ added: [], hidden: [] })}>
                Reset to automatic
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  </div>;
}
