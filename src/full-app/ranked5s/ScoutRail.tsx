import { Skeleton } from "../ui/States";
import { isPending, sourceNote } from "./draft";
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
  if (!scouting) return <aside className="r5-rail" aria-label="Enemy scouting"><section className="fa-card r5-empty">
    {failed ? <p className="r5-quiet">Enemy scouting isn't available for this draft.</p>
      : scout && !isPending(scout) ? <p className="r5-quiet">Waiting for the enemies' names.</p>
      : <Skeleton label="Looking up the enemies" rows={5} height={54} />}
  </section></aside>;
  const note = scout ? sourceNote(scout) : "";
  return <aside className="r5-rail" aria-label="Enemy scouting">
    <RoleMatrix scouting={scouting} names={names} />
    <LikelyPicks scouting={scouting} names={names} banTurn={banTurn} busy={busy} onSelect={onSelectBan} />
    {note && <p className="r5-quiet r5-note" role="status">{note}</p>}
  </aside>;
}
