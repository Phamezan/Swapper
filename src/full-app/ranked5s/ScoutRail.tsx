import { useState } from "react";
import { Skeleton } from "../ui/States";
import { isPending, sourceNote, type ScoutLink } from "./draft";
import { LikelyPicks } from "./LikelyPicks";
import { RoleMatrix } from "./RoleMatrix";
import type { RankedScout } from "./types";
import type { Scouting } from "./useScouting";
import "./rail.css";

type Names = ReadonlyMap<number, string>;

/** The scouting column of a Ranked 5s draft. */
export function ScoutRail({ scout, failed, scouting, names, banTurn, busy, onSelectBan }: {
  scout: RankedScout | null; failed: boolean; scouting: Scouting | null; names: Names; banTurn?: number; busy: boolean; onSelectBan: (id: number) => void;
}) {
  // What the pointer links across the two halves; cleared on leave.
  const [hovered, setLink] = useState<ScoutLink | null>(null);
  if (!scouting) return <aside className="r5-rail" aria-label="Enemy scouting"><section className="r5-empty">
    {failed ? <p className="r5-quiet">Enemy scouting isn't available for this draft</p>
      : scout && !isPending(scout) ? <p className="r5-quiet">Waiting for the enemies' names</p>
      : <Skeleton label="Looking up the enemies" rows={5} height={54} />}
  </section></aside>;
  // A pick that left the list under the pointer never sends its leave.
  const link = hovered?.kind === "pick" && !scouting.likely.some(row => row.championId === hovered.championId) ? null : hovered;
  const note = scout ? sourceNote(scout) : "";
  return <aside className="r5-rail" aria-label="Enemy scouting">
    <RoleMatrix scouting={scouting} names={names} link={link} onLink={setLink} />
    <LikelyPicks scouting={scouting} names={names} banTurn={banTurn} busy={busy} onSelect={onSelectBan} link={link} onLink={setLink} />
    {note && <p className="r5-quiet r5-note" role="status">{note}</p>}
  </aside>;
}
