import { Tooltip } from "../ui/Tooltip";
import { EMBLEMS, type Emblem, type EmblemStat } from "./emblemData";
import { emblemId } from "./toolsSearch";

const TEXT_ICONS = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/fonts/texticons";
const STAT: Record<EmblemStat, { name: string; icon: string; percent?: boolean }> = {
  hp: { name: "Health", icon: "lol/statsicon/scalehealth" },
  ar: { name: "Armor", icon: "lol/statsicon/scalearmor" },
  mr: { name: "Magic Resist", icon: "lol/statsicon/scalemr" },
  ad: { name: "Attack Damage", icon: "lol/statsicon/scalead", percent: true },
  ap: { name: "Ability Power", icon: "lol/statsicon/scaleap", percent: true },
  as: { name: "Attack Speed", icon: "lol/statsicon/scaleas", percent: true },
  crit: { name: "Critical Strike Chance", icon: "lol/statsicon/scalecrit", percent: true },
  mana: { name: "Mana", icon: "lol/statsicon/scalemana" },
  manaRegen: { name: "Mana Regen", icon: "tft/tft_manaregenicon" },
};

const GROUPS: { kind: Emblem["kind"]; title: string }[] = [
  { kind: "origin", title: "Origin emblems" },
  { kind: "class", title: "Class emblems" },
];

export function EmblemTables({ matches }: { matches: ReadonlySet<string> | undefined }) {
  return <div className="tool-emblems">{GROUPS.map(group => <section key={group.kind} aria-labelledby={`emblems-${group.kind}`}>
    <h3 id={`emblems-${group.kind}`}>{group.title}</h3>
    <table className="tool-table tool-emblem-table" aria-labelledby={`emblems-${group.kind}`}>
      <thead><tr><th>Emblem</th><th>Recipe</th><th>Stats</th><th>Effect</th></tr></thead>
      <tbody>{EMBLEMS.filter(emblem => emblem.kind === group.kind).map(emblem => <tr key={emblem.id} id={emblemId(emblem.id)} data-match={matches?.has(emblemId(emblem.id))}>
        <th scope="row"><span className="tool-emblem-name"><img src={emblem.traitIcon} alt="" />{emblem.name}</span></th>
        <td>{emblem.recipe.length
          ? <span className="tool-emblem-recipe">{emblem.recipe.map(part => <Tooltip key={part.icon} label={part.name}>
            <span tabIndex={0}><img src={part.icon} alt={part.name} /></span>
          </Tooltip>)}</span>
          : <span className="tool-emblem-uncraftable">Not craftable</span>}</td>
        <td><ul className="tool-emblem-stats">{emblem.stats.map(({ stat, value }) => <Tooltip key={stat} label={STAT[stat].name}>
          <li tabIndex={0}><img src={`${TEXT_ICONS}/${STAT[stat].icon}.png`} alt={STAT[stat].name} />{value}{STAT[stat].percent && "%"}</li>
        </Tooltip>)}</ul></td>
        <td>{emblem.effect}</td>
      </tr>)}</tbody>
    </table>
  </section>)}</div>;
}
