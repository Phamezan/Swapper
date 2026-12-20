import { Fragment, useMemo, useState } from "react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { buildStatGroups, filterStatGroups, type MatchPlayer, type StatRow, type StatValue } from "../MatchDetailModel";
import { SearchField } from "@/components/ui/search-field";
import { fmtCount } from "../ui/format";
import { Tooltip } from "../ui/Tooltip";

function format(value: StatValue, kind: StatRow["format"]) {
  if (value == null) return "–";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (kind === "ratio") return value.toFixed(2);
  if (kind === "time") return `${Math.floor(Math.round(value) / 60)}:${String(Math.round(value) % 60).padStart(2, "0")}`;
  return Number.isInteger(value) ? fmtCount(value) : value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function Stats({ players, name }: { players: MatchPlayer[]; name: (id: number) => string }) {
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const columns = useMemo(() => [...players].sort((a, b) => a.teamId - b.teamId || a.participantId - b.participantId), [players]);
  const groups = useMemo(() => buildStatGroups(columns), [columns]);
  const filtered = useMemo(() => filterStatGroups(groups, search), [groups, search]);
  const count = filtered.reduce((n, group) => n + group.rows.length, 0);
  const toggle = (label: string) => setCollapsed(old => { const next = new Set(old); if (next.has(label)) next.delete(label); else next.add(label); return next; });
  return <section className="md-stats ui-card" aria-label="All player stats">
    <header className="md-view-heading">
      <div><h2>Player statistics</h2><p><span>Row leaders are marked</span>{" "}<span>Higher totals, fewer deaths</span>{" "}<span>“–” means unavailable</span></p></div>
      <SearchField wrapperClassName="md-stat-search" placeholder="Search a stat" aria-label="Search a stat" value={search} onChange={e => setSearch(e.target.value)} onClear={() => setSearch("")} clearOnEscape />
    </header>
    <div className="md-stats-meta" aria-live="polite"><span>{count} {count === 1 ? "stat" : "stats"}{search.trim() ? ` matching “${search.trim()}”` : ` across ${groups.length} groups`}</span><span className="md-own-key">Your column</span></div>
    <div className="md-stats-scroll" tabIndex={0} role="region" aria-label="Player statistics table">
      <table className="md-stats-table">
        <caption className="md-sr-only">Stats grouped by team. Tied leaders share a highlight. Uniform or incomplete rows have no leader.</caption>
        <colgroup><col className="md-label-col" />{columns.map(p => <col key={p.participantId} />)}</colgroup>
        <thead>
          <tr className="md-stats-sides"><th scope="col">Match statistics</th>{[100, 200].map(id => {
            const size = columns.filter(p => p.teamId === id).length;
            return size ? <th scope="colgroup" colSpan={size} key={id} className={id === 100 ? "is-blue" : "is-red"}>{id === 100 ? "Blue" : "Red"} team</th> : null;
          })}</tr>
          <tr className="md-stats-portraits"><th scope="col">{columns.length} players <small>Compare the whole match</small></th>{columns.map((p, i) => <Tooltip key={p.participantId} label={`${name(p.championId)}${p.me ? ", You" : ""}`}><th scope="col" className={`${p.me ? "is-me" : ""} ${i > 0 && p.teamId !== columns[i - 1].teamId ? "md-side-start" : ""}`}>
            <ChampionIcon id={p.championId} mode="desktop" /><span>{name(p.championId)}</span><small>{p.me ? "You" : p.role === "adc" ? "Bot" : p.role.charAt(0).toUpperCase() + p.role.slice(1)}</small>
          </th></Tooltip>)}</tr>
        </thead>
        {filtered.map(group => {
          const open = !!search.trim() || !collapsed.has(group.label);
          const id = `md-group-${group.label.replace(/\W+/g, "-")}`;
          return <Fragment key={group.label}><tbody className="md-stats-group"><tr><th colSpan={columns.length + 1}>
            <button onClick={() => toggle(group.label)} aria-expanded={open} aria-controls={id} disabled={!!search.trim()}><span aria-hidden>{open ? "−" : "+"}</span>{group.label}<small>{group.rows.length}</small></button>
          </th></tr></tbody><tbody id={id} hidden={!open}>{group.rows.map(row => <tr key={row.key}>
            <Tooltip label={row.key}><th scope="row">{row.label}</th></Tooltip>{row.values.map((v, i) => <td key={columns[i].participantId} className={`${columns[i].me ? "is-me" : ""} ${row.leaders.includes(i) ? "is-best" : ""} ${i > 0 && columns[i].teamId !== columns[i - 1].teamId ? "md-side-start" : ""}`}>
              {format(v, row.format)}{row.leaders.includes(i) && <span className="md-sr-only"> (row leader)</span>}
            </td>)}
          </tr>)}</tbody></Fragment>;
        })}
      </table>
      {!groups.length ? <div className="md-stats-empty">Detailed player statistics aren't available for this match.</div>
        : !filtered.length && <div className="md-stats-empty">No stats match “{search.trim()}”.<button className="fa-text-button" onClick={() => setSearch("")}>Clear search</button></div>}
    </div>
  </section>;
}
