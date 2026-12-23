import { AUGMENT_OPENING, AUGMENT_TIERS, secondTierOdds, thirdTierOdds, type AugmentTierName } from "../tft/augmentOdds";
import { MAX_SURVIVORS, POOL_ROWS, RECIPE_COMPONENTS, SHOP_LEVELS, TOOL_TABLES } from "../tft/toolsData";

export type PaletteGame = "league" | "tft";
export type ChampEntry = { id: number; name: string };

/** Shared text normalisation for matching and ranking (apostrophes, dots, dashes, spaces). */
export const norm = (text: string) =>
  text.toLowerCase().replace(/[’'.]/g, "").replace(/&/g, " ").replace(/[-/]/g, " ").replace(/\s+/g, " ").trim();

export const compactName = (text: string) => norm(text).replace(/ /g, "");

export const SPELL_KEYS = ["Q", "W", "E", "R"] as const;

export type ToolId =
  | "augment-odds" | "shop" | "xp" | "pool" | "player-damage" | "recipes" | "augment-loot"
  | "matchup" | "build" | "cooldowns";
export type ToolArg = number | AugmentTierName;

export type ToolDef = { id: ToolId; name: string; hint: string; slots: number; names: string[] };

export const TFT_TOOLS: ToolDef[] = [
  { id: "augment-odds", name: "Augment tier odds", hint: "type s g p", slots: 3, names: ["augment tier odds", "augment odds", "aug odds", "aug"] },
  { id: "shop", name: "Shop odds", hint: "8  or  4 8", slots: 2, names: ["shop odds", "shop", "roll odds"] },
  { id: "xp", name: "XP to level", hint: "8  or  5 8", slots: 2, names: ["xp to level", "xp", "experience"] },
  { id: "pool", name: "Champion pool", hint: "1 to 5, or 7", slots: 1, names: ["champion pool", "pool"] },
  { id: "player-damage", name: "Player damage", hint: "4 3  (stage, units left)", slots: 2, names: ["player damage", "damage", "dmg"] },
  { id: "recipes", name: "Item recipes", hint: "bo v  (bow, vest)", slots: 2, names: ["item recipes", "recipes", "recipe", "items"] },
  { id: "augment-loot", name: "Augment loot", hint: "", slots: 0, names: ["augment loot", "loot tables"] },
];

export const LEAGUE_TOOLS: ToolDef[] = [
  { id: "matchup", name: "Matchup", hint: "two champions: ahri zed", slots: 2, names: ["matchup", "vs"] },
  { id: "build", name: "Build", hint: "a champion", slots: 1, names: ["build"] },
  { id: "cooldowns", name: "Cooldowns", hint: "a champion, then q w e r", slots: 2, names: ["cooldowns", "cooldown", "cds", "cd"] },
];

const ALL_TOOLS: ToolDef[] = [...TFT_TOOLS, ...LEAGUE_TOOLS];

export const isLeagueTool = (id: ToolId) => id === "matchup" || id === "build" || id === "cooldowns";

export const toolDef = (id: ToolId) => ALL_TOOLS.find(tool => tool.id === id);

/** Champions whose name starts with `text`, ignoring case, spaces, apostrophes and dots. Exact match first. */
export function matchChampions<T extends ChampEntry>(champions: T[], text: string): T[] {
  const q = norm(text);
  const cq = compactName(text);
  if (!cq) return [];
  return champions
    .filter(champ => norm(champ.name).startsWith(q) || compactName(champ.name).startsWith(cq))
    .sort((a, b) => {
      const aExact = Number(!(norm(a.name) === q || compactName(a.name) === cq));
      const bExact = Number(!(norm(b.name) === q || compactName(b.name) === cq));
      return aExact - bExact || a.name.localeCompare(b.name);
    });
}

const isExactChampion = (champ: ChampEntry, text: string) => {
  const q = norm(text);
  const cq = compactName(text);
  return Boolean(cq) && (norm(champ.name) === q || compactName(champ.name) === cq);
};

const hasChampionContinuation = (champions: ChampEntry[], word: string) => {
  const q = norm(word);
  if (!q) return false;
  return champions.some(champ => {
    const n = norm(champ.name);
    const noDots = champ.name.toLowerCase().replace(/\./g, "");
    return n.startsWith(`${q} `) || noDots.startsWith(`${q}'`) || noDots.startsWith(`${q}’`);
  });
};

const pickCommittedChampion = (champions: ChampEntry[], phrase: string): ChampEntry | null => {
  const matches = matchChampions(champions, phrase);
  if (!matches.length) return null;
  const exact = matches.find(champ => isExactChampion(champ, phrase));
  if (exact) return exact;
  return matches.length === 1 ? matches[0] : null;
};

/** Shortest prefix that names one component: sword "s", bow "bo", belt "be". */
export const COMPONENT_CODES: string[] = (() => {
  const names = RECIPE_COMPONENTS.map(component => component.name.toLowerCase());
  return names.map(name => {
    let length = 1;
    while (names.filter(other => other.startsWith(name.slice(0, length))).length > 1) length += 1;
    return name.slice(0, length);
  });
})();

const COMPONENT_NAMES = RECIPE_COMPONENTS.map(component => component.name.toLowerCase());
const SHOP_LEVEL_SET = new Set(SHOP_LEVELS.map(row => row.level));
const POOL_COST_SET = new Set(POOL_ROWS.map(row => row.cost));
const AUGMENT_LETTERS: Record<string, AugmentTierName> = { s: "Silver", g: "Gold", p: "Prismatic" };

const digits = (text: string) => /^\d{1,2}$/.test(text) ? Number(text) : null;

/** Values the next slot can take, used to judge a half-typed number at once. */
function allowed(id: ToolId, args: ToolArg[]): number[] {
  const def = toolDef(id);
  if (!def || args.length >= def.slots) return [];
  switch (id) {
    case "shop": return args.length === 0 || (args[0] as number) <= 5 ? [...SHOP_LEVEL_SET] : [];
    case "xp": return args.length === 0 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : Array.from({ length: 10 }, (_, i) => i + 1).filter(level => level > (args[0] as number));
    case "pool": return [...POOL_COST_SET];
    case "player-damage": return args.length === 0 ? [1, 2, 3, 4, 5, 6, 7, 8] : Array.from({ length: MAX_SURVIVORS + 1 }, (_, i) => i);
    case "recipes": return RECIPE_COMPONENTS.map((_, index) => index);
    default: return [];
  }
}

/** Whole percents of the next tier roll, mirroring the Tools page math. */
export function oddsAfter(picked: AugmentTierName[]): Record<AugmentTierName, number> {
  const blank: Record<AugmentTierName, number> = { Silver: 0, Gold: 0, Prismatic: 0 };
  if (!picked.length) {
    for (const tier of AUGMENT_TIERS) blank[tier] = Number(AUGMENT_OPENING[tier].replace("%", ""));
    return blank;
  }
  const odds = picked.length === 1 ? secondTierOdds(picked[0]) : picked.length === 2 ? thirdTierOdds(picked[0], picked[1]) : [];
  for (const entry of odds) blank[entry.tier] = entry.percent;
  return blank;
}

export function parseComponentWord(word: string): number | null {
  const lower = word.toLowerCase();
  const index = COMPONENT_NAMES.findIndex((name, at) => name === lower || COMPONENT_CODES[at] === lower);
  return index >= 0 ? index : null;
}

/** Accessible name for a removable value piece in the palette field. */
export function pieceLabel(id: ToolId, value: ToolArg, index: number, all: ToolArg[], champions: ChampEntry[] = []): string {
  switch (id) {
    case "recipes": return RECIPE_COMPONENTS[value as number]?.name ?? String(value);
    case "shop": return index === 0 && all.length > 1 ? `${value}-cost` : `level ${value}`;
    case "xp": return `level ${value}`;
    case "pool": return `${value}-cost`;
    case "player-damage": return index === 0 ? `stage ${value}` : `${value} ${value === 1 ? "unit" : "units"}`;
    case "matchup":
    case "build":
      return champions.find(champ => champ.id === Number(value))?.name ?? String(value);
    case "cooldowns":
      return index === 0
        ? champions.find(champ => champ.id === Number(value))?.name ?? String(value)
        : SPELL_KEYS[value as number] ?? String(value);
    default: return String(value);
  }
}

function parseValue(id: ToolId, word: string, args: ToolArg[]): number | null {
  if (id === "recipes") return parseComponentWord(word);
  const value = digits(word);
  return value != null && allowed(id, args).includes(value) ? value : null;
}

export function refuseMessage(id: ToolId): string {
  switch (id) {
    case "shop": return "A level (1 to 11), or a cost then a level: 4 8";
    case "xp": return "A level (2 to 10), or from and to: 5 8";
    case "pool": return "A cost: 1 to 5, or 7";
    case "player-damage": return `Stage 1 to 8, then 0 to ${MAX_SURVIVORS} surviving units`;
    case "recipes": return `Components: ${COMPONENT_NAMES.join(", ")}`;
    case "matchup": return "Pick two different champions: ahri zed";
    case "build": return "Type or pick a champion";
    case "cooldowns": return "A champion, then q, w, e or r";
    default: return "";
  }
}

export const tooManyMessage = (id: ToolId): string => `Too many values. ${refuseMessage(id)}`;

/** Tiers that can still come next after the tiers already picked. */
export function tierChoices(args: ToolArg[]): AugmentTierName[] {
  const picked = args.filter((arg): arg is AugmentTierName => AUGMENT_TIERS.includes(arg as AugmentTierName));
  if (!picked.length) return AUGMENT_TIERS.filter(tier => Number(AUGMENT_OPENING[tier].replace("%", "")) > 0);
  const odds = picked.length === 1 ? secondTierOdds(picked[0]) : picked.length === 2 ? thirdTierOdds(picked[0], picked[1]) : [];
  return odds.map(entry => entry.tier);
}

export type ToolInput = { args: ToolArg[]; draft: string; error: string };

/** Text that represents a committed piece when rebuilding a player search after a pick or removal. */
export function rawPieceText(id: ToolId, value: ToolArg, index: number, champions: ChampEntry[] = []): string {
  switch (id) {
    case "recipes": return RECIPE_COMPONENTS[value as number]?.name ?? String(value);
    case "shop":
    case "xp":
    case "pool":
    case "player-damage":
      return String(value);
    case "matchup":
    case "build":
      return champions.find(champ => champ.id === Number(value))?.name ?? String(value);
    case "cooldowns":
      return index === 0
        ? champions.find(champ => champ.id === Number(value))?.name ?? String(value)
        : SPELL_KEYS[value as number] ?? String(value);
    default: return String(value);
  }
}

const defaultToolWord = (id: ToolId) =>
  id === "player-damage" ? "damage" : id === "augment-odds" ? "aug" : id === "cooldowns" ? "cd" : id;

/** Carries a field edit over to the text as typed; null when the tidied field no longer matches its end. */
export function editRaw(raw: string | null, before: string, after: string): string | null {
  if (raw == null) return null;
  if (after.startsWith(before)) return raw + after.slice(before.length);
  return raw.endsWith(before) ? raw.slice(0, raw.length - before.length) + after : null;
}

/** Rebuilds the raw search line from the tool word, committed pieces and current field text. */
export function rawToolQuery(id: ToolId, args: ToolArg[], text: string, champions: ChampEntry[] = [], toolWord?: string): string {
  const word = toolWord?.trim() || defaultToolWord(id);
  const head = [word, ...args.map((value, index) => rawPieceText(id, value, index, champions))].filter(Boolean).join(" ");
  if (!text) return head;
  if (text.startsWith("#") || text.startsWith(" ")) return `${head}${text}`;
  return `${head} ${text}`;
}

function feedLeagueTool(id: ToolId, args: ToolArg[], text: string, champions: ChampEntry[]): ToolInput {
  const slots = toolDef(id)?.slots ?? 0;
  const normalized = text.replace(/\s+/g, " ");
  const parts = normalized.split(" ");
  const next = [...args];
  // "cd zed" already shows the answer and asks for a spell key, so the key may follow without a space.
  if (id === "cooldowns" && !next.length && !matchChampions(champions, text).length) {
    const spell = "qwer".indexOf(text.slice(-1).toLowerCase());
    const champion = spell >= 0 ? pickCommittedChampion(champions, text.slice(0, -1)) : null;
    if (champion) return { args: [champion.id, spell], draft: "", error: "" };
  }
  let i = 0;
  while (i < parts.length) {
    const word = parts[i];
    if (!word) { i += 1; continue; }
    if (next.length >= slots) return { args: next, draft: parts.slice(i).join(" "), error: tooManyMessage(id) };
    const lowerWord = word.toLowerCase();
    if (id === "cooldowns" && next.length === 1) {
      const spell = "qwer".indexOf(lowerWord);
      if (lowerWord.length === 1 && spell >= 0) {
        next.push(spell);
        i += 1;
        continue;
      }
      return { args: next, draft: parts.slice(i).join(" "), error: "Press q, w, e or r" };
    }
    if (id === "matchup" && next.length === 1 && lowerWord === "vs" && i < parts.length - 1) {
      i += 1;
      continue;
    }
    const isLast = i === parts.length - 1;
    if (isLast) {
      const matches = matchChampions(champions, word);
      if (!matches.length) return { args: next, draft: word, error: "No champion starts like that" };
      if (id === "matchup" && matches.length === 1 && next[0] === matches[0].id) {
        return { args: next, draft: word, error: refuseMessage(id) };
      }
      return { args: next, draft: word, error: "" };
    }
    // Extend across spaces when later words can still form a multi-word or punctuated champion name.
    let bestEnd = i + 1;
    for (let j = i + 2; j <= parts.length; j += 1) {
      if (!parts[j - 1]) break;
      const span = parts.slice(i, j).join(" ");
      if (matchChampions(champions, span).length > 0) bestEnd = j;
      else break;
    }
    const phrase = parts.slice(i, bestEnd).join(" ");
    const trailingOpen = bestEnd === parts.length;
    const hasMoreNonEmpty = parts.slice(bestEnd).some(Boolean);
    if (trailingOpen || (!hasMoreNonEmpty && hasChampionContinuation(champions, phrase))) {
      return { args: next, draft: parts.slice(i).join(" "), error: "" };
    }
    const picked = pickCommittedChampion(champions, phrase);
    if (!picked) {
      return {
        args: next,
        draft: phrase,
        error: matchChampions(champions, phrase).length > 1 ? "Pick a matching champion" : "No champion called " + phrase,
      };
    }
    if (id === "matchup" && next[0] === picked.id) {
      return { args: next, draft: phrase, error: refuseMessage(id) };
    }
    next.push(picked.id);
    i = bestEnd;
  }
  return { args: next, draft: "", error: "" };
}

/** Feed field text to a tool: whole words become values, the last half-typed one stays a draft. */
export function feedTool(id: ToolId, args: ToolArg[], text: string, champions: ChampEntry[] = []): ToolInput {
  if (isLeagueTool(id)) return feedLeagueTool(id, args, text, champions);
  const def = toolDef(id);
  const slots = def?.slots ?? 0;
  if (id === "augment-odds") {
    const picked = [...args];
    const compact = text.replace(/\s+/g, "");
    for (let i = 0; i < compact.length; i += 1) {
      const letter = compact[i];
      const tier = AUGMENT_LETTERS[letter.toLowerCase()];
      if (!tier) return { args: picked, draft: compact.slice(i), error: "Only s, g or p" };
      if (picked.length >= slots) return { args: picked, draft: compact.slice(i), error: "Three augments already picked" };
      if (!tierChoices(picked).includes(tier)) return { args: picked, draft: compact.slice(i), error: `${picked.join(" then ")} is never followed by ${tier}` };
      picked.push(tier);
    }
    return { args: picked, draft: "", error: "" };
  }
  const normalized = text.replace(/\s+/g, " ");
  const words = normalized.split(" ");
  const next = [...args];
  for (let i = 0; i < words.length - 1; i += 1) {
    const word = words[i];
    if (!word) continue;
    if (next.length >= slots) return { args: next, draft: words.slice(i).join(" "), error: tooManyMessage(id) };
    const value = parseValue(id, word.toLowerCase(), next);
    if (value == null) return { args: next, draft: words.slice(i).join(" "), error: refuseMessage(id) };
    next.push(value);
  }
  const draft = words[words.length - 1] ?? "";
  if (!draft) return { args: next, draft: "", error: "" };
  if (next.length >= slots) return { args: next, draft, error: tooManyMessage(id) };
  const lowerDraft = draft.toLowerCase();
  if (parseValue(id, lowerDraft, next) != null) return { args: next, draft, error: "" };
  const viable = id === "recipes"
    ? COMPONENT_NAMES.some((name, at) => name.startsWith(lowerDraft) || COMPONENT_CODES[at].startsWith(lowerDraft))
    : allowed(id, next).some(value => String(value).startsWith(lowerDraft));
  return { args: next, draft, error: viable ? "" : refuseMessage(id) };
}

/** What the tool is asked right now: values plus a complete half-typed one. */
export function toolValues(id: ToolId, args: ToolArg[], draft: string, champions: ChampEntry[] = []): ToolArg[] {
  const trimmed = draft.trim();
  if (!trimmed || id === "augment-odds") return args;
  if (isLeagueTool(id)) {
    const slots = toolDef(id)?.slots ?? 0;
    if (args.length >= slots) return args;
    if (id === "cooldowns" && args.length === 1) {
      const spell = "qwer".indexOf(trimmed.toLowerCase());
      return trimmed.length === 1 && spell >= 0 ? [...args, spell] : args;
    }
    const matches = matchChampions(champions, trimmed);
    if (matches.length !== 1) return args;
    if (id === "matchup" && args[0] === matches[0].id) return args;
    return [...args, matches[0].id];
  }
  const value = parseValue(id, draft, args);
  return value == null ? args : [...args, value];
}

/** True while the last word is a possible start of a value, but no value yet ("xp 5 1", "vi"). */
export const isUnfinished = (id: ToolId, args: ToolArg[], draft: string, champions: ChampEntry[] = []): boolean =>
  Boolean(draft.trim()) && id !== "augment-odds" && toolValues(id, args, draft, champions).length === args.length;

/** True when no further value is possible, so the typing hint goes away. */
export function toolComplete(id: ToolId, args: ToolArg[], draft: string, champions: ChampEntry[] = []): boolean {
  const def = toolDef(id);
  if (!def || def.slots === 0) return true;
  if (toolValues(id, args, draft, champions).length >= def.slots) return true;
  if (id === "shop" && (args[0] as number) > 5) return true;
  if (id === "xp" && (args[0] as number) >= 10) return true;
  return false;
}

/** Backspace on an empty field: drop the last value; an empty tool is removed by the caller. */
export function stepBack(args: ToolArg[]): ToolArg[] {
  return args.slice(0, -1);
}

export const toolByPhrase = (text: string, game: PaletteGame = "tft"): ToolId | null =>
  (game === "league" ? LEAGUE_TOOLS : TFT_TOOLS).find(tool => tool.names.includes(text.trim().toLowerCase()))?.id ?? null;

/** A tool name followed by usable input switches into the tool ("shop 4 8", "matchup ahri zed"); player lookups stay in search. */
export function toolFromTyping(game: PaletteGame, text: string, names: string[], champions: ChampEntry[] = []): { id: ToolId; rest: string } | null {
  if (text.includes("#")) return null;
  const words = text.replace(/^ +/, "").split(" ");
  for (let count = words.length - 1; count > 0; count -= 1) {
    const phrase = words.slice(0, count).join(" ").toLowerCase();
    const id = toolByPhrase(phrase, game);
    if (!id) continue;
    const rest = words.slice(count).join(" ");
    if (!rest.trim()) return null;
    if (names.some(name => name.startsWith(`${phrase} ${rest.toLowerCase()}`))) return null;
    if (game !== "league" && feedTool(id, [], rest, champions).error) return null;
    return { id, rest };
  }
  return null;
}

/* ---------------- overview ---------------- */

export type OverviewKind = "tool" | "loot" | "page" | "action" | "table";
export type OverviewEntry = { kind: OverviewKind; id: string; name: string; hint?: string };
export type OverviewGroup = { title: string; entries: OverviewEntry[] };

const LOOT_IDS = new Set(["expedition", "magic-roll", "call-to-chaos", "expected-unexpectedness", "backline-blueprint", "frontline-foundation", "slightly-magic-roll", "trait-ladder"]);
export const lootTables = () => TOOL_TABLES.filter(table => table.tab === "augments" && LOOT_IDS.has(table.id));

const pageEntry = (id: string, name: string): OverviewEntry => ({ kind: "page", id, name });
const tableEntry = (id: string, name: string): OverviewEntry => ({ kind: "table", id, name });
const toolEntry = (id: ToolId, hint: string): OverviewEntry => ({ kind: "tool", id, name: toolDef(id)!.name, hint });

const TFT_GO_TO: [string, string][] = [
  ["TFT Dashboard", "Dashboard"], ["TFT Comps", "Comps"], ["TFT Stats explorer", "Stats explorer"],
  ["TFT Overlay", "Overlay"], ["TFT Patch notes", "Patch notes"], ["Settings", "Settings"], ["Accounts", "Accounts"],
];
const LEAGUE_GROUPS: [string, [string, string][]][] = [
  ["Champions", [["Tier list & Builds", "Tier list & Builds"], ["Matchups", "Matchups"], ["Comps", "Comps"], ["VODs", "VODs"]]],
  ["Your game", [["Dashboard", "Dashboard"], ["Champion select", "Champion select"], ["Custom mods", "Custom mods"], ["Patch notes", "Patch notes"]]],
  ["App", [["Settings", "Settings"], ["Accounts", "Accounts"]]],
];

/** `pages` is the app's visible page list, so hidden pages (draft, custom mods) stay hidden here too. */
export function overviewGroups(game: PaletteGame, pages: string[]): OverviewGroup[] {
  const visible = new Set(pages);
  const keep = (id: string) => id === "Settings" || id === "Accounts" || visible.has(id);
  if (game === "tft") return [
    { title: "Use here", entries: [
      toolEntry("augment-odds", "s g p"), toolEntry("shop", "cost level"), toolEntry("xp", "level"),
      toolEntry("pool", "cost"), toolEntry("player-damage", "stage units"), toolEntry("recipes", "two parts"),
    ] },
    { title: "Go to", entries: TFT_GO_TO.filter(([id]) => keep(id)).map(([id, name]) => pageEntry(id, name)) },
    { title: "Augments and loot", entries: [
      tableEntry("augment-list", "Augment tier list"),
      { kind: "loot", id: "augment-loot", name: "Augment loot", hint: `${lootTables().length} tables` },
      tableEntry("golden-egg", "The Golden Egg"), tableEntry("cheat-code", "Cheat Code"),
      tableEntry("orbs", "Loot orb contents"), tableEntry("pve", "PvE loot distribution"),
      tableEntry("solo-1-costs", "Solo 1-costs"),
    ] },
    { title: "Set 19", entries: [
      tableEntry("smeech-unlock", "Smeech unlock"), tableEntry("prismatic", "Prismatic Tour"),
      tableEntry("true-damage", "True Damage cashouts"), tableEntry("eight-bit", "8-Bit high scores"),
      tableEntry("tech-vault", "Tech Vault"), tableEntry("encounters", "Opening encounters"),
    ] },
  ];
  return [
    { title: "Use here", entries: [
      toolEntry("matchup", "two champions"),
      toolEntry("build", "champion"),
      toolEntry("cooldowns", "champion"),
    ] },
    ...LEAGUE_GROUPS.map(([title, entries]) => ({
      title, entries: entries.filter(([id]) => keep(id)).map(([id, name]) => pageEntry(id, name)),
    })).filter(group => group.entries.length > 0),
  ];
}

/* ---------------- movement ---------------- */

export type Cell = { col: number; row: number };

/** Overview cells: each column holds its entries, then the footer runs across every column. */
export function overviewCells(columnSizes: number[], footer: number): Cell[] {
  const cells: Cell[] = [];
  columnSizes.forEach((size, col) => { for (let row = 0; row < size; row += 1) cells.push({ col, row }); });
  const footRow = Math.max(0, ...columnSizes);
  for (let i = 0; i < footer; i += 1) cells.push({ col: i, row: footRow });
  return cells;
}

/** Arrows move inside one column; left and right step to the next column that has a row.
 *  The footer is a short row of cells across every column, so down at a column's last row reaches it. */
export function moveActive(cells: Cell[], active: number, key: string): number {
  const from = cells[active];
  if (!from) return cells[0] ? 0 : -1;
  const down = key === "ArrowDown" || key === "ArrowRight";
  if (key === "ArrowUp" || key === "ArrowDown") {
    const sameColumn = cells.map((cell, index) => ({ cell, index }))
      .filter(({ cell }) => cell.col === from.col && (down ? cell.row > from.row : cell.row < from.row));
    if (sameColumn.length) {
      sameColumn.sort((a, b) => Math.abs(a.cell.row - from.row) - Math.abs(b.cell.row - from.row));
      return sameColumn[0].index;
    }
    // Down from a column beyond the footer width lands on the nearest footer cell.
    if (down) {
      const footRow = Math.max(...cells.map(cell => cell.row));
      const footer = cells.map((cell, index) => ({ cell, index })).filter(({ cell }) => cell.row === footRow && cell.row > from.row);
      if (footer.length) {
        footer.sort((a, b) => Math.abs(a.cell.col - from.col) - Math.abs(b.cell.col - from.col));
        return footer[0].index;
      }
    }
    return active;
  }
  // Left and right: the nearest column in that direction, then the closest row there.
  const columns = [...new Set(cells.map(cell => cell.col))].sort((a, b) => a - b);
  const at = columns.indexOf(from.col);
  const next = columns[at + (down ? 1 : -1)];
  if (next == null) return active;
  const inColumn = cells.map((cell, index) => ({ cell, index })).filter(({ cell }) => cell.col === next);
  inColumn.sort((a, b) => Math.abs(a.cell.row - from.row) - Math.abs(b.cell.row - from.row));
  return inColumn[0].index;
}

export const stepRow = (active: number, count: number, delta: number) => count ? (active + delta + count) % count : 0;
