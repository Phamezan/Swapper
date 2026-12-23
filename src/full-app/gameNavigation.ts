import type { LaunchTarget } from "../app/types";
import {
  AccountsIcon, CompsIcon, DashboardIcon, DraftIcon, MatchupsIcon, ModsIcon,
  PatchNotesIcon, PlayIcon, SettingsIcon, TierlistIcon, WrenchIcon,
} from "./ui/icons";

export type PageItem = {
  id: string;
  icon: typeof DashboardIcon;
  label?: string;
  later?: true;
  requires?: "draft" | "mods";
};

export const GAMES = [
  {
    id: "league", name: "League of Legends", label: "League", icon: "league", home: "Dashboard",
    groups: [
      { label: "Overview", pages: [{ id: "Dashboard", icon: DashboardIcon }] },
      { label: "Champions", pages: [
        { id: "Tier list & Builds", icon: TierlistIcon },
        { id: "Matchups", icon: MatchupsIcon },
        { id: "Comps", icon: CompsIcon },
        { id: "VODs", icon: PlayIcon },
        { id: "Patch notes", icon: PatchNotesIcon },
        { id: "Champion select", icon: DraftIcon, requires: "draft" },
        { id: "Custom mods", icon: ModsIcon, requires: "mods" },
      ] },
    ],
  },
  {
    id: "tft", name: "Teamfight Tactics", label: "TFT", icon: "tft", home: "TFT Comps",
    groups: [
      { label: "TFT", pages: [
        { id: "TFT Dashboard", label: "Dashboard", icon: DashboardIcon },
        { id: "TFT Comps", label: "Comps", icon: CompsIcon },
        { id: "TFT Stats explorer", label: "Stats explorer", icon: TierlistIcon },
        { id: "TFT Tools", label: "Tools", icon: WrenchIcon },
        { id: "TFT Overlay", label: "Overlay", icon: DraftIcon },
      ] },
      { label: "Updates", pages: [
        { id: "TFT Patch notes", label: "Patch notes", icon: PatchNotesIcon },
      ] },
    ],
  },
] as const satisfies readonly {
  id: string; name: string; label: string; icon: LaunchTarget; home: string;
  groups: readonly { label: string; pages: readonly PageItem[] }[];
}[];

export const APP_PAGES = [
  { id: "Accounts", icon: AccountsIcon },
  { id: "Settings", icon: SettingsIcon },
] as const;

export type GameId = typeof GAMES[number]["id"];
export type AppPage = typeof APP_PAGES[number]["id"];
type GamePage = Exclude<typeof GAMES[number]["groups"][number]["pages"][number], { later: true }>["id"];
export type Location = AppPage | GamePage | `Match:${number}` | `Match:${number}:${string}` | `Player:${string}` | `TftPlayer:${string}` | `TftComp:${string}` | `TftTool:${string}` | `TftRecap:${number}`;

/** Single visibility check shared by the sidebar and the command palette. */
export function isPageVisible(item: PageItem, state: { inDraft: boolean; customMods: boolean }): boolean {
  if (item.later) return false;
  if (item.requires === "draft") return state.inDraft;
  if (item.requires === "mods") return state.customMods;
  return true;
}

const GAME_KEY = "full-app-last-game";
export const gameEntry = (id: GameId) => GAMES.find(game => game.id === id) ?? GAMES[0];
export const appPage = (page: Location) => APP_PAGES.some(entry => entry.id === page);
export const gameGroups = (id: GameId): readonly { label: string; pages: readonly PageItem[] }[] => gameEntry(id).groups;
export const gamePages = (id: GameId) => gameGroups(id).flatMap(group => group.pages);
export const pageIcons = new Map<string, PageItem["icon"]>(
  [...GAMES.flatMap(game => gamePages(game.id)), ...APP_PAGES].map(item => [item.id, item.icon]),
);

export function gameOf(page: string) {
  if (page.startsWith("Match:") || page.startsWith("Player:")) return "league";
  if (page.startsWith("TftPlayer:") || page.startsWith("TftComp:") || page.startsWith("TftTool:") || page.startsWith("TftRecap:")) return "tft";
  return GAMES.find(game => gamePages(game.id).some(item => !item.later && item.id === page))?.id;
}

export function readGame(): GameId {
  try {
    const saved = localStorage.getItem(GAME_KEY);
    return GAMES.find(game => game.id === saved)?.id ?? GAMES[0].id;
  } catch {
    return GAMES[0].id;
  }
}

export function rememberGame(game: GameId) {
  try { localStorage.setItem(GAME_KEY, game); } catch { /* Navigation still works for this session. */ }
}
