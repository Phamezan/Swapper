import { useEffect, useMemo, useState, type ReactNode } from "react";
import "@fontsource-variable/geist/wght.css";
import { DraftIcon } from "./ui/icons";
import { useAmbientChampion } from './AmbientArt';
import type { RunesPanelProps } from "../runes/RunesPanelProps";
import type { RunesView, TierRow } from "../runes/types";
import { fmtPct } from "../runes/types";
import { SpellIcon } from "../runes/SpellIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { BuildPanel } from "./BuildPanel";
import { ChampionSelectMatchup } from "./ChampionSelectMatchup";
import { DraftBand, type SeatPlayers } from "./ChampionSelectDraft";
import { PickSuggestions } from "./ChampionSelectPicks";
import { enemyLaners, pageMode, roleSlug, takenIds, type Draft, type PageMode } from "./champ-select-model";
import { ROLES } from "./championsModel";
import { CLIENT_BUILD, CLIENT_DRAFT, type BuildActions, type DraftActions } from "./draftActions";
import { Picker, RankPicker, ROLES as ROLE_OPTIONS } from "./Picker";
import { Notice } from "./ui/States";
import { UNSUPPORTED_GAME } from "./LiveGameModel";
import { fmtCount } from "./ui/format";
import { Tooltip } from "./ui/Tooltip";
import { useDraftBuild } from "./useDraftBuild";
import { useDraftSelect } from "./useDraftSelect";
import { useDraftState } from "./useDraftState";
import { isScoutQueue, playerName } from "./ranked5s/draft";
import { ScoutRail } from "./ranked5s/ScoutRail";
import { useRankedScout } from "./ranked5s/useRankedScout";
import { useScouting, type Scouting } from "./ranked5s/useScouting";
import type { RankedScout } from "./ranked5s/types";
import "./champ-select.css";
import "./draft-page.css";

/** A draft that is not League's: the simulator's. Its actions replace every write to League Client. */
export type DraftSource = { draft: Draft; at: number; scout: RankedScout; actions: DraftActions; build: BuildActions };
type Props = RunesPanelProps & { source?: DraftSource; /** Shown while there is no draft. */ idleAction?: ReactNode };

/** Champion names, and which champions are tanks (null when unknown). */
function useChampionList({ championApi }: RunesPanelProps) {
  const [names, setNames] = useState<Map<number, string>>(new Map());
  const [tanks, setTanks] = useState<ReadonlySet<number> | null>(null);
  useEffect(() => {
    let live = true;
    void championApi.list().then(list => {
      if (!live) return;
      setNames(new Map(list.map(champion => [champion.id, champion.name])));
      const hasRoles = list.some(c => (c.roles?.length ?? 0) > 0);
      setTanks(hasRoles ? new Set(list.filter(c => c.roles?.some(r => r.toLowerCase() === "tank")).map(c => c.id)) : null);
    }).catch(() => { if (live) setTanks(null); });
    return () => { live = false; };
  }, []);
  return { names, tanks };
}

/** Who plays each role, to find your laner when ranked hides enemy positions. The backend caches the lists. */
function useRoleLists({ championApi }: RunesPanelProps, tier: string | undefined) {
  const [lists, setLists] = useState<Record<string, TierRow[]>>({});
  useEffect(() => {
    if (!tier) return;
    let live = true;
    void Promise.all(ROLES.map(r => championApi.tierList(r, tier).then(view => [r, view.rows] as const).catch(() => [r, []] as const)))
      .then(entries => { if (live) setLists(Object.fromEntries(entries)); });
    return () => { live = false; };
  }, [tier]);
  return lists;
}

function useRole({ view, onPositionChange }: RunesPanelProps, draft: Draft | null, mode: PageMode) {
  const [lastRole, setLastRole] = useState(() => { try { return localStorage.getItem("cs-role") || "mid"; } catch { return "mid"; } });
  const assigned = roleSlug(draft?.allies.find(member => member.local)?.position ?? "");
  // Keep the saved role while planning; a locked roleless pick follows its inferred main lane.
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [assigned]);
  const role = picked || assigned || (mode === "build" ? view?.position : "") || lastRole;
  useEffect(() => {
    if ((picked || assigned) && view?.championId && view.position && view.position !== role) onPositionChange(role);
  }, [view?.championId, view?.position, role, picked, assigned]);
  const change = (next: string) => {
    setPicked(next);
    setLastRole(next);
    try { localStorage.setItem("cs-role", next); } catch { /* preference only */ }
    onPositionChange(next);
  };
  return { role, inferred: !picked && !assigned, change };
}

/** In a scouted draft only the lane opponent's locked champion counts; before that nobody is your laner. */
function laners(scouting: Scouting | null, draft: Draft | null, role: string, lists: Record<string, TierRow[]>, view: RunesView | null): number[] {
  if (scouting) return scouting.lane?.championId ? [scouting.lane.championId] : [];
  if (draft) return enemyLaners(draft, role, lists);
  return view?.enemyChampionId ? [view.enemyChampionId] : [];
}

const seatPlayers = (scouting: Scouting | null): SeatPlayers =>
  new Map(scouting?.enemies.map(enemy => [enemy.cellId, { name: playerName(enemy), role: scouting.assignment[enemy.puuid] }]));

/** Pick suggestions until lock-in, then the build workspace; in Ranked 5s with the scouting column. */
export function ChampionSelect(props: Props) {
  const { view, source } = props;
  useAmbientChampion('draft', view?.championId);
  const mode = pageMode(view);
  const real = useDraftState(source ? "" : view?.phase);
  const draft = source?.draft ?? real.draft;
  const pickable = useMemo(() => (source ? new Set(source.draft.pickable ?? []) : real.pickable), [source?.draft.pickable, real.pickable]);
  const { names, tanks } = useChampionList(props);
  const roleLists = useRoleLists(props, view?.tier);
  const { role, inferred, change } = useRole(props, draft, mode);
  const lookup = useRankedScout(source ? null : draft);
  const scout = source?.scout ?? lookup.scout;
  const scouting = useScouting({ draft, scout: isScoutQueue(draft) ? scout : null, roleLists, role });
  const taken = useMemo(() => takenIds(draft), [draft]);
  const banTurn = draft?.banTurn;
  const select = useDraftSelect({ actions: source?.actions ?? CLIENT_DRAFT, banning: banTurn !== undefined, taken, pickable, canLock: !!draft?.canLock });
  const enemyIds = laners(scouting, draft, role, roleLists, view);
  const work = useDraftBuild(props, mode === "build", enemyIds);
  const notices = <>{props.error && <Notice tone="error">{props.error}</Notice>}{work.error && <Notice tone="error">{work.error}</Notice>}</>;

  if (mode !== "idle" && real.supported === false) return <div className="fa-draft-page dash-scope"><Notice>{UNSUPPORTED_GAME}</Notice></div>;
  if (!view || mode === "idle") return <div className="fa-draft-page dash-scope is-idle">{notices}<Waiting loading={props.loading} action={props.idleAction} /></div>;
  const scouted = isScoutQueue(draft);
  const roles = <RoleButtons role={role} onChange={change} />;
  const rank = <RankPicker value={view.tier} onChange={props.onTierChange} />;
  return <div className={`fa-draft-page ob-page dash-scope is-${mode}${scouted ? " is-scouted" : ""}`}>
    <DraftBand draft={draft} readAt={source?.at ?? real.at} names={names} enemyIds={enemyIds} roleLists={roleLists} players={seatPlayers(scouting)} />
    <div className="cs-work">
      <div className="cs-workspace">
        {notices}
        {mode === "planning" ? <div className="cs-planning">
          <PickSuggestions role={role} tier={view.tier} draft={draft} roleLists={roleLists} enemyIds={enemyIds} taken={taken} names={names} tanks={tanks} hovered={view.championId} tierList={props.championApi.tierList}
            controls={roles} rank={rank} canLock={!!draft?.canLock} banTurn={banTurn} pickable={pickable} select={select} scouted={scouted} scouting={scouting} />
        </div> : <BuildWorkspace props={props} view={view} work={work} enemyIds={enemyIds} names={names} role={role} inferred={inferred} pickers={<>{roles}{rank}</>} />}
        {props.shopNotice && !props.shopNotice.ok && <Notice>{props.shopNotice.message}</Notice>}
      </div>
      {scouted && <ScoutRail scout={scout} failed={lookup.failed} scouting={scouting} names={names} banTurn={banTurn} busy={select.pending > 0 || select.locking > 0} onSelectBan={id => void select.hover(id)} />}
    </div>
  </div>;
}

function Waiting({ loading, action }: { loading: boolean; action?: ReactNode }) {
  return <section className="fa-card fa-draft-empty">
    <div className="fa-draft-emblem"><DraftIcon size={52} strokeWidth={1.25} /></div>
    <h2>{loading ? "Connecting…" : "Waiting for draft"}</h2>
    <div className="fa-draft-placeholder-team">{ROLE_OPTIONS.map(([role, label]) => <span key={role}><RoleIcon role={role} size={26} mode="desktop" /><small>{label}</small></span>)}</div>
    {action}
  </section>;
}

/** Five one-click role buttons: icons, like the client's role filter. */
function RoleButtons({ role, onChange }: { role: string; onChange: (role: string) => void }) {
  return <div className="fa-seg role-tabs cs-role-buttons" role="group" aria-label="Role">{ROLE_OPTIONS.map(([value, label]) => <Tooltip key={value} label={label}><button type="button"
    aria-pressed={role === value} aria-label={label} onClick={() => onChange(value)}><RoleIcon role={value} size={18} mode="desktop" /></button></Tooltip>)}</div>;
}

function BuildWorkspace({ props, view, work, enemyIds, names, role, inferred, pickers }: {
  props: Props; view: RunesView; work: ReturnType<typeof useDraftBuild>; enemyIds: number[]; names: Map<number, string>; role: string; inferred: boolean; pickers: ReactNode;
}) {
  // One known laner drives counters and cooldowns; several candidates each get a build tab to choose from.
  const enemyId = enemyIds.length === 1 ? enemyIds[0] : 0;
  const enemyNameOf = (id: number) => names.get(id) || (id === view.enemyChampionId ? view.enemyChampionName : "") || "";
  const championName = view.championName || names.get(view.championId) || "";
  const stats = work.matchups[0]?.stats;
  return <>
    {enemyId > 0 && view.championId > 0 && <ChampionSelectMatchup key={`${view.championId}-${enemyId}-${role}`}
      champion={{ id: view.championId, name: championName }} enemyId={enemyId} enemyName={enemyNameOf(enemyId) || "opponent"} lane={role} onOpenMatchupGuide={props.onOpenMatchupGuide} />}
    <BuildPanel championId={view.championId} name={championName} lane={view.position} tier={view.tier} build={work.build} loading={work.loading} liveView={view} matchups={work.matchups} proPageSize={3} laneInferred={inferred}
      enemyNames={enemyIds.map(enemyNameOf).filter(Boolean).join(" or ")} actions={props.source?.build ?? CLIENT_BUILD}
      matchupChip={enemyId > 0 && stats ? <Tooltip label={`${fmtCount(stats.games)} games`}><span className="cs-matchup-chip">{fmtPct(stats.winPct)} in this lane</span></Tooltip> : undefined}
      autoApply={{ checked: view.autoApply, disabled: props.busy, onChange: props.onToggleAutoApply }}>
      {pickers}
      {(["d", "f"] as const).map((slot, i) => <Picker key={slot} label={`Summoner ${slot.toUpperCase()}`} value={String(i ? view.spells.spell2Id : view.spells.spell1Id)} options={view.spells.available.map(spell => ({ value: String(spell.id), label: spell.name, icon: <SpellIcon id={spell.id} mode="desktop" /> }))} disabled={props.busy} onChange={value => props.onPickSpell(slot, Number(value))} />)}
    </BuildPanel>
  </>;
}
