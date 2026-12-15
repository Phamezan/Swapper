import { Tooltip } from "../ui/Tooltip";
import { EMBLEMS, type Emblem } from "./emblemData";
import { STATS as STAT } from "./model";
import { STAT_ICONS } from "./statIcons";
import { emblemId } from "./toolsSearch";

const GROUPS: { kind: Emblem["kind"]; title: string }[] = [
  { kind: "origin", title: "Origin emblems" },
  { kind: "class", title: "Class emblems" },
];

export function EmblemTables({ matches }: { matches: ReadonlySet<string> | undefined }) {
  return <div className="tool-emblems">{GROUPS.map(group => <section key={group.kind} aria-labelledby={`emblems-${group.kind}`}>
    <h3 tabIndex={-1} id={`emblems-${group.kind}`}>{group.title}</h3>
    <table className="tool-table tool-emblem-table" aria-labelledby={`emblems-${group.kind}`}>
      <thead><tr><th>Emblem</th><th>Recipe</th><th>Stats</th><th>Effect</th></tr></thead>
      <tbody>{EMBLEMS.filter(emblem => emblem.kind === group.kind).map(emblem => <tr key={emblem.id} id={emblemId(emblem.id)} data-match={matches?.has(emblemId(emblem.id))}>
        <th scope="row"><span className="tool-emblem-name"><img src={emblem.traitIcon} alt="" />{emblem.name}</span></th>
        <td>{emblem.recipe.length
          ? <span className="tool-emblem-recipe">{emblem.recipe.map(part => <Tooltip key={part.icon} label={part.name}>
            <span tabIndex={0}><img src={part.icon} alt={part.name} /></span>
          </Tooltip>)}</span>
          : <span className="tool-emblem-uncraftable">Not craftable</span>}</td>
        <td><ul className="tool-emblem-stats" aria-label="Emblem stats">{emblem.stats.map(({ stat, value }) => {
          const text = `${value}${STAT[stat].percent ? "%" : ""}`;
          return <Tooltip key={stat} label={STAT[stat].name}>
            <li tabIndex={0} aria-label={`${STAT[stat].name} ${text}`}><img src={STAT_ICONS[stat]} alt="" aria-hidden />{text}</li>
          </Tooltip>;
        })}</ul></td>
        <td>{emblem.effect}</td>
      </tr>)}</tbody>
    </table>
  </section>)}</div>;
}
