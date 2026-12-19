import { useMemo, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Ban, Info, LayoutGrid, Plus } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art, CardTip, cardFor } from "./TftHoverCard";
import { TraitHex } from "./TftBoard";
import { assetName, breakpointTone, STYLE_ICONS, type Assets } from "./model";
import {
  addUnit, applyBuild, assignHolder, breakpointLabel, canExclude, dropTerm, excludeItem, excludeUnit, holdItem, isNoise, isOwnTrait, itemTypeMatches, levelTerm, MAX_EXCLUSIONS, putTerm, rowSubject, SLOTS, traitTerm,
  type ItemType, type Question, type RowSubject, type UnitTerm, type View,
} from "./explorerQuery";
import { compare, inlineRows, MIN_GAMES, PAGE, pagedRows, placeTone, sortRows, splitRow, summarize, toggleSort, verdict, type Places, type Sort, type SortKey, type Summary, type Verdict } from "./explorerStats";
import { QuestionLine } from "./TftExplorerQuestion";
import type { ExplorerAnswer } from "./useExplorer";

const place = (value: number) => value.toFixed(2);
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const count = (value: number) => value.toLocaleString("en");
const signed = (value: number) => `${value < -.005 ? "−" : value > .005 ? "+" : ""}${Math.abs(value).toFixed(2)}`;

export type Saved = { key: string; question: Question; places: Places; patch: string | null };

const VERDICT: Record<Verdict, string> = {
  better: "better", worse: "worse", even: "could be luck", thin: "too few games",
};

const ordinal = (n: number) => n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;

function Finishes({ places }: { places: Places }) {
  const total = places.reduce((sum, value) => sum + value, 0);
  const top = Math.max(...places, 1);
  return <div className="xp-finishes" role="group" aria-label="Placement distribution">
    {places.map((value, index) => <Tooltip key={index} label={`Place ${index + 1}: ${percent(value / total)}, ${count(value)} games`}>
      <button type="button" className="xp-finish-col" data-finish={index === 0 ? "first" : index < 4 ? "top" : "bottom"}
        aria-label={`${count(value)} games finished ${ordinal(index + 1)}`}>
        <span className="xp-finish-count">{count(value)}</span>
        <i className="xp-finish-bar" aria-hidden style={{ height: `${Math.max(4, Math.round((value / top) * 104))}px` }} />
        <span className="xp-finish-place">{ordinal(index + 1)}</span>
      </button>
    </Tooltip>)}
  </div>;
}

export function Headline({ places, stats, rank, share, pool }: { places: Places; stats: Summary; rank: string; share: number | null; pool: number | null }) {
  const thin = stats.games < MIN_GAMES;
  const shareTip = share != null && pool != null ? `${count(stats.games)} of ${count(pool)} games in these ranks` : "Share of ranked games in these ranks";
  return <div className="xp-headline" data-thin={thin || undefined}>
    <div className="xp-kpis">
      <div className="xp-kpi" data-place-tone={placeTone(stats.avg)}>
        <span className="xp-kpi-label">Avg place
          <Tooltip label={`99% confidence interval for average placement: ${place(stats.low)}–${place(stats.high)}`}>
            <button type="button" className="xp-kpi-info" aria-label="Average placement confidence interval"><Info size={14} aria-hidden /></button>
          </Tooltip>
        </span>
        <strong className="xp-kpi-value">{place(stats.avg)}</strong>
      </div>
      <div className="xp-kpi">
        <span className="xp-kpi-label">Top 4 rate</span>
        <strong className="xp-kpi-value">{percent(stats.top4)}</strong>
      </div>
      <div className="xp-kpi">
        <span className="xp-kpi-label">Win rate</span>
        <strong className="xp-kpi-value">{percent(stats.win)}</strong>
      </div>
      <div className="xp-kpi">
        <span className="xp-kpi-label">Games</span>
        <strong className="xp-kpi-value">{count(stats.games)}
          {share != null && <Tooltip label={shareTip}><small className="xp-kpi-share" tabIndex={0}>{percent(share)}</small></Tooltip>}
        </strong>
        <small className="xp-kpi-rank">{rank}</small>
      </div>
    </div>
    <div className="xp-finishes-box">
      <Finishes places={places} />
    </div>
  </div>;
}

/** The answer before the last change, against the current answer. */
export function Compare({ question, now, before, assets, onOpen }: {
  question: Question; now: Places; before: Saved | null; assets: Assets; onOpen: (saved: Saved) => void;
}) {
  if (!before) return null;
  return <ul className="xp-compare" aria-label="Compared with">{[before].map(saved => {
    const stats = summarize(saved.places);
    // From the current question's side: "better" means the change helped.
    const change = compare(now, saved.places);
    return <li key={saved.key}>
      <span className="xp-compare-kind">{saved.patch ? `${saved.patch} ·` : "Previous"}</span>
      <Tooltip label={saved.patch ? `Go back to this question (patch ${saved.patch})` : "Go back to this question"}><button type="button" className="xp-compare-open" onClick={() => onOpen(saved)}><QuestionLine question={saved.question} against={question} assets={assets} /></button></Tooltip>
      <span className="xp-compare-avg">{stats ? place(stats.avg) : "–"}</span>
      <span className="xp-compare-games">{count(stats?.games ?? 0)} games</span>
      <span className="xp-compare-change" data-verdict={change?.verdict}>{change ? <>
        <b>Now {signed(change.diff)}</b> {VERDICT[change.verdict]}</> : "No games now"}</span>
    </li>;
  })}</ul>;
}

type Row = { key: string; subject: RowSubject; stats: Summary; places: Places };
type Act = (next: Question, focus?: { kind: "unit" | "item"; id: string }) => void;

type Column = { key: SortKey; label: string; tip: string; className: string };
const COLUMNS: Column[] = [
  { key: "avg", label: "With", tip: "Sort by average place with this row, whatever the number of games", className: "is-avg" },
  { key: "without", label: "Without", tip: `Total minus this row: the average of the remaining games, when at least ${MIN_GAMES} remain.`, className: "is-without" },
  { key: "delta", label: "Delta", tip: "With minus Without. A negative delta is better than the rest of the question.", className: "is-diff" },
  { key: "top4", label: "Top 4", tip: "Sort by top 4 rate", className: "is-rate" },
  { key: "win", label: "Win", tip: "Sort by win rate", className: "is-rate is-win" },
  { key: "games", label: "Games", tip: "Sort by games", className: "is-games" },
  { key: "share", label: "Share", tip: "Share of the question's games", className: "is-share" },
];
const SUBJECT: Record<View, string> = { builds: "Build", items: "Item", holders: "Holder", units: "Unit", traits: "Trait", levels: "Level", teams: "Team" };
const SORT_NAME: Record<SortKey, string> = { proven: "99% range", avg: "With", without: "Without", delta: "Delta", top4: "Top 4", win: "Win", games: "Games", share: "Share" };

function Subject({ row, answer, assets, held, onChange, disabled, lowSample }: { row: RowSubject; answer: ExplorerAnswer; assets: Assets; held: string[]; onChange: Act; disabled?: boolean; lowSample?: boolean }) {
  const { question, view, subject } = answer;
  if (row.kind === "build") {
    const left = [...held];
    const items = row.items.map(item => {
      const index = left.indexOf(item);
      if (index >= 0) { left.splice(index, 1); return { item, held: true }; }
      return { item, held: false };
    });
    return <div className="xp-build">
      {items.map(({ item, held: already }, index) => {
        const name = assetName(item, assets.items[item]);
        if (already) return <CardTip key={index} label={`${name} held`} card={cardFor("item", item, assets)}>
          <span className="xp-item is-held" tabIndex={0} aria-label={`${name} held`}><Art id={item} asset={assets.items[item]} /></span>
        </CardTip>;
        // One build icon holds one item; mirrors `BuildItem` in `src-tauri/src/overlay/render/tft/plan.rs`.
        return <CardTip key={index} label={name} card={cardFor("item", item, assets)}>
          <button type="button" className="xp-item" aria-label={`Hold ${name}`} disabled={disabled} onClick={() => onChange(holdItem(question, subject, item))}><Art id={item} asset={assets.items[item]} /></button>
        </CardTip>;
      })}
    </div>;
  }
  if (row.kind === "trait") return null;
  if (row.kind === "level") return <button type="button" className="xp-subject" aria-label={`Only level ${row.at} boards`} disabled={disabled} onClick={() => onChange(putTerm(question, levelTerm(row.at)))}>
    <span className="xp-item"><img src={STYLE_ICONS.boost} alt="" /></span><span className="xp-name">Level {row.at}</span></button>;
  const table = row.kind === "unit" ? assets.champions : assets.items;
  const name = assetName(row.id, table[row.id]);
  const before = view === "holders" && row.kind === "unit"
    ? question.terms.find((term): term is UnitTerm => term.kind === "unit" && term.id === row.id)
    : undefined;
  const fullHolder = view === "holders" && (before?.held.length ?? 0) >= SLOTS;
  const act = () => {
    if (disabled || fullHolder) return;
    if (view === "items") return onChange(holdItem(question, subject, row.id));
    if (view !== "holders") return onChange(addUnit(question, row.id));
    // Moves only the asked board item onto the holder; mirrors `AssignBoardItemsToUnit` in `src-tauri/src/overlay/render/tft/stats.rs`.
    onChange(assignHolder(question, row.id, subject), { kind: "unit", id: row.id });
  };
  const label = view === "items" ? `Hold ${name}`
    : view === "holders" ? fullHolder ? `${name} already holds ${SLOTS} items` : `${name} holding it`
      : `Boards with ${name}`;
  const cost = row.kind === "unit" ? assets.champion_costs[row.id] : undefined;
  return <CardTip label={label} card={cardFor(row.kind, row.id, assets)}>
    <button type="button" className="xp-subject" aria-label={label} disabled={disabled || fullHolder} onClick={act}>
      <span className="xp-item" data-cost={cost}><Art id={row.id} asset={table[row.id]} /></span>
      <span className="xp-name" data-cost={cost}>{name}{row.copy > 1 && <small>copy {row.copy}</small>}</span>
      {lowSample && <small className="xp-low-sample">Low sample</small>}
    </button>
  </CardTip>;
}

function rowSearchText(row: Row, assets: Assets): string {
  const subject = row.subject;
  if (subject.kind === "build") return subject.items.map(id => assetName(id, assets.items[id])).join(" ");
  if (subject.kind === "level") return `level ${subject.at}`;
  if (subject.kind === "trait") return `${assetName(subject.id, assets.traits[subject.id])} ${breakpointLabel(subject.id, subject.at, assets)}`;
  const table = subject.kind === "unit" ? assets.champions : assets.items;
  return assetName(subject.id, table[subject.id]);
}

export function RowFilter({ view, value, onChange, itemChoices, itemType, onItemType }: {
  view: View; value: string; onChange: (value: string) => void;
  itemChoices: { key: ItemType; count: number }[] | null;
  itemType: ItemType; onItemType: (type: ItemType) => void;
}) {
  return <div className="xp-row-filter">
    {itemChoices && <ItemTypeFilter choices={itemChoices} value={itemType} onChange={onItemType} />}
    <SearchField size="sm" wrapperClassName="xp-row-search" aria-label={`Filter ${SUBJECT[view].toLowerCase()} rows`}
      placeholder={`Filter ${SUBJECT[view].toLowerCase()}s.`} value={value}
      onChange={event => onChange(event.target.value)} onClear={() => onChange("")} />
  </div>;
}

// Bundled copies of the overlay's embedded item-type art (`src-tauri/src/overlay/render/tft/loot`).
const ITEM_TYPE_ART: Record<Exclude<ItemType, "All">, string> = {
  Craftable: "/tft-sources/RandomCompletedItem.webp",
  Artifacts: "/tft-sources/AnvilArtifact.webp",
  Radiant: "/tft-sources/RandomRadiantItem.webp",
  Emblems: "/tft-sources/RandomEmblem.webp",
};

function ItemTypeFilter({ choices, value, onChange }: {
  choices: { key: ItemType; count: number }[]; value: ItemType; onChange: (type: ItemType) => void;
}) {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key === "ArrowRight" ? (index + 1) % buttons.length
      : event.key === "ArrowLeft" ? (index - 1 + buttons.length) % buttons.length
        : event.key === "Home" ? 0
          : event.key === "End" ? buttons.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    if (next === index) return;
    onChange(choices[next].key);
    buttons[next].focus();
  };
  return <div className="xp-item-types" role="group" aria-label="Item type" onKeyDown={onKeyDown}>
    {choices.map(({ key, count }) => {
      const label = `${key} · ${count}`;
      return <Tooltip key={key} label={label}>
        <button type="button" tabIndex={value === key ? 0 : -1} aria-pressed={value === key} aria-label={label} onClick={() => onChange(key)}>
          {key === "All" ? <LayoutGrid size={18} aria-hidden /> : <img src={ITEM_TYPE_ART[key]} alt="" draggable={false} />}
        </button>
      </Tooltip>;
    })}
  </div>;
}

export function AnswerRows({ answer, assets, onChange, filter, itemType = "All", disabled }: {
  answer: ExplorerAnswer; assets: Assets; onChange: Act; filter: string; itemType?: ItemType; disabled?: boolean;
}) {
  const { question, view, subject } = answer;
  const total = summarize(answer.total);
  const [sort, setSort] = useState<Sort>({ key: "proven", ascending: true });
  const [all, setAll] = useState(false);
  const [thinOpen, setThinOpen] = useState(false);
  const rows = useMemo(() => answer.rows.flatMap((row): Row[] => {
    const parsed = rowSubject(view, row.key);
    const stats = summarize(row.places);
    return parsed && stats && !isNoise(question, view, subject, parsed) ? [{ key: row.key!, subject: parsed, stats, places: row.places }] : [];
  }), [answer]);
  const search = filter.trim().toLowerCase();
  const filtered = useMemo(() => rows.filter(row =>
    (!search || rowSearchText(row, assets).toLowerCase().includes(search))
    && (itemType === "All" || (row.subject.kind === "item" && itemTypeMatches(row.subject.id, itemType, assets)))),
  [rows, search, itemType, assets]);
  const holder = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === subject);
  const held = holder?.held ?? [];
  if (!total) return null;
  if (!rows.length) {
    const kind = SUBJECT[view].toLowerCase();
    return <EmptyState title={`No ${kind} rows`}>MetaTFT found games for this question, but returned no {kind} rows for this view.</EmptyState>;
  }
  if (view === "traits") return <>{filtered.length
    ? <TraitRows rows={filtered} total={total} question={question} assets={assets} onChange={onChange} disabled={disabled} />
    : <p className="xp-empty-rows">No {SUBJECT[view].toLowerCase()} rows match that filter.</p>}</>;

  const inlineThin = itemType !== "All";
  const { solid, thin } = sortRows(filtered, answer.total, sort);
  const visible = pagedRows(solid, thin, all, thinOpen);
  const shown = inlineThin ? inlineRows(solid, thin, all) : visible.solid;
  // Nothing has enough games: show what there is, without ranks or colours.
  const thinShown = inlineThin ? [] : visible.thin;
  const shownTotal = inlineThin ? solid.length + thin.length : solid.length;
  const scale = plotScale(filtered.map(row => row.stats), total);
  const hasBuildAct = view === "builds";
  const showExclude = view === "units" || view === "items" || view === "holders";
  const showAct = hasBuildAct || showExclude;
  const columns = showAct ? 11 : 10;
  const onSort = (key: SortKey) => setSort(current => toggleSort(current, key));
  const line = (row: Row, rank: number | null) => {
    const split = splitRow(row.places, answer.total);
    const stats = split?.with ?? row.stats;
    const tone: Verdict = split?.verdict ?? "thin";
    const delta = split?.delta ?? null;
    const without = split?.without ?? null;
    const deltaTone = tone === "thin" || delta == null ? undefined
      : delta < -.005 ? "better" : delta > .005 ? "worse" : "neutral";
    const buildRow = row.subject.kind === "build" && view === "builds";
    return <tr key={row.key} data-verdict={tone}>
      <td className="is-rank">{rank}</td>
      <th scope="row"><Subject row={row.subject} answer={answer} assets={assets} held={held} onChange={onChange} disabled={disabled} lowSample={inlineThin && tone === "thin"} /></th>
      <td className="is-range"><Range stats={stats} scale={scale} /></td>
      <td className="is-avg" data-place-tone={placeTone(stats.avg)}>{place(stats.avg)}</td>
      <td className="is-without" data-place-tone={without ? placeTone(without.avg) : undefined}>{without ? place(without.avg) : "-"}</td>
      <td className="is-diff" data-delta-tone={deltaTone}>{tone === "thin" ? "" : delta == null ? "-" : signed(delta)}</td>
      <td className="is-rate">{percent(stats.top4)}</td>
      <td className="is-rate is-win">{percent(stats.win)}</td>
      <td className="is-games">{count(stats.games)}</td>
      <td className="is-share">{percent(stats.games / total.games)}</td>
      {showAct && <td className="is-act">{buildRow
        ? <Tooltip label={`Apply this build to ${assetName(subject, assets.champions[subject])}`}>
            <button type="button" className="xp-icon xp-apply" aria-label={`Apply this build to ${assetName(subject, assets.champions[subject])}`} disabled={disabled}
              onClick={() => onChange(applyBuild(question, subject, row.subject.kind === "build" ? row.subject.items : []))}><Plus size={14} aria-hidden /></button>
          </Tooltip>
        : showExclude && row.subject.kind !== "build" && row.subject.kind !== "trait" && row.subject.kind !== "level" && <ExcludeButton
            id={row.subject.id} unit={row.subject.kind === "unit"} onUnit={row.subject.kind === "item" ? subject : null} question={question} assets={assets} onChange={onChange} disabled={disabled} />}</td>}
    </tr>;
  };
  return <>
    {!filtered.length ? <p className="xp-empty-rows">No {SUBJECT[view].toLowerCase()} rows match that filter.</p>
      : <table className="xp-table" data-view={view} data-stale={disabled || undefined}>
      <thead><tr>
        <th className="is-rank"><span className="sr-only">Rank</span></th>
        <th scope="col">{SUBJECT[view]}</th>
        <th scope="col" className="is-range" aria-sort={sort.key === "proven" ? (sort.ascending ? "ascending" : "descending") : undefined}>
          <Tooltip label="Where the true average likely is (99%). Sorts by the bad end, so a row with few games has to earn its place.">
            <button type="button" aria-pressed={sort.key === "proven"} data-ascending={sort.key === "proven" && sort.ascending || undefined} onClick={() => onSort("proven")}>99% range</button>
          </Tooltip></th>
        {COLUMNS.map(column => <Head key={column.key} column={column} sort={sort} onSort={onSort} />)}
        {showAct && <th className="is-act"><span className="sr-only">{hasBuildAct ? "Apply build" : "Exclude"}</span></th>}
      </tr></thead>
      <tbody>{shown.map((row, index) => line(row, index + 1))}</tbody>
      {!filtered.length && <tbody><tr className="xp-more"><td colSpan={columns}>No rows match that filter.</td></tr></tbody>}
      {!all && shownTotal > PAGE && <tbody><tr className="xp-more"><td colSpan={columns}><Button variant="ghost" type="button" onClick={() => setAll(true)}>Show {shownTotal - PAGE} more</Button></td></tr></tbody>}
      {!inlineThin && thin.length > 0 && <tbody className="xp-thin">
        <tr className="xp-more xp-thin-divider"><td colSpan={columns}><div>{solid.length > 0
          ? <><span>Too few games (&lt;{MIN_GAMES}) · low confidence</span><Button variant="ghost" type="button" aria-expanded={thinOpen} onClick={() => setThinOpen(!thinOpen)}>{thinOpen ? "Hide" : "Show"} {thin.length}</Button></>
          : <span>Every row has under {MIN_GAMES} games, so none is ranked. Sorted by {SORT_NAME[sort.key]}.</span>}</div></td></tr>
        {thinShown.map(row => line(row, null))}
        {!thinOpen && !solid.length && thin.length > PAGE && <tr className="xp-more"><td colSpan={columns}><Button variant="ghost" type="button" onClick={() => setThinOpen(true)}>Show {thin.length - PAGE} more</Button></td></tr>}
      </tbody>}
    </table>}
  </>;
}

function Head({ column, sort, onSort }: { column: Column; sort: Sort; onSort: (key: SortKey) => void }) {
  const on = sort.key === column.key;
  return <th scope="col" className={column.className} aria-sort={on ? (sort.ascending ? "ascending" : "descending") : undefined}>
    <Tooltip label={column.tip}><button type="button" aria-pressed={on} data-ascending={on && sort.ascending || undefined} onClick={() => onSort(column.key)}>{column.label}</button></Tooltip></th>;
}

function ExcludeButton({ id, unit, onUnit, question, assets, onChange, disabled }: {
  id: string; unit: boolean; onUnit: string | null; question: Question; assets: Assets; onChange: Act; disabled?: boolean;
}) {
  const full = !canExclude(question);
  const label = unit
    ? `Boards without ${assetName(id, assets.champions[id])}`
    : onUnit ? `Boards without ${assetName(id, assets.items[id])} on ${assetName(onUnit, assets.champions[onUnit])}`
      : `Boards without ${assetName(id, assets.items[id])}`;
  const next = unit ? excludeUnit(question, id) : excludeItem(question, id, onUnit);
  const blocked = disabled || full;
  return <Tooltip label={blocked ? disabled ? "Loading the answer" : `Exclusions full (${MAX_EXCLUSIONS})` : label}>
    <button type="button" className="xp-icon xp-exclude" aria-label={label} aria-disabled={blocked || undefined} disabled={disabled}
      onClick={() => { if (!full) onChange(next); }}><Ban size={14} aria-hidden /></button>
  </Tooltip>;
}

type Scale = { from: number; to: number; base: number };
function plotScale(rows: Summary[], total: Summary): Scale {
  const from = Math.min(total.avg, ...rows.map(row => row.low));
  const to = Math.max(total.avg, ...rows.map(row => row.high));
  return { from, to: Math.max(to, from + .2), base: total.avg };
}

function Range({ stats, scale }: { stats: Summary; scale: Scale }) {
  const at = (value: number) => (value - scale.from) / (scale.to - scale.from);
  return <Tooltip label={`Likely between ${place(stats.low)} and ${place(stats.high)}`}>
    <div className="xp-range-wrap">
      <span>{place(stats.low)}</span>
      <div className="xp-range" style={{ "--low": at(stats.low), "--high": at(stats.high), "--avg": at(stats.avg), "--base": at(scale.base) } as CSSProperties}><i /><b /></div>
      <span>{place(stats.high)}</span>
    </div>
  </Tooltip>;
}

/** One line per trait with every step side by side, so 4 and 6 of it read as one comparison. */
function TraitRows({ rows, total, question, assets, onChange, disabled }: { rows: Row[]; total: Summary; question: Question; assets: Assets; onChange: Act; disabled?: boolean }) {
  const groups = useMemo(() => {
    const byTrait = new Map<string, { at: number; stats: Summary }[]>();
    for (const { subject, stats } of rows) {
      if (subject.kind !== "trait" || isOwnTrait(subject.id, assets)) continue;
      byTrait.set(subject.id, [...byTrait.get(subject.id) ?? [], { at: subject.at, stats }]);
    }
    return [...byTrait].map(([id, steps]) => {
      const solid = steps.filter(step => step.stats.games >= MIN_GAMES);
      return { id, steps: steps.sort((a, b) => a.at - b.at), best: Math.min(9, ...solid.map(step => step.stats.high)) };
    }).sort((a, b) => a.best - b.best || a.id.localeCompare(b.id));
  }, [rows, assets]);
  return <div className="xp-traits" data-stale={disabled || undefined}>{groups.map(({ id, steps }) => {
    const name = assetName(id, assets.traits[id]);
    const asked = question.terms.find(term => term.kind === "trait" && term.id === id);
    const colors = assets.trait_colors[id] ?? [];
    const topTone = breakpointTone(colors[colors.length - 1], Math.max(0, colors.length - 1));
    return <section key={id} className="xp-trait">
      <CardTip label={name} card={cardFor("trait", id, assets)}><span className="xp-trait-name" tabIndex={0}><TraitHex tone={topTone} className="xp-trait-hex"><Art id={id} asset={assets.traits[id]} /></TraitHex><b>{name}</b></span></CardTip>
      <div className="xp-trait-steps">{steps.map(({ at, stats }) => {
        const label = breakpointLabel(id, at, assets);
        const [rawCount, ...rest] = label.split(" ");
        const suffix = rest.join(" ");
        const hex = /^\d+$/.test(rawCount) ? rawCount : label;
        const tone = breakpointTone(assets.trait_colors[id]?.[at - 1], at - 1);
        const rating = verdict(stats, total);
        const on = asked?.kind === "trait" && asked.step?.at === at && !asked.step.up;
        return <Tooltip key={at} label={rating === "thin" ? `${label} ${name}: only ${stats.games} games` : `${label} ${name}: likely between ${place(stats.low)} and ${place(stats.high)}, top 4 ${percent(stats.top4)}`}>
          <button type="button" className="xp-step" data-verdict={rating} aria-pressed={on} disabled={disabled} onClick={() => onChange(on && asked ? dropTerm(question, asked) : putTerm(question, traitTerm(id, at)))}>
            <span className="xp-step-break"><TraitHex tone={tone} className="xp-step-hex">{hex}</TraitHex>{suffix && <em>{suffix}</em>}</span>
            <strong>{place(stats.avg)}</strong><small>{count(stats.games)}</small>
          </button>
        </Tooltip>;
      })}</div>
    </section>;
  })}</div>;
}
