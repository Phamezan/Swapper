import { memo, useLayoutEffect, useRef } from "react";
import { Crown, Target } from "lucide-react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { RoleIcon } from "../../runes/RoleIcon";
import { ChampionArt } from "../MatchupStrip";
import { NearViewport } from "../NearViewport";
import { Tooltip } from "../ui/Tooltip";
import { canBanRow, chanceText, playerName, ROLE_NAMES } from "./draft";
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

export function LikelyPicks({ scouting, names, banTurn, busy, onSelect }: {
  scouting: Scouting; names: ReadonlyMap<number, string>; /** The champion hovered on your ban turn; undefined outside it. */ banTurn?: number; busy: boolean; onSelect: (id: number) => void;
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
    {likely.length ? <ol ref={list}>{likely.map((row, i) => <li key={row.championId} data-champ-id={row.championId}>
      <Row championId={row.championId} place={i + 1} move={moves.get(row.championId) ?? 0} name={names.get(row.championId) ?? "Champion"} players={playersOf(row, scouting)}
        chance={row.chance} winRate={row.winRate} games={row.games} knownResults={row.knownResults} strong={row.strong} comfort={row.comfort} own={allyHovers.has(row.championId)}
        enabled={banning && !busy && canBanRow(row.championId, allyHovers)} selected={banTurn === row.championId} onSelect={choose} />
    </li>)}</ol> : <p className="r5-quiet">{allLocked ? "All five enemies locked in" : "Waiting for the enemies' champions"}</p>}
  </section>;
}

type RowProps = Pick<LikelyRow, "championId" | "chance" | "winRate" | "games" | "knownResults" | "strong" | "comfort"> & {
  place: number; move: number; name: string; players: Player[]; /** Hovered by your team. */ own: boolean; enabled: boolean; selected: boolean; onSelect: (id: number) => void;
};

const Row = memo(function Row({ championId, place, move, name, players, chance, winRate, games, knownResults, strong, comfort, own, enabled, selected, onSelect }: RowProps) {
  const reasons = [own && "your team's hover", strong && "strongest player", comfort && "off comfort"].filter(Boolean).join(", ");
  // Stays focusable outside your turn, so its reasons can be read; a click then does nothing.
  return <button type="button" className={`r5-pick${own ? " is-own" : ""}${strong ? " is-strong" : ""}`} aria-disabled={!enabled} aria-pressed={selected} aria-label={[name, `${chanceText(chance)} pick chance`, reasons, ...players.map(player => `${player.name} ${ROLE_NAMES[player.role].toLowerCase()}`)].filter(Boolean).join(", ")}
    onClick={() => { if (enabled) onSelect(championId); }}>
    <NearViewport className="r5-pick-art"><ChampionArt id={championId} name="" /></NearViewport>
    <span className="r5-pick-place">{place}</span>
    <ChampionIcon id={championId} mode="desktop" />
    <span className="r5-pick-copy">
      <b><span>{name}</span>
        {own && <span className="r5-own-tag" aria-hidden="true">Team hover</span>}
        {strong && <Tooltip label="Strongest player"><span className="r5-reason"><Crown size={16} aria-hidden /></span></Tooltip>}
        {comfort && <Tooltip label="Off comfort"><span className="r5-reason"><Target size={16} aria-hidden /></span></Tooltip>}
        {move !== 0 && <span className={`r5-move${move < 0 ? " is-down" : ""}`} aria-hidden="true">{move > 0 ? `+${move}` : move}</span>}
      </b>
      <small>{players.map(player => <span key={player.puuid}><FitText>{player.name}</FitText><RoleIcon role={player.role} size={16} mode="desktop" /></span>)}</small>
    </span>
    <span className="r5-pick-stats"><b>{chanceText(chance)}</b><Record winRate={winRate} games={games} knownResults={knownResults} /></span>
    <u aria-hidden="true" style={{ transform: `scaleX(${chance})` }} />
  </button>;
}, (before, after) => JSON.stringify(before) === JSON.stringify(after));

function Record({ winRate, games, knownResults }: { winRate: number | null; games: number; knownResults: number }) {
  if (!games) return <small>Mastery</small>;
  if (winRate === null) return <small>{games} games</small>;
  const rate = Math.round(winRate * 100);
  return <Tooltip label={`Win rate across available results from multiple queues (${knownResults} of ${games} games)`}>
    <small><em className={rate < 50 ? "is-loss" : ""}>{rate}%</em> in {knownResults}</small>
  </Tooltip>;
}
