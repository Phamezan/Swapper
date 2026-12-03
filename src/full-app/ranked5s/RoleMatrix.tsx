import { ChampionIcon } from "../../runes/ChampionIcon";
import { RankCrest } from "../../runes/RankCrest";
import { RoleIcon } from "../../runes/RoleIcon";
import { ROLES } from "../championsModel";
import { ChampionArt } from "../MatchupStrip";
import { NearViewport } from "../NearViewport";
import { playerName, rankCrest, rankText, ROLE_NAMES, sharePercent, type MatrixRow } from "./draft";
import { EnemyFlyout, RoleFlyout } from "./EnemyFlyout";
import { FitText } from "./FitText";
import type { ScoutEnemy, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

type Names = ReadonlyMap<number, string>;

/** The roles each player played, most played first, as slanted slices; a cell opens its champions. Nothing in the cells follows the draft. */
export function RoleMatrix({ scouting, names }: { scouting: Scouting; names: Names }) {
  return <section className="r5-matrix" aria-label="Enemy roles">
    <h2>Enemy roles</h2>
    {scouting.matrix.map(row => <div key={row.enemy.puuid} className="r5-row" role="group" aria-label={playerName(row.enemy)}>
      <Player enemy={row.enemy} scouting={scouting} names={names} />
      <div className="r5-strip"><Cells row={row} scouting={scouting} names={names} /></div>
    </div>)}
  </section>;
}

function Player({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  return <EnemyFlyout enemy={enemy} scouting={scouting} names={names} side="left">
    <button type="button" className="r5-name"><b><FitText>{playerName(enemy)}</FitText></b><small><RankCrest tier={rankCrest(enemy)} size={16} mode="desktop" /><FitText>{rankText(enemy)}</FitText></small></button>
  </EnemyFlyout>;
}

function Cells({ row, scouting, names }: { row: MatrixRow; scouting: Scouting; names: Names }) {
  const [hero, ...off] = ROLES.filter(role => row.shares[role] > 0).sort((a, b) => row.shares[b] - row.shares[a]);
  if (!hero) return <p className="r5-none">No role history</p>;
  const cell = (role: ScoutRole, kind: CellKind) => <Cell key={role} row={row} role={role} kind={kind} scouting={scouting} names={names} />;
  // Up to two off-roles stand full height; beyond that they stack in pairs, read column by column.
  const tall = off.length > 2 ? off.length % 2 : off.length;
  const pairs = [off.slice(tall, tall + 2), off.slice(tall + 2)].filter(pair => pair.length);
  return <>
    {cell(hero, "is-hero")}
    {off.slice(0, tall).map(role => cell(role, "is-tall"))}
    {pairs.map(pair => <span key={pair[0]} className="r5-pair">{pair.map(role => cell(role, "is-stacked"))}</span>)}
  </>;
}

type CellKind = "is-hero" | "is-tall" | "is-stacked";

function Cell({ row: { enemy, shares, champions }, role, kind, scouting, names }: { row: MatrixRow; role: ScoutRole; kind: CellKind; scouting: Scouting; names: Names }) {
  const share = shares[role], champion = champions[role], value = sharePercent(share);
  const label = [`${playerName(enemy)} ${ROLE_NAMES[role]} ${value}`, champion && names.get(champion)].filter(Boolean).join(", ");
  return <RoleFlyout enemy={enemy} role={role} share={share} scouting={scouting} names={names}>
    <button type="button" aria-label={label} className={`r5-cell ${kind}`}>
      {champion > 0 && (kind === "is-stacked" ? <span className="r5-cell-art"><ChampionIcon id={champion} mode="desktop" /></span>
        : <NearViewport className="r5-cell-art"><ChampionArt id={champion} name="" /></NearViewport>)}
      <span className="r5-cell-role"><RoleIcon role={role} size={kind === "is-hero" ? 16 : 14} mode="desktop" /><b aria-hidden="true">{value}</b></span>
      {kind === "is-hero" && <u aria-hidden="true" style={{ transform: `scaleX(${share})` }} />}
    </button>
  </RoleFlyout>;
}
