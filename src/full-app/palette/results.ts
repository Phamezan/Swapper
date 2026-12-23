import type { ChampionOption } from "../../runes/types";
import type { Assets } from "../tft/model";
import type { PlayerHit } from "../playerModel";
import { TOOL_TABLES } from "../tft/toolsData";
import {
  COMPONENT_CODES, feedTool, toolByPhrase, toolFromTyping, TFT_TOOLS, toolValues,
  TFT_TOOLS as TOOLS, type PaletteGame, type ToolArg, type ToolId,
} from "./model";

export type Result =
  | { key: string; kind: "page"; page: string; name: string; sub?: string }
  | { key: string; kind: "run"; tool: ToolId; values: ToolArg[]; name: string; sub?: string }
  | { key: string; kind: "unit"; id: string; name: string; sub?: string }
  | { key: string; kind: "ask"; id: string; variant: "3 star" | "2 star" | "with 3 items"; name: string }
  | { key: string; kind: "champion"; champion: ChampionOption; name: string; sub?: string }
  | { key: string; kind: "player"; player: PlayerHit; name: string; sub?: string }
  | { key: string; kind: "action"; action: "switch" | "restart" | "refresh"; name: string; sub?: string }
  | { key: string; kind: "table"; id: string; name: string; sub?: string }
  | { key: string; kind: "try"; words: string[]; name: string };

const norm = (text: string) => text.toLowerCase().replace(/[’'.]/g, "").replace(/&/g, " ").replace(/[-/]/g, " ").replace(/\s+/g, " ").trim();

const relative = (at: number) => {
  const minutes = Math.floor((Date.now() - at) / 60000);
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
};

const TFT_PAGES: [string, string, string[]][] = [
  ["TFT Dashboard", "Dashboard", ["dashboard", "tft dashboard"]],
  ["TFT Comps", "Comps", ["comps", "tft comps"]],
  ["TFT Stats explorer", "Stats explorer", ["stats explorer", "explorer", "stats"]],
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
  ...[...TFT_PAGES, ...LEAGUE_PAGES].flatMap(([, , names]) => names),
];

const pageHits = (game: PaletteGame, text: string, pages: string[]): Result[] => pageTable(game)
  .filter(([id, label, names]) => (id === "Settings" || id === "Accounts" || pages.includes(id))
    && (norm(label).startsWith(text) || names.some(name => name.startsWith(text)) || norm(label).includes(` ${text}`)))
  .map(([id, label]) => ({ key: `page:${id}`, kind: "page" as const, page: id, name: label, sub: "Page" }));

/** "shop 4 8", "recipes bo v", "sgp" and "4 cost level 8" answered by the tool itself. */
function shortcut(game: PaletteGame, text: string): Result | null {
  if (game !== "tft") return null;
  const costLevel = /^(\d)\s*cost(?:\s*(?:at\s*)?level\s*(\d{1,2}))?$/.exec(text);
  if (costLevel) {
    const cost = Number(costLevel[1]);
    const level = costLevel[2] ? Number(costLevel[2]) : null;
    const def = TOOLS.find(tool => tool.id === "shop")!;
    const values: ToolArg[] = level == null ? [cost] : [cost, level];
    const fed = feedTool("shop", [], values.join(" "));
    if (!fed.error && fed.args.length === values.length) return { key: "run:shop:costlevel", kind: "run", tool: "shop", values,
      name: level == null ? `${cost}-cost shop odds` : `${cost}-cost at level ${level}`, sub: def.name };
  }
  const phrase = text.replace(/\s+/g, " ").trim();
  const named = TFT_TOOLS.find(tool => tool.names.includes(phrase));
  if (named) return { key: `run:${named.id}`, kind: "run", tool: named.id, values: [], name: named.name, sub: "Use here" };
  const [first, ...rest] = phrase.split(" ");
  const id = toolByPhrase(first);
  if (id && rest.length) {
    const fed = feedTool(id, [], rest.join(" "));
    if (!fed.error && fed.args.length) {
      const values = toolValues(id, fed.args, fed.draft);
      return { key: `run:${id}:${values.join(",")}`, kind: "run", tool: id, values, name: `${toolDefName(id)}: ${rest.join(" ")}`, sub: "Use here" };
    }
  }
  return null;
}
const toolDefName = (id: ToolId) => TFT_TOOLS.find(tool => tool.id === id)!.name;

export type ResolveInput = { game: PaletteGame; text: string; pages: string[]; assets: Assets | null; champions: ChampionOption[]; players: PlayerHit[]; launchLabel: string };

/** Ordered results: tools and shortcuts first, then players, pages and units. */
export function resolve({ game, text, pages, assets, champions, players, launchLabel }: ResolveInput): Result[] {
  const q = text.trim();
  if (!q) return [];
  const lower = norm(q);
  const out: Result[] = [];
  const hit = shortcut(game, lower);
  if (hit) out.push(hit);
  const actions: ["switch" | "restart" | "refresh", string, string[]][] = [
    ["switch", "Switch account", ["switch account", "account", "accounts", "switch"]],
    ["restart", launchLabel, ["restart client", "restart riot client", "restart", "launch", "open client"]],
    ["refresh", "Refresh stats", ["refresh stats", "refresh", "reload"]],
  ];
  for (const [action, name, words] of actions) {
    if ([name.toLowerCase(), ...words].some(word => word.startsWith(lower) || word.includes(lower))) out.push({ key: `action:${action}`, kind: "action", action, name });
  }
  for (const player of players) out.push({ key: `player:${player.riotId}`, kind: "player", player, name: player.riotId,
    sub: player.lastPlayed && player.ally != null ? `${player.ally ? "Played with you" : "Played against you"} ${relative(player.lastPlayed)}`
      : player.level != null ? `Level ${player.level}` : "Player profile" });
  if (game === "tft") for (const table of TOOL_TABLES) {
    if (table.tab === "odds" && TFT_TOOLS.some(tool => tool.name === table.title)) continue;
    if (norm(table.title).includes(lower)) out.push({ key: `table:${table.id}`, kind: "table", id: table.id, name: table.title, sub: "Tools" });
  }
  out.push(...pageHits(game, lower, pages));
  if (game === "tft") {
    const units = assets ? Object.entries(assets.champions)
      .filter(([id, asset]) => (assets.champion_costs[id] ?? 0) > 0 && norm(asset.name).includes(lower))
      .sort(([, left], [, right]) => Number(!norm(left.name).startsWith(lower)) - Number(!norm(right.name).startsWith(lower)) || left.name.localeCompare(right.name))
      .slice(0, 4) : [];
    for (const [id, asset] of units) {
      const cost = assets?.champion_costs[id];
      out.push({ key: `unit:${id}`, kind: "unit", id, name: asset.name, sub: cost ? `${cost}-cost` : undefined });
      out.push(
        { key: `ask:${id}:3`, kind: "ask", id, variant: "3 star", name: `${asset.name} 3 star` },
        { key: `ask:${id}:2`, kind: "ask", id, variant: "2 star", name: `${asset.name} 2 star` },
        { key: `ask:${id}:3i`, kind: "ask", id, variant: "with 3 items", name: `${asset.name} with 3 items` },
      );
    }
    if (!hit) for (const tool of TFT_TOOLS) {
      if (tool.names.some(name => name.includes(` ${lower}`))) out.push({ key: `run:${tool.id}:name`, kind: "run", tool: tool.id, values: [], name: tool.name, sub: "Use here" });
    }
  } else {
    const found = champions
      .filter(champion => champion.name.toLowerCase().includes(lower))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(lower)) - Number(!b.name.toLowerCase().startsWith(lower)))
      .slice(0, 8);
    for (const champion of found) out.push({ key: `champion:${champion.id}`, kind: "champion", champion, name: champion.name, sub: "Build and counters" });
  }
  return out;
}

/** Ordinary rows offered when nothing matched, so arrows and Enter still reach an example. */
export function tryRows(game: PaletteGame): Result[] {
  const examples = game === "tft" ? [["jax", "3 star"], ["bow", "vest"], ["4 cost", "level 8"]] : [["ahri"], ["zed"], ["dashboard"]];
  return examples.map(words => ({ key: `try:${words.join(":")}`, kind: "try" as const, words, name: words.join(" ") }));
}

/** The tool name and remaining text when typing has committed to a tool ("shop 4 8"). */
export const committedTool = (game: PaletteGame, text: string) => toolFromTyping(game, text, knownNames());

export { COMPONENT_CODES };
