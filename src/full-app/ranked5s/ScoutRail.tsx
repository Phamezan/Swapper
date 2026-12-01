import { ChampionArt } from "../MatchupStrip";
import { Skeleton } from "../ui/States";
import { isPending, percent, playerName, rankText, ROLE_NAMES, sourceNote } from "./draft";
import { LikelyPicks } from "./LikelyPicks";
import { expectedChampion, RoleMatrix } from "./RoleMatrix";
import type { RankedScout } from "./types";
import type { LaneOpponent, Scouting } from "./useScouting";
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
    {scouting.picksOver ? <LaneCard lane={scouting.lane} scouting={scouting} names={names} />
      : <LikelyPicks scouting={scouting} names={names} banTurn={banTurn} busy={busy} onSelect={onSelectBan} />}
    {note && <p className="r5-quiet r5-note" role="status">{note}</p>}
  </aside>;
}

function LaneCard({ lane, scouting, names }: { lane: LaneOpponent | null; scouting: Scouting; names: Names }) {
  if (!lane) return <section className="fa-card r5-lane" aria-label="Lane opponent"><h2>Lane opponent</h2><p className="r5-quiet">Choose your role to see your opponent.</p></section>;
  const { enemy, role, championId } = lane;
  const shown = championId || expectedChampion(scouting, enemy.puuid, role);
  const played = scouting.pools[enemy.puuid][role].find(entry => entry.championId === shown);
  return <section className="fa-card r5-lane" aria-label="Lane opponent">
    <h2>Lane opponent</h2>
    <div className={`r5-lane-body${championId ? "" : " is-expected"}`}>
      <span className="r5-lane-art">{shown > 0 && <ChampionArt id={shown} name={names.get(shown) ?? ""} kind="loading" />}</span>
      <div>
        <strong>{championId ? names.get(championId) ?? "Champion" : playerName(enemy)}</strong>
        <span>{championId ? `${playerName(enemy)}, ${rankText(enemy)}` : rankText(enemy)}</span>
        <span>{percent(lane.probability, lane.pinned)}% {ROLE_NAMES[role].toLowerCase()}</span>
        {played && <span>{championId ? "" : `${names.get(shown) ?? "Champion"}, `}{played.games} games{played.winRate === null ? "" : `, ${Math.round(played.winRate * 100)}% wins`}</span>}
      </div>
    </div>
  </section>;
}
