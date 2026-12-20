import { useEffect, useId, useRef, useState } from "react";
import { Pencil, Plus, RotateCcw, X } from "@/components/icons/lucide";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { lobbyCandidates, playerLabel, toggleActive, ROLES, type Role, type RosterMember, type TeamPlayer } from "./compsModel";
import { Tooltip } from "./ui/Tooltip";
import "./comps-team.css";

type Member = { puuid: string; riotId: string; games?: number };
type Props = {
  me: Member | null;
  roster: RosterMember[];
  lobby: Member[];
  suggested: { puuid: string; riotId: string; games: number }[];
  team: TeamPlayer[];
  active: string[];
  onActiveChange: (next: string[]) => void;
  roleAssign: { assigned: Record<string, Role>; clash: string[]; open: Role[] };
  roleOverrides: Record<string, Role>;
  onRoleOverride: (puuid: string, role: Role | null) => void;
  onRosterChange: (next: RosterMember[]) => void;
  onOpenPools: (trigger: HTMLButtonElement | null) => void;
  poolsLoadedCount: number;
  teamLoading: boolean;
  signedIn: boolean;
};

const profileIcon = (id: number) => `https://cdn.communitydragon.org/latest/profile-icon/${id}`;
const POS_FILE: Record<Role, string> = { top: "top", jungle: "jungle", mid: "middle", bot: "bottom", support: "utility" };
const posIcon = (r: Role) => `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-${POS_FILE[r]}.png`;
const ROLE_NAME: Record<Role, string> = { top: "Top", jungle: "Jungle", mid: "Mid", bot: "Bot", support: "Support" };
const RANK = ["1st", "2nd", "3rd", "4th", "5th"];

function AvatarImg({ player, label }: { player?: TeamPlayer; label: string }) {
  return player?.profileIconId != null
    ? <img className="cp-av-img" src={profileIcon(player.profileIconId)} alt="" />
    : <span className="cp-av-img cp-av-letter" aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>;
}

export function CompsTeamBar(p: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [menuPuuid, setMenuPuuid] = useState<string | null>(null);
  const [editPuuid, setEditPuuid] = useState<string | null>(null);
  const [nickDraft, setNickDraft] = useState("");
  const [addText, setAddText] = useState("");
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);
  const roleButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const poolsButtonRef = useRef<HTMLButtonElement>(null);

  const byPuuid = new Map(p.team.map(t => [t.puuid, t]));
  const lobbySet = new Set(p.lobby.map(m => m.puuid));
  const guests = lobbyCandidates(p.lobby, p.roster.map(r => r.puuid), p.me?.puuid ?? null);
  const full = p.active.length >= 5;
  const labelOf = (puuid: string) => { const t = byPuuid.get(puuid); return t ? playerLabel(t) : "Player"; };

  const closeMenu = (restoreFocus = false) => {
    const target = menuPuuid;
    setMenuPuuid(null);
    if (restoreFocus && target) {
      requestAnimationFrame(() => roleButtonRefs.current[target]?.focus());
    }
  };

  useEffect(() => {
    if (!menuPuuid) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu(true);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest(".cp-av")) setMenuPuuid(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuPuuid]);

  const addToRoster = async (m: { puuid: string; riotId: string }, activate: boolean) => {
    if (p.roster.some(r => r.puuid === m.puuid)) { if (activate) p.onActiveChange(toggleActive(p.active, m.puuid)); return; }
    let roles: Role[] = [];
    if (isTauri()) { try { roles = await invoke<Role[]>("comps_prefill_roles", { puuid: m.puuid }); } catch { roles = []; } }
    p.onRosterChange([...p.roster, { puuid: m.puuid, riotId: m.riotId, nickname: null, roles: roles ?? [] }]);
    if (activate) p.onActiveChange(toggleActive(p.active, m.puuid));
  };
  const addByRiotId = () => {
    const riotId = addText.trim();
    if (!riotId) return;
    setAddError("");
    void invoke<Member>("comps_resolve", { riotId })
      .then(m => { void addToRoster(m, false); setAddText(""); setAdding(false); setNickDraft(""); setEditPuuid(m.puuid); })
      .catch(() => setAddError("No player found for that ID."));
  };
  const clashTip = (role: Role) => {
    const names = p.roleAssign.clash.filter(id => p.roleAssign.assigned[id] === role).map(labelOf);
    const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
    return `${joined} both want ${ROLE_NAME[role]}.${p.roleAssign.open.length ? ` Nobody is on ${p.roleAssign.open.map(r => ROLE_NAME[r]).join(" or ")}.` : ""} Click the role icon to change it.`;
  };

  const renderAvatar = (puuid: string) => {
    const t = byPuuid.get(puuid);
    const role = p.roleAssign.assigned[puuid] ?? t?.mainRole ?? "mid";
    const clash = p.roleAssign.clash.includes(puuid);
    const manual = Boolean(p.roleOverrides[puuid]);
    const label = t ? playerLabel(t) : "Player";
    const tip = clash ? clashTip(role) : `${t?.riotId ?? ""}, ${ROLE_NAME[role]}${manual ? ", set by you" : ""}`;
    const clashId = clash ? `${uid}-clash-${puuid}` : undefined;
    const isOpen = menuPuuid === puuid;
    return <span key={puuid} className={`cp-av${clash ? " clash" : ""}`}>
      <AvatarImg player={t} label={label} />
      {lobbySet.has(puuid) && (
        <Tooltip label="In your lobby">
          <i className="cp-lobbydot" aria-label="In your lobby" />
        </Tooltip>
      )}
      <Tooltip label={isOpen ? undefined : tip}>
        <button
          ref={el => { roleButtonRefs.current[puuid] = el; }}
          type="button"
          className={`cp-av-role${manual ? " set" : ""}`}
          aria-label={`${label}: ${ROLE_NAME[role]}. Change role`}
          aria-expanded={isOpen}
          aria-describedby={clashId}
          onClick={() => setMenuPuuid(isOpen ? null : puuid)}
        >
          <img src={posIcon(role)} alt="" />
        </button>
      </Tooltip>
      {clash && <i className="cp-av-warn" aria-hidden="true">!</i>}
      {clash && <span id={clashId} className="sr-only">{tip}</span>}
      <small>{label}</small>
      {isOpen && <span className="cp-menu" role="menu">
        <em><span>{label}</span>{" "}<span>role this session</span></em>
        {ROLES.map(r => {
          const prefs = t?.roles ?? [];
          const rank = prefs.indexOf(r);
          const taken = p.active.find(id => id !== puuid && p.roleAssign.assigned[id] === r);
          return <button key={r} type="button" className={role === r ? "on" : ""} onClick={() => { p.onRoleOverride(puuid, r); closeMenu(true); }}>
            <img className="cp-pos" src={posIcon(r)} alt="" />
            <span>{ROLE_NAME[r]}<small>{rank < 0 ? "off-role" : `${RANK[rank]} choice`}</small></span>
            <small>{taken ? labelOf(taken) : "open"}</small>
          </button>;
        })}
        <hr />
        {manual && <button type="button" className="plain" onClick={() => { p.onRoleOverride(puuid, null); closeMenu(true); }}><RotateCcw size={14} aria-hidden="true" />Back to auto-assign</button>}
        <button type="button" className="plain" onClick={() => { p.onActiveChange(p.active.filter(id => id !== puuid)); closeMenu(false); }}>Sit out this session</button>
      </span>}
    </span>;
  };

  const memberCard = (member: RosterMember | null, selfPlayer?: TeamPlayer) => {
    const puuid = member?.puuid ?? selfPlayer!.puuid;
    const t = byPuuid.get(puuid);
    const on = p.active.includes(puuid);
    const roles = member?.roles ?? t?.roles ?? [];
    const label = t ? playerLabel(t) : "Player";
    const toggleHint = on ? "Active. Click to sit out" : full ? "5 active. Turn someone off first" : "Click to make active";
    return <div key={puuid} className={`cp-mem${on ? " on" : full ? " full" : ""}${editPuuid === puuid ? " editing" : ""}`}>
      <Tooltip label={toggleHint}>
        <button
          type="button"
          className="cp-mem-toggle"
          aria-pressed={on}
          disabled={!on && full}
          onClick={() => p.onActiveChange(toggleActive(p.active, puuid))}
        >
          <span className="cp-pf"><AvatarImg player={t} label={label} /></span>
          <span className="cp-mem-info">
            <strong>{label}</strong>
            <small>{member?.riotId ?? selfPlayer?.riotId}</small>
            <span className="rs-roles">
              {roles.map((r, i) => <img key={r} className={i === 0 ? "pos main" : "pos"} src={posIcon(r)} alt={ROLE_NAME[r]} />)}
              {lobbySet.has(puuid) && <i>in lobby</i>}
            </span>
          </span>
        </button>
      </Tooltip>
      {member && (
        <Tooltip label={`Edit ${label}`}>
          <button
            type="button"
            className={`cp-edit${editPuuid === puuid ? " on" : ""}`}
            aria-label={`Edit ${label}`}
            aria-expanded={editPuuid === puuid}
            onClick={() => { setEditPuuid(editPuuid === puuid ? null : puuid); setNickDraft(member.nickname ?? ""); }}
          >
            <Pencil size={15} aria-hidden="true" />
          </button>
        </Tooltip>
      )}
    </div>;
  };

  const editing = p.roster.find(r => r.puuid === editPuuid) ?? null;
  const suggested = p.suggested.filter(s => !p.roster.some(r => r.puuid === s.puuid));
  const subtitle = p.active.length > 0
    ? p.poolsLoadedCount > 0 && p.poolsLoadedCount < p.active.length
      ? <><span>{p.active.length} of 5 playing</span>{" "}<span>{p.poolsLoadedCount} of {p.active.length} pools available</span></>
      : <span>{p.active.length} of 5 playing</span>
    : null;

  return <section className="cp-teambar">
    <span className="cp-team-label"><b>Your team</b>{subtitle && <small>{subtitle}</small>}</span>
    {p.lobby.length > 0 && <span className="cp-pill lobby"><i className="cp-lobbydot" /><span>Lobby</span>{" "}<span>{p.lobby.length}</span></span>}
    {p.teamLoading && p.active.length === 0 ? <span className="cp-muted">Loading your team…</span>
      : p.active.length > 0 || guests.length > 0 ? <span className="cp-squad">
          {p.active.map(renderAvatar)}
          {guests.map(g => (
            <Tooltip key={g.puuid} label="New teammate, click to add to roster">
              <button type="button" className="cp-av ghost" aria-label={`Add ${g.riotId.split("#")[0]} to your roster`} onClick={() => void addToRoster(g, true)}>
                <span className="cp-av-img cp-av-letter" aria-hidden="true">{(g.riotId.split("#")[0] || "P").slice(0, 1).toUpperCase()}</span>
                <i className="cp-av-plus" aria-hidden="true"><Plus size={12} /></i>
                <small>{g.riotId.split("#")[0] || "Player"}</small>
              </button>
            </Tooltip>
          ))}
        </span>
      : <span className="cp-muted">{p.signedIn ? "Nobody active" : "Sign in to League Client to load your team and champion pools."}</span>}
    {!p.roster.length && !open && p.signedIn && <span className="cp-invite">Add the friends you play with, then pick who's in each session.<button type="button" className="cp-btn primary" onClick={() => setOpen(true)}><Plus size={15} aria-hidden="true" />Add your first friend</button></span>}
    <div className="cp-tools">
      <button type="button" className={`cp-btn${open ? " primary" : ""}`} aria-expanded={open} onClick={() => { setOpen(!open); setEditPuuid(null); setMenuPuuid(null); }}>Roster <em>{p.roster.length}</em></button>
      <button ref={poolsButtonRef} type="button" className="cp-btn" onClick={() => p.onOpenPools(poolsButtonRef.current)}>Pools</button>
    </div>
    {open && <div className={`cp-roster${guests.length || suggested.length ? "" : " wide"}`}>
      <div>
        <h4>Roster <small><span>{p.roster.length} friends</span>{" "}<span>the same list on every account</span></small><b>{p.active.length} of 5 active</b></h4>
        <div className="cp-members">
          {p.me && byPuuid.get(p.me.puuid) ? memberCard(null, byPuuid.get(p.me.puuid)) : null}
          {p.roster.map(m => memberCard(m))}
          {adding ? <div className="cp-mem adding"><input autoFocus aria-label="Riot ID" placeholder="Name#TAG" value={addText} onChange={e => setAddText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") addByRiotId(); if (e.key === "Escape") { setAdding(false); setAddError(""); } }} /><button type="button" className="cp-btn primary" onClick={addByRiotId}>Add</button><button type="button" className="cp-edit" aria-label="Cancel" onClick={() => { setAdding(false); setAddError(""); }}><X size={15} aria-hidden="true" /></button></div> : (
            <Tooltip label="Add a friend by Riot ID">
              <button type="button" className="cp-mem add" aria-label="Add a friend by Riot ID" onClick={() => { setAdding(true); setEditPuuid(null); }}><Plus size={20} aria-hidden="true" /></button>
            </Tooltip>
          )}
          {editing && <div className="ed">
            <div className="ed-id"><AvatarImg player={byPuuid.get(editing.puuid)} label={labelOf(editing.puuid)} /><span><strong>{labelOf(editing.puuid)}</strong><small>{editing.riotId}</small></span></div>
            <label className="ed-f"><span className="ed-l">Nickname</span><input aria-label="Nickname" value={nickDraft} placeholder={editing.riotId.split("#")[0]} onChange={e => setNickDraft(e.target.value)} /></label>
            <div className="ed-f"><span className="ed-l">Roles <small>click in the order they play them</small></span>
              <div className="ed-roles">{ROLES.map(r => {
                const i = editing.roles.indexOf(r);
                return <Tooltip key={r} label={i < 0 ? ROLE_NAME[r] : `${ROLE_NAME[r]}, choice ${i + 1}`}>
                  <button type="button" className={`${i < 0 ? "" : "on"}${i === 0 ? " main" : ""}`} aria-pressed={i >= 0} onClick={() => {
                    if (i < 0) p.onRosterChange(p.roster.map(m => m.puuid === editing.puuid ? { ...m, roles: [...m.roles, r] } : m));
                    else if (editing.roles.length > 1) p.onRosterChange(p.roster.map(m => m.puuid === editing.puuid ? { ...m, roles: m.roles.filter(x => x !== r) } : m));
                  }}><img className="pos" src={posIcon(r)} alt="" />{i >= 0 && <i>{i + 1}</i>}<small>{ROLE_NAME[r]}</small></button>
                </Tooltip>;
              })}</div>
              <span className="ed-sum">{editing.roles.map((r, i) => <span key={r}>{i ? ", then " : ""}<b>{ROLE_NAME[r]}</b>{i ? "" : " first"}</span>)}. Click a picked role to remove it.</span></div>
            <div className="ed-actions"><button type="button" className="cp-btn primary" onClick={() => { p.onRosterChange(p.roster.map(m => m.puuid === editing.puuid ? { ...m, nickname: nickDraft.trim() || null } : m)); setEditPuuid(null); }}>Done</button><button type="button" className="ed-remove" onClick={() => { p.onRosterChange(p.roster.filter(m => m.puuid !== editing.puuid)); p.onActiveChange(p.active.filter(id => id !== editing.puuid)); setEditPuuid(null); }}>Remove from roster</button></div>
          </div>}
        </div>
        {addError && <small role="alert" className="cp-add-err">{addError}</small>}
        {!p.roster.length && !p.me && <p className="cp-muted">No friends yet. Add someone from your lobby, suggestions, or by Riot ID.</p>}
      </div>
      {(guests.length > 0 || suggested.length > 0) && <div className="cp-side">
        {guests.length > 0 && <><h4>New teammates in your lobby</h4>{guests.map(g => <div key={g.puuid} className="cp-sugg">
          <span className="cp-pf"><span className="cp-av-img cp-av-letter" aria-hidden="true">{(g.riotId.split("#")[0] || "P").slice(0, 1).toUpperCase()}</span></span>
          <span><strong>{g.riotId}</strong><small>In your lobby now</small></span>
          <button type="button" className="cp-btn" aria-label={`Add ${g.riotId}`} onClick={() => void addToRoster(g, true)}><Plus size={15} aria-hidden="true" /></button></div>)}</>}
        {suggested.length > 0 && <><h4>Suggested from your games</h4>{suggested.map(s => <div key={s.puuid} className="cp-sugg">
          <span className="cp-pf"><span className="cp-av-img cp-av-letter" aria-hidden="true">{(s.riotId.split("#")[0] || "P").slice(0, 1).toUpperCase()}</span></span>
          <span><strong>{s.riotId}</strong><small>{s.games} games with you</small></span>
          <button type="button" className="cp-btn" aria-label={`Add ${s.riotId}`} onClick={() => void addToRoster(s, false)}><Plus size={15} aria-hidden="true" /></button></div>)}</>}
        <small className="cp-muted">Roles are filled in from their recent games. Change them any time.</small>
      </div>}
    </div>}
  </section>;
}
