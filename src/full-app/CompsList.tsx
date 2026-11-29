import { ChampionIcon } from "../runes/ChampionIcon";
import { ChampionArt } from "./MatchupStrip";
import { compCounterCountLabel, compCountersFor } from "./compCountersModel";
import { STYLES, VARIATIONS, championId } from "./compsData";
import {
  ROLES,
  partitionPlayable,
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
  loadingPools,
  hasTeam,
  hideRest,
  onToggleHideRest,
  peekLanes,
  onPeekLane,
  isPlayableComp,
  playableCount,
  onSelect,
  onApplySwap,
}: {
  cover: Map<string, Coverage>;
  hints: Map<string, { out: TeamPlayer; inn: TeamPlayer } | null>;
  includedTeam: TeamPlayer[];
  tailored: boolean;
  canJudgeComps: boolean;
  loadingPools: boolean;
  hasTeam: boolean;
  hideRest: boolean;
  onToggleHideRest: () => void;
  peekLanes: Set<string>;
  onPeekLane: (styleName: string) => void;
  isPlayableComp: (v: Variation) => boolean;
  playableCount: number;
  onSelect: (v: Variation) => void;
  onApplySwap: (outPuuid: string, inPuuid: string) => void;
}) {
  const solo = !tailored && includedTeam.length === 1 && includedTeam[0].isSelf;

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
    return { style, sorted, playable, rest, peek, showRest, vars };
  });

  const jumpTo = (styleName: string) => {
    const target = document.getElementById(styleAnchorId(styleName));
    if (!target) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  const renderCard = (v: Variation, dim: boolean) => {
    const c = cover.get(v.id)!;
    const hint = hints.get(v.id);
    const cores = v.slots.filter(s => s.options.some(o => o.core));
    const flexes = v.slots.filter(s => !s.options.some(o => o.core));
    const lead = (cores[0] ?? v.slots[2]).options[0];
    const counterLabel = compCounterCountLabel(compCountersFor(v.id).length);

    const renderSlot = (role: Role) => {
      const { champion, assignment } = slotPick(v, role, c);
      const cls = !assignment ? (hint ? "sub" : undefined) : assignment.player.isSelf ? "lit me" : "lit";
      return (
        <span key={role} className={cls}>
          <ChampionIcon
            id={champion.championId}
            name={champion.name}
            mode="desktop"
            tip={<ChampTip name={champion.name} player={assignment?.player} />}
          />
        </span>
      );
    };

    const footLeft =
      hint && !dim ? (
        <Tooltip label="Swap teammate to play this comp">
          <span
            className="cp-subhint"
            role="button"
            tabIndex={0}
            onClick={e => {
              e.stopPropagation();
              onApplySwap(hint.out.puuid, hint.inn.puuid);
            }}
            onKeyDown={e => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onApplySwap(hint.out.puuid, hint.inn.puuid);
              }
            }}
          >
            ⇄
            <span>
              Swap <b>{playerLabel(hint.out)}</b> → <b>{playerLabel(hint.inn)}</b> to play this
            </span>
          </span>
        </Tooltip>
      ) : solo ? (
        <small className="cp-card-solo">{soloNote(c)}</small>
      ) : null;

    return (
      <button key={v.id} type="button" className={`cp-var${dim ? " dim" : ""}`} onClick={() => onSelect(v)}>
        <span className="cp-var-art" aria-hidden="true">
          <ChampionArt id={lead.championId} name={lead.name} kind="splash" />
        </span>
        <span className="cp-var-h">
          <strong>{v.name}</strong>
          {tailored ? (
            <span className={`cp-cv${c.count === 5 ? " full" : c.count === 4 ? " near" : ""}`}>{c.count}/5</span>
          ) : null}
        </span>
        <span className="cp-roster">
          <span className="cp-roster-cores">
            {ROLES.filter(r => cores.some(s => s.role === r)).map(renderSlot)}
          </span>
          {flexes.length > 0 && (
            <>
              <span className="cp-roster-sep" aria-hidden="true" />
              <span className="cp-roster-flex">
                {ROLES.filter(r => flexes.some(s => s.role === r)).map(renderSlot)}
              </span>
            </>
          )}
        </span>
        {(footLeft || counterLabel) && (
          <span className="cp-var-foot">
            {footLeft ?? <span />}
            {counterLabel && <span className="cp-counter-count">{counterLabel}</span>}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      <div className="cp-jump-bar" aria-label="Jump to comp style">
        <div className="cp-jump-links">
          {sections.map(({ style, vars }) => (
            <button
              key={style.name}
              type="button"
              style={{ "--tone": style.tone } as React.CSSProperties}
              onClick={() => jumpTo(style.name)}
            >
              <span className="cp-style-dot" aria-hidden="true" />
              {style.name}
              <em>{vars.length}</em>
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
                ? "Only comps our five can play"
                : solo
                  ? "Only comps I can play"
                  : "Only comps we can play"}
              <em>{playableCount}</em>
            </button>
          </Tooltip>
        )}
      </div>

      {loadingPools && hasTeam && <Skeleton label="Loading champion pools" rows={2} height={56} />}

      <div className="cp-styles-stack">
        {sections.map(({ style, sorted, playable, rest, peek, showRest, vars }) => (
          <section
            key={style.name}
            id={styleAnchorId(style.name)}
            className="cp-style-sec"
            style={{ "--tone": style.tone } as React.CSSProperties}
            aria-label={style.name}
          >
            <div className="cp-style-hdr">
              <ChampionArt id={championId(style.art)} name={style.art} kind="splash" />
              <div>
                <h2>{style.name}</h2>
                <p>{style.desc}</p>
              </div>
              <span className="cp-pill">
                {hideRest && canJudgeComps && rest.length
                  ? `${playable.length} of ${sorted.length} comps`
                  : `${sorted.length} ${sorted.length === 1 ? "comp" : "comps"}`}
              </span>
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
                {vars.map(v => renderCard(v, canJudgeComps && showRest && rest.some(r => r.id === v.id)))}
              </div>
            )}

            {hideRest && canJudgeComps && !peek && playable.length > 0 && rest.length > 0 && (
              <button type="button" className="f-more" onClick={() => onPeekLane(style.name)}>
                +{rest.length} hidden · show
              </button>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
