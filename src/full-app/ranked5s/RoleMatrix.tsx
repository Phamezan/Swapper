import { ChampionIcon } from "../../runes/ChampionIcon";
import { RankCrest } from "../../runes/RankCrest";
import { RoleIcon } from "../../runes/RoleIcon";
import { ChampionArt } from "../MatchupStrip";
import { NearViewport } from "../NearViewport";
import { formatMastery, heroChampion, matrixMiniCards, playerName, rankCrest, rankText, ROLE_NAMES, sharePercent, type MatrixRow, type MiniCard, type ScoutLink } from "./draft";
import { EnemyFlyout, RoleFlyout } from "./EnemyFlyout";
import { FitText } from "./FitText";
import type { ScoutEnemy, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

type Names = ReadonlyMap<number, string>;
/** The card a hovered pick points at in this row. */
type Lit = { championId: number; role: ScoutRole } | null;
type Card = { kind: "hero" | MiniCard["kind"]; role: ScoutRole; championId: number };

/** Each player's main role on art, beside up to four small cards: off-roles first, then more of the main role. A card opens its champions. Nothing in the cells follows the draft. */
export function RoleMatrix({ scouting, names, link = null, onLink = () => {} }: { scouting: Scouting; names: Names; link?: ScoutLink | null; onLink?: (link: ScoutLink | null) => void }) {
  return <section className="r5-matrix" aria-label="Enemy roles">
    <h2>Enemy roles</h2>
    {scouting.matrix.map(row => {
      const { puuid } = row.enemy;
      const tie = link?.kind === "pick" ? link.contributors.find(player => player.puuid === puuid) : undefined;
      const lit = link?.kind === "pick" && tie ? { championId: link.championId, role: tie.role } : null;
      const state = link?.kind !== "pick" ? "" : tie ? " is-on" : " is-dim";
      const enter = () => onLink({ kind: "player", puuid }), leave = () => onLink(null);
      return <div key={puuid} className={`r5-row${state}`} role="group" aria-label={playerName(row.enemy)} onPointerEnter={enter} onPointerLeave={leave} onFocus={enter} onBlur={leave}>
        <Player enemy={row.enemy} scouting={scouting} names={names} />
        <div className="r5-strip"><Cards row={row} scouting={scouting} names={names} lit={lit} /></div>
      </div>;
    })}
  </section>;
}

function Player({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  return <EnemyFlyout enemy={enemy} scouting={scouting} names={names} side="left">
    <button type="button" className="r5-name"><b><FitText>{playerName(enemy)}</FitText></b><small><RankCrest tier={rankCrest(enemy)} size={16} mode="desktop" /><FitText>{rankText(enemy)}</FitText></small></button>
  </EnemyFlyout>;
}

/** The champion first, else the role of a card that stands for a role. */
function litIndex(cards: Card[], lit: Lit): number {
  if (!lit) return -1;
  const byChampion = cards.findIndex(card => lit.championId > 0 && card.championId === lit.championId);
  return byChampion >= 0 ? byChampion : cards.findIndex(card => card.kind !== "main-pool" && card.role === lit.role);
}

function Cards({ row, scouting, names, lit }: { row: MatrixRow; scouting: Scouting; names: Names; lit: Lit }) {
  if (!row.main) return <p className="r5-none">No role history</p>;
  const minis = matrixMiniCards(row, scouting.pools);
  const hero: Card = { kind: "hero", role: row.main, championId: heroChampion(row) };
  const on = litIndex([hero, ...minis], lit);
  return <>
    <Hero row={row} role={hero.role} championId={hero.championId} on={on === 0} scouting={scouting} names={names} />
    {minis.length > 0 && <div className="r5-off-grid">
      {minis.map((card, i) => <Mini key={`${card.kind}:${card.role}:${card.championId}`} row={row} card={card} on={on === i + 1} scouting={scouting} names={names} />)}
    </div>}
  </>;
}

function Hero({ row: { enemy, shares }, role, championId, on, scouting, names }: { row: MatrixRow; role: ScoutRole; championId: number; on: boolean; scouting: Scouting; names: Names }) {
  const share = shares[role], value = sharePercent(share), name = championId > 0 ? names.get(championId) : undefined;
  const label = [`${playerName(enemy)} ${ROLE_NAMES[role]} ${value}`, name].filter(Boolean).join(", ");
  return <RoleFlyout enemy={enemy} role={role} share={share} scouting={scouting} names={names}>
    <button type="button" aria-label={label} className={`r5-cell is-hero${on ? " is-on" : ""}`}>
      {championId > 0 && <NearViewport className="r5-cell-art"><ChampionArt id={championId} name="" /></NearViewport>}
      <span className="r5-cell-role"><RoleIcon role={role} size={16} mode="desktop" /><b aria-hidden="true">{value}</b></span>
      <small aria-hidden="true">{ROLE_NAMES[role]}</small>
    </button>
  </RoleFlyout>;
}

/** Games in the main role, else the card's season games, else compact mastery. */
const poolReadout = ({ games, mastery }: MiniCard) => (games > 0 ? [`${games}g`, `${games} game${games === 1 ? "" : "s"}`] : mastery > 0 ? [formatMastery(mastery, 1), `${formatMastery(mastery, 1)} mastery`] : ["", ""]);

function Mini({ row: { enemy, shares }, card, on, scouting, names }: { row: MatrixRow; card: MiniCard; on: boolean; scouting: Scouting; names: Names }) {
  const { kind, role, championId } = card;
  const [readout, spoken] = kind === "off-role" ? [sharePercent(card.share), ""] : poolReadout(card);
  const head = `${playerName(enemy)} ${ROLE_NAMES[role]}${kind === "off-role" ? ` ${readout}` : ""}`;
  const label = [head, championId > 0 && names.get(championId), spoken].filter(Boolean).join(", ");
  return <RoleFlyout enemy={enemy} role={role} share={shares[role]} scouting={scouting} names={names}>
    <button type="button" aria-label={label} className={`r5-cell is-mini is-${kind}${on ? " is-on" : ""}`}>
      {championId > 0 ? <ChampionIcon id={championId} mode="desktop" /> : <span className="r5-mini-blank" />}
      <RoleIcon role={role} size={12} mode="desktop" />
      {kind === "off-role" ? <b aria-hidden="true">{readout}</b> : <small aria-hidden="true">{readout}</small>}
    </button>
  </RoleFlyout>;
}
