import { useEffect, useMemo, useRef, useState } from "react";
import type { VodRequest } from "./MatchupVodEntry";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ChampionIcon } from "../runes/ChampionIcon";
import { ChampionPicker } from "./Picker";
import type { ChampionOption, TierListView } from "../runes/types";
import { mainRoles, ROLES as TIER_ROLES } from "./championsModel";
import { ChampionArt } from "./MatchupStrip";
import { Notice } from "./ui/States";
import { PageHeader } from "./ui/PageHeader";
import { Tooltip } from "./ui/Tooltip";
import { CURRENT_PATCH, PRO_META, REVIEWED_ANSWERS, VARIATIONS, championId } from "./compsData";
import {
  addedChampionRole,
  applyOverrides,
  assignRoles,
  compPlayable,
  coverageFor,
  isTailored,
  lobbyActive,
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
import { CompsAnswers } from "./CompsAnswers";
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
/** A player's name without the tag; "Player" when the client gave no name (never the raw PUUID). */
const shortName = (p: { riotId: string; puuid: string }) => (p.riotId && p.riotId !== p.puuid ? p.riotId.split("#")[0] : "Player");

export function Comps({ snapshot, champions, signedIn, onOpenVods, homeSignal }: { snapshot: Snapshot | null; champions: ChampionOption[]; signedIn: boolean; onOpenVods?: (request: VodRequest) => void; homeSignal?: number }) {
  const [tab, setTab] = useState<"comps" | "answers" | "meta">("comps");
  const [hideRest, setHideRest] = useState(false);
  const [peekLanes, setPeekLanes] = useState<Set<string>>(new Set());
  const [compsFilter, setCompsFilter] = useState("All");
  const [selected, setSelected] = useState<Variation | null>(null);
  const savedScrollRef = useRef(0);
  const scroller = () => document.querySelector<HTMLElement>(".dashboard-main") ?? document.querySelector<HTMLElement>(".full-app-embed .main-panel");
  const [poolsOpen, setPoolsOpen] = useState(false);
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
  const poolsLoaded = !loadingPools && includedTeam.some(p => p.pool != null);
  const canJudgeComps = poolsLoaded && includedTeam.length > 0;
  const isPlayableComp = (v: Variation) => canJudgeComps && compPlayable(cover.get(v.id)!, !!hints.get(v.id), includedTeam.length);
  const playableCount = VARIATIONS.filter(isPlayableComp).length;
  const saveRoster = (next: RosterMember[]) => { setRosterMembers(next); if (!isTauri()) return; setSaveError(""); void invoke<RosterMember[]>("comps_roster_save", { members: next }).then(saved => setRosterMembers(saved)).catch(() => setSaveError("Couldn't save your roster. Try again.")); };
  const applySwap = (outPuuid: string, inPuuid: string) => { setActivePuuids(prev => prev.map(id => id === outPuuid ? inPuuid : id)); setRoleOverrides(prev => { const n = { ...prev }; delete n[outPuuid]; return n; }); };
  const saveOverrides = (next: Context["overrides"]) => { setOverrides(next); const puuid = ctx?.me?.puuid; if (!puuid) return; setSaveError(""); overrideSaveChain.current = overrideSaveChain.current.then(() => invoke("comps_save_overrides", { ...next, expectedPuuid: puuid }).catch(() => setSaveError("Couldn't save pool changes. Try again."))); };

  useEffect(() => setSelected(null), [homeSignal]);
  if (selected) {
    return (
      <CompDetail
        variation={selected}
        cov={cover.get(selected.id)!}
        team={team}
        poolsLoaded={poolsLoaded}
        names={champName}
        onBack={() => {
          setSelected(null);
          const y = savedScrollRef.current;
          requestAnimationFrame(() => requestAnimationFrame(() => scroller()?.scrollTo({ top: y })));
        }}
        onOpenVods={onOpenVods}
      />
    );
  }

  return <div className="cp-page">
    <PageHeader title="Comps" actions={<nav className="cp-tabs-main" role="tablist" aria-label="Comps sections">
      {([["comps", "Comps", VARIATIONS.length], ["answers", "Counters", REVIEWED_ANSWERS.length], ["meta", "Pro meta", PRO_META.length]] as const).map(([id, label, n]) =>
        <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}<em>{n}</em></button>)}
    </nav>} />
    <CompsTeamBar me={ctx?.me ?? null} roster={rosterMembers} lobby={ctx?.lobby ?? []} suggested={ctx?.suggested ?? []} team={team} active={activePuuids} onActiveChange={setActivePuuids} roleAssign={roleAssign} roleOverrides={roleOverrides} onRoleOverride={(puuid, role) => setRoleOverrides(prev => { const n = { ...prev }; if (role) n[puuid] = role; else delete n[puuid]; return n; })} onRosterChange={saveRoster} onOpenPools={() => setPoolsOpen(true)} teamLoading={teamLoading} signedIn={signedIn} />
    {saveError && <p className="cp-muted" role="alert">{saveError}</p>}
    {tab === "meta" ? <ProMeta /> : tab === "answers" ? <CompsAnswers team={team} onOpenVods={onOpenVods} /> : (
      <CompsList
        cover={cover}
        hints={hints}
        includedTeam={includedTeam}
        tailored={tailored}
        canJudgeComps={canJudgeComps}
        loadingPools={loadingPools}
        hasTeam={team.length > 0}
        hideRest={hideRest}
        onToggleHideRest={() => { setHideRest(prev => !prev); setPeekLanes(new Set()); }}
        peekLanes={peekLanes}
        onPeekLane={name => setPeekLanes(prev => new Set(prev).add(name))}
        isPlayableComp={isPlayableComp}
        playableCount={playableCount}
        onSelect={v => { savedScrollRef.current = scroller()?.scrollTop ?? 0; setSelected(v); }}
        onApplySwap={applySwap}
        filter={compsFilter}
        onFilterChange={setCompsFilter}
      />
    )}
    {poolsOpen && <PoolsDrawer team={team} champName={champName} champions={champions} champRoles={champRoles} overrides={overrides} saveOverrides={saveOverrides} onClose={() => setPoolsOpen(false)} />}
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

function PoolsDrawer({ team, champName, champions, champRoles, overrides, saveOverrides, onClose }: { team: TeamPlayer[]; champName: Map<number, string>; champions: ChampionOption[]; champRoles: Map<number, Role>; overrides: Context["overrides"]; saveOverrides: (o: Context["overrides"]) => void; onClose: () => void }) {
  const [tabPuuid, setTabPuuid] = useState(team.find(p => p.isSelf)?.puuid ?? team[0]?.puuid ?? "");
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [onClose]);
  const player = team.find(p => p.puuid === tabPuuid) ?? team[0];
  const grouped: { role: Role | null; entries: PoolEntry[] }[] = ROLES.map(role => ({ role, entries: (player?.pool ?? []).filter(e => e.role === role) })).filter(g => g.entries.length);
  const unroled = (player?.pool ?? []).filter(e => !e.role || !ROLES.includes(e.role));
  if (unroled.length) grouped.push({ role: null, entries: unroled });
  return <div className="cp-drawer-wrap" onClick={e => { if (e.target === e.currentTarget) onClose(); }}><aside className="cp-drawer" role="dialog" aria-modal="true" aria-label="Team pools">
    <header><h2>Team pools</h2><span className="cp-pill lime">Auto</span><button ref={closeRef} type="button" className="cp-btn" onClick={onClose} aria-label="Close pools">✕</button></header>
    <p>Built from each player's last 20 games and champion mastery. Your own pool is the only one you can change; teammates update by themselves.</p>
    <div className="cp-tabs">{team.map(p => <button key={p.puuid} type="button" className={p.puuid === player?.puuid ? "on" : ""} onClick={() => setTabPuuid(p.puuid)}>{p.profileIconId != null && <img className="cp-tab-icon" src={profileIcon(p.profileIconId)} alt="" />}{p.isSelf ? "You" : shortName(p)}</button>)}</div>
    {!player ? <p className="cp-muted">No players yet.</p> : (player as TeamPlayer & { poolError?: string | null }).poolError && !player.pool ? <Notice tone="warn">Pool unavailable for this player. The rest of the team still works.</Notice> : <>
      {grouped.map(g => <div key={g.role ?? "other"}><div className="cp-role-h"><span className="cp-role">{g.role ? ROLE_LABEL[g.role] : "?"}</span><small>{!g.role ? "Role unknown" : player.mainRole === g.role ? "Main role" : "Other role"}</small></div>
        <div className="cp-pool">{g.entries.map(e => <div key={e.championId} className={`cp-pc${e.added ? " added" : ""}${e.hidden ? " hidden" : ""}`}>
          <ChampionIcon id={e.championId} name={champName.get(e.championId)} mode="desktop" /><span><strong>{champName.get(e.championId) ?? `#${e.championId}`}</strong><small>{e.added ? "Added by you" : e.reason}</small></span>{e.masteryLevel ? <Tooltip label={`Mastery level ${e.masteryLevel}${e.masteryPoints ? ` · ${Math.round(e.masteryPoints / 1000)}k points` : ""}`}><img className="cp-mastery" src={masteryCrest(e.masteryLevel)} alt={`Mastery ${e.masteryLevel}`} /></Tooltip> : null}
          {player.isSelf && (e.hidden ? <button type="button" className="cp-link" onClick={() => saveOverrides({ ...overrides, hidden: overrides.hidden.filter(id => id !== e.championId) })}>Show</button>
            : <button type="button" className="cp-link" aria-label={`Hide ${champName.get(e.championId)}`} onClick={() => saveOverrides(e.added ? { ...overrides, added: overrides.added.filter(a => a.championId !== e.championId) } : { ...overrides, hidden: [...overrides.hidden, e.championId] })}>✕</button>)}
        </div>)}</div></div>)}
      {player.isSelf && <div className="cp-add"><ChampionPicker label="Add a champion" value={0} champions={champions} onChange={id => { if (id && !overrides.added.some(a => a.championId === id)) saveOverrides({ ...overrides, added: [...overrides.added, { championId: id, role: addedChampionRole(champRoles.get(id), player.mainRole) }], hidden: overrides.hidden.filter(x => x !== id) }); }} /></div>}
      <div className="cp-foot"><span>{player.isSelf ? "Only your pool is editable." : "Read-only · automatic"}</span>{player.isSelf && <button type="button" className="cp-btn" onClick={() => saveOverrides({ added: [], hidden: [] })}>Reset to automatic</button>}</div>
    </>}
  </aside></div>;
}
