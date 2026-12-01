import { ChampionIcon } from "../../runes/ChampionIcon";
import { ROLES } from "../championsModel";
import { ChampionArt } from "../MatchupStrip";
import { Tooltip } from "../ui/Tooltip";
import { heat, MIN_SHOWN, percent, playerName, rankText, ROLE_NAMES } from "./draft";
import { EnemyFlyout } from "./EnemyFlyout";
import { limitMet } from "./history";
import type { ScoutEnemy, ScoutMet, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

type Names = ReadonlyMap<number, string>;
const HEADINGS: Record<ScoutRole, string> = { top: "Top", jungle: "Jng", mid: "Mid", adc: "Bot", support: "Sup" };
const QUEUE_NAMES: Record<ScoutMet["queue"], string> = { ranked5s: "Ranked 5s", flex: "Flex", solo: "Solo queue", normal: "Normal" };
/** A cell's art at no chance at all; it reaches full brightness at 100%. */
const MIN_OPACITY = 0.4;
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export function RoleMatrix({ scouting, names }: { scouting: Scouting; names: Names }) {
  return <section className="fa-card r5-matrix" aria-label="Enemy roles">
    <div className="r5-row is-head" aria-hidden="true"><span>Enemy</span>{ROLES.map(role => <span key={role}>{HEADINGS[role]}</span>)}</div>
    {scouting.enemies.map(enemy => <div key={enemy.puuid} className={`r5-row${scouting.locks[enemy.puuid] ? " is-locked" : ""}`} role="group" aria-label={playerName(enemy)}>
      <Player enemy={enemy} scouting={scouting} names={names} />
      {ROLES.map(role => <Cell key={role} enemy={enemy} role={role} scouting={scouting} />)}
    </div>)}
  </section>;
}

function Player({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const { shown, more } = limitMet(enemy.met);
  return <div className="r5-player">
    <EnemyFlyout enemy={enemy} scouting={scouting} names={names} side="left">
      <button type="button" className="r5-name"><b>{playerName(enemy)}</b><small>{rankText(enemy)}</small></button>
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

/** The champion to expect there: the locked one, else the most played one that is still open. */
export function expectedChampion(scouting: Scouting, puuid: string, role: ScoutRole): number {
  return scouting.locks[puuid] || scouting.pools[puuid]?.[role].find(entry => !scouting.gone.has(entry.championId))?.championId || 0;
}

function Cell({ enemy, role, scouting }: { enemy: ScoutEnemy; role: ScoutRole; scouting: Scouting }) {
  const { puuid } = enemy;
  const chance = scouting.odds[puuid][role];
  const pinned = scouting.pins[puuid] === role;
  const shown = pinned || chance >= MIN_SHOWN;
  const value = percent(chance, pinned);
  const champion = shown ? expectedChampion(scouting, puuid, role) : 0;
  const classes = ["r5-cell", shown ? heat(chance) : "is-low", scouting.best[puuid] === role && "is-best", pinned && "is-pinned"].filter(Boolean).join(" ");
  return <button type="button" className={classes} aria-pressed={pinned} aria-label={`${playerName(enemy)} ${ROLE_NAMES[role]} ${value}%`} onClick={() => scouting.pin(puuid, role)}>
    {champion > 0 && <span className="r5-cell-art" style={{ opacity: MIN_OPACITY + chance * (1 - MIN_OPACITY) }}><ChampionArt id={champion} name="" kind="loading" /></span>}
    {shown && <><b aria-hidden="true">{value}%</b><u aria-hidden="true" style={{ transform: `scaleX(${chance})` }} /></>}
  </button>;
}
