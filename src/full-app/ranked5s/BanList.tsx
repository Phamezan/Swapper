import { useLayoutEffect, useRef } from "react";
import { Crown, Target } from "lucide-react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { Tooltip } from "../ui/Tooltip";
import type { BanRow } from "./bans";
import { percent, playerName, ROLE_NAMES } from "./draft";
import type { Scouting } from "./useScouting";

const MOVE_MS = 320;
const APPEAR_MS = 220;
const EASE = "cubic-bezier(.2,.9,.25,1)";

/** Rows slide to their new place; only transform and opacity move. */
function useSlide(rows: BanRow[]) {
  const list = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const items = [...(list.current?.children ?? [])].filter(node => node instanceof HTMLElement);
    const before = tops.current;
    tops.current = new Map(items.map(item => [item.dataset.champId ?? "", item.offsetTop]));
    if (!before.size || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const item of items) {
      const was = before.get(item.dataset.champId ?? "");
      if (was === undefined) item.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APPEAR_MS });
      else if (was !== item.offsetTop) item.animate([{ transform: `translateY(${was - item.offsetTop}px)` }, { transform: "none" }], { duration: MOVE_MS, easing: EASE });
    }
  }, [rows]);
  return list;
}

/** How many places each row moved up since the last change; new rows count as still. */
function useMoves(rows: BanRow[]): Map<number, number> {
  const last = useRef<{ rows: BanRow[]; moves: Map<number, number> }>({ rows, moves: new Map() });
  if (last.current.rows !== rows) {
    const was = last.current.rows.map(row => row.championId);
    const moved = (id: number, i: number) => (was.includes(id) ? was.indexOf(id) - i : 0);
    last.current = { rows, moves: new Map(rows.map((row, i) => [row.championId, moved(row.championId, i)])) };
  }
  return last.current.moves;
}

export function BanList({ scouting, names, banTurn, busy, onSelect }: {
  scouting: Scouting; names: ReadonlyMap<number, string>; /** The champion hovered on your ban turn; undefined outside it. */ banTurn?: number; busy: boolean; onSelect: (id: number) => void;
}) {
  const { bans } = scouting;
  const list = useSlide(bans);
  const moves = useMoves(bans);
  const banning = banTurn !== undefined;
  return <section className="fa-card r5-bans" aria-label="Best bans">
    <h2>{banning ? "Choose your ban" : "Best bans"}</h2>
    {bans.length ? <ol ref={list}>{bans.map((row, i) => <li key={row.championId} data-champ-id={row.championId}>
      <Row row={row} place={i + 1} move={moves.get(row.championId) ?? 0} name={names.get(row.championId) ?? "Champion"} scouting={scouting}
        enabled={banning && !busy} selected={banTurn === row.championId} onSelect={onSelect} />
    </li>)}</ol> : <p className="r5-quiet">Waiting for the enemies' champions.</p>}
  </section>;
}

function Row({ row, place, move, name, scouting, enabled, selected, onSelect }: {
  row: BanRow; place: number; move: number; name: string; scouting: Scouting; enabled: boolean; selected: boolean; onSelect: (id: number) => void;
}) {
  const players = row.contributors.flatMap(({ puuid, role, probability }) => {
    const enemy = scouting.enemies.find(enemy => enemy.puuid === puuid);
    return enemy ? [`${playerName(enemy)} ${ROLE_NAMES[role].toLowerCase()} ${percent(probability, scouting.pins[puuid] === role)}%`] : [];
  }).join(", ");
  const reasons = [row.strong && "strongest player", row.comfort && "off comfort"].filter(Boolean).join(", ");
  // Stays focusable outside your turn, so its reasons can be read; a click then does nothing.
  return <button type="button" className="r5-ban" aria-disabled={!enabled} aria-pressed={selected} aria-label={[name, reasons, players].filter(Boolean).join(", ")}
    onClick={() => { if (enabled) onSelect(row.championId); }}>
    <span className="r5-ban-place">{place}</span>
    <ChampionIcon id={row.championId} mode="desktop" />
    <span className="r5-ban-copy">
      <b>{name}
        {row.strong && <Tooltip label="Strongest player"><span className="r5-reason is-strong"><Crown size={14} aria-hidden /></span></Tooltip>}
        {row.comfort && <Tooltip label="Off comfort"><span className="r5-reason"><Target size={14} aria-hidden /></span></Tooltip>}
        {move !== 0 && <span className="r5-move" aria-hidden="true">{move > 0 ? `+${move}` : move}</span>}
      </b>
      <small>{players}</small>
    </span>
    <span className="r5-ban-stats">{row.winRate === null ? "" : `${Math.round(row.winRate * 100)}%`}<small>{row.games > 0 ? `${row.games} games` : ""}</small></span>
  </button>;
}
