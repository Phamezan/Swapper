import { memo, useLayoutEffect, useRef } from "react";
import { Crown, Target } from "lucide-react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { ChampionArt } from "../MatchupStrip";
import { NearViewport } from "../NearViewport";
import { Tooltip } from "../ui/Tooltip";
import { canBanRow, chanceText, playerName, ROLE_NAMES } from "./draft";
import type { LikelyRow } from "./likely";
import type { Scouting } from "./useScouting";

const MOVE_MS = 320;
const APPEAR_MS = 220;
const EASE = "cubic-bezier(.2,.9,.25,1)";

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
      if (was === undefined) item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS });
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

/** "Example mid 62%" for every player behind the row. */
const playersOf = ({ contributors }: LikelyRow, { enemies, pins }: Scouting) => contributors.flatMap(({ puuid, role, probability }) => {
  const enemy = enemies.find(enemy => enemy.puuid === puuid);
  return enemy ? [`${playerName(enemy)} ${ROLE_NAMES[role].toLowerCase()} ${pins[puuid] === role ? "100%" : chanceText(probability)}`] : [];
}).join(", ");

export function LikelyPicks({ scouting, names, banTurn, busy, onSelect }: {
  scouting: Scouting; names: ReadonlyMap<number, string>; /** The champion hovered on your ban turn; undefined outside it. */ banTurn?: number; busy: boolean; onSelect: (id: number) => void;
}) {
  const { likely, allyHovers } = scouting;
  const list = useSlide(likely);
  const moves = useMoves(likely);
  const banning = banTurn !== undefined;
  // One callback for the list's whole life, so a draft event renders only the rows it changed.
  const select = useRef(onSelect);
  select.current = onSelect;
  const choose = useRef((id: number) => select.current(id)).current;
  return <section className={`fa-card r5-likely${banning ? " is-banning" : ""}`} aria-label="Likely enemy picks">
    <h2>Likely enemy picks</h2>
    {likely.length ? <ol ref={list}>{likely.map((row, i) => <li key={row.championId} data-champ-id={row.championId}>
      <Row championId={row.championId} place={i + 1} move={moves.get(row.championId) ?? 0} name={names.get(row.championId) ?? "Champion"} players={playersOf(row, scouting)}
        chance={row.chance} winRate={row.winRate} games={row.games} strong={row.strong} comfort={row.comfort} own={allyHovers.has(row.championId)}
        enabled={banning && !busy && canBanRow(row.championId, allyHovers)} selected={banTurn === row.championId} onSelect={choose} />
    </li>)}</ol> : <p className="r5-quiet">Waiting for the enemies' champions.</p>}
  </section>;
}

type RowProps = Pick<LikelyRow, "championId" | "chance" | "winRate" | "games" | "strong" | "comfort"> & {
  place: number; move: number; name: string; players: string; /** Hovered by your team. */ own: boolean; enabled: boolean; selected: boolean; onSelect: (id: number) => void;
};

const Row = memo(function Row({ championId, place, move, name, players, chance, winRate, games, strong, comfort, own, enabled, selected, onSelect }: RowProps) {
  const reasons = [own && "your team's hover", strong && "strongest player", comfort && "off comfort"].filter(Boolean).join(", ");
  // Stays focusable outside your turn, so its reasons can be read; a click then does nothing.
  return <button type="button" className={`r5-pick${own ? " is-own" : ""}`} aria-disabled={!enabled} aria-pressed={selected} aria-label={[name, chanceText(chance), reasons, players].filter(Boolean).join(", ")}
    onClick={() => { if (enabled) onSelect(championId); }}>
    <NearViewport className="r5-pick-art"><ChampionArt id={championId} name="" /></NearViewport>
    <span className="r5-pick-place">{place}</span>
    <ChampionIcon id={championId} mode="desktop" />
    <span className="r5-pick-copy">
      <b><span>{name}</span>
        {strong && <Tooltip label="Strongest player"><span className="r5-reason"><Crown size={14} aria-hidden /></span></Tooltip>}
        {comfort && <Tooltip label="Off comfort"><span className="r5-reason"><Target size={14} aria-hidden /></span></Tooltip>}
        {move !== 0 && <span className={`r5-move${move < 0 ? " is-down" : ""}`} aria-hidden="true">{move > 0 ? `+${move}` : move}</span>}
      </b>
      <Tooltip label={players}><small>{players}</small></Tooltip>
    </span>
    <span className="r5-pick-stats"><b>{chanceText(chance)}</b><Record winRate={winRate} games={games} /></span>
    <u aria-hidden="true" style={{ transform: `scaleX(${chance})` }} />
  </button>;
});

function Record({ winRate, games }: { winRate: number | null; games: number }) {
  if (!games) return <small>Mastery</small>;
  const rate = winRate === null ? null : Math.round(winRate * 100);
  return <small>{rate !== null && <em className={rate < 50 ? "is-loss" : ""}>{rate}%</em>} in {games}</small>;
}
