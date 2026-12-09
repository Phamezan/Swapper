import { useLayoutEffect, useMemo, useRef } from "react";
import { ArrowLeftRight } from "@/components/icons/lucide";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { ComboChain } from "./ComboText";
import { ChampionArt } from "./MatchupStrip";
import { compCounterCountLabel, compCountersFor } from "./compCountersModel";
import { CHAMPION_NAMES, COMBO_TEXT_BY_ID, STYLES, VARIATIONS } from "./compsData";
import {
  ROLES,
  partitionPlayable,
  peakLabel,
  playerLabel,
  type CompOption,
  type Coverage,
  type Role,
  type TeamPlayer,
  type Variation,
} from "./compsModel";
import { Notice, Skeleton } from "./ui/States";
import { Tooltip } from "./ui/Tooltip";

const profileIcon = (id: number) => `https://cdn.communitydragon.org/latest/profile-icon/${id}`;
const styleAnchorId = (name: string) => `cp-style-${name.toLowerCase().replace(/\s+/g, "-")}`;
const ROLE_SHORT: Record<Role, string> = { top: "Top", jungle: "Jng", mid: "Mid", bot: "Bot", support: "Sup" };
const STYLE_SHORT: Record<string, string> = {
  Engage: "Engage",
  Pick: "Pick",
  Poke: "Poke",
  "Protect the carry": "Protect",
};
const MAX_COUNTER_AVATARS = 3;

export function ChampTip({ name, player }: { name: string; player?: TeamPlayer | null }) {
  return (
    <span className="cp-tip">
      <b>{name}</b>
      {player && (
        <span className="cp-tip-who">
          {player.profileIconId != null && <img src={profileIcon(player.profileIconId)} alt="" />}
          {playerLabel(player)}
        </span>
      )}
    </span>
  );
}

function soloNote(cov: Coverage): string {
  const mine = cov.assignments.find(a => a.champion && a.player?.isSelf);
  return mine?.champion ? `You play ${mine.champion.name}` : "You don't play this yet";
}

export function slotPick(v: Variation, role: Role, cov: Coverage) {
  const assignment = cov.assignments.find(a => a.role === role && a.champion) as
    | Extract<Coverage["assignments"][number], { champion: CompOption }>
    | undefined;
  const slot = v.slots.find(o => o.role === role)!;
  return { champion: assignment?.champion ?? slot.options.find(o => o.core) ?? slot.options[0], assignment };
}

export function CompsList({
  cover,
  hints,
  includedTeam,
  tailored,
  canJudgeComps,
  poolsLoadedCount,
  loadingPools,
  hasTeam,
  hideRest,
  onToggleHideRest,
  peekLanes,
  onPeekLane,
  isPlayableComp,
  playableCount,
  names,
  onSelect,
  onApplySwap,
  filter,
  onFilterChange,
}: {
  cover: Map<string, Coverage>;
  hints: Map<string, { out: TeamPlayer; inn: TeamPlayer } | null>;
  includedTeam: TeamPlayer[];
  tailored: boolean;
  canJudgeComps: boolean;
  poolsLoadedCount: number;
  loadingPools: boolean;
  hasTeam: boolean;
  hideRest: boolean;
  onToggleHideRest: () => void;
  peekLanes: Set<string>;
  onPeekLane: (styleName: string) => void;
  isPlayableComp: (v: Variation) => boolean;
  playableCount: number;
  names: ReadonlyMap<number, string>;
  onSelect: (v: Variation) => void;
  onApplySwap: (outPuuid: string, inPuuid: string) => void;
  filter: string;
  onFilterChange: (filter: string) => void;
}) {
  const solo = !tailored && includedTeam.length === 1 && includedTeam[0].isSelf;
  const partialPools = canJudgeComps && includedTeam.length > 1 && poolsLoadedCount < includedTeam.length;
  const tabsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tabs = tabsRef.current!;
    const active = tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!active) {
      tabs.style.removeProperty("--arch-width");
      return;
    }
    const measure = () => {
      tabs.style.setProperty("--arch-x", `${active.offsetLeft}px`);
      tabs.style.setProperty("--arch-y", `${active.offsetTop + active.offsetHeight - 2}px`);
      tabs.style.setProperty("--arch-width", `${active.offsetWidth}px`);
      tabs.style.setProperty("--arch-tone", active.style.getPropertyValue("--tone") || "var(--ui-brand)");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    for (const tab of tabs.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [filter]);

  const resolvedNames = useMemo(() => {
    if (!names.size) return CHAMPION_NAMES;
    const merged = new Map(CHAMPION_NAMES);
    for (const [id, name] of names) merged.set(id, name);
    return merged;
  }, [names]);

  const sections = STYLES.map(style => {
    const sorted = VARIATIONS.filter(v => v.style === style.name).sort(
      (a, b) =>
        (cover.get(b.id)?.count ?? 0) +
        (hints.get(b.id) ? 0.5 : 0) -
        (cover.get(a.id)?.count ?? 0) -
        (hints.get(a.id) ? 0.5 : 0),
    );
    const { playable, rest } = canJudgeComps
      ? partitionPlayable(sorted, isPlayableComp)
      : { playable: sorted, rest: [] as Variation[] };
    const peek = peekLanes.has(style.name);
    const showRest = !hideRest || peek || !canJudgeComps;
    const vars = hideRest && !peek && canJudgeComps ? playable : [...playable, ...rest];
    const count = hideRest && canJudgeComps && rest.length ? playable.length : sorted.length;
    return { style, sorted, playable, rest, peek, showRest, vars, count };
  });
  const allCount = sections.reduce((n, s) => n + s.count, 0);
  const shown = filter === "All" ? sections : sections.filter(s => s.style.name === filter);

  const renderCard = (v: Variation, dim: boolean) => {
    const c = cover.get(v.id)!;
    const hint = hints.get(v.id);
    const coreSlots = v.slots.filter(s => s.options.some(o => o.core));
    const coreRoles = new Set(coreSlots.map(s => s.role));
    const coreChamps = coreSlots.flatMap(s => s.options.filter(o => o.core)).slice(0, 2);
    const art = coreChamps.length ? coreChamps : [v.slots[2].options[0]];
    const combo = COMBO_TEXT_BY_ID.get(v.id);
    const counters = compCountersFor(v.id);
    const counterLabel = compCounterCountLabel(counters.length);
    const visibleCounters = counters.slice(0, MAX_COUNTER_AVATARS);
    const extraCounters = Math.max(0, counters.length - MAX_COUNTER_AVATARS);
    const peak = Math.max(v.power.early, v.power.mid, v.power.late);
    const showCoverage = tailored && canJudgeComps;

    const renderSlot = (role: Role) => {
      const { champion, assignment } = slotPick(v, role, c);
      const isCore = coreRoles.has(role);
      const stateCls = !assignment ? (hint ? "sub" : undefined) : assignment.player.isSelf ? "lit me" : "lit";
      const cls = [isCore ? "core" : null, stateCls].filter(Boolean).join(" ") || undefined;
      return (
        <span key={role} className="cp-slot-col">
          <span className={cls}>
            <ChampionIcon
              id={champion.championId}
              name={champion.name}
              mode="desktop"
              tip={<ChampTip name={champion.name} player={assignment?.player} />}
            />
          </span>
          <span className={isCore ? "cp-slot-role is-core" : "cp-slot-role"}>
            <RoleIcon role={role} size={12} mode="desktop" />
            <span>{ROLE_SHORT[role]}</span>
          </span>
        </span>
      );
    };

    const showSwap = Boolean(hint && !dim && canJudgeComps);
    const showSolo = Boolean(solo && canJudgeComps && !showSwap);

    return (
      <article key={v.id} className={`cp-var${dim ? " dim" : ""}`}>
        <button type="button" className="cp-var-open" onClick={() => onSelect(v)}>
          <span className={`cp-var-hero${art.length > 1 ? " duo" : ""}`}>
            <span className="cp-var-hero-art" aria-hidden="true">
              {art.map(o => (
                <ChampionArt key={o.championId} id={o.championId} name={o.name} kind="splash" />
              ))}
            </span>
            {showCoverage && (
              <span className={`cp-cv${c.count === 5 ? " full" : c.count === 4 ? " near" : ""}`}>
                {c.count}/5
              </span>
            )}
            {v.tags.length > 0 && <span className="cp-var-tags">{v.tags.slice(0, 2).map(tag => <span key={tag}>{tag}</span>)}</span>}
          </span>

          <span className="cp-var-body">
            <span className="cp-var-h">
              <strong>{v.name}</strong>
              {combo?.chain?.length ? (
                <span className="cp-var-combo">
                  <ComboChain chain={combo.chain} names={resolvedNames} />
                </span>
              ) : null}
            </span>

            <span className="cp-lineup">{ROLES.map(renderSlot)}</span>
          </span>
        </button>

        <div className="cp-var-bottom">
          {(showSwap || showSolo) && (
            <div className="cp-var-covrow">
              {showSwap && hint ? (
                <Tooltip label={`Swap ${playerLabel(hint.out)} for ${playerLabel(hint.inn)} to play this`}>
                  <button
                    type="button"
                    className="cp-subhint"
                    onClick={() => onApplySwap(hint.out.puuid, hint.inn.puuid)}
                  >
                    <ArrowLeftRight size={14} aria-hidden="true" />
                    <span>
                      Swap in <b>{playerLabel(hint.inn)}</b> for <b>{playerLabel(hint.out)}</b>
                    </span>
                  </button>
                </Tooltip>
              ) : showSolo ? (
                <small className="cp-card-solo">{soloNote(c)}</small>
              ) : null}
            </div>
          )}

          <div className="cp-var-foot">
            <span className="cp-var-spike" aria-label={`Power curve: ${peakLabel(v)}`}>
              <span className="cp-spike-bars" aria-hidden="true">
                {[v.power.early, v.power.mid, v.power.late].map((val, i) => (
                  <i key={i} className={val === peak ? "peak" : undefined} style={{ height: `${Math.max(24, val)}%` }} />
                ))}
              </span>
              <span>{peakLabel(v)}</span>
            </span>
            {counters.length > 0 && counterLabel && (
              <Tooltip
                label={counterLabel}
                content={
                  <span className="cp-counter-tip">
                    <b>{counterLabel}</b>
                    {counters.slice(0, 6).map(entry => {
                      const name = resolvedNames.get(entry.pick) ?? `Champion ${entry.pick}`;
                      return (
                        <span key={entry.id} className="cp-counter-tip-row">
                          <ChampionIcon id={entry.pick} name={name} mode="desktop" />
                          <span>{name}</span>
                        </span>
                      );
                    })}
                    {counters.length > 6 && <small>+{counters.length - 6} more</small>}
                  </span>
                }
              >
                <span className="cp-counter-stack" aria-label={counterLabel}>
                  {visibleCounters.map(entry => (
                    <span key={entry.id} className="cp-counter-av">
                      <ChampionIcon id={entry.pick} name={resolvedNames.get(entry.pick) ?? `Champion ${entry.pick}`} mode="desktop" />
                    </span>
                  ))}
                  {extraCounters > 0 && <span className="cp-counter-more">+{extraCounters}</span>}
                </span>
              </Tooltip>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <>
      <div className="cp-filter-bar">
        <div ref={tabsRef} className="cp-archetypes" role="tablist" aria-label="Filter comp styles">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "All"}
            className={`cp-arch-tab${filter === "All" ? " on" : ""}`}
            onClick={() => onFilterChange("All")}
          >
            <span>All</span>
            <em>{allCount}</em>
          </button>
          {sections.map(({ style, count }) => (
            <button
              key={style.name}
              type="button"
              role="tab"
              aria-selected={filter === style.name}
              className={`cp-arch-tab${filter === style.name ? " on" : ""}`}
              style={{ "--tone": style.tone } as React.CSSProperties}
              onClick={() => onFilterChange(style.name)}
            >
              <span>{STYLE_SHORT[style.name] ?? style.name}</span>
              <em>{count}</em>
            </button>
          ))}
        </div>
        {canJudgeComps && (
          <Tooltip label="Ringed picks are champions your team plays">
            <button
              type="button"
              className="f-switch"
              role="switch"
              aria-checked={hideRest}
              onClick={onToggleHideRest}
            >
              <i aria-hidden="true" />
              {tailored
                ? "Playable with our roster"
                : solo
                  ? "Uses a pick I play"
                  : "Uses one of our picks"}
              <em>{playableCount}</em>
            </button>
          </Tooltip>
        )}
      </div>

      {partialPools && (
        <Notice tone="info">
          {poolsLoadedCount} of {includedTeam.length} pools available. Cards show confirmed matches only until the remaining pools load.
        </Notice>
      )}

      {loadingPools && hasTeam && <Skeleton label="Loading champion pools" rows={2} height={56} />}

      <div className="cp-styles-stack">
        {shown.map(({ style, playable, rest, peek, showRest, vars }) => (
          <section
            key={style.name}
            id={styleAnchorId(style.name)}
            className="cp-style-sec"
            style={{ "--tone": style.tone } as React.CSSProperties}
            aria-label={style.name}
          >
            <div className="cp-style-hdr">
              <h2>{style.name}</h2>
              <p>{style.desc}</p>
            </div>

              {hideRest && canJudgeComps && !peek && !playable.length && rest.length ? (
                <Notice
                  tone="info"
                  action={
                    <button type="button" className="cp-btn" onClick={() => onPeekLane(style.name)}>
                      Show the {rest.length} anyway
                    </button>
                  }
                >
                  <b>No {style.name} comp here.</b> None of the {rest.length}{" "}
                  {tailored
                    ? "is covered by your five"
                    : includedTeam.length === 1
                      ? "uses a champion you play"
                      : "uses a champion one of you plays"}
                  .
                </Notice>
              ) : (
                <div className="cp-cards-grid">
                  {vars.map(v => renderCard(v, canJudgeComps && !partialPools && showRest && rest.some(r => r.id === v.id)))}
                </div>
              )}

              {hideRest && canJudgeComps && !peek && playable.length > 0 && rest.length > 0 && (
                <button type="button" className="f-more" onClick={() => onPeekLane(style.name)}>
                  Show {rest.length} hidden
                </button>
              )}
          </section>
        ))}
      </div>
    </>
  );
}
