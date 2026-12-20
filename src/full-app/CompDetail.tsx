import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Play } from "@/components/icons/lucide";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { ComboChain, ComboText, warmChampionAssets } from "./ComboText";
import { comboTextChampionIds } from "./comboTextModel";
import { ChampionArt } from "./MatchupStrip";
import type { VodRequest } from "./MatchupVodEntry";
import { ChampTip, slotPick } from "./CompsList";
import { CounterRow } from "./CounterRow";
import {
  compCountersFor,
  counterTargetsForLineup,
  filterCompCounters,
  formatCounterNeed,
  groupSharedByTrait,
  roleFilterCounts,
  teamPlayersForChampion,
  type RoleFilter,
} from "./compCountersModel";
import { CHAMPION_NAMES, COMBO_TEXT_BY_ID, CURRENT_PATCH, STYLES } from "./compsData";
import {
  ROLES,
  peakLabel,
  playerLabel,
  teamMode,
  type CompSlot,
  type Coverage,
  type Role,
  type TeamPlayer,
  type Variation,
} from "./compsModel";
import { PageHeader } from "./ui/PageHeader";
import { EmptyState } from "./ui/States";
import { Tooltip } from "./ui/Tooltip";

const ROLE_NAME: Record<Role, string> = { top: "Top", jungle: "Jungle", mid: "Mid", bot: "Bot", support: "Support" };
const ORDER_CLASS: Record<CompSlot["draftOrder"], string> = {
  "Pick early": "early",
  "Hold for last": "hold",
  "Pick together": "together",
  Flexible: "flex",
};
const profileIcon = (id: number) => `https://cdn.communitydragon.org/latest/profile-icon/${id}`;
const MAX_PRO_GAMES = 3;

function formatStartSec(sec?: number): string | null {
  if (!sec || sec <= 0) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function CompDetail({
  variation: v,
  cov,
  team,
  poolsLoaded,
  names,
  onBack,
  onOpenVods,
  initialScrollTop,
}: {
  variation: Variation;
  cov: Coverage;
  team: TeamPlayer[];
  poolsLoaded: boolean;
  names: ReadonlyMap<number, string>;
  onBack: () => void;
  onOpenVods?: (request: VodRequest) => void;
  initialScrollTop?: number;
}) {
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [onlyMine, setOnlyMine] = useState(false);
  const [swap, setSwap] = useState<Partial<Record<Role, number>>>({});
  const [showAllGames, setShowAllGames] = useState(false);
  const railRef = useRef<HTMLElement>(null);
  const [railSticky, setRailSticky] = useState(true);

  useEffect(() => {
    setRoleFilter("all");
    setOnlyMine(false);
    setSwap({});
    setShowAllGames(false);
    const scroller = railRef.current?.closest(".dashboard-main");
    if (scroller) {
      scroller.scrollTo({ top: initialScrollTop ?? 0 });
    }
  }, [v.id, initialScrollTop]);

  // Keep the left rail sticky only when it fits inside the scroll viewport.
  useEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === "undefined") return;
    const scroller = rail.closest(".dashboard-main");
    if (!scroller) return;
    const check = () => {
      setRailSticky(rail.offsetHeight <= scroller.clientHeight - 24);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(rail);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [v.id, showAllGames]);

  const resolvedNames = useMemo(() => {
    if (!names.size) return CHAMPION_NAMES;
    const merged = new Map(CHAMPION_NAMES);
    for (const [id, name] of names) merged.set(id, name);
    return merged;
  }, [names]);

  const comboText = COMBO_TEXT_BY_ID.get(v.id);
  const tone = STYLES.find(st => st.name === v.style)?.tone ?? "var(--ui-brand)";
  const cores = v.slots.flatMap(s => s.options.filter(o => o.core));
  const art = (cores.length ? cores : [v.slots[2].options[0]]).slice(0, 2);
  const peak = Math.max(v.power.early, v.power.mid, v.power.late);
  const browse = teamMode(team) !== "team";
  const hasLocalSwap = Object.keys(swap).length > 0;

  useEffect(() => {
    if (!comboText) return;
    warmChampionAssets(comboTextChampionIds(comboText.text, comboText.chain));
  }, [comboText]);

  const playerFor = (id: number) => teamPlayersForChampion(id, team)[0] ?? null;

  const resolvedSlots = useMemo(
    () =>
      v.slots.map(slot => {
        const a = cov.assignments.find(x => x.role === slot.role);
        const isCore = slot.options.some(o => o.core);
        const shown = slot.options.find(o => o.championId === swap[slot.role]) ?? slotPick(v, slot.role, cov).champion;
        const who = a?.champion?.championId === shown.championId ? a.player : playerFor(shown.championId);
        const alts = isCore ? [] : slot.options.filter(o => o.championId !== shown.championId);
        return { slot, isCore, shown, who, alts };
      }),
    [v, cov, swap, team],
  );

  const shownLineupIds = useMemo(() => resolvedSlots.map(s => s.shown.championId), [resolvedSlots]);
  const allCounters = useMemo(() => compCountersFor(v.id), [v.id]);
  const roleCounts = useMemo(
    () => roleFilterCounts(allCounters, poolsLoaded && onlyMine, team),
    [allCounters, poolsLoaded, onlyMine, team],
  );
  const teamCounterTotal = useMemo(
    () => allCounters.filter(c => teamPlayersForChampion(c.pick, team).length > 0).length,
    [allCounters, team],
  );
  const filteredCounters = useMemo(
    () => filterCompCounters(allCounters, roleFilter, poolsLoaded && onlyMine, team),
    [allCounters, roleFilter, poolsLoaded, onlyMine, team],
  );
  const { specific, traitGroups } = useMemo(() => groupSharedByTrait(filteredCounters), [filteredCounters]);

  const proGames = showAllGames ? v.proExamples : v.proExamples.slice(0, MAX_PRO_GAMES);
  const hiddenGames = Math.max(0, v.proExamples.length - MAX_PRO_GAMES);

  const renderCounter = (c: (typeof allCounters)[number]) => {
    const players = teamPlayersForChampion(c.pick, team).map(player => ({ player }));
    const targets = counterTargetsForLineup(c, shownLineupIds).map(cid => ({
      championId: cid,
      name: resolvedNames.get(cid) ?? `Champion ${cid}`,
    }));
    return (
      <CounterRow
        key={c.id}
        id={c.id}
        picks={[{ championId: c.pick, name: resolvedNames.get(c.pick) ?? `Champion ${c.pick}` }]}
        role={c.role}
        text={c.text}
        names={resolvedNames}
        condition={formatCounterNeed(c.need, resolvedNames)}
        who={players}
        highlight={players.length > 0}
        into={targets}
      />
    );
  };

  return (
    <div className="cp-page">
      <PageHeader
        leading={
          <span className="cp-head">
            <button type="button" className="cp-head-back" onClick={onBack} aria-label="Back to all comps">
              <ChevronLeft size={16} aria-hidden />
              Comps
            </button>
            <span className="cp-pill">{v.style}</span>
          </span>
        }
        actions={
          !browse && poolsLoaded ? (
            <span className="cp-detail-cov">
              {hasLocalSwap && <span className="cp-cv-meta">Recommended lineup</span>}
              <span className={`cp-cv${cov.count === 5 ? " full" : cov.count === 4 ? " near" : ""}`}>
                {cov.count}/5
              </span>
              {!hasLocalSwap && <span className="cp-cv-meta">on your team</span>}
              {hasLocalSwap && (
                <button type="button" className="cp-link" onClick={() => setSwap({})}>
                  Reset swaps
                </button>
              )}
            </span>
          ) : undefined
        }
      />

      <div className="cp-split">
        <aside ref={railRef} className={`cp-rail${railSticky ? " is-sticky" : ""}`} aria-label="Comp overview">
          <section className="cp-rail-hero ui-card" style={{ "--tone": tone } as React.CSSProperties}>
            <div className={`cp-rail-hero-art${art.length > 1 ? " duo" : ""}`} aria-hidden="true">
              {art.map(o => (
                <ChampionArt key={o.championId} id={o.championId} name={o.name} kind="splash" />
              ))}
            </div>
            <h1 className="cp-rail-title">{v.name}</h1>
            {comboText?.chain?.length ? <ComboChain chain={comboText.chain} names={resolvedNames} /> : null}
            {comboText ? (
              <p className="cp-rail-copy">
                <ComboText text={comboText.text} names={resolvedNames} />
              </p>
            ) : null}
            <div className="cp-curve-sm" role="img" aria-label={`Power curve: ${peakLabel(v)}`}>
              <header>
                <span>Power</span>
                <b>{peakLabel(v)}</b>
              </header>
              <div className="cp-bars-sm">
                {[v.power.early, v.power.mid, v.power.late].map((val, i) => (
                  <i key={i} className={val === peak ? "peak" : undefined} style={{ height: `${Math.max(14, val)}%` }} />
                ))}
              </div>
              <div className="cp-bars-sm-l">
                <span>Early</span>
                <span>Mid</span>
                <span>Late</span>
              </div>
            </div>
          </section>

          <section className="cp-rail-lineup ui-card" aria-label="Comp lineup">
            {resolvedSlots.map(({ slot, isCore, shown, who, alts }) => {
              return (
                <div key={slot.role} className="cp-rail-slot-wrap">
                  <div className={`cp-rail-slot${who ? " lit" : ""}`}>
                    <Tooltip label={ROLE_NAME[slot.role]}>
                      <span className="cp-rail-role" aria-label={ROLE_NAME[slot.role]}>
                        <RoleIcon role={slot.role === "bot" ? "adc" : slot.role} size={16} mode="desktop" />
                      </span>
                    </Tooltip>
                    <ChampionIcon id={shown.championId} name={shown.name} mode="desktop" />
                    <div className="cp-rail-slot-mid">
                      <div className="cp-rail-slot-name">
                        <strong>{shown.name}</strong>
                        {isCore && <span className="cp-core-mark">Core</span>}
                      </div>
                      <div className="cp-rail-slot-sub">
                        {who ? (
                          <span className="cp-rail-who">
                            {who.profileIconId != null && <img src={profileIcon(who.profileIconId)} alt="" />}
                            <span>{playerLabel(who)}</span>
                          </span>
                        ) : (
                          !browse && poolsLoaded && <span>Nobody plays this yet</span>
                        )}
                        <span className={`cp-order ${ORDER_CLASS[slot.draftOrder]}`}>{slot.draftOrder}</span>
                      </div>
                    </div>
                    {alts.length > 0 && (
                      <div className="cp-rail-swaps" role="group" aria-label={`${ROLE_NAME[slot.role]} alternatives`}>
                        {alts.map(o => {
                          const pl = playerFor(o.championId);
                          return (
                            <button
                              key={o.championId}
                              type="button"
                              className={pl ? "lit" : undefined}
                              aria-label={pl ? `Swap in ${o.name} (${playerLabel(pl)})` : `Swap in ${o.name}`}
                              onClick={() => setSwap(prev => ({ ...prev, [slot.role]: o.championId }))}
                            >
                              <ChampionIcon id={o.championId} name={o.name} mode="desktop" tip={<ChampTip name={o.name} player={pl} />} />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          {v.proExamples.length > 0 && (
            <section className="cp-rail-pro ui-card" aria-label="In pro play">
              <div className="cp-rail-pro-head">
                <h2>In pro play</h2>
              </div>
              <div className="cp-rail-pro-list">
                {proGames.map(g => {
                  const comma = g.title.indexOf(", ");
                  const teams = comma < 0 ? g.title : g.title.slice(0, comma);
                  const sub = comma < 0 ? undefined : g.title.slice(comma + 2);
                  const stamp = formatStartSec(g.vodStart);
                  const meta = [sub, stamp].filter(Boolean).join(", ");
                  const play = g.vod
                    ? { videoId: g.vod, title: g.title, rankClaim: "Pro play", patch: CURRENT_PATCH, durationSec: 0, startSec: g.vodStart, moments: [] }
                    : null;
                  return (
                    <div key={`${g.title}|${g.detail}`} className="cp-rail-pro-row">
                      <span className="cp-rail-pro-copy">
                        <span className="cp-rail-pro-teams">{teams}</span>
                        {meta && <small className="cp-rail-pro-meta">{sub && <span>{sub}</span>}{stamp && <span>{stamp}</span>}</small>}
                      </span>
                      {play && onOpenVods && (
                        <button
                          type="button"
                          className="cp-vod-btn"
                          aria-label={`Watch ${teams}${meta ? ` (${meta})` : ""}`}
                          onClick={() => {
                            const scrollTop = railRef.current?.closest(".dashboard-main")?.scrollTop ?? 0;
                            onOpenVods({
                              champion: null,
                              play,
                              returnTo: {
                                label: `Back to ${v.name}`,
                                comps: { tab: "comps", compId: v.id, scrollTop },
                              },
                            });
                          }}
                        >
                          <Play size={12} fill="currentColor" aria-hidden />
                          {stamp ? stamp : "Watch"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {hiddenGames > 0 && (
                <button
                  type="button"
                  className="cp-link cp-rail-more"
                  onClick={() => setShowAllGames(prev => !prev)}
                >
                  {showAllGames ? "Fewer games" : `More games (+${hiddenGames})`}
                </button>
              )}
            </section>
          )}
        </aside>

        <section className="cp-counters ui-card" aria-label="Potential counters">
          <header className="cp-counters-head">
            <h2>
              Potential counters
              <span className="cp-head-count">{allCounters.length}</span>
            </h2>
            {allCounters.length > 0 && (
              <div className="cp-counters-controls">
                <div className="ans-roles" role="tablist" aria-label="Filter counters by role">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={roleFilter === "all"}
                    className={roleFilter === "all" ? "on" : ""}
                    onClick={() => setRoleFilter("all")}
                  >
                    All<em>{roleCounts.all}</em>
                  </button>
                  {ROLES.map(r => (
                    <button
                      key={r}
                      type="button"
                      role="tab"
                      aria-selected={roleFilter === r}
                      className={roleFilter === r ? "on" : ""}
                      onClick={() => setRoleFilter(r)}
                    >
                      <RoleIcon role={r === "bot" ? "adc" : r} size={14} mode="desktop" />
                      <span>{ROLE_NAME[r]}</span>
                      <em>{roleCounts[r]}</em>
                    </button>
                  ))}
                </div>
                {poolsLoaded && (
                  <button
                    type="button"
                    className="f-switch"
                    role="switch"
                    aria-checked={onlyMine}
                    onClick={() => setOnlyMine(prev => !prev)}
                  >
                    <i aria-hidden="true" />
                    Active players&apos; picks
                    <em>{teamCounterTotal}</em>
                  </button>
                )}
              </div>
            )}
          </header>

          {allCounters.length === 0 ? (
            <EmptyState title="No clear counter to this comp yet." />
          ) : filteredCounters.length === 0 ? (
            <EmptyState
              title="No matching counters"
              action={
                <button
                  type="button"
                  className="cp-btn primary"
                  onClick={() => {
                    setRoleFilter("all");
                    setOnlyMine(false);
                  }}
                >
                  Show all {allCounters.length} counters
                </button>
              }
            >
              Try showing all roles or turning off the team filter.
            </EmptyState>
          ) : (
            <div className="pc-list">
              {specific.map(renderCounter)}
              {traitGroups.map(group => (
                <div key={group.trait} className="pc-trait-group" data-trait-group={group.trait}>
                  <h3 className="pc-trait-hdr">{group.heading}</h3>
                  <div className="pc-trait-rows">{group.items.map(renderCounter)}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
