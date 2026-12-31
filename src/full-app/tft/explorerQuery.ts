// The stats explorer's questions: what a player can ask, how MetaTFT wants it asked,
// and what its rows mean. No React and no Tauri, so the overlay can use it too.
import board from "./explorerBoard.json" with { type: "json" };
import { assetName, type Assets } from "./model.ts";
import { MIN_GAMES, splitRow, summarize, type Places } from "./explorerStats.ts";

/** One step of a ladder (stars, breakpoints, level): exactly `at`, or `at` and everything above it. */
export type Step = { at: number; up: boolean };
export type UnitTerm = {
  kind: "unit"; id: string; not: boolean;
  stars: Step | null;
  itemCount: ItemCount;
  /** Items it already holds. The same item twice means two copies. */
  held: string[];
};
/** `step.at` is MetaTFT's breakpoint number, counted from 1, not the unit count. */
export type TraitTerm = { kind: "trait"; id: string; not: boolean; step: Step | null };
export type ItemTerm = { kind: "item"; id: string; not: boolean; on_unit?: string | null };
export type LevelTerm = { kind: "level"; id: "level"; not: boolean; step: Step };
type BoardHit = { kind: "board"; id: string; name: string; key: string; value: string };
export type Term = (BoardHit & { not: boolean }) | UnitTerm | TraitTerm | ItemTerm | LevelTerm;
export type Days = 1 | 3 | 7;
export type PatchInfo = { patch: string; b_patch: string; start?: number | null };
export type Question = { terms: Term[]; rank: string; days: Days; patch: string };

export type View = "builds" | "items" | "holders" | "units" | "traits" | "levels" | "teams";
export type Request = { path: string; params: [string, string][] };

export const DAYS: Days[] = [1, 3, 7];
export const PATCH_CURRENT = "current";
/** MetaTFT's patch option value for a past patch, e.g. `19.1_c`. */
export const patchKey = (patch: PatchInfo) => `${patch.patch}_${patch.b_patch}`;
/** The Date control's label. Patch coverage is a separate muted note. */
export const dateLabel = "Date";
/** MetaTFT intersects the rolling window with one patch. The next patch's start
 *  estimates the previous patch's end. Mirrors date_note
 *  in src-tauri/src/overlay/render/tft/stats.rs. */
export function dateNote(patches: PatchInfo[] | null, { patch, days }: Question, now: number): string {
  if (!patches) return "";
  const index = patch === PATCH_CURRENT ? 0 : patches.findIndex(p => patchKey(p) === patch);
  const start = patches[index]?.start;
  const end = index === 0 ? now : patches[index - 1]?.start;
  if (start == null || end == null || start >= end || end > now) return "";
  const since = now - days * 86400;
  if (end <= since) return "No overlap";
  if (start <= since && end === now) return "";
  const seconds = end - Math.max(start, since);
  const span = seconds < 3600 ? "<1h" : `${Math.round(seconds / 3600)}h`;
  // The oldest patch may already have been live when the seven-day list began.
  return start >= since && index + 1 < patches.length ? `Full patch (${span})` : `${span} on patch`;
}

/** Day options that can change the games returned for the selected patch.
 *  Keeps every window shorter than the patch's age plus the smallest one that covers it.
 *  Mirrors date_options in src-tauri/src/overlay/render/tft/stats.rs. */
export function dateOptions(patches: PatchInfo[] | null, { patch }: Question, now: number): Days[] {
  if (!patches || patch !== PATCH_CURRENT) return DAYS;
  const start = patches[0]?.start;
  if (start == null) return DAYS;
  const covered = now - start;
  const cover = DAYS.find(days => days * 86400 >= covered);
  return DAYS.filter(days => days * 86400 < covered || days === cover);
}

/** The days value sent when the Date control is hidden or clamps a selection
 *  that is no longer shown. Mirrors effective_days in
 *  src-tauri/src/overlay/render/tft/stats.rs. */
export function effectiveDays(patches: PatchInfo[] | null, question: Question, now: number): Days {
  const options = dateOptions(patches, question, now);
  return !options.length || options.includes(question.days) ? question.days : options[options.length - 1];
}

/** The value shown for a chosen patch. The current patch label comes from the answer. */
export function patchLabel(patch: string): string {
  if (!patch || patch === PATCH_CURRENT) return "";
  const cut = patch.indexOf("_");
  return cut < 0 ? patch : `${patch.slice(0, cut)}${patch.slice(cut + 1)}`;
}
/** MetaTFT's site splits a past patch option into separate `patch` and `b_patch` filters. */
export function patchParams(patch: string): [string, string][] {
  if (!patch || patch === PATCH_CURRENT) return [];
  const cut = patch.indexOf("_");
  if (cut <= 0) return [];
  return [["patch", patch.slice(0, cut)], ["b_patch", patch.slice(cut + 1)]];
}
export const DAY_LABEL: Record<Days, string> = { 1: "1 day", 3: "3 days", 7: "7 days" };
/** MetaTFT's explorer rank codes: the per-rank keys of the rank-counts reply. */
export const RANK_TIERS = ["RANKUNKNOWN", "IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] as const;
export type RankCode = (typeof RANK_TIERS)[number];
const isRank = (value: string): value is RankCode => (RANK_TIERS as readonly string[]).includes(value);
const ALL_CODES = "IRON,BRONZE,SILVER,GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER";
/** The overlay's rank presets (`Rank` in src-tauri/src/overlay/render/tft/stats.rs):
 *  same list, labels, order, default and request params. */
export const RANK_PRESETS = [
  { value: "all", label: "All ranks", param: null, codes: [] },
  { value: "gold_plus", label: "Gold+", param: "GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER", codes: ["GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] },
  { value: "platinum_plus", label: "Platinum+", param: "PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER", codes: ["PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] },
  { value: "emerald_plus", label: "Emerald+", param: "EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER", codes: ["EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] },
  { value: "diamond_plus", label: "Diamond+", param: "DIAMOND,MASTER,GRANDMASTER,CHALLENGER", codes: ["DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] },
  { value: "master_plus", label: "Master+", param: "MASTER,GRANDMASTER,CHALLENGER", codes: ["MASTER", "GRANDMASTER", "CHALLENGER"] },
  { value: "challenger", label: "Challenger", param: "CHALLENGER", codes: ["CHALLENGER"] },
] as const;
export type RankPreset = (typeof RANK_PRESETS)[number]["value"];
export const DEFAULT_RANK: RankPreset = "diamond_plus";
const codeSet = (raw: string) => [...new Set(raw.split(",").map(value => value.trim().toUpperCase()).filter(Boolean))].sort().join(",");
/** Rank codes in a preset, or in a raw MetaTFT rank list from an answer. */
export function rankCodes(rank: string): RankCode[] {
  const preset = RANK_PRESETS.find(item => item.value === rank);
  if (preset) return preset.codes.length ? preset.codes.filter(isRank) : [...RANK_TIERS];
  const chosen = new Set(rank.split(",").map(value => value.trim().toUpperCase()).filter(isRank));
  return RANK_TIERS.filter(code => chosen.has(code));
}
/** The `rank` request param for a preset; none for All ranks. */
export function rankParam(rank: string): string | null {
  return RANK_PRESETS.find(item => item.value === rank)?.param ?? null;
}
/** Plain words for a preset or a raw MetaTFT rank list, mirroring format_ranks_used. */
export function rankLabel(rank: string): string {
  if (!rank) return "All ranks";
  const wanted = codeSet(rank);
  const preset = RANK_PRESETS.find(item => item.value === rank)
    ?? RANK_PRESETS.find(item => codeSet(item.param ?? ALL_CODES) === wanted);
  if (preset) return preset.label;
  return rank.split(",").map(value => value.trim()).filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(", ");
}
export const LEVELS = [4, 5, 6, 7, 8, 9, 10, 11];
export const STARS = [1, 2, 3];
const MAX_STARS = 4;
const MAX_LEVEL = 11;
export const SLOTS = 3;
// Mirrors ITEM_COUNTS in src-tauri/src/overlay/render/tft/stats.rs.
export const ITEM_COUNTS = {
  any: [], "0": [0], "1": [1], "1+": [1, 2, 3], "0–1": [0, 1],
  "2": [2], "2+": [2, 3], "0–2": [0, 1, 2], "3": [3],
} as const;
export type ItemCount = keyof typeof ITEM_COUNTS;
export const itemCountLabel = (count: ItemCount) => count === "any" ? "Any" : count === "1" ? "1 item" : `${count} items`;
export const MAX_EXCLUSIONS = 6;
// Mirrors MAX_UNITS in src-tauri/src/overlay/render/tft/stats.rs.
export const MAX_UNITS = 5;
export function canAddUnit(question: Question, id: string): boolean {
  const units = question.terms.filter(term => term.kind === "unit" && !term.not);
  return units.length < MAX_UNITS || units.some(term => term.id === id);
}
export const HISTORY_LIMIT = 40;
const BREAKPOINTS_CAP = 8;

export const emptyQuestion: Question = { terms: [], rank: DEFAULT_RANK, days: 3, patch: PATCH_CURRENT };

export const unitTerm = (id: string, patch: Partial<UnitTerm> = {}): UnitTerm =>
  ({ kind: "unit", id, not: false, stars: null, itemCount: "any", held: [], ...patch });
export const traitTerm = (id: string, at: number | null, not = false): TraitTerm =>
  ({ kind: "trait", id, not, step: at == null ? null : { at, up: false } });
export const itemTerm = (id: string, not = false, onUnit: string | null = null): ItemTerm =>
  ({ kind: "item", id, not, ...(onUnit == null ? {} : { on_unit: onUnit }) });
export const levelTerm = (at: number): LevelTerm => ({ kind: "level", id: "level", not: false, step: { at, up: false } });

const steps = (step: Step, top: number) =>
  step.up ? Array.from({ length: Math.max(1, top - step.at + 1) }, (_, i) => step.at + i) : [step.at];

/** Clicking a ladder step: exactly this, then this or more, then any.
 *  Mirrors `next_step` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function nextStep(current: Step | null, at: number): Step | null {
  if (current?.at !== at) return { at, up: false };
  return current.up ? null : { at, up: true };
}

function itemExclusionParams(term: ItemTerm, question: Question): [string, string][] {
  if (term.on_unit) {
    const owner = question.terms.find(other => other.kind === "unit" && !other.not && other.id === term.on_unit);
    const held = owner?.kind === "unit" ? owner.held.filter(id => id === term.id).length : 0;
    return [["unit_item_unique", `!${term.on_unit}-1&${term.id}-${held + 1}`]];
  }
  return [["item_unique", `!${term.id}-1`]];
}

function termParams(term: Term, question: Question, group = 0): [string, string][] {
  const not = term.not ? "!" : "";
  if (term.kind === "board") return [[term.key, not + term.value]];
  if (term.kind === "level") return [["level", not + steps(term.step, MAX_LEVEL).join(",")]];
  if (term.kind === "item") {
    return term.not ? itemExclusionParams(term, question) : [["item_unique", `${term.id}-1`]];
  }
  if (term.kind === "trait") {
    const levels = term.step ? steps(term.step, BREAKPOINTS_CAP) : steps({ at: 1, up: true }, BREAKPOINTS_CAP);
    return [["trait", not + levels.map(level => `${term.id}_${level}`).join(",")]];
  }
  // `-1` is the unit's first copy; MetaTFT counts the best one first.
  const unit = `${term.id}-1`;
  const counts = ITEM_COUNTS[term.itemCount];
  if (!term.stars && !counts.length && !term.held.length) return [["unit_unique", not + unit]];
  const stars = term.stars ? steps(term.stars, MAX_STARS) : [".*"];
  const items: readonly (number | string)[] = counts.length ? counts : [".*"];
  const copies = new Map<string, number>();
  for (const item of term.held) copies.set(item, (copies.get(item) ?? 0) + 1);
  const conditions: [string, string][] = [];
  if (!term.not || term.stars || counts.length) {
    conditions.push(["unit_tier_numitems_unique", stars.flatMap(star => items.map(count => `${unit}_${star}_${count}`)).join(",")]);
  }
  for (const [item, count] of copies) conditions.push(["unit_item_unique", `${unit}&${item}-${count}`]);
  if (!term.not) return conditions;
  // Mirrors UnitTerm::params in src-tauri/src/overlay/render/tft/stats.rs.
  // Negate the conjunction once, so a different loadout still qualifies.
  return conditions.map(([key, value], i) => conditions.length === 1
    ? [key, "!" + value] : [`sf[${group}][!and][${i}][${key}]`, value]);
}

function groupedUnit(term: Term) {
  return term.kind === "unit" && term.not && new Set(term.held).size + Number(!!term.stars || term.itemCount !== "any") > 1;
}

export function questionParams(question: Question): [string, string][] {
  const rank = rankParam(question.rank);
  let group = 0;
  return [...patchParams(question.patch), ["days", String(question.days)], ...(rank ? [["rank", rank] as [string, string]] : []), ...question.terms.flatMap(term => termParams(term, question, groupedUnit(term) ? group++ : 0))];
}

const PATHS: Record<View, (subject: string) => string> = {
  builds: id => `unit_builds/${id}`,
  items: id => `unit_items_unique/${id}-1`,
  holders: id => `item_units_unique/${id}-1`,
  units: () => "units_unique",
  traits: () => "traits",
  levels: () => "level",
  teams: () => "total",
};

/** `subject` is the unit (builds, items) or the item (holders) the answer is about. */
export function viewRequest(question: Question, view: View, subject: string): Request {
  return { path: PATHS[view](subject), params: questionParams(question) };
}
export const totalRequest = (question: Question): Request => ({ path: "total", params: questionParams(question) });
export const rankCountsRequest = (patch: string, days: Days): Request => ({ path: "rank", params: [...patchParams(patch), ["days", String(days)]] });
export const requestKey = (request: Request) =>
  `${request.path}?${request.params.map(([key, value]) => `${key}=${value}`).join("&")}`;

/** The answer to render: only one whose key matches the current question. */
export function answerForKey<T extends { key: string }>(answer: T | null, key: string): T | null {
  return key && answer?.key === key ? answer : null;
}

/** The last answer's totals while another view of the same question loads: they are the same numbers,
 *  and dropping them moves the page. Mirrors `Explorer::totals` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function loadingTotals<T extends { question: Question }>(answer: T | null, question: Question, busy: boolean): T | null {
  return busy && answer && requestKey(totalRequest(answer.question)) === requestKey(totalRequest(question)) ? answer : null;
}

/** The last answer kept on screen while the next one loads, only for the same view and subject. */
export function loadingAnswer<T extends { key: string; view: string; subject: string }>(
  answer: T | null, key: string, view: string, subject: string, busy: boolean,
): T | null {
  return busy && answer && answer.key !== key && answer.view === view && answer.subject === subject ? answer : null;
}

/** Desktop mirror of `Report::new` in `src-tauri/src/overlay/render/tft/stats.rs`:
 *  totals and detail rows must share the patch and rank fallback or share / Without are wrong. */
export function answersAgree(
  total: { patch: string | null; ranks_used: string | null },
  detail: { patch: string | null; ranks_used: string | null } | null,
): boolean {
  return detail == null || (total.patch === detail.patch && total.ranks_used === detail.ranks_used);
}

/** The same conditions on MetaTFT's own page. It does not read rank or days from a link. */
export function siteUrl(question: Question, view: View) {
  const tab = { builds: "builds", items: "items", holders: "items", units: "units", traits: "traits", levels: "units", teams: "units" }[view];
  const names: Record<string, string> = { unit_unique: "unit", unit_item_unique: "unit_item", item_unique: "item" };
  let group = 0;
  const params = question.terms.flatMap(term => {
    if (groupedUnit(term)) return termParams(term, question, group++);
    const not = term.not ? "!" : "";
    if (term.kind === "unit" && (term.stars || term.itemCount !== "any" || (!term.not && term.held.length))) {
      const stars = term.stars ? steps(term.stars, MAX_STARS).join(",") : "x";
      return [["unit", `${not}${term.id}-1_${stars}_${ITEM_COUNTS[term.itemCount].join(",") || "x"}`], ...termParams(term, question).slice(1)];
    }
    if (term.kind === "board" && term.key === "placement") {
      const places = term.value.split(",");
      return [["final_placement", not + places[0] + "-" + places[places.length - 1]]];
    }
    if (term.kind === "trait" && !term.step) return [["trait", not + term.id]];
    return termParams(term, question);
  });
  return `https://www.metatft.com/explorer?tab=${tab}${params.map(([key, value]) =>
    `&${names[key] ?? encodeURIComponent(key)}=${value.replace(/&/g, "%26")}`).join("")}`;
}

/** What one row of an answer is about. `copy` above 1 is the second or third copy of it. */
export type RowSubject =
  | { kind: "build"; unit: string; items: string[] }
  | { kind: "item"; id: string; copy: number }
  | { kind: "unit"; id: string; copy: number }
  | { kind: "trait"; id: string; at: number }
  | { kind: "level"; at: number };

function copyOf(value: string) {
  const match = /^(.+)-(\d+)$/.exec(value);
  return match ? { id: match[1], copy: Number(match[2]) } : { id: value, copy: 1 };
}

export function rowSubject(view: View, key: string | null): RowSubject | null {
  if (!key) return null;
  if (view === "levels") return /^\d+$/.test(key) ? { kind: "level", at: Number(key) } : null;
  if (view === "units") return { kind: "unit", ...copyOf(key) };
  if (view === "traits") {
    const match = /^(.+)_(\d+)$/.exec(key);
    return match && { kind: "trait", id: match[1], at: Number(match[2]) };
  }
  const [unit, rest] = key.split("&");
  if (!rest) return null;
  if (view === "builds") return { kind: "build", unit, items: rest.split("|") };
  return view === "items" ? { kind: "item", ...copyOf(rest) } : { kind: "unit", ...copyOf(unit) };
}

/** Rows that answer nothing: the asked units, the items the unit already holds, and builds without those items.
 *  MetaTFT lists those builds when a board has a second copy of the unit. */
export function isNoise(question: Question, view: View, subject: string, row: RowSubject) {
  const excludedItem = (id: string) => question.terms.some(term =>
    term.kind === "item" && term.not && term.id === id && (term.on_unit == null || term.on_unit === subject));
  if (row.kind === "unit") {
    if (view === "holders") return row.copy > 1 || excludedUnit(question, row.id);
    return row.copy > 1 || excludedUnit(question, row.id)
      || question.terms.some(term => term.kind === "unit" && !term.not && term.id === row.id);
  }
  const held = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === subject)?.held ?? [];
  if (row.kind === "item") return row.copy <= held.filter(item => item === row.id).length || excludedItem(row.id);
  if (row.kind === "build") {
    // Question::subjects in src-tauri/src/overlay/render/tft/stats.rs also checks only additional copies.
    const missing = missingItems(row.items, held);
    return missing.length !== row.items.length - held.length || missing.some(excludedItem);
  }
  return false;
}

export type ItemUse = { games: number; change: number | null };

/** The question an item dropdown asks about its champion. Other filters stay, but an excluded
 *  champion is asked about alone, because no board in the question has it.
 *  Mirrors `item_use_question` in src-tauri/src/overlay/render/tft/stats.rs. */
export const itemUseQuestion = (question: Question, unit: UnitTerm): Question =>
  unit.not ? { ...question, terms: [{ ...unit, not: false }] } : question;

/** Games and place change of each item one more slot could hold on `unit`. */
export function itemUse(question: Question, unit: string, total: Places, rows: { key: string | null; places: Places }[]): Map<string, ItemUse> {
  const found = new Map<string, ItemUse & { copy: number }>();
  for (const { key, places } of rows) {
    const row = rowSubject("items", key);
    const split = row?.kind === "item" && !isNoise(question, "items", unit, row) ? splitRow(places, total) : null;
    if (!split || row?.kind !== "item" || (found.get(row.id)?.copy ?? Infinity) <= row.copy) continue;
    found.set(row.id, { copy: row.copy, games: split.with.games, change: split.verdict === "thin" ? null : split.delta });
  }
  return new Map([...found].map(([id, { games, change }]) => [id, { games, change }]));
}

const wholeUnit = (term: Term, id: string) =>
  term.kind === "unit" && term.not && term.id === id && !term.stars && term.itemCount === "any" && !term.held.length;
export const excludedUnit = (question: Question, id: string) => question.terms.some(term => wholeUnit(term, id));

/** The items of a build the player does not hold yet. */
export function missingItems(items: string[], held: string[]) {
  const left = [...held];
  return items.filter(item => {
    const index = left.indexOf(item);
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  });
}

// ---------- Editing a question ----------

export const sameTerm = (a: Term, b: Term) => a.kind === b.kind && a.id === b.id
  && (a.kind === "item" || a.not === b.not)
  && (!a.not || (a.kind !== "level" && a.kind !== "trait") || ((b.kind === "level" || b.kind === "trait")
    && a.step?.at === b.step?.at && a.step?.up === b.step?.up))
  && (a.kind !== "item" || (a.on_unit ?? null) === (b.kind === "item" ? b.on_unit ?? null : null));

export const exclusionsOf = (question: Question) => question.terms.filter(term => term.not);
export const canExclude = (question: Question) => exclusionsOf(question).length < MAX_EXCLUSIONS;

/** Mirrors Question::allows_exclusion in src-tauri/src/overlay/render/tft/stats.rs. */
export function allowsExclusion(question: Question, term: Term) {
  return !question.terms.some(other => {
    if (other.kind !== term.kind || other.id !== term.id) return false;
    if (other.not) return sameTerm(other, term);
    if (term.kind === "board") return true;
    if (term.kind === "item") return !term.on_unit;
    if (term.kind === "unit" && other.kind === "unit") {
      const starsCovered = !term.stars || (other.stars && (term.stars.up ? other.stars.at >= term.stars.at : !other.stars.up && other.stars.at === term.stars.at));
      const counts: readonly number[] = ITEM_COUNTS[term.itemCount];
      const required: readonly number[] = ITEM_COUNTS[other.itemCount];
      return starsCovered && (!counts.length || (required.length > 0 && required.every(count => counts.includes(count))));
    }
    if ((term.kind === "level" || term.kind === "trait") && (other.kind === "level" || other.kind === "trait")) {
      return !term.step || (other.step && (term.step.up ? other.step.at >= term.step.at : !other.step.up && other.step.at === term.step.at));
    }
    return false;
  });
}

export function excludeUnit(question: Question, id: string, stars: Step | null = null): Question {
  const term = unitTerm(id, { not: true, stars });
  if (!canExclude(question)) return question;
  const required = question.terms.find(other => other.kind === "unit" && !other.not && other.id === id);
  return putTerm(required && !stars ? dropTerm(question, required) : question, term);
}

export function exclusionFor(hit: Hit): Term {
  if (hit.kind === "board") return { ...hit, not: true };
  if (hit.kind === "item") return itemTerm(hit.id, true, hit.on);
  if (hit.kind === "unit") return unitTerm(hit.id, {
    not: true, itemCount: hit.threeItems ? "3" : "any", stars: hit.stars ? { at: hit.stars, up: !!hit.up } : null,
  });
  return { ...ladderTerm(hit), not: true };
}

export function ladderTerm(hit: Extract<Hit, { kind: "trait" | "level" }>): TraitTerm | LevelTerm {
  const term = hit.kind === "level" ? levelTerm(hit.at) : traitTerm(hit.id, hit.at);
  if (term.step && hit.up) term.step.up = true;
  return term;
}

/** Mirrors Edit::ExclusionHolder in src-tauri/src/overlay/render/tft/stats.rs. */
export function changeExclusionHolder(question: Question, term: ItemTerm, on: string | null): Question {
  const next = itemTerm(term.id, true, on);
  if (!term.not || !allowsExclusion(question, next)) return question;
  return { ...question, terms: question.terms.map(other => sameTerm(other, term) ? next : other) };
}

export function excludeItem(question: Question, id: string, onUnit: string | null = null): Question {
  if (!canExclude(question)) return question;
  const existing = question.terms.find(term => term.kind === "item" && term.id === id && (term.on_unit ?? null) === onUnit);
  return existing ? question : putTerm(question, itemTerm(id, true, onUnit));
}

export function clearExclusions(question: Question): Question {
  return { ...question, terms: question.terms.filter(term => !term.not) };
}

export function pushHistory<T>(history: T[], previous: T): T[] {
  const next = [...history, previous];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

export function undoQuestion<T>(history: T[]): { question: T; history: T[] } | null {
  if (!history.length) return null;
  return { question: history[history.length - 1], history: history.slice(0, -1) };
}

export function putTerm(question: Question, term: Term): Question {
  if (term.kind === "unit" && !term.not && excludedUnit(question, term.id)) {
    question = { ...question, terms: question.terms.filter(other => !(other.kind === "unit" && other.not && other.id === term.id)) };
  }
  const known = question.terms.some(other => sameTerm(other, term));
  return { ...question, terms: known ? question.terms.map(other => sameTerm(other, term) ? term : other) : [...question.terms, term] };
}

export const dropTerm = (question: Question, term: Term): Question =>
  ({
    ...question,
    terms: question.terms.filter(other => !sameTerm(other, term)
      && !(term.kind === "unit" && !term.not && other.kind === "item" && other.on_unit === term.id)),
  });

/** Star level each unit most often ends the game with while holding three items, loaded once per visit. */
let commonStars: Record<string, number> = {};
export const setCommonStars = (stars: Record<string, number>) => { commonStars = stars; };

/** The first unit takes the focused board item, or starts with three items and the usual star default.
 *  Mirrored by `Edit::AddUnit` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function addUnit(question: Question, id: string, stars: number | null = null, up = false, focusedItem?: string): Question {
  if (!canAddUnit(question, id)) return question;
  const known = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === id);
  const first = !question.terms.some(term => term.kind === "unit" && !term.not);
  const item = first ? looseItem(question, focusedItem) : undefined;
  if (item) {
    const assigned = assignHolder(question, id, item.id);
    return stars == null ? assigned : putTerm(assigned, unitTerm(id, { held: [item.id], stars: { at: stars, up } }));
  }
  const bare = !question.terms.some(term => !term.not && (term.kind === "board" || term.kind === "trait" || term.kind === "item"));
  const defaultStars = first && bare ? stars ?? commonStars[id] ?? 2 : stars;
  const term = known ?? unitTerm(id, { itemCount: first ? "3" : "any", stars: defaultStars == null ? null : { at: defaultStars, up: false } });
  return putTerm(question, { ...term, not: false, stars: stars == null ? term.stars : { at: stars, up } });
}

/** The unit with three items, at any star level unless one is already asked. */
export function requireThreeItems(question: Question, id: string, focusedItem?: string, stars: number | null = null, up = false): Question {
  if (!canAddUnit(question, id)) return question;
  const first = !question.terms.some(term => term.kind === "unit" && !term.not);
  const item = first ? looseItem(question, focusedItem) : undefined;
  const next = item ? assignHolder(question, id, item.id) : question;
  const known = next.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === id);
  const term = known ?? unitTerm(id);
  return putTerm(next, { ...term, itemCount: "3", stars: stars == null ? term.stars : { at: stars, up } });
}

function looseItem(question: Question, focusedItem?: string): ItemTerm | undefined {
  const items = question.terms.filter((term): term is ItemTerm => term.kind === "item" && !term.not && !term.on_unit);
  return items.find(term => term.id === focusedItem) ?? items[0];
}
export function holdItem(question: Question, unit: string, item: string, not = false): Question {
  const term = question.terms.find((other): other is UnitTerm => other.kind === "unit" && other.not === not && other.id === unit);
  if (!term || term.held.length >= SLOTS) return question;
  const held = [...term.held, item];
  const counts = ITEM_COUNTS[term.itemCount];
  const next = putTerm(question, { ...term, held, itemCount: counts.length && Math.max(...counts) < held.length ? "any" : term.itemCount });
  if (not) return next;
  return {
    ...next,
    terms: next.terms.filter(other => !(other.kind === "item" && other.not && other.id === item && other.on_unit === unit)),
  };
}

/** Swaps the unit at `index` and keeps its star level, item filter and held items.
 *  Mirrored by `Edit::ReplaceUnit` in `src-tauri/src/overlay/render/tft/stats.rs`:
 *  choosing the same unit or one already on the board changes nothing. */
export function replaceUnit(question: Question, index: number, id: string): Question {
  const units = question.terms.filter((term): term is UnitTerm => term.kind === "unit" && !term.not);
  const old = units[index];
  if (!old || old.id === id) return question;
  if (units.some(term => term.id === id)) return question;
  return {
    ...question,
    terms: question.terms
      .map(term => term.kind === "unit" && !term.not && term.id === old.id ? { ...term, id } : term)
      .filter(term => !wholeUnit(term, id) && !(term.kind === "item" && term.not && term.on_unit === old.id)),
  };
}

export type ItemTarget = { kind: "unit"; id: string } | { kind: "any" };

/** The holder a new item condition is added to. A full unit target falls back to Any unit. */
export function resolveItemTarget(question: Question, focus: { kind: "unit" | "item"; id: string } | null, target: ItemTarget | null): ItemTarget {
  if (target?.kind === "any") return target;
  const units = question.terms.filter((term): term is UnitTerm => term.kind === "unit" && !term.not);
  const focused = target?.kind === "unit" ? units.find(term => term.id === target.id)
    : focus?.kind === "unit" ? units.find(term => term.id === focus.id) : units[0];
  if (focused && focused.held.length < SLOTS) return { kind: "unit", id: focused.id };
  return { kind: "any" };
}

export function addItem(question: Question, id: string, target: ItemTarget): Question {
  return target.kind === "unit" ? holdItem(question, target.id, id) : putTerm(question, itemTerm(id));
}

/** Moves the asked item from a board-item condition onto a holder unit (Holders view).
 *  A full holder (3 items) is left untouched, keeping the board-item condition.
 *  Mirrors `Edit::AssignBoardItemsToUnit` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function assignHolder(question: Question, unitId: string, itemId: string): Question {
  if (!canAddUnit(question, unitId)) return question;
  const before = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === unitId);
  if (before && before.held.length >= SLOTS) return question;
  const next = dropTerm(question, itemTerm(itemId));
  return holdItem(before ? next : putTerm(next, unitTerm(unitId)), unitId, itemId);
}

/** Applies every missing item of a build to the unit, up to three held items. */
export function applyBuild(question: Question, unit: string, items: string[]): Question {
  const term = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === unit);
  if (!term) return question;
  return missingItems(items, term.held).reduce((next, item) => holdItem(next, unit, item), question);
}

export function dropHeld(question: Question, unit: string, index: number, not = false): Question {
  const term = question.terms.find((other): other is UnitTerm => other.kind === "unit" && other.not === not && other.id === unit);
  if (!term || !term.held[index]) return question;
  const next = putTerm(question, { ...term, held: term.held.filter((_, i) => i !== index) });
  // Edit::RemoveItem in src-tauri/src/overlay/render/tft/stats.rs clears the now-stale extra-copy exclusion.
  return not ? next : dropTerm(next, itemTerm(term.held[index], true, unit));
}

/** "Add filter" on a ledger row. Holders rows move the subject item onto that holder. */
export function addRowFilter(question: Question, view: View, subject: string, row: RowSubject): Question {
  if (row.kind === "build") return applyBuild(question, subject, row.items);
  if (row.kind === "item") {
    if (view === "items") return holdItem(question, subject, row.id);
    if (view === "holders") return assignHolder(question, row.id, subject);
    return putTerm(question, itemTerm(row.id));
  }
  if (row.kind === "unit") return view === "holders" ? assignHolder(question, row.id, subject) : addUnit(question, row.id, null, false, subject);
  if (row.kind === "level") return putTerm(question, levelTerm(row.at));
  return putTerm(question, traitTerm(row.id, row.at));
}

/** True when the question already requires this holder to carry the item,
 *  so excluding the item from that holder only removes an extra copy. */
export function holderCarriesItem(question: Question, unitId: string, itemId: string): boolean {
  const holder = question.terms.find((term): term is UnitTerm => term.kind === "unit" && !term.not && term.id === unitId);
  return holder?.held.includes(itemId) ?? false;
}

/** "Exclude" on a ledger row: a holder row excludes the subject item on that holder, not the champion. */
export function excludeRow(question: Question, view: View, subject: string, row: RowSubject): Question | null {
  if (row.kind === "unit") return view === "holders" ? excludeItem(question, subject, row.id) : excludeUnit(question, row.id);
  if (row.kind === "item") return excludeItem(question, row.id, subject);
  if (row.kind === "trait" || row.kind === "level") {
    const term = row.kind === "trait" ? traitTerm(row.id, row.at, true) : { ...levelTerm(row.at), not: true };
    return canExclude(question) && allowsExclusion(question, term) ? putTerm(question, term) : question;
  }
  return null;
}

/** The views that make sense for what is selected, best first, with Items the default.
 *  A unit with three items has no build left to pick. */
export function viewsFor(subject: Term | undefined): View[] {
  const own: View[] = subject?.not ? [] : subject?.kind === "unit" ? subject.held.length < SLOTS ? ["items", "builds"] : [] : subject?.kind === "item" ? ["holders"] : [];
  return [...own, "units", "traits", "levels", "teams"];
}

/** The three item sockets of a unit term, null where a slot is empty.
 *  Mirrors the item slot state in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function itemSlotStates(term: Pick<UnitTerm, "held">): (string | null)[] {
  return Array.from({ length: SLOTS }, (_, index) => term.held[index] ?? null);
}

/** Boards matching a question and the units on them. */
export type UnitSample = { total: Places; rows: readonly { key: string | null; places: Places }[] };

/** A partner may place at most this much worse than the question before it is no longer suggested. */
const WORSE_SLACK = 0.1;

/** Units worth adding as a filter: played with this question far more than they usually are.
 *  Ranked by share * ln(share / usual share), so neither a unit found in every comp nor a rare
 *  oddity wins, and units that clearly place worse than the question are left out.
 *  Mirrors `suggested_filters` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function suggestedUnitFilters(asked: UnitSample, usual: UnitSample, question: Question, limit = 5): { id: string; avg: number }[] {
  const all = summarize(asked.total);
  const usualGames = summarize(usual.total)?.games;
  if (!all || !usualGames) return [];
  const taken = new Set(question.terms.filter(term => term.kind === "unit").map(term => term.id));
  const usualShare = new Map(usual.rows.map(row => [row.key, (summarize(row.places)?.games ?? 0) / usualGames]));
  return asked.rows.flatMap(row => {
    const parsed = rowSubject("units", row.key);
    const stats = summarize(row.places);
    const usually = usualShare.get(row.key) ?? 0;
    if (parsed?.kind !== "unit" || parsed.copy !== 1 || taken.has(parsed.id) || !stats || !usually) return [];
    const share = stats.games / all.games;
    const score = share * Math.log(share / usually);
    return score > 0 && stats.games >= MIN_GAMES && stats.avg <= all.avg + WORSE_SLACK ? [{ id: parsed.id, avg: stats.avg, score }] : [];
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit).map(({ id, avg }) => ({ id, avg }));
}

// ---------- Names ----------

export type ItemGroup = "Craftable" | "Emblems" | "Artifacts" | "Radiant" | "Other";
export const ITEM_GROUPS: ItemGroup[] = ["Craftable", "Emblems", "Artifacts", "Radiant", "Other"];

export function itemGroup(id: string, assets: Assets): ItemGroup | null {
  if (/_Component_|Consumable|PrismaticQuestItem|ItemChest|CHANGEME/.test(id)) return null;
  if (/_Emblem/.test(id)) return "Emblems";
  if (/_Artifact_/.test(id)) return "Artifacts";
  if (/Radiant/.test(id)) return "Radiant";
  return assets.items[id]?.composition?.length ? "Craftable" : "Other";
}

/** Item type filter groups, in segmented order. `All` keeps the unfiltered list.
 *  Mirrors `ItemType` in `src-tauri/src/overlay/render/tft/stats.rs`. */
export const ITEM_TYPES = ["Craftable", "Artifacts", "Radiant", "Emblems"] as const;
export type ItemType = "All" | (typeof ITEM_TYPES)[number];


export function itemTypeMatches(id: string, type: ItemType, assets: Assets): boolean {
  return type === "All" || itemGroup(id, assets) === type;
}


/** A build belongs to a family only when all of its items do.
 *  Mirrors the build family match in `src-tauri/src/overlay/render/tft/stats.rs`. */
export function buildMatchesItemType(items: readonly string[], type: ItemType, assets: Assets): boolean {
  return type === "All" || items.every(id => itemTypeMatches(id, type, assets));
}

/** Text a ledger row is found by in the row search. */
export function rowSearchText(subject: RowSubject, assets: Assets): string {
  if (subject.kind === "build") return subject.items.map(id => assetName(id, assets.items[id])).join(" ");
  if (subject.kind === "level") return `level ${subject.at}`;
  if (subject.kind === "trait") return `${assetName(subject.id, assets.traits[subject.id])} ${breakpointLabel(subject.id, subject.at, assets)}`;
  const table = subject.kind === "unit" ? assets.champions : assets.items;
  return assetName(subject.id, table[subject.id]);
}

/** Whether a ledger row passes the item family filter, matching the table. */
export function rowMatchesItemType(subject: RowSubject, type: ItemType, assets: Assets): boolean {
  return type === "All"
    || (subject.kind === "item" && itemTypeMatches(subject.id, type, assets))
    || (subject.kind === "build" && buildMatchesItemType(subject.items, type, assets));
}

/** Family chip counts from the visible result rows: noise dropped, row search and Min games applied,
 *  then the same family predicate the table uses. */
export function resultFamilyChoices(
  view: "items" | "builds",
  rows: { key: string | null; places: Places }[],
  question: Question,
  subject: string,
  search: string,
  minGames: number,
  assets: Assets,
): { key: ItemType; count: number }[] {
  const needle = search.trim().toLowerCase();
  const counts = new Map<string, number>();
  let all = 0;
  for (const row of rows) {
    const parsed = rowSubject(view, row.key);
    if (!parsed || isNoise(question, view, subject, parsed)) continue;
    const stats = summarize(row.places);
    if (!stats || stats.games < minGames) continue;
    if (needle && !rowSearchText(parsed, assets).toLowerCase().includes(needle)) continue;
    all += 1;
    for (const key of ITEM_TYPES) if (rowMatchesItemType(parsed, key, assets)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [{ key: "All", count: all }, ...ITEM_TYPES.map(key => ({ key, count: counts.get(key) ?? 0 }))];
}

/** Traits whose only step is one unit say no more than that unit does. */
export const isOwnTrait = (id: string, assets: Assets) => {
  const needs = assets.trait_breakpoints[id];
  return needs?.length === 1 && needs[0] === 1;
};

/** `4`, or what tells two steps with the same unit count apart. */
export function breakpointLabel(id: string, at: number, assets: Assets) {
  const needs = assets.trait_breakpoints[id] ?? [];
  const need = needs[at - 1];
  if (!need) return `Tier ${at}`;
  if (needs.indexOf(need) === at - 1) return String(need);
  // Set 19: True Damage lists its B-side steps after the A-side ones.
  const side = (assets.traits[id]?.effects ?? []).slice(0, at).some(effect => /\bB-Side/i.test(effect)) ? " B-side" : "";
  return `${need}${assets.trait_colors[id]?.[at - 1] === 6 ? " prismatic" : ""}${side}`;
}

// ---------- Search ----------

export type Hit = (
  | BoardHit
  | { kind: "unit"; id: string; name: string; stars: number | null; threeItems?: boolean }
  | { kind: "trait"; id: string; name: string; at: number | null }
  | { kind: "item"; id: string; name: string; on: string | null }
  | { kind: "level"; id: "level"; name: string; at: number }) & { up?: boolean; exclude?: boolean };

/** The holder an item search hit picks: its named unit, or Any unit.
 *  Mirrors the overlay's per-pick target in `item_edit` (`src-tauri/src/overlay/render/tft/stats.rs`). */
export function hitItemTarget(hit: Hit): ItemTarget | null {
  if (hit.kind !== "item") return null;
  return hit.on ? { kind: "unit", id: hit.on } : { kind: "any" };
}

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "");

/** 0 is the best match, null is none. `jg` finds Jeweled Gauntlet. */
function matchRank(name: string, query: string): number | null {
  const text = plain(name);
  if (text === query) return 0;
  if (text.startsWith(query)) return 1;
  const words = text.split(" ");
  if (words.map(word => word[0]).join("") === query) return 2;
  if (words.some(word => word.startsWith(query))) return 3;
  return query.length > 2 && text.replace(/ /g, "").includes(query.replace(/ /g, "")) ? 4 : null;
}

// Mirrors board_hit in src-tauri/src/overlay/render/tft/stats.rs.
// "Emblems 2" counts the board. "Emblems 2 on Braum" counts one holder.
function boardHit(raw: string, assets: Assets): BoardHit | null {
  const text = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const hit = (key: string, value: string, name: string): BoardHit => ({ kind: "board", id: key + "=" + value, key, value, name });
  for (const [tag, label] of Object.entries(board.tags)) {
    if (text === label.toLowerCase() || text + " item" === label.toLowerCase()) return hit("tags", tag, label);
  }
  for (const [key, label] of Object.entries(board.counts)) {
    if (!text.startsWith(label.toLowerCase())) continue;
    const match = /^(\d{1,2})(?:-(\d{1,2})|(\+))?(?: on (.+))?$/.exec(text.slice(label.length).trim() || (key === "placement" ? "1-4" : "1+"));
    if (!match) return null;
    const [, first, last, up, on] = match;
    const low = Number(first);
    const high = up ? (on ? 3 : 8) : Number(last ?? first);
    if (!up && low > high) return null;
    const name = label + " " + low + (up ? "+" : low === high ? "" : "–" + high);
    if (on || key === "placement") {
      if (!low || low > high || high > (on ? 3 : 8)) return null;
      const values = Array.from({ length: high - low + 1 }, (_, i) => low + i).join(",");
      if (!on) return hit(key, values, name);
      const type = (board.types as Record<string, string>)[key];
      if (!type) return null;
      const holder = Object.entries(assets.champions).find(([id, c]) => assets.champion_costs[id] > 0 && plain(c.name) === plain(on));
      if (!holder && on !== "any unit") return null;
      return hit("unit_itemtype_counts", (holder ? holder[0] + "-1" : ".*") + "|" + type + "_" + values, name + " on " + (holder?.[1].name ?? "Any unit"));
    }
    return hit(key, low + "-" + (up ? "any" : high), name);
  }
  return null;
}

/** The best match's common filters right under it: a unit with 3 items, at 3 or 2 stars, and "excluded" for a unit, trait or item.
 *  App only: the overlay's search has no such rows. */
export function withVariants(hits: Hit[], question: Question): Hit[] {
  const [best] = hits;
  if (!best || best.kind === "board" || best.kind === "level" || best.up || (best.kind === "unit" && best.threeItems)) return hits;
  if (best.kind === "unit" ? best.stars != null : best.kind === "trait" && best.at != null) return hits;
  const own = hits.filter(hit => hit.kind === best.kind && hit.id === best.id);
  const plainHit: Hit = best.kind === "item" ? { ...best, on: null } : best;
  const units: Hit[] = best.kind === "unit" ? [{ ...best, threeItems: true }, { ...best, stars: 3 }, { ...best, stars: 2 }] : [];
  const excluded: Hit[] = canExclude(question) && allowsExclusion(question, exclusionFor(plainHit)) ? [{ ...plainHit, exclude: true }] : [];
  return [...own, ...units, ...excluded, ...hits.filter(hit => !own.includes(hit))];
}

/** `kayle 2` is a 2-star Kayle, `4 jug` is 4 Juggernaut, `4` alone is every trait at 4. `holder` takes the items that are typed.
 *  The overlay mirrors these rules in `search_catalog` (`src-tauri/src/overlay/render/tft/stats.rs`). */
export function searchTerms(raw: string, assets: Assets, holder: string | null, limit = 12, holders: string[] = []): Hit[] {
  if (raw.trim().toLowerCase() === "board") {
    return [...Object.values(board.counts), ...Object.values(board.tags)]
      .flatMap(label => boardHit(label, assets) ?? []).sort((a, b) => a.name.localeCompare(b.name));
  }
  const condition = boardHit(raw, assets);
  if (condition) return [condition];
  const threeItems = /\b3\s+items?\b/i;
  if (threeItems.test(raw)) {
    return searchTerms(raw.replace(threeItems, " "), assets, holder, limit, holders)
      .flatMap(hit => hit.kind === "unit" ? [{ ...hit, threeItems: true }] : []);
  }
  const range = /\d\s*\+/.test(raw) ? { up: true } : {};
  const words = plain(raw).split(/\s+/).filter(Boolean);
  const level = /^(?:level|lvl|lv) ?(\d+)$/.exec(words.join(" "));
  if (level && LEVELS.includes(Number(level[1]))) return [{ kind: "level", id: "level", name: `Level ${level[1]}${range.up ? "+" : ""}`, at: Number(level[1]), ...range }];
  const number = words.find(word => /^\d+$/.test(word));
  const query = words.filter(word => word !== number).join(" ");
  const value = number == null ? null : Number(number);
  if (!query && value == null) return [];
  const found: { hit: Hit; rank: number }[] = [];
  const add = (name: string, bias: number, hit: Hit) => {
    const rank = query ? matchRank(name, query) : 0;
    if (rank != null) found.push({ hit, rank: rank + bias });
  };
  if (!query && value != null && value >= 5 && LEVELS.includes(value)) add("", 0, { kind: "level", id: "level", name: `Level ${value}${range.up ? "+" : ""}`, at: value, ...range });
  if (query) for (const [id, asset] of Object.entries(assets.champions)) {
    if ((assets.champion_costs[id] ?? 0) > 0) {
      add(asset.name, 0, { kind: "unit", id, name: asset.name, stars: value && value <= MAX_STARS ? value : null, ...range });
    }
  }
  for (const [id, asset] of Object.entries(assets.traits)) {
    if (isOwnTrait(id, assets) || !assets.trait_breakpoints[id]?.some(Boolean)) continue;
    const needs = assets.trait_breakpoints[id];
    if (query && (value == null || !needs.includes(value))) add(asset.name, .1, { kind: "trait", id, name: asset.name, at: null });
    // No number typed: offer every step, behind units and items that match as well.
    needs.forEach((need, step) => {
      if (need && (value == null || need === value)) add(asset.name, value == null ? .4 : .1, { kind: "trait", id, name: asset.name, at: step + 1, ...range });
    });
  }
  if (query) for (const [id, asset] of Object.entries(assets.items)) {
    if (!itemGroup(id, assets)) continue;
    const bias = itemGroup(id, assets) === "Radiant" ? .3 : .2;
    if (holder) add(asset.name, bias, { kind: "item", id, name: asset.name, on: holder });
    for (const on of holders) if (on !== holder) add(asset.name, bias + .1, { kind: "item", id, name: asset.name, on });
    add(asset.name, holder ? bias + .5 : bias, { kind: "item", id, name: asset.name, on: null });
  }
  return found.sort((a, b) => a.rank - b.rank || a.hit.name.length - b.hit.name.length || a.hit.name.localeCompare(b.hit.name))
    .slice(0, query ? limit : found.length).map(row => row.hit);
}
