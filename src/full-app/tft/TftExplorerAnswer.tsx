import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Ban, ChevronDown, Info, Plus } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art, CardTip, cardFor } from "./TftHoverCard";
import { ordinal } from "./TftPlace";
import { TraitHex } from "./TftBoard";
import { assetName, breakpointTone, STYLE_ICONS, type Assets } from "./model";
import {
  addRowFilter, addUnit, assignHolder, breakpointLabel, canAddUnit, canExclude, dropTerm, excludeRow, holdItem, holderCarriesItem, isNoise, isOwnTrait, levelTerm, MAX_EXCLUSIONS, putTerm, rowMatchesItemType, rowSearchText, rowSubject, SLOTS, traitTerm,
  type ItemType, type Question, type RowSubject, type UnitTerm, type View,
} from "./explorerQuery";
import { compare, frequencyShare, inlineRows, MIN_GAMES, PAGE, placeTone, signedChange, sortRows, splitRow, summarize, toggleSort, type Places, type Sort, type SortKey, type Summary, type Verdict } from "./explorerStats";
import { QuestionLine } from "./TftExplorerQuestion";
import { TftExplorerSpecials } from "./TftExplorerSpecials";
import { pickSpecialItems } from "./explorerSpecials";
import type { ExplorerAnswer } from "./useExplorer";

const place = (value: number) => value.toFixed(2);
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const count = (value: number) => value.toLocaleString("en");

export type Saved = { key: string; question: Question; places: Places; patch: string | null };

const VERDICT: Record<Verdict, string> = {
  better: "better", worse: "worse", even: "could be luck", thin: "too few games",
};

/** The histogram's place labels with no numbers yet. */
const BlankFinishes = () => <div className="xp-finishes" aria-hidden>{Array.from({ length: 8 }, (_, index) =>
  <span key={index} className="xp-finish-col is-blank"><span className="xp-finish-count">–</span><i className="xp-finish-bar" /><span className="xp-finish-place">{ordinal(index + 1)}</span></span>)}</div>;

function Finishes({ places }: { places: Places }) {
  const total = places.reduce((sum, value) => sum + value, 0);
  const top = Math.max(...places, 1);
  return <div className="xp-finishes" role="group" aria-label="Placement distribution">
    {places.map((value, index) => <Tooltip key={index} label={`Place ${index + 1}: ${percent(value / total)}, ${count(value)} games`}>
      <button type="button" className="xp-finish-col" data-finish={index === 0 ? "first" : index < 4 ? "top" : "bottom"}
        data-place={index < 4 ? index + 1 : "low"}
        aria-label={`${count(value)} games finished ${ordinal(index + 1)}`}>
        <span className="xp-finish-count">{count(value)}</span>
        <i className="xp-finish-bar" aria-hidden style={{ height: `${Math.max(6, Math.round((value / top) * 64))}px` }} />
        <span className="xp-finish-place">{ordinal(index + 1)}</span>
      </button>
    </Tooltip>)}
  </div>;
}

/** `places` is null while the answer loads and `stats` also when no game matched: both show dashes, like the
 *  summary in src-tauri/src/overlay/render/tft/paint/explorer.rs. */
export function Headline({ places, stats, share, pool }: { places: Places | null; stats: Summary | null; share: number | null; pool: number | null }) {
  const thin = !stats || stats.games < MIN_GAMES;
  const shareTip = stats && share != null && pool != null ? `${count(stats.games)} of ${count(pool)} games in these ranks` : "Share of ranked games in these ranks";
  return <div className="xp-headline" data-thin={thin || undefined} data-blank={!stats || undefined}>
    <div className="xp-kpis">
      <div className="xp-kpi" data-place-tone={stats ? placeTone(stats.avg) : undefined}>
        <span className="xp-kpi-label">Avg place
          {stats && <Tooltip label={`99% confidence interval for average placement: ${place(stats.low)}–${place(stats.high)}`}>
            <button type="button" className="xp-kpi-info" aria-label="Average placement confidence interval"><Info size={14} aria-hidden /></button>
          </Tooltip>}
        </span>
        <strong className="xp-kpi-value">{stats ? place(stats.avg) : "–"}</strong>
      </div>
      <div className="xp-kpi">
        <span className="xp-kpi-label">Top 4 rate</span>
        <strong className="xp-kpi-value">{stats ? percent(stats.top4) : "–"}</strong>
      </div>
      <div className="xp-kpi">
        <span className="xp-kpi-label">Win rate</span>
        <strong className="xp-kpi-value">{stats ? percent(stats.win) : "–"}</strong>
      </div>
      <div className="xp-kpi">
        <span className="xp-kpi-label">Games</span>
        <strong className="xp-kpi-value">{places ? count(stats?.games ?? 0) : "–"}
          {share != null && <Tooltip label={shareTip}><small className="xp-kpi-share" tabIndex={0}>{percent(share)}</small></Tooltip>}
        </strong>
      </div>
    </div>
    <div className="xp-finishes-box">
      {places && stats ? <Finishes places={places} /> : <BlankFinishes />}
    </div>
  </div>;
}

/** The answer before the last change, against the current answer. */
export function Compare({ question, now, before, assets, onOpen }: {
  question: Question; now: Places | null; before: Saved | null; assets: Assets; onOpen: (saved: Saved) => void;
}) {
  if (!before) return null;
  return <ul className="xp-compare" aria-label="Compared with">{[before].map(saved => {
    const stats = summarize(saved.places);
    // From the current question's side: "better" means the change helped.
    const change = now && compare(now, saved.places);
    return <li key={saved.key}>
      <span className="xp-compare-kind">Previous</span>
      <Tooltip label={saved.patch ? `Go back to this question (patch ${saved.patch})` : "Go back to this question"}><button type="button" className="xp-compare-open" onClick={() => onOpen(saved)}><QuestionLine question={saved.question} against={question} assets={assets} /></button></Tooltip>
      <span className="xp-compare-avg">{stats ? place(stats.avg) : "–"}</span>
      <span className="xp-compare-games">{count(stats?.games ?? 0)} games</span>
      {/* Hidden text of the usual length holds the line while the answer loads. */}
      <span className="xp-compare-change" data-verdict={change?.verdict} data-blank={!now || undefined}>{!now ? "Now +0.00 could be luck" : change ? <>
        <b>Now {signedChange(change.diff)}</b> {VERDICT[change.verdict]}</> : "No games now"}</span>
    </li>;
  })}</ul>;
}

type Row = { key: string; subject: RowSubject; stats: Summary; places: Places };
type Act = (next: Question, focus?: { kind: "unit" | "item"; id: string }) => void;

type Column = { key: SortKey; label: string; tip: string; className: string };
// Mirrors LEDGER_COLUMNS in src-tauri/src/overlay/render/tft/paint/explorer.rs.
const COLUMNS: Column[] = [
  { key: "avg", label: "Avg place", tip: "Average finishing position. Lower is better.", className: "is-avg" },
  { key: "delta", label: "Place change", tip: "Average place with this result minus average place without it. Negative is better. Both groups need 100 games.", className: "is-diff" },
  { key: "top4", label: "Top 4 rate", tip: "Share of games finishing first through fourth.", className: "is-top4" },
  { key: "win", label: "Win rate", tip: "Share of games finishing first.", className: "is-win" },
  { key: "share", label: "Frequency", tip: "Games and share of all games matching the question. Bars are relative to the most frequent result.", className: "is-freq" },
];
const SUBJECT: Record<View, string> = { builds: "Build", items: "Item", holders: "Holder", units: "Unit", traits: "Trait", levels: "Level", teams: "Team" };

function Subject({ row, answer, assets, held, onChange, onHold, disabled, low }: { row: RowSubject; answer: ExplorerAnswer; assets: Assets; held: string[]; onChange: Act; onHold?: () => void; disabled?: boolean; low?: boolean }) {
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
  if (row.kind === "trait") {
    const { id, at } = row;
    const label = `${breakpointLabel(id, at, assets)} ${assetName(id, assets.traits[id])}`;
    const asked = question.terms.find(term => term.kind === "trait" && !term.not && term.id === id);
    const on = asked?.kind === "trait" && asked.step?.at === at && !asked.step.up;
    return <CardTip label={label} card={cardFor("trait", id, assets)}>
      <button type="button" className="xp-subject" aria-pressed={on} disabled={disabled}
        onClick={() => onChange(on && asked ? dropTerm(question, asked) : putTerm(question, traitTerm(id, at)))}>
        <TraitHex tone={breakpointTone(assets.trait_colors[id]?.[at - 1], at - 1)} className="xp-trait-hex">
          <Art id={id} asset={assets.traits[id]} />
        </TraitHex>
        <span className={`xp-name${low ? " has-note" : ""}`}><span>{label}</span>{low && <small>Low sample</small>}</span>
      </button>
    </CardTip>;
  }
  if (row.kind === "level") return <button type="button" className="xp-subject" aria-label={`Only level ${row.at} boards`} disabled={disabled} onClick={() => onChange(putTerm(question, levelTerm(row.at)))}>
    <span className="xp-item"><img src={STYLE_ICONS.boost} alt="" /></span>
    <span className={`xp-name${low ? " has-note" : ""}`}><span>Level {row.at}</span>{low && <small>Low sample</small>}</span></button>;
  const table = row.kind === "unit" ? assets.champions : assets.items;
  const name = assetName(row.id, table[row.id]);
  const before = view === "holders" && row.kind === "unit"
    ? question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === row.id)
    : undefined;
  const fullHolder = view === "holders" && (before?.held.length ?? 0) >= SLOTS;
  const act = () => {
    if (disabled || fullHolder) return;
    if (view === "items") return onHold?.();
    if (view !== "holders") return onChange(addUnit(question, row.id, null, false, subject));
    // Moves only the asked board item onto the holder; mirrors `AssignBoardItemsToUnit` in `src-tauri/src/overlay/render/tft/stats.rs`.
    onChange(assignHolder(question, row.id, subject), { kind: "unit", id: row.id });
  };
  const label = view === "items" ? `Hold ${name}`
    : view === "holders" ? fullHolder ? `${name} already holds ${SLOTS} items` : `${name} holding it`
      : `Boards with ${name}`;
  const cost = row.kind === "unit" ? assets.champion_costs[row.id] : undefined;
  const title = row.copy === 2 ? `2nd ${name}` : row.copy === 3 ? `3rd ${name}` : name;
  return <CardTip label={label} card={cardFor(row.kind, row.id, assets)}>
    <button type="button" className="xp-subject" aria-label={label} disabled={disabled || fullHolder || (view === "items" && !onHold)} onClick={act}>
      <span className="xp-item" data-cost={cost}><Art id={row.id} asset={table[row.id]} /></span>
      <span className={`xp-name${low ? " has-note" : ""}`} data-cost={cost}><span>{title}</span>{low && <small>Low sample</small>}</span>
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
    {choices.map(({ key }) => {
      const label = key;
      const art = familyArt(key, assets);
      const tip = key === "All" ? "All items" : label;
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
  const [sort, setSort] = useState<Sort>({ key: "share", ascending: false });
  const [all, setAll] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const ledger = useRef<HTMLDivElement>(null);
  const previewRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    // Mirrors Explorer::edit in src-tauri/src/overlay/render/tft/stats.rs: a new question resets sort, paging and the open row.
    setSort({ key: "share", ascending: false });
    setAll(false);
    setOpenRow(null);
  }, [answer.question]);
  const rows = useMemo(() => answer.rows.flatMap((row): Row[] => {
    const parsed = rowSubject(view, row.key);
    if (parsed?.kind === "trait" && isOwnTrait(parsed.id, assets)) return [];
    const stats = summarize(row.places);
    return parsed && stats && !isNoise(question, view, subject, parsed) ? [{ key: row.key!, subject: parsed, stats, places: row.places }] : [];
  }), [answer, assets]);
  const search = filter.trim().toLowerCase();
  const filtered = useMemo(() => rows.filter(row =>
    row.stats.games >= minGames
    && (!search || rowSearchText(row.subject, assets).toLowerCase().includes(search))
    && rowMatchesItemType(row.subject, itemType, assets)),
  [rows, search, itemType, assets, minGames]);
  // From all rows, not the searched ones, so typing or picking a family does not reshuffle the strip.
  const specials = useMemo(() => view === "items" ? pickSpecialItems(rows.filter(row => row.stats.games >= minGames), assets) : [], [view, rows, minGames, assets]);
  const activePreview = filtered.some(row => row.key === previewKey) ? previewKey : null;
  useLayoutEffect(() => {
    const scroller = ledger.current;
    const row = previewRow.current;
    if (!scroller || !row) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    const header = scroller.querySelector("thead")?.offsetHeight ?? 0;
    const bottom = Math.min(bounds.top + scroller.clientHeight, window.innerHeight);
    scroller.scrollTop += Math.min(0, rect.top - bounds.top - header)
      + Math.max(0, rect.bottom - bottom);
  }, [activePreview, all, sort]);
  const holder = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === subject);
  const held = holder?.held ?? [];
  if (!total) return null;
  if (!rows.length) {
    const kind = SUBJECT[view].toLowerCase();
    return <EmptyState title={`No ${kind} rows`}>MetaTFT found games for this question, but returned no {kind} rows for this view.</EmptyState>;
  }
  const { solid, thin } = sortRows(filtered, answer.total, sort);
  const firstPage = inlineRows(solid, thin, false);
  // A previewed row past the first page opens the rest only while it is previewed.
  const expanded = all || (activePreview !== null && !firstPage.some(row => row.key === activePreview));
  const shown = expanded ? inlineRows(solid, thin, true) : firstPage;
  const shownTotal = solid.length + thin.length;
  const maxGames = Math.max(1, ...filtered.map(row => row.stats.games));
  const title = view === "holders" || (view === "items" && holder) ? "Unit & Item" : SUBJECT[view];
  const onSort = (key: SortKey) => setSort(current => toggleSort(current, key));
  const itemAction = (row: RowSubject) => {
    if (disabled || view !== "items" || row.kind !== "item") return undefined;
    const next = holdItem(question, subject, row.id);
    return next === question ? undefined : () => onChange(next);
  };

  const addRow = (row: Row) => {
    if (disabled) return;
    const next = addRowFilter(question, view, subject, row.subject);
    if (next === question) return;
    onChange(next, view === "holders" && row.subject.kind === "unit" ? { kind: "unit", id: row.subject.id } : undefined);
  };

  const line = (row: Row) => {
    const split = splitRow(row.places, answer.total);
    const stats = split?.with ?? row.stats;
    const low = stats.games < MIN_GAMES;
    const delta = split?.delta ?? null;
    const deltaTone = low || delta == null ? undefined
      : delta < -.005 ? "better" : delta > .005 ? "worse" : "neutral";
    const open = openRow === row.key;
    const detailId = `xp-detail-${view}-${row.key.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
    const freq = frequencyShare(stats.games, maxGames);
    const subjectOfRow = row.subject;
    const holderId = view === "holders" && subjectOfRow.kind === "unit" ? subjectOfRow.id : null;
    const holderName = subjectOfRow.kind === "unit" ? assetName(subjectOfRow.id, assets.champions[subjectOfRow.id]) : "";
    const fullHolder = holderId != null && (question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === holderId)?.held.length ?? 0) >= SLOTS;
    const capReached = subjectOfRow.kind === "unit" && !canAddUnit(question, subjectOfRow.id);
    const excluded = excludeRow(question, view, subject, subjectOfRow);
    const excludeLabel = excluded == null ? "" : subjectOfRow.kind === "unit"
      ? view === "holders"
        ? `Boards without ${assetName(subject, assets.items[subject])} on ${assetName(subjectOfRow.id, assets.champions[subjectOfRow.id])}`
        : `Boards without ${assetName(subjectOfRow.id, assets.champions[subjectOfRow.id])}`
      : subjectOfRow.kind === "item"
        ? `Boards without ${assetName(subjectOfRow.id, assets.items[subjectOfRow.id])} on ${assetName(subject, assets.champions[subject])}`
        : subjectOfRow.kind === "trait" ? `Exclude ${breakpointLabel(subjectOfRow.id, subjectOfRow.at, assets)} ${assetName(subjectOfRow.id, assets.traits[subjectOfRow.id])}`
          : subjectOfRow.kind === "level" ? `Boards without level ${subjectOfRow.at}` : "";
    const excludeBlocked = view === "holders" && subjectOfRow.kind === "unit" && holderCarriesItem(question, subjectOfRow.id, subject)
      ? `${assetName(subject, assets.items[subject])} is already on ${holderName}`
      : undefined;
    return <Fragment key={row.key}>
      <tr data-tone={low ? "low" : undefined} data-preview={row.key === activePreview || undefined}
        ref={row.key === activePreview ? previewRow : undefined}>
        <th scope="row"><Subject row={row.subject} answer={answer} assets={assets} held={held} onChange={onChange} onHold={itemAction(row.subject)} disabled={disabled || capReached} low={low} /></th>
        <td className="is-avg" data-place-tone={placeTone(stats.avg)}>{place(stats.avg)}</td>
        <td className="is-diff" data-delta-tone={deltaTone}>{low ? "" : delta == null ? "-" : signedChange(delta)}</td>
        <td className="is-top4">{percent(stats.top4)}</td>
        <td className="is-win">{percent(stats.win)}</td>
        <td className="is-freq">
          <div className="xp-freq">
            <strong>{count(stats.games)}</strong>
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
          {/* Mirrors stat_row in src-tauri/src/overlay/render/tft/paint/explorer.rs. */}
          <div className="xp-detail">
            <div className="xp-detail-range">
              <span>99% range for avg place</span>
              <strong>{place(stats.low)} – {place(stats.high)}{low && <small>Low sample</small>}</strong>
            </div>
            <div className="xp-detail-actions">
              <Tooltip label={capReached ? "Champion limit reached" : fullHolder ? `${holderName} already holds ${SLOTS} items` : subjectOfRow.kind === "build" ? `Add this build to ${assetName(subject, assets.champions[subject])}` : "Add this result as a filter"}>
                <button type="button" className="fa-primary xp-detail-act" disabled={disabled || fullHolder || capReached} onClick={() => addRow(row)}>
                  <Plus size={14} aria-hidden />Add filter
                </button>
              </Tooltip>
              {excluded && excluded !== question && <ExcludeButton next={excluded} label={excludeLabel} blockedReason={excludeBlocked} question={question} onChange={onChange} disabled={disabled} />}
            </div>
          </div>
        </td>
      </tr>}
    </Fragment>;
  };

  return <>
    {specials.length > 0 && <TftExplorerSpecials assets={assets} onPreview={setPreviewKey} items={specials.map(({ key, subject, stats }) => ({
      key, id: subject.id, name: assetName(subject.id, assets.items[subject.id]),
      avg: stats.avg, onHold: itemAction(subject),
    }))} />}
    {!filtered.length ? <p className="xp-empty-rows">No {SUBJECT[view].toLowerCase()} rows match that filter.</p>
      : <div className="xp-ledger" ref={ledger} data-specials={specials.length > 0 || undefined}>
        <table className="xp-table" data-view={view} data-stale={disabled || undefined}>
          <thead><tr>
            <th scope="col" className="is-subject">{title}</th>
            {COLUMNS.map(column => <Head key={column.key} column={column} sort={sort} onSort={onSort} />)}
            <th className="is-expand"><span className="sr-only">Details</span></th>
          </tr></thead>
          <tbody>{shown.map(row => line(row))}</tbody>
          {!expanded && shownTotal > PAGE && <tbody><tr className="xp-more"><td colSpan={7}><Button variant="ghost" type="button" onClick={() => setAll(true)}>Show {shownTotal - PAGE} more</Button></td></tr></tbody>}
        </table>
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
    <button type="button" className="fa-secondary xp-detail-act" aria-label={label} title={blockedReason} aria-disabled={blocked || undefined} disabled={disabled}
      onClick={() => { if (!full && !blockedReason) onChange(next); }}><Ban size={14} aria-hidden />Exclude</button>
  </Tooltip>;
}
