import { ChampionIcon } from "../../runes/ChampionIcon";
import { RankCrest } from "../../runes/RankCrest";
import { ROLES } from "../championsModel";
import { ChampionArt } from "../MatchupStrip";
import { Tooltip } from "../ui/Tooltip";
import { heat, playerName, rankCrest, rankText, ROLE_NAMES, sharePercent, type MatrixRow } from "./draft";
import { EnemyFlyout, RoleFlyout } from "./EnemyFlyout";
import { FitText } from "./FitText";
import { HelmetIcon } from "./HelmetIcon";
import { limitMet } from "./history";
import type { ScoutEnemy, ScoutMet, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

type Names = ReadonlyMap<number, string>;
const HEADINGS: Record<ScoutRole, string> = { top: "Top", jungle: "Jng", mid: "Mid", adc: "Bot", support: "Sup" };
const QUEUE_NAMES: Record<ScoutMet["queue"], string> = { ranked5s: "Ranked 5s", flex: "Flex", solo: "Solo queue", normal: "Normal" };
/** A cell's art at no share at all; it reaches full brightness at 100%. */
const MIN_OPACITY = 0.4;
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** Where each player's games were; a cell opens its champions. Nothing in the cells follows the draft. */
export function RoleMatrix({ scouting, names }: { scouting: Scouting; names: Names }) {
  return <section className="fa-card r5-matrix" aria-label="Enemy roles">
    <div className="r5-row is-head" aria-hidden="true"><span>Enemy</span>{ROLES.map(role => <span key={role}>{HEADINGS[role]}</span>)}</div>
    {scouting.matrix.map(row => <div key={row.enemy.puuid} className="r5-row" role="group" aria-label={playerName(row.enemy)}>
      <Player enemy={row.enemy} scouting={scouting} names={names} />
      {ROLES.map(role => <Cell key={role} row={row} role={role} scouting={scouting} names={names} />)}
    </div>)}
  </section>;
}

function Player({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const { shown, more } = limitMet(enemy.met);
  return <div className="r5-player">
    <EnemyFlyout enemy={enemy} scouting={scouting} names={names} side="left">
      <button type="button" className="r5-name"><b><FitText>{playerName(enemy)}</FitText></b><small><RankCrest tier={rankCrest(enemy)} size={16} mode="desktop" /><FitText>{rankText(enemy)}</FitText></small></button>
    </EnemyFlyout>
    {shown.length > 0 && <div className="r5-met" role="list" aria-label="Played before">
      {shown.map((met, i) => <MetBadge key={`${met.at}-${i}`} met={met} names={names} />)}
      {more > 0 && <span role="listitem" className="r5-met-more">+{more}</span>}
    </div>}
  </div>;
}

function MetBadge({ met, names }: { met: ScoutMet; names: Names }) {
  const where = met.role ? ` ${ROLE_NAMES[met.role].toLowerCase()}` : "";
  const label = `${names.get(met.championId) ?? "Champion"}${where}, ${met.youWon ? "you won" : "you lost"}, ${date.format(met.at)}, ${QUEUE_NAMES[met.queue]}`;
  return <Tooltip label={label}>
    <span role="listitem" tabIndex={0} aria-label={label} className={`r5-met-badge ${met.youWon ? "is-won" : "is-lost"}`}><ChampionIcon id={met.championId} mode="desktop" /></span>
  </Tooltip>;
}

function Cell({ row: { enemy, shares, champions, main }, role, scouting, names }: { row: MatrixRow; role: ScoutRole; scouting: Scouting; names: Names }) {
  const share = shares[role], champion = champions[role], value = sharePercent(share);
  const label = [`${playerName(enemy)} ${ROLE_NAMES[role]} ${value}`, champion && names.get(champion)].filter(Boolean).join(", ");
  const classes = ["r5-cell", share ? heat(share) : "is-empty", role === main && "is-best"].filter(Boolean).join(" ");
  const content = <>
    {champion ? <span className="r5-cell-art" style={{ opacity: MIN_OPACITY + share * (1 - MIN_OPACITY) }}><ChampionArt id={champion} name="" kind="loading" /></span> : <HelmetIcon />}
    <b aria-hidden="true">{value}</b>
    <u aria-hidden="true" style={{ transform: `scaleX(${share})` }} />
  </>;
  if (!share) return <span role="img" aria-label={label} className={classes}>{content}</span>;
  return <RoleFlyout enemy={enemy} role={role} share={share} scouting={scouting} names={names}>
    <button type="button" aria-label={label} className={classes}>{content}</button>
  </RoleFlyout>;
}
