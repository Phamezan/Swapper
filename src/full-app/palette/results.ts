import { fmtAgo, type ChampionOption } from "../../runes/types";
import type { Assets } from "../tft/model";
import type { PlayerHit } from "../playerModel";
import { RECIPE_GRID, TOOL_TABLES } from "../tft/toolsData";
import {
  COMPONENT_CODES, compactName, feedTool, LEAGUE_TOOLS, matchChampions, norm, parseComponentWord, refuseMessage,
  TFT_TOOLS, toolByPhrase, toolDef, toolFromTyping, toolValues,
  type ChampEntry, type PaletteGame, type ToolArg, type ToolId,
} from "./model";

export type ChampionVariant = "3 star" | "2 star" | "with 3 items";

export type Result =
  | { key: string; kind: "page"; page: string; name: string; sub?: string }
  | { key: string; kind: "run"; tool: ToolId; values: ToolArg[]; name: string; sub?: string }
  | { key: string; kind: "unit"; id: string; name: string; sub?: string; cost?: number; iconUrl?: string | null }
  | { key: string; kind: "ask"; id: string; variant: ChampionVariant; name: string }
  | { key: string; kind: "champion"; champion: ChampionOption; name: string; sub?: string }
  | { key: string; kind: "player"; player: PlayerHit; name: string; sub?: string }
  | { key: string; kind: "action"; action: "switch" | "restart" | "refresh"; name: string; sub?: string }
  | { key: string; kind: "table"; id: string; name: string; sub?: string }
  | { key: string; kind: "note"; name: string; sub?: string }
  | { key: string; kind: "try"; words: string[]; name: string };

const isFullRiotId = (text: string) => /^[^#]+\s*#\s*\S+/.test(text.trim());

const TFT_PAGES: [string, string, string[]][] = [
  ["TFT Dashboard", "Dashboard", ["dashboard", "tft dashboard"]],
  ["TFT Comps", "Comps", ["comps", "tft comps"]],
  ["TFT Stats explorer", "Stats explorer", ["stats explorer", "explorer", "stats"]],
  ["TFT Tools", "Tools", ["tools", "tft tools"]],
  ["TFT Overlay", "Overlay", ["overlay"]],
  ["TFT Patch notes", "Patch notes", ["patch notes", "patches"]],
  ["Settings", "Settings", ["settings"]],
  ["Accounts", "Accounts", ["accounts"]],
];
const LEAGUE_PAGES: [string, string, string[]][] = [
  ["Tier list & Builds", "Tier list & Builds", ["tier list", "builds"]],
  ["Matchups", "Matchups", ["matchups"]],
  ["Comps", "Comps", ["comps"]],
  ["VODs", "VODs", ["vods"]],
  ["Dashboard", "Dashboard", ["dashboard", "home"]],
  ["Champion select", "Champion select", ["champion select", "draft"]],
  ["Custom mods", "Custom mods", ["custom mods", "mods"]],
  ["Patch notes", "Patch notes", ["patch notes", "patches"]],
  ["Settings", "Settings", ["settings"]],
  ["Accounts", "Accounts", ["accounts"]],
];
const pageTable = (game: PaletteGame) => game === "tft" ? TFT_PAGES : LEAGUE_PAGES;

/** Every name a tool or page answers to, so a half-typed name keeps the text field. */
export const knownNames = () => [
  ...TFT_TOOLS.flatMap(tool => tool.names),
  ...LEAGUE_TOOLS.flatMap(tool => tool.names),
  ...[...TFT_PAGES, ...LEAGUE_PAGES].flatMap(([, , names]) => names),
];

const pageHits = (game: PaletteGame, text: string, pages: string[]): Result[] => pageTable(game)
  .filter(([id, label, names]) => (id === "Settings" || id === "Accounts" || pages.includes(id))
    && (norm(label).startsWith(text) || names.some(name => name.startsWith(text)) || norm(label).includes(` ${text}`)))
  .map(([id, label]) => ({ key: `page:${id}`, kind: "page" as const, page: id, name: label, sub: "Page" }));

function matchPair(champions: ChampEntry[], text: string): [ChampEntry, ChampEntry] | null {
  const resolveOne = (phrase: string): ChampEntry | null => {
    const matches = matchChampions(champions, phrase);
    if (!matches.length) return null;
    const q = norm(phrase);
    const cq = compactName(phrase);
    return matches.find(champ => norm(champ.name) === q || compactName(champ.name) === cq)
      ?? (matches.length === 1 ? matches[0] : null);
  };
  const vsParts = text.split(/\s+vs\s+/);
  if (vsParts.length === 2) {
    const a = resolveOne(vsParts[0]);
    const b = resolveOne(vsParts[1]);
    return a && b && a.id !== b.id ? [a, b] : null;
  }
  const words = text.split(" ").filter(Boolean);
  for (let split = 1; split < words.length; split += 1) {
    const a = resolveOne(words.slice(0, split).join(" "));
    const b = resolveOne(words.slice(split).join(" "));
    if (a && b && a.id !== b.id) return [a, b];
  }
  return null;
}

/** "shop 4 8", "recipes bo v", "bow vest", "sgp", "7 cost", "matchup ahri zed", "build ahri", "cd zed r" answered by the tool itself. */
function shortcut(game: PaletteGame, text: string, champions: ChampEntry[]): Result | null {
  const phrase = text.replace(/\s+/g, " ").trim();
  if (game === "league") {
    const named = LEAGUE_TOOLS.find(tool => tool.names.includes(phrase));
    if (named) return { key: `run:${named.id}`, kind: "run", tool: named.id, values: [], name: named.name, sub: "Use here" };
    const words = phrase.split(" ");
    const [first, ...rest] = words;
    const id = toolByPhrase(first, "league");
    if (id && rest.length) {
      const fed = feedTool(id, [], rest.join(" "), champions);
      if (!fed.error) {
        const values = toolValues(id, fed.args, fed.draft, champions);
        if (values.length) {
          return { key: `run:${id}:${values.join(",")}`, kind: "run", tool: id, values, name: `${toolDefName(id)}: ${rest.join(" ")}`, sub: "Use here" };
        }
      } else {
        return { key: `note:${id}:range`, kind: "note", name: fed.error, sub: toolDefName(id) };
      }
    }
    const pair = matchPair(champions, phrase);
    if (pair) {
      const [a, b] = pair;
      return { key: `run:matchup:${a.id},${b.id}`, kind: "run", tool: "matchup", values: [a.id, b.id], name: `${a.name} vs ${b.name}`, sub: "Matchup" };
    }
    return null;
  }
  const costLevel = /^(\d{1,2})\s*cost(?:\s*(?:at\s*)?level\s*(\d{1,2}))?$/.exec(text);
  if (costLevel) {
    const cost = Number(costLevel[1]);
    const hasLevel = Boolean(costLevel[2]);
    const level = hasLevel ? Number(costLevel[2]) : 8;
    if (cost === 7 && !hasLevel) {
      return { key: "run:pool:7", kind: "run", tool: "pool", values: [7], name: "7-cost champion pool", sub: toolDefName("pool") };
    }
    const def = TFT_TOOLS.find(tool => tool.id === "shop")!;
    const values: ToolArg[] = [cost, level];
    const fed = feedTool("shop", [], values.join(" "));
    if (!fed.error && toolValues("shop", fed.args, fed.draft).length === values.length) return { key: "run:shop:costlevel", kind: "run", tool: "shop", values,
      name: `${cost}-cost at level ${level}`, sub: def.name };
    return { key: "note:shop:range", kind: "note", name: refuseMessage("shop"), sub: def.name };
  }
  if (/^[sgp]{2,3}$/.test(phrase)) {
    const fed = feedTool("augment-odds", [], phrase);
    if (!fed.error && fed.args.length === phrase.length) {
      return { key: `run:augment-odds:${fed.args.join(",")}`, kind: "run", tool: "augment-odds", values: fed.args,
        name: `Augment odds: ${fed.args.join(", ")}`, sub: toolDefName("augment-odds") };
    }
  }
  const named = TFT_TOOLS.find(tool => tool.names.includes(phrase));
  if (named) return { key: `run:${named.id}`, kind: "run", tool: named.id, values: [], name: named.name, sub: "Tools" };
  const words = phrase.split(" ");
  if (words.length === 2) {
    const firstPart = parseComponentWord(words[0]);
    const secondPart = parseComponentWord(words[1]);
    if (firstPart != null && secondPart != null) {
      const made = RECIPE_GRID[firstPart]?.[secondPart];
      return {
        key: `run:recipes:${firstPart},${secondPart}`, kind: "run", tool: "recipes",
        values: [firstPart, secondPart], name: made?.name ?? `${words[0]} + ${words[1]}`, sub: toolDefName("recipes"),
      };
    }
  }
  const [first, ...rest] = words;
  const id = toolByPhrase(first);
  if (id && rest.length) {
    const fed = feedTool(id, [], rest.join(" "));
    if (!fed.error && fed.args.length) {
      const values = toolValues(id, fed.args, fed.draft);
      return { key: `run:${id}:${values.join(",")}`, kind: "run", tool: id, values, name: `${toolDefName(id)}: ${rest.join(" ")}`, sub: "Use here" };
    }
    if (fed.error && !text.includes("#")) return { key: `note:${id}:range`, kind: "note", name: fed.error, sub: toolDefName(id) };
  }
  return null;
}

function parseUnitQuery(text: string): { name: string; variant?: ChampionVariant } {
  const match = /^(.+?)\s+(?:(3\s*stars?|3\*|★★★)|(2\s*stars?|2\*|★★)|((?:with\s+)?3\s*items?))$/.exec(text);
  if (!match) return { name: text };
  const variant: ChampionVariant = match[2] ? "3 star" : match[3] ? "2 star" : "with 3 items";
  return { name: match[1].trim(), variant };
}

const unitTraits = (assets: Assets, id: string): string | undefined => {
  const names = Object.keys(assets.champion_traits[id] ?? {}).map(trait => assets.traits[trait]?.name).filter(Boolean);
  return names.length ? names.join(", ") : undefined;
};
const toolDefName = (id: ToolId) => toolDef(id)!.name;

export type ResolveInput = { game: PaletteGame; text: string; pages: string[]; assets: Assets | null; champions: ChampionOption[]; players: PlayerHit[]; launchLabel: string };

/** Ordered results: full Name#TAG first, then tools/shortcuts, champions starting with query, players, pages and units. */
export function resolve({ game, text, pages, assets, champions, players, launchLabel }: ResolveInput): Result[] {
  const q = text.trim();
  if (!q) return [];
  const lower = norm(q);
  const fullId = isFullRiotId(q);
  const playerResults: Result[] = players.map(player => ({
    key: `player:${player.riotId}`, kind: "player" as const, player, name: player.riotId,
    sub: player.lastPlayed && player.ally != null ? `${player.ally ? "Played with you" : "Played against you"} ${fmtAgo(player.lastPlayed)}`
      : player.level != null ? `Level ${player.level}` : "Player profile",
  }));
  const out: Result[] = [];
  if (fullId) out.push(...playerResults);
  const hit = fullId ? null : shortcut(game, lower, champions);
  if (hit && hit.kind !== "note") out.push(hit);
  const actionResults: Result[] = [];
  const actions: ["switch" | "restart" | "refresh", string, string[]][] = [
    ["switch", "Switch account", ["switch account", "account", "accounts", "switch"]],
    ["restart", launchLabel, ["restart client", "restart riot client", "restart", "launch", "open client"]],
    ["refresh", "Refresh stats", ["refresh stats", "refresh", "reload"]],
  ];
  for (const [action, name, words] of actions) {
    if ([name, ...words].some(word => { const n = norm(word); return n.startsWith(lower) || n.includes(lower); })) {
      actionResults.push({ key: `action:${action}`, kind: "action", action, name });
    }
  }
  const tableResults: Result[] = [];
  if (game === "tft") for (const table of TOOL_TABLES) {
    // A tool that runs here has one row for both: Enter opens the table, Tab uses it here.
    if (TFT_TOOLS.some(tool => tool.id === table.id)) continue;
    if (norm(table.title).includes(lower)) tableResults.push({ key: `table:${table.id}`, kind: "table", id: table.id, name: table.title, sub: "Tools" });
  }
  const pagesFound = pageHits(game, lower, pages);
  if (game === "tft") {
    out.push(...actionResults);
    if (!fullId) out.push(...playerResults);
    out.push(...tableResults, ...pagesFound);
    const { name: unitQuery, variant } = parseUnitQuery(lower);
    const units = assets ? Object.entries(assets.champions)
      .filter(([id, asset]) => (assets.champion_costs[id] ?? 0) > 0 && norm(asset.name).includes(unitQuery))
      .sort(([, left], [, right]) => Number(!norm(left.name).startsWith(unitQuery)) - Number(!norm(right.name).startsWith(unitQuery)) || left.name.localeCompare(right.name))
      .slice(0, 4) : [];
    for (const [id, asset] of units) {
      const cost = assets?.champion_costs[id];
      const base: Result = {
        key: `unit:${id}`, kind: "unit", id, name: asset.name,
        sub: assets ? unitTraits(assets, id) : undefined, cost, iconUrl: asset.icon_url,
      };
      const variants: Result[] = [
        { key: `ask:${id}:3`, kind: "ask", id, variant: "3 star", name: `${asset.name} 3 star` },
        { key: `ask:${id}:2`, kind: "ask", id, variant: "2 star", name: `${asset.name} 2 star` },
        { key: `ask:${id}:3i`, kind: "ask", id, variant: "with 3 items", name: `${asset.name} with 3 items` },
      ];
      if (variant) {
        const picked = variants.find(item => item.kind === "ask" && item.variant === variant);
        if (picked) out.push(picked);
        out.push(base, ...variants.filter(item => item !== picked));
      } else {
        out.push(base, ...variants);
      }
    }
    if (!hit && !fullId) for (const tool of TFT_TOOLS) {
      const words = lower.split(" ");
      if (tool.names.some(name => norm(name).includes(lower) || norm(name).includes(` ${words[0]}`))) {
        out.push({ key: `run:${tool.id}:name`, kind: "run", tool: tool.id, values: [], name: tool.name, sub: "Tools" });
      }
    }
    if (hit?.kind === "note" && !out.length) out.push(hit);
  } else {
    const compactQ = compactName(q);
    const found = champions
      .filter(champion => norm(champion.name).includes(lower) || compactName(champion.name).includes(compactQ))
      .sort((a, b) => Number(!(norm(a.name).startsWith(lower) || compactName(a.name).startsWith(compactQ))) - Number(!(norm(b.name).startsWith(lower) || compactName(b.name).startsWith(compactQ))) || a.name.localeCompare(b.name))
      .slice(0, 8);
    const champStarts: Result[] = found.filter(champion => norm(champion.name).startsWith(lower) || compactName(champion.name).startsWith(compactQ))
      .map(champion => ({ key: `champion:${champion.id}`, kind: "champion", champion, name: champion.name, sub: "Build and counters" }));
    const champContains: Result[] = found.filter(champion => !(norm(champion.name).startsWith(lower) || compactName(champion.name).startsWith(compactQ)))
      .map(champion => ({ key: `champion:${champion.id}`, kind: "champion", champion, name: champion.name, sub: "Build and counters" }));
    const leagueToolRows: Result[] = !hit && !fullId
      ? LEAGUE_TOOLS
        .filter(tool => tool.names.some(name => norm(name).startsWith(lower) || norm(name).includes(` ${lower}`)))
        .map(tool => ({ key: `run:${tool.id}:name`, kind: "run" as const, tool: tool.id, values: [], name: tool.name, sub: "Use here" }))
      : [];
    out.push(...champStarts, ...actionResults);
    if (!fullId) out.push(...playerResults);
    out.push(...pagesFound, ...leagueToolRows, ...champContains);
    if (hit?.kind === "note" && !out.length) out.push(hit);
  }
  return out;
}

/** A bare tool that also has a Tools table: Enter opens that table, Tab uses the tool here. */
export const opensTable = (result: Result) => result.kind === "run" && !result.values.length && TOOL_TABLES.some(table => table.id === result.tool);

/** Ordinary rows offered when nothing matched, so arrows and Enter still reach an example. */
export function tryRows(game: PaletteGame): Result[] {
  const examples = game === "tft" ? [["jax", "3 star"], ["bow", "vest"], ["4 cost", "level 8"]] : [["ahri", "zed"], ["build", "ahri"], ["cd", "zed"]];
  return examples.map(words => ({ key: `try:${words.join(":")}`, kind: "try" as const, words, name: words.join(" ") }));
}

/** The tool name and remaining text when typing has committed to a tool ("shop 4 8", "matchup ahri zed"). */
export const committedTool = (game: PaletteGame, text: string, champions: ChampEntry[] = []) => toolFromTyping(game, text, knownNames(), champions);

export { COMPONENT_CODES };
