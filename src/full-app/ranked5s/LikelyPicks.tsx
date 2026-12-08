import { memo, useLayoutEffect, useRef } from "react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { RoleIcon } from "../../runes/RoleIcon";
import { ChampionArt } from "../MatchupStrip";
import { NearViewport } from "../NearViewport";
import { Tooltip } from "../ui/Tooltip";
import { canBanRow, chanceText, formatMastery, MASTERY_BADGE, masteryTier, playerName, ROLE_NAMES, type ScoutLink } from "./draft";
import { FitText } from "./FitText";
import type { LikelyRow } from "./likely";
import type { ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

const MOVE_MS = 320;
const APPEAR_MS = 220;
/** `--ui-ease`: element.animate cannot read a custom property. */
const EASE = "cubic-bezier(.2, .7, .2, 1)";

/** Rows slide to their new place; only transform and opacity move. */
function useSlide(rows: LikelyRow[]) {
  const list = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const items = [...(list.current?.children ?? [])].filter(node => node instanceof HTMLElement);
    const before = tops.current;
    tops.current = new Map(items.map(item => [item.dataset.champId ?? "", item.offsetTop]));
    if (!before.size || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const item of items) {
      const was = before.get(item.dataset.champId ?? "");
      const now = tops.current.get(item.dataset.champId ?? "") ?? 0;
      if (was === undefined) item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS, easing: EASE });
      else if (was !== now) item.animate([{ transform: `translateY(${was - now}px)` }, { transform: "none" }], { duration: MOVE_MS, easing: EASE });
    }
  }, [rows]);
  return list;
}

/** How many places each row moved up since the last change; new rows count as still. */
function useMoves(rows: LikelyRow[]): Map<number, number> {
  const last = useRef<{ rows: LikelyRow[]; moves: Map<number, number> }>({ rows, moves: new Map() });
  if (last.current.rows !== rows) {
    const was = new Map(last.current.rows.map((row, i) => [row.championId, i]));
    last.current = { rows, moves: new Map(rows.map((row, i) => [row.championId, (was.get(row.championId) ?? i) - i])) };
  }
  return last.current.moves;
}

type Player = { puuid: string; name: string; role: ScoutRole };

/** Every player behind the row. */
const playersOf = ({ contributors }: LikelyRow, { enemies }: Scouting) => contributors.flatMap(({ puuid, role }): Player[] => {
  const enemy = enemies.find(enemy => enemy.puuid === puuid);
  return enemy ? [{ puuid, name: playerName(enemy), role }] : [];
});

/** Lit when the hovered player feeds the row, dimmed when not; plain otherwise. */
const linkState = (row: LikelyRow, link: ScoutLink | null): RowProps["link"] =>
  (link?.kind !== "player" ? "" : row.contributors.some(({ puuid }) => puuid === link.puuid) ? "on" : "dim");

export function LikelyPicks({ scouting, names, banTurn, busy, onSelect, link = null, onLink = () => {} }: {
  scouting: Scouting; names: ReadonlyMap<number, string>; /** The champion hovered on your ban turn; undefined outside it. */ banTurn?: number; busy: boolean; onSelect: (id: number) => void;
  link?: ScoutLink | null; onLink?: (link: ScoutLink | null) => void;
}) {
  const { likely, allLocked, allyHovers } = scouting;
  const list = useSlide(likely);
  const moves = useMoves(likely);
  const banning = banTurn !== undefined;
  // One callback for the list's whole life, so a draft event renders only the rows it changed.
  const select = useRef(onSelect);
  select.current = onSelect;
  const choose = useRef((id: number) => select.current(id)).current;
  return <section className={`r5-likely${banning ? " is-banning" : ""}`} aria-label="Likely enemy picks">
    <h2>Likely enemy picks</h2>
    {likely.length ? <ol ref={list}>{likely.map((row, i) => {
      const enter = () => onLink({ kind: "pick", championId: row.championId, contributors: row.contributors.map(({ puuid, role }) => ({ puuid, role })) }), leave = () => onLink(null);
      return <li key={row.championId} data-champ-id={row.championId} onPointerEnter={enter} onPointerLeave={leave} onFocus={enter} onBlur={leave}>
        <Row championId={row.championId} place={i + 1} move={moves.get(row.championId) ?? 0} name={names.get(row.championId) ?? "Champion"} players={playersOf(row, scouting)}
          chance={row.chance} winRate={row.winRate} games={row.games} knownResults={row.knownResults} mastery={row.mastery ?? 0} own={allyHovers.has(row.championId)} link={linkState(row, link)}
          enabled={banning && !busy && canBanRow(row.championId, allyHovers)} selected={banTurn === row.championId} onSelect={choose} />
      </li>;
    })}</ol> : <p className="r5-quiet">{allLocked ? "All five enemies locked in" : "Waiting for the enemies' champions"}</p>}
  </section>;
}

type RowProps = Pick<LikelyRow, "championId" | "chance" | "winRate" | "games" | "knownResults" | "mastery"> & {
  place: number; move: number; name: string; players: Player[]; /** Hovered by your team: not yours to ban, but shown as is. */ own: boolean;
  /** Linked to the player hovered in the matrix. */ link: "" | "on" | "dim"; enabled: boolean; selected: boolean; onSelect: (id: number) => void;
};

const Row = memo(function Row({ championId, place, move, name, players, chance, winRate, games, knownResults, mastery, own, link, enabled, selected, onSelect }: RowProps) {
  const badge = mastery >= MASTERY_BADGE ? formatMastery(mastery) : "";
  const reasons = [own && "your team's hover", badge && `${badge} mastery`].filter(Boolean).join(", ");
  // Stays focusable outside your turn, so its reasons can be read; a click then does nothing.
  return <button type="button" className={`r5-pick${link ? ` is-${link}` : ""}`} aria-disabled={!enabled} aria-pressed={selected} aria-label={[name, `${chanceText(chance)} pick chance`, reasons, ...players.map(player => `${player.name} ${ROLE_NAMES[player.role].toLowerCase()}`)].filter(Boolean).join(", ")}
    onClick={() => { if (enabled) onSelect(championId); }}>
    <NearViewport className="r5-pick-art"><ChampionArt id={championId} name="" /></NearViewport>
    <span className="r5-pick-place">{place}</span>
    <ChampionIcon id={championId} mode="desktop" />
    <span className="r5-pick-copy">
      <b><span>{name}</span>
        {badge && <Tooltip label={`${mastery.toLocaleString("en-US")} mastery points`}>
          <span className={["r5-mastery", masteryTier(mastery)].filter(Boolean).join(" ")} aria-hidden="true"><MasteryMark />{badge}</span>
        </Tooltip>}
        {move !== 0 && <span className={`r5-move${move < 0 ? " is-down" : ""}`} aria-hidden="true">{move > 0 ? `+${move}` : move}</span>}
      </b>
      <small>{players.map(player => <span key={player.puuid}><FitText>{player.name}</FitText><RoleIcon role={player.role} size={16} mode="desktop" /></span>)}</small>
    </span>
    <span className="r5-pick-stats"><b>{chanceText(chance)}</b><Record winRate={winRate} games={games} knownResults={knownResults} /></span>
    <u aria-hidden="true" style={{ transform: `scaleX(${chance})` }} />
  </button>;
}, (before, after) => JSON.stringify(before) === JSON.stringify(after));

/** The winged mastery crest silhouette. */
const MasteryMark = () => <svg viewBox="0 0 18 16" width="14" height="13" fill="currentColor" aria-hidden="true">
  <path d="M7.3 2.2h3.4v10L9 14.9 7.3 12.2v-10ZM1 1.4l5 2.2v9.4l-2.5-1.1-.8-2.2 1.5-.7-1.8-.3-.6-2.6 1.8-.7-2.1-.5L1 1.4Zm16 0-5 2.2v9.4l2.5-1.1.8-2.2-1.5-.7 1.8-.3.6-2.6-1.8-.7 2.1-.5.5-3.5Z" />
</svg>;

function Record({ winRate, games, knownResults }: { winRate: number | null; games: number; knownResults: number }) {
  if (!games) return <small>Mastery</small>;
  if (winRate === null) return <small>{games} games</small>;
  const rate = Math.round(winRate * 100);
  return <Tooltip label={`Win rate across available results from multiple queues (${knownResults} of ${games} games)`}>
    <small><em className={rate < 50 ? "is-loss" : ""}>{rate}%</em> in {knownResults}</small>
  </Tooltip>;
}
