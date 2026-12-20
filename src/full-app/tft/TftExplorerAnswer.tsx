import { Fragment, useMemo, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Ban, ChevronDown, Info, Plus } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art, CardTip, cardFor } from "./TftHoverCard";
import { TraitHex } from "./TftBoard";
import { assetName, breakpointTone, STYLE_ICONS, type Assets } from "./model";
import {
  addRowFilter, addUnit, assignHolder, breakpointLabel, canExclude, dropTerm, excludeRow, holdItem, holderCarriesItem, isNoise, isOwnTrait, levelTerm, MAX_EXCLUSIONS, putTerm, rowMatchesItemType, rowSearchText, rowSubject, SLOTS, traitTerm,
  type ItemType, type Question, type RowSubject, type UnitTerm, type View,
} from "./explorerQuery";
import { compare, frequencyShare, inlineRows, MIN_GAMES, PAGE, placeTone, sortRows, splitRow, summarize, toggleSort, verdict, type Places, type Sort, type SortKey, type Summary, type Verdict } from "./explorerStats";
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
        <i className="xp-finish-bar" aria-hidden style={{ height: `${Math.max(6, Math.round((value / top) * 64))}px` }} />
        <span className="xp-finish-place">{ordinal(index + 1)}</span>
      </button>
    </Tooltip>)}
  </div>;
}

export function Headline({ places, stats, share, pool }: { places: Places; stats: Summary; share: number | null; pool: number | null }) {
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
  { key: "delta", label: "Change", tip: "With minus Without. A negative change is better than the rest of the question.", className: "is-diff" },
  { key: "games", label: "Games", tip: "Sort by games", className: "is-games" },
  { key: "share", label: "Frequency", tip: "Share of the question's games. Bars are relative to the most frequent result.", className: "is-freq" },
];
const SUBJECT: Record<View, string> = { builds: "Build", items: "Item", holders: "Holder", units: "Unit", traits: "Trait", levels: "Level", teams: "Team" };

function Subject({ row, answer, assets, held, onChange, disabled }: { row: RowSubject; answer: ExplorerAnswer; assets: Assets; held: string[]; onChange: Act; disabled?: boolean }) {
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
    ? question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === row.id)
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
    </button>
  </CardTip>;
}

function familyArt(key: ItemType, assets: Assets): { src: string; alt: string; round?: boolean } | null {
  if (key === "All") return null;
  if (key === "Artifacts") return { src: "/tft-sources/AnvilArtifact.webp", alt: "" };
  if (key === "Radiant") return { src: "/tft-sources/RandomRadiantItem.webp", alt: "", round: true };
  const needle = key === "Craftable" ? "BFSword" : "Spatula";
  const id = Object.keys(assets.items).find(id => id.toLowerCase().includes(needle.toLowerCase()));
  const fallback = key === "Craftable" ? "/tft-sources/RandomCompletedItem.webp" : "/tft-sources/RandomEmblem.webp";
  return { src: (id ? assets.items[id]?.icon_url : undefined) ?? fallback, alt: "" };
}

export function ItemFamilyChips({ choices, value, onChange, assets }: {
  choices: { key: ItemType; count: number }[]; value: ItemType; onChange: (type: ItemType) => void; assets: Assets;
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
  return <div className="xp-types" role="group" aria-label="Item family" onKeyDown={onKeyDown}>
    {choices.map(({ key, count: total }) => {
      const label = key === "All" ? "All" : key;
      const art = familyArt(key, assets);
      const tip = key === "All" ? `All items · ${total}` : `${label} · ${total}`;
      return <Tooltip key={key} label={key === "All" ? undefined : tip}>
        <button type="button" className="xp-family" tabIndex={value === key ? 0 : -1} aria-pressed={value === key} aria-label={tip} onClick={() => onChange(key)}>
          {art && <img className={art.round ? "is-round" : undefined} src={art.src} alt={art.alt} draggable={false} />}
          <span>{label}</span>
        </button>
      </Tooltip>;
    })}
  </div>;
}

export function AnswerRows({ answer, assets, onChange, filter, itemType = "All", minGames = 10, disabled }: {
  answer: ExplorerAnswer; assets: Assets; onChange: Act; filter: string; itemType?: ItemType; minGames?: number; disabled?: boolean;
}) {
  const { question, view, subject } = answer;
  const total = summarize(answer.total);
  const [sort, setSort] = useState<Sort>({ key: "games", ascending: false });
  const [all, setAll] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const rows = useMemo(() => answer.rows.flatMap((row): Row[] => {
    const parsed = rowSubject(view, row.key);
    const stats = summarize(row.places);
    return parsed && stats && !isNoise(question, view, subject, parsed) ? [{ key: row.key!, subject: parsed, stats, places: row.places }] : [];
  }), [answer]);
  const search = filter.trim().toLowerCase();
  const filtered = useMemo(() => rows.filter(row =>
    row.stats.games >= minGames
    && (!search || rowSearchText(row.subject, assets).toLowerCase().includes(search))
    && rowMatchesItemType(row.subject, itemType, assets)),
  [rows, search, itemType, assets, minGames]);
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

  const { solid, thin } = sortRows(filtered, answer.total, sort);
  const shown = inlineRows(solid, thin, all);
  const shownTotal = solid.length + thin.length;
  const maxGames = Math.max(1, ...filtered.map(row => row.stats.games));
  const scale = plotScale(filtered.map(row => row.stats), total);
  const showExclude = view === "levels" || view === "units" || view === "items" || view === "holders";
  const onSort = (key: SortKey) => setSort(current => toggleSort(current, key));
  const lowShown = shown.some(row => row.stats.games < MIN_GAMES);

  const addRow = (row: Row) => {
    if (disabled) return;
    const next = addRowFilter(question, view, subject, row.subject);
    if (next === question) return;
    onChange(next, view === "holders" && row.subject.kind === "unit" ? { kind: "unit", id: row.subject.id } : undefined);
  };

  const line = (row: Row) => {
    const split = splitRow(row.places, answer.total);
    const stats = split?.with ?? row.stats;
    const tone: Verdict = split?.verdict ?? "thin";
    const low = stats.games < MIN_GAMES;
    const delta = split?.delta ?? null;
    const without = split?.without ?? null;
    const deltaTone = low || delta == null ? undefined
      : delta < -.005 ? "better" : delta > .005 ? "worse" : "neutral";
    const open = openRow === row.key;
    const detailId = `xp-detail-${view}-${row.key.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
    const freq = frequencyShare(stats.games, maxGames);
    const subjectOfRow = row.subject;
    const holderId = view === "holders" && subjectOfRow.kind === "unit" ? subjectOfRow.id : null;
    const holderName = subjectOfRow.kind === "unit" ? assetName(subjectOfRow.id, assets.champions[subjectOfRow.id]) : "";
    const fullHolder = holderId != null && (question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === holderId)?.held.length ?? 0) >= SLOTS;
    const excluded = showExclude ? excludeRow(question, view, subject, subjectOfRow) : null;
    const excludeLabel = excluded == null ? "" : subjectOfRow.kind === "unit"
      ? view === "holders"
        ? `Boards without ${assetName(subject, assets.items[subject])} on ${assetName(subjectOfRow.id, assets.champions[subjectOfRow.id])}`
        : `Boards without ${assetName(subjectOfRow.id, assets.champions[subjectOfRow.id])}`
      : subjectOfRow.kind === "item"
        ? `Boards without ${assetName(subjectOfRow.id, assets.items[subjectOfRow.id])} on ${assetName(subject, assets.champions[subject])}`
        : subjectOfRow.kind === "level" ? `Boards without level ${subjectOfRow.at}` : "";
    const excludeBlocked = view === "holders" && subjectOfRow.kind === "unit" && holderCarriesItem(question, subjectOfRow.id, subject)
      ? `${assetName(subject, assets.items[subject])} is already on ${holderName}`
      : undefined;
    return <Fragment key={row.key}>
      <tr data-verdict={tone} data-tone={low ? "low" : undefined}>
        <th scope="row"><Subject row={row.subject} answer={answer} assets={assets} held={held} onChange={onChange} disabled={disabled} /></th>
        <td className="is-avg" data-place-tone={placeTone(stats.avg)}>{place(stats.avg)}</td>
        <td className="is-without" data-place-tone={without ? placeTone(without.avg) : undefined}>{without ? place(without.avg) : "-"}</td>
        <td className="is-diff" data-delta-tone={deltaTone}>{low ? "" : delta == null ? "-" : signed(delta)}</td>
        <td className="is-games">{count(stats.games)}</td>
        <td className="is-freq">
          <div className="xp-freq">
            <span>{percent(stats.games / total.games)}</span>
            <i aria-hidden style={{ "--freq": `${(freq * 100).toFixed(1)}%` } as CSSProperties} />
          </div>
        </td>
        <td className="is-expand">
          <Tooltip label={open ? "Hide details" : "Show details"}>
            <button type="button" className="xp-expand" aria-expanded={open} aria-controls={detailId}
              aria-label={`${open ? "Hide" : "Show"} details for ${rowSearchText(row.subject, assets)}`} onClick={() => setOpenRow(open ? null : row.key)}>
              <ChevronDown size={15} aria-hidden />
            </button>
          </Tooltip>
        </td>
      </tr>
      {open && <tr className="xp-detail-row" id={detailId}>
        <td colSpan={7}>
          <div className="xp-detail">
            <span>Top 4 <b>{percent(stats.top4)}</b></span>
            <span>Win <b>{percent(stats.win)}</b></span>
            <span className="xp-detail-range"><em>99% range</em><Range stats={stats} scale={scale} /></span>
            {low && <small className="xp-detail-note">Low sample</small>}
            <div className="xp-detail-actions">
              <Tooltip label={fullHolder ? `${holderName} already holds ${SLOTS} items` : subjectOfRow.kind === "build" ? `Add this build to ${assetName(subject, assets.champions[subject])}` : "Add this result as a filter"}>
                <button type="button" className="xp-detail-act" disabled={disabled || fullHolder} onClick={() => addRow(row)}>
                  <Plus size={14} aria-hidden />Add filter
                </button>
              </Tooltip>
              {excluded && <ExcludeButton next={excluded} label={excludeLabel} blockedReason={excludeBlocked} question={question} onChange={onChange} disabled={disabled} />}
            </div>
          </div>
        </td>
      </tr>}
    </Fragment>;
  };

  return <>
    {!filtered.length ? <p className="xp-empty-rows">No {SUBJECT[view].toLowerCase()} rows match that filter.</p>
      : <div className="xp-ledger">
        <table className="xp-table" data-view={view} data-stale={disabled || undefined}>
          <thead><tr>
            <th scope="col" className="is-subject">{SUBJECT[view]}</th>
            {COLUMNS.map(column => <Head key={column.key} column={column} sort={sort} onSort={onSort} />)}
            <th className="is-expand"><span className="sr-only">Details</span></th>
          </tr></thead>
          <tbody>{shown.map(row => line(row))}</tbody>
          {!all && shownTotal > PAGE && <tbody><tr className="xp-more"><td colSpan={7}><Button variant="ghost" type="button" onClick={() => setAll(true)}>Show {shownTotal - PAGE} more</Button></td></tr></tbody>}
        </table>
        {lowShown && <div className="xp-warning"><Info size={14} aria-hidden />Under {MIN_GAMES} games. Change is hidden for these rows.</div>}
      </div>}
  </>;
}

function Head({ column, sort, onSort }: { column: Column; sort: Sort; onSort: (key: SortKey) => void }) {
  const on = sort.key === column.key;
  return <th scope="col" className={column.className} aria-sort={on ? (sort.ascending ? "ascending" : "descending") : undefined}>
    <Tooltip label={column.tip}><button type="button" aria-pressed={on} data-ascending={on && sort.ascending || undefined} onClick={() => onSort(column.key)}>{column.label}</button></Tooltip></th>;
}

function ExcludeButton({ next, label, blockedReason, question, onChange, disabled }: {
  next: Question; label: string; blockedReason?: string; question: Question; onChange: Act; disabled?: boolean;
}) {
  const full = !canExclude(question);
  const blocked = disabled || full || blockedReason != null;
  return <Tooltip label={blockedReason ?? (blocked ? disabled ? "Loading the answer" : `Exclusions full (${MAX_EXCLUSIONS})` : label)}>
    <button type="button" className="xp-detail-act" aria-label={label} title={blockedReason} aria-disabled={blocked || undefined} disabled={disabled}
      onClick={() => { if (!full && !blockedReason) onChange(next); }}><Ban size={14} aria-hidden />Exclude</button>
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
    const asked = question.terms.find(term => term.kind === "trait" && !term.not && term.id === id);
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
        const next = excludeRow(question, "traits", "", { kind: "trait", id, at });
        return <span key={at} className="xp-step-actions"><Tooltip label={rating === "thin" ? `${label} ${name}: only ${stats.games} games` : `${label} ${name}: likely between ${place(stats.low)} and ${place(stats.high)}, top 4 ${percent(stats.top4)}`}>
          <button type="button" className="xp-step" data-verdict={rating} aria-pressed={on} disabled={disabled} onClick={() => onChange(on && asked ? dropTerm(question, asked) : putTerm(question, traitTerm(id, at)))}>
            <span className="xp-step-break"><TraitHex tone={tone} className="xp-step-hex">{hex}</TraitHex>{suffix && <em>{suffix}</em>}</span>
            <strong>{place(stats.avg)}</strong><small>{count(stats.games)}</small>
          </button>
        </Tooltip>
          {next && next !== question && <ExcludeButton next={next} label={`Exclude ${label} ${name}`} question={question} onChange={onChange} disabled={disabled} />}
        </span>;
      })}</div>
    </section>;
  })}</div>;
}
