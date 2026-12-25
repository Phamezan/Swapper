// Shared mocked Tauri IPC for the Fullsized App preview and website demo.
// Art comes from Data Dragon; names and Riot IDs are invented. Never part of the app build.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { matchDetailFixture } from "./match/preview";
import type { FlashKey } from "./buildLogic";
import type { PlayerHit } from "./playerModel";
import { ahriVsZed } from "./fixtures/ahriVsZed";
import { guideAbilities } from "./fixtures/guideAbilities";
import { previewAbilities } from "./fixtures/previewAbilities";
import type { Account, LaunchTarget } from "../app/types";
import { resolveLaunchTarget } from "../app/launchTarget";
import { TFT_OVERLAY_DEFAULT } from "./tft/overlaySettings";

export const DEMO_DDRAGON = "https://ddragon.leagueoflegends.com/cdn";
export const DEMO_VERSION = "16.23.1";

export type DemoProfile = {
  account: Account;
  level: number;
  role: "top" | "jungle" | "mid" | "adc" | "support";
  champions: number[];
  rank: { tier: string; division: string; lp: number; wins: number; losses: number } | null;
  mmr: { tier: string; division: string; lp: number; games: number; trend: number } | null;
  lpSeed: [number, number, number][];
};

export type FullAppMockOptions = {
  accounts?: Account[];
  profiles?: DemoProfile[];
  initialActiveId?: string | null;
  hotkey?: string | null;
  overrides?: (ctx: { getActiveId: () => string | null; isLive: () => boolean; isDraft: () => boolean }) => Record<string, (args: Record<string, any>) => unknown>;
  onSwitch?: (id: string) => void;
};

export function installFullAppMock(options: FullAppMockOptions = {}) {
  const DD = DEMO_DDRAGON;
  const VERSION = DEMO_VERSION;
  const runeIcons = new Map<number, string>();
  const runeReady = fetch(`${DD}/${VERSION}/data/en_US/runesReforged.json`).then(r => r.json()).then((trees: { id: number; icon: string; slots: { runes: { id: number; icon: string }[] }[] }[]) => {
    for (const tree of trees) {
      runeIcons.set(tree.id, `${DD}/img/${tree.icon}`);
      for (const slot of tree.slots) for (const rune of slot.runes) runeIcons.set(rune.id, `${DD}/img/${rune.icon}`);
    }
  }).catch(() => {});

  const CHAMPIONS: Record<number, [string, string]> = {
    266: ["Aatrox", "Aatrox"], 122: ["Darius", "Darius"], 103: ["Ahri", "Ahri"], 64: ["Lee Sin", "LeeSin"], 222: ["Jinx", "Jinx"],
    157: ["Yasuo", "Yasuo"], 777: ["Yone", "Yone"], 875: ["Sett", "Sett"], 902: ["Milio", "Milio"], 67: ["Vayne", "Vayne"],
    17: ["Teemo", "Teemo"], 126: ["Jayce", "Jayce"], 54: ["Malphite", "Malphite"], 86: ["Garen", "Garen"], 24: ["Jax", "Jax"],
    268: ["Azir", "Azir"], 51: ["Caitlyn", "Caitlyn"], 7: ["LeBlanc", "Leblanc"], 58: ["Renekton", "Renekton"],
    61: ["Orianna", "Orianna"], 113: ["Sejuani", "Sejuani"], 498: ["Xayah", "Xayah"], 497: ["Rakan", "Rakan"], 111: ["Nautilus", "Nautilus"], 39: ["Irelia", "Irelia"], 164: ["Camille", "Camille"], 82: ["Mordekaiser", "Mordekaiser"], 516: ["Ornn", "Ornn"], 98: ["Shen", "Shen"],
    412: ["Thresh", "Thresh"], 81: ["Ezreal", "Ezreal"], 238: ["Zed", "Zed"], 11: ["Master Yi", "MasterYi"], 89: ["Leona", "Leona"], 804: ["Yunara", "Yunara"],
    59: ["Jarvan IV", "JarvanIV"], 145: ["Kai'Sa", "Kaisa"], 79: ["Gragas", "Gragas"], 115: ["Ziggs", "Ziggs"], 110: ["Varus", "Varus"], 43: ["Karma", "Karma"], 76: ["Nidalee", "Nidalee"], 101: ["Xerath", "Xerath"], 150: ["Gnar", "Gnar"], 96: ["Kog'Maw", "KogMaw"], 117: ["Lulu", "Lulu"], 897: ["K'Sante", "KSante"], 201: ["Braum", "Braum"], 523: ["Aphelios", "Aphelios"], 78: ["Poppy", "Poppy"], 254: ["Vi", "Vi"], 22: ["Ashe", "Ashe"], 4: ["Twisted Fate", "TwistedFate"], 53: ["Blitzcrank", "Blitzcrank"], 5: ["Xin Zhao", "XinZhao"], 131: ["Diana", "Diana"], 154: ["Zac", "Zac"], 2: ["Olaf", "Olaf"], 163: ["Taliyah", "Taliyah"], 147: ["Seraphine", "Seraphine"], 57: ["Maokai", "Maokai"], 3: ["Galio", "Galio"], 517: ["Sylas", "Sylas"], 84: ["Akali", "Akali"], 112: ["Viktor", "Viktor"], 18: ["Tristana", "Tristana"], 202: ["Jhin", "Jhin"], 25: ["Morgana", "Morgana"], 888: ["Renata Glasc", "Renata"], 526: ["Rell", "Rell"], 432: ["Bard", "Bard"], 14: ["Sion", "Sion"], 104: ["Graves", "Graves"], 120: ["Hecarim", "Hecarim"], 60: ["Elise", "Elise"], 56: ["Nocturne", "Nocturne"], 114: ["Fiora", "Fiora"],
    68: ["Rumble", "Rumble"], 236: ["Lucian", "Lucian"], 267: ["Nami", "Nami"], 221: ["Zeri", "Zeri"], 350: ["Yuumi", "Yuumi"], 950: ["Naafiri", "Naafiri"], 429: ["Kalista", "Kalista"], 69: ["Cassiopeia", "Cassiopeia"], 15: ["Sivir", "Sivir"], 99: ["Lux", "Lux"], 799: ["Ambessa", "Ambessa"], 12: ["Alistar", "Alistar"], 13: ["Ryze", "Ryze"],
    34: ["Anivia", "Anivia"], 40: ["Janna", "Janna"], 42: ["Corki", "Corki"], 44: ["Taric", "Taric"], 48: ["Trundle", "Trundle"], 72: ["Skarner", "Skarner"], 90: ["Malzahar", "Malzahar"], 127: ["Lissandra", "Lissandra"], 203: ["Kindred", "Kindred"], 223: ["Tahm Kench", "TahmKench"], 240: ["Kled", "Kled"], 246: ["Qiyana", "Qiyana"], 360: ["Samira", "Samira"], 711: ["Vex", "Vex"], 800: ["Mel", "Mel"], 887: ["Gwen", "Gwen"], 895: ["Nilah", "Nilah"],
    1: ["Annie", "Annie"], 21: ["Miss Fortune", "MissFortune"], 62: ["Wukong", "MonkeyKing"], 80: ["Pantheon", "Pantheon"], 83: ["Yorick", "Yorick"], 134: ["Syndra", "Syndra"], 518: ["Neeko", "Neeko"], 805: ["Locke", "Locke"], 893: ["Aurora", "Aurora"], 904: ["Zaahen", "Zaahen"],
  };
  const TANK_IDS = new Set([2, 3, 5, 12, 14, 53, 54, 57, 58, 59, 78, 86, 89, 98, 111, 113, 120, 122, 150, 154, 201, 516, 526, 875, 897]);
  const COMPS_CHAMPIONS: Record<number, string> = { 61: "Orianna", 113: "Sejuani", 498: "Xayah", 497: "Rakan", 111: "Nautilus", 59: "JarvanIV", 145: "Kaisa", 79: "Gragas", 110: "Varus", 43: "Karma", 76: "Nidalee", 101: "Xerath", 150: "Gnar", 96: "KogMaw", 897: "KSante", 201: "Braum", 523: "Aphelios", 78: "Poppy", 254: "Vi", 22: "Ashe", 4: "TwistedFate", 53: "Blitzcrank", 5: "XinZhao", 131: "Diana", 154: "Zac", 2: "Olaf", 163: "Taliyah", 888: "Renata", 57: "Maokai", 32: "Amumu", 3: "Galio", 25: "Morgana" };
  const DUO_CHAMPIONS: Record<number, string> = { 115: "Ziggs", 30: "Karthus", 50: "Swain", 45: "Veigar", 910: "Hwei", 147: "Seraphine", 63: "Brand", 901: "Smolder", 117: "Lulu" };
  const key = (id: number) => CHAMPIONS[id]?.[1] ?? DUO_CHAMPIONS[id] ?? COMPS_CHAMPIONS[id] ?? "Aatrox";
  const names = Object.fromEntries(Object.entries(CHAMPIONS).map(([id, [name]]) => [id, name]));
  const now = Date.now();
  const params = new URLSearchParams(location.search);
  const shellState = params;
  let live = params.has("live");
  let flashKey: FlashKey = "keep";
  const startsInDraft = !live && (params.has("draft") || params.has("draft-guide") || params.has("glass-draft"));
  let gamePhase = live ? "InProgress" : startsInDraft ? "ChampSelect" : "None";
  let gameSupported = !params.has("unsupported");
  let gameQueue = 420;

  const previewMod = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    id, name, author: "Ada", version: "1.0.0", category: "champion-skin", champion: "Ahri",
    slotLabel: "Skin, Ahri", slotKey: "skin:ahri", enabled: true, source: null, licence: null, pageUrl: null, runeforgeModId: null, health: "healthy", fatals: 0, errors: 0, ...extra,
  });
  let previewMods = [
    previewMod("m1", "Star Guardian Ahri", { runeforgeModId: "rf-ahri", pageUrl: "https://runeforge.dev/mods/x", source: "runeforge" }),
    previewMod("m2", "Arcade Ahri", { enabled: false }),
    previewMod("m3", "Winter Rift", { author: "Di", category: "map_skin", champion: null, slotLabel: "Map", slotKey: "map", enabled: false, health: "repairable", fatals: 1411 }),
    previewMod("m4", "Quiet Sounds", { author: "", category: null, champion: null, slotLabel: "Other", slotKey: "other", health: null }),
    previewMod("m5", "Clean HUD", { author: "Cy", category: "hud", champion: null, slotLabel: "HUD", slotKey: "hud", health: "repairable", fatals: 0 }),
  ];

  const ROLES = ["top", "jungle", "mid", "adc", "support"] as const;
  const ALLY = [266, 64, 103, 222, 412];
  const ENEMY = [122, 11, 238, 81, 89];

  function buildGame(i: number, opts?: { riotId: string; role: string; champions: number[]; seedOffset: number }) {
    const winPattern = opts?.seedOffset === 1 ? [1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0] : opts?.seedOffset === 2 ? [1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1] : [1, 1, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1];
    const win = winPattern[i] === 1;
    const defaultChamps = [266, 266, 122, 266, 875, 266, 122, 875, 266, 24, 266, 122];
    const championId = opts ? opts.champions[i % opts.champions.length] : defaultChamps[i];
    const role = opts?.role ?? "top";
    const riotId = opts?.riotId ?? "Swapper Demo#EUW";
    const roleIdx = Math.max(0, ROLES.indexOf(role as typeof ROLES[number]));
    const [kills, deaths, assists] = win ? [7 + i % 4, 2 + i % 3, 6 + i % 5] : [3 + i % 3, 7 + i % 2, 4 + i % 3];
    const cs = win ? 210 + i * 3 : 160 + i * 2;
    const items = role === "mid" ? [3118, 4628, 3020, 3089, 3157, 0, 3340] : role === "adc" ? [3031, 3085, 3006, 3036, 3094, 0, 3363] : [6692, 3053, 3071, 3047, 6333, 0, 3340];
    const spells = role === "mid" ? [4, 14] : role === "adc" ? [4, 7] : [4, 12];
    const keystone = role === "mid" ? 8112 : role === "adc" ? 8008 : 8010;
    const players = [...ALLY, ...ENEMY].map((id, p) => ({
      championId: p === 0 ? championId : p === 1 ? [64, 64, 24, 64, 11, 64, 24, 11, 64, 24, 64, 11][i] : id,
      riotId: p === 0 ? riotId : `Player ${p}#DEMO`, me: p === 0, ally: p < 5, role: p === 0 ? role : ROLES[(p + roleIdx) % 5],
      profileIcon: [5367, 29, 4658, 7, 23, 29, 7, 23, 4658, 5367][p],
      kills: p === 0 ? kills : 2 + p % 4, deaths: p === 0 ? deaths : 3 + p % 3, assists: p === 0 ? assists : 4 + p % 5,
      cs: p === 0 ? cs : p === 5 ? (win ? 175 : 205) : 120 + p * 9, damage: p === 0 ? (win ? 26000 : 17000) : 9000 + p * 1300, gold: 9000, vision: 18 + p,
      items,
    }));
    return {
      id: 1000 + (opts?.seedOffset ?? 0) * 100 + i, queue: i % 5 === 4 ? "flex" : "solo", championId, createdAt: now - (i + 1) * 5.4e6, duration: 1500 + i * 70, win, kills, deaths, assists,
      metrics: [null, null, cs / ((1500 + i * 70) / 60)], items, spells, keystone, cs, level: 16,
      role, placement: win ? 1 + i % 3 : 5 + i % 4, lpChange: i % 5 === 4 ? null : win ? 21 : -18, players, opponent: 5,
    };
  }

  function previewRank() {
    const value = params.get("rank");
    if (value === "none" || (params.has("empty") && !value)) return null;
    const parts = value?.split("-") ?? ["EMERALD", "II", "64"];
    return { tier: parts[0], division: parts.length > 2 ? parts[1] : "", lp: Number(parts[parts.length - 1]), wins: 88, losses: 71 };
  }

  const defaultGames = params.has("empty") ? [] : Array.from({ length: 12 }, (_, i) => buildGame(i))
    .map(g => params.has("no-solo") ? { ...g, queue: "normal", lpChange: null } : g)
    .map(g => params.has("today-empty") ? { ...g, createdAt: g.createdAt - 2 * 864e5 } : g);
  if (params.has("locbar-long")) for (const g of defaultGames) for (const player of g.players) {
    if (player.riotId === "Player 1#DEMO") player.riotId = "A very long invented player name for checking the location bar#DEMO";
  }

  const lpHistory = [[1, 2, 40, 70, 60], [1, 2, 62, 71, 60], [1, 2, 44, 71, 61], [1, 2, 71, 72, 61], [1, 1, 20, 73, 61], [1, 1, 41, 74, 61], [1, 1, 23, 74, 62], [1, 2, 64, 75, 62]]
    .map(([, , lp, wins, losses], i) => ({ at: now - (8 - i) * 36e5, tier: "EMERALD", division: "II", lp, wins, losses }));
  if (params.get("lp") === "month") {
    // Anchor points to local calendar days so daily grouping never shifts with the clock (day 0: 1 baseline point, days 1..28: 2 games each, today: latest).
    const today = new Date(now);
    const atDay = (daysAgo: number, hour: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, hour, 0, 0, 0).getTime();
    lpHistory.splice(0, lpHistory.length, ...Array.from({ length: 58 }, (_, i) => {
      const score = Math.round(1870 + i * 10 + 38 * Math.sin(i / 2.2));
      const tier = score >= 2400 ? "DIAMOND" : score >= 2000 ? "EMERALD" : "PLATINUM";
      const at = i === 0 ? atDay(29, 12) : i === 57 ? now : atDay(28 - Math.floor((i - 1) / 2), (i - 1) % 2 === 0 ? 8 : 20);
      return { at, tier, division: ["IV", "III", "II", "I"][Math.floor(score % 400 / 100)], lp: score % 100, wins: 40 + Math.floor(i * 0.7), losses: 30 + i - Math.floor(i * 0.7) };
    }));
  }

  const defaultSummary = {
    metrics: [],
    roles: ROLES.map((role, i) => ({ role, wins: i === 0 ? 7 : i === 2 ? 1 : 0, games: i === 0 ? 10 : i === 2 ? 2 : 0 })),
    champions: [{ id: 266, wins: 5, losses: 1, kda: 4.12 }, { id: 122, wins: 1, losses: 2, kda: 2.05 }, { id: 875, wins: 0, losses: 2, kda: 1.4 }, { id: 24, wins: 1, losses: 0, kda: 5.5 }],
  };
  const defaultSnapshot = {
    championNames: names,
    summoner: { riotId: "Swapper Demo#EUW", level: 287, icon: `${DD}/${VERSION}/img/profileicon/5367.png` },
    rank: previewRank(), fetchedAt: now - (params.has("stale") ? 72e5 : 120000),
    tftRank: params.has("no-tft-rank") ? null : { tier: "DIAMOND", division: "IV", lp: 41, wins: 22, losses: 18 },
    mmr: params.has("empty") ? null : { tier: "DIAMOND", division: "IV", lp: 42, games: 10, trend: 31 },
    games: defaultGames,
    lpHistory: params.has("empty") || params.has("no-baseline") ? [] : lpHistory,
    summaries: { all: defaultSummary, solo: defaultSummary, flex: defaultSummary, normal: { ...defaultSummary, champions: [] } },
  };

  function makeProfileSnapshot(profile: DemoProfile, idx: number) {
    const riotId = profile.account.riotId ?? `${profile.account.name}#DEMO`;
    const profileGames = Array.from({ length: 12 }, (_, i) => buildGame(i, { riotId, role: profile.role, champions: profile.champions, seedOffset: idx }));
    const uniq = [...new Set(profile.champions)];
    const champStats = uniq.map((id, k) => {
      const subset = profileGames.filter(g => g.championId === id);
      const wins = subset.filter(g => g.win).length;
      return { id, wins, losses: subset.length - wins, kda: Number((3.9 - k * 0.65).toFixed(2)) };
    });
    const profSummary = {
      metrics: [],
      roles: ROLES.map(role => ({ role, wins: role === profile.role ? 8 : 0, games: role === profile.role ? 12 : 0 })),
      champions: champStats,
    };
    const profLp = profile.rank
      ? profile.lpSeed.map(([lp, wins, losses], i) => ({ at: now - (profile.lpSeed.length - i) * 36e5, tier: profile.rank!.tier, division: profile.rank!.division, lp, wins, losses }))
      : [];
    return {
      championNames: names,
      summoner: { riotId, level: profile.level, icon: profile.account.iconDataUrl ?? `${DD}/${VERSION}/img/profileicon/${profile.account.profileIconId ?? 5367}.png` },
      rank: profile.rank,
      tftRank: null,
      fetchedAt: now - 120000,
      mmr: profile.mmr,
      games: profileGames,
      lpHistory: profLp,
      summaries: { all: profSummary, solo: profSummary, flex: profSummary, normal: { ...profSummary, champions: [] } },
    };
  }

  const profileSnapshots = new Map<string, typeof defaultSnapshot>();
  const defaultAcc = (id: string, name: string, icon: number, tag = "DEMO"): Account => ({
    id, name, riotId: `${name}#${tag}`, nickname: null, platform: "EUW1", region: "EUW", profileIconId: icon, iconDataUrl: `${DD}/${VERSION}/img/profileicon/${icon}.png`,
  });

  const initialAccounts: Account[] = options.accounts
    ? options.accounts.map(a => ({ ...a }))
    : options.profiles
      ? options.profiles.map((p, idx) => {
        profileSnapshots.set(p.account.id, makeProfileSnapshot(p, idx));
        return { ...p.account };
      })
      : [defaultAcc("a", "Swapper Demo", 5367, "EUW"), { ...defaultAcc("b", "Alt Account", 4658), platform: "KR", region: "KR" }, { ...defaultAcc("c", "Smurf Two", 29), platform: "VN2", region: "VN" }];

  const initialHotkey = options.hotkey !== undefined ? options.hotkey : null;
  const state = {
    accounts: initialAccounts,
    launchTarget: "league" as LaunchTarget,
    activeId: options.initialActiveId !== undefined ? options.initialActiveId : (params.has("no-active") ? null : initialAccounts[0]?.id ?? null),
    isSwitching: false,
    useDeceive: false, riotExe: null, riotDetected: true, deceiveDetected: true, autoApplyTopPreset: false, runeTier: "emerald_plus",
    applySpellsWithRunes: true, importItemsWithRunes: true, hotkey: initialHotkey, hotkeyActive: Boolean(initialHotkey), notificationsEnabled: true, readyCheckNotifications: true, ranked5sLookup: true,
    koreanFont: false, customMods: shellState.has("mods"), customModsPaused: false, customModsRiskAck: shellState.has("mods"), modsRegionBlocked: false, ltkInstalled: shellState.has("mods"),
    ltkVersion: null, ltkOutdated: false, ltkLatestVersion: null, ltkNeedsSetup: false, ltkNotice: null,
    remote: {
      enabled: false, state: "disabled", address: null, tailscaleAddress: null, lanAddress: null, lanMessage: null, lanFirewallNeeded: false, message: null,
      tailscaleInstalled: false, tailscaleRunning: false, dnsName: null, localAddress: null, leagueRunning: true, lcuConnected: true,
      lanReconnectNeeded: false, lanReconnectOldAddress: null, lanReconnectNewAddress: null, lanReconnectSince: null,
    },
  };

  const cards: Record<string, { rank: DemoProfile["rank"]; wins: number; losses: number; lastPlayed: number; updatedAt: number }> = options.profiles
    ? Object.fromEntries(options.profiles.map((p, idx) => [p.account.id, { rank: p.rank, wins: 7 - idx, losses: 3 + idx, lastPlayed: now - 864e5 * (idx + 1), updatedAt: now }]))
    : {
      b: { rank: { tier: "PLATINUM", division: "I", lp: 12, wins: 40, losses: 38 }, wins: 6, losses: 4, lastPlayed: now - 864e5 * 2, updatedAt: now },
      c: { rank: null, wins: 2, losses: 5, lastPlayed: now - 864e5 * 9, updatedAt: now },
    };

  const currentSnapshot = () => (state.activeId && profileSnapshots.get(state.activeId)) || defaultSnapshot;

  const tiers: [number, string, number][] = [[266, "S+", 52.6], [24, "S", 51.4], [875, "S+", 52.2], [86, "S", 51.1], [58, "A", 50.6], [164, "S", 50.9], [82, "A", 51.0], [516, "A", 50.4], [54, "A", 51.3], [122, "B", 49.8], [98, "B", 49.6], [126, "C", 48.7], [17, "C", 48.9], [67, "D", 47.8]];
  const form = (g: number, wins: number) => ({ games: g, wins, kills: g * 6, deaths: g * 4, assists: g * 7 });
  const PREV_TIERS: Record<number, string> = { 24: "A", 58: "S", 122: "C", 126: "D", 266: "S", 67: "D" };
  const WEEK_DELTAS: Record<number, number> = { 875: 2.1, 98: -1.8, 54: 1.4 };
  const rank = (tier: string, division: string) => ({ tier, division, lp: 40, wins: 60, losses: 52 });
  const RANKS = [["EMERALD", "II"], ["DIAMOND", "IV"], ["EMERALD", "I"], ["PLATINUM", "I"], ["EMERALD", "III"], ["EMERALD", "IV"], ["DIAMOND", "III"], ["EMERALD", "II"], ["PLATINUM", "II"], ["EMERALD", "I"]];
  const BADGES = [[], [{ kind: "streak-win", label: "4 win streak", detail: "Won the last 4 ranked games" }], [{ kind: "one-trick", label: "One-trick", detail: "80% of games on this champion" }], [],
    [{ kind: "off-role", label: "Off-role", detail: "Usually plays Mid" }], [{ kind: "streak-loss", label: "3 loss streak", detail: "Lost the last 3 ranked games" }], [], [{ kind: "new-champ", label: "New champ", detail: "First game on this champion" }], [], []];

  const liveView = {
    gameId: 1, queueId: 420, queue: "Ranked Solo/Duo", mapId: 11, gameTime: 754,
    blue: { averageTier: "EMERALD", averageDivision: "II", ranked: 5, physical: 60 }, red: { averageTier: "EMERALD", averageDivision: "I", ranked: 5, physical: 40 },
    players: [...ALLY, ...ENEMY].map((championId, p) => ({
      key: `p${p}`, side: p < 5 ? "blue" : "red", championId, championName: CHAMPIONS[championId][0], riotId: p === 0 ? "Swapper Demo#EUW" : `Player ${p}#DEMO`,
      isSelf: p === 0, isBot: false, position: ROLES[p % 5], spells: [4, p % 5 === 1 ? 11 : 12], keystone: 8010, primaryStyle: 8000, secondaryStyle: 8400,
      summonerLevel: 120 + p * 17, profileIcon: 29, solo: rank(RANKS[p][0], RANKS[p][1]), flex: p % 3 ? null : rank("GOLD", "I"),
      history: { form: form(20, 9 + p % 5), onChampion: form(4 + p, 2 + p % 4), mainRole: [ROLES[p % 5], 70], streak: 0, recent: [] }, badges: BADGES[p],
      damage: "", status: "ready", live: { level: 9 + p % 3, kills: p % 4, deaths: p % 3, assists: p % 5, cs: 80 + p * 6, wardScore: 8, items: [1055, 3047, 6692, 0, 0, 0, 3340], dead: p === 7 },
    })),
  };

  if (params.has("live-stress")) {
    const player = liveView.players[7];
    player.riotId = "A very long invented player name that must stay in its cell#EUW";
    player.badges = [
      { kind: "streak-win", label: "3W streak", detail: "Won the last 3 games" },
      { kind: "new-champ", label: "New on champ", detail: "No recent games on this champion" },
      { kind: "off-role", label: "Off-role?", detail: "Usually plays Mid" },
    ];
    Object.assign(liveView.players[3], { championId: 804, championName: "Yunara", damage: "kPhysical" });
    ["kPhysical", "kPhysical", "kMagic", "kPhysical", ""].forEach((damage, i) => { liveView.players[i].damage = damage; });
    Object.assign(liveView.players[4], { riotId: "", status: "skipped", damage: "" });
    liveView.blue.physical = 75;
  }
  if (params.has("live-pregame")) {
    Object.assign(liveView, { gameTime: null });
    for (const player of liveView.players) Object.assign(player, { live: null });
  }

  const SHARD_ROWS = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]];
  const shardIcon: Record<number, string> = { 5008: "AdaptiveForce", 5005: "AttackSpeed", 5007: "CDRScaling", 5010: "MovementSpeed", 5001: "HealthPlus", 5011: "HealthScaling", 5013: "Tenacity" };
  for (const [id, name] of Object.entries(shardIcon)) runeIcons.set(Number(id), `${DD}/img/perk-images/StatMods/StatMods${name}Icon.png`);
  let runeCatalog: unknown = null;
  const catalogReady = fetch(`${DD}/${VERSION}/data/en_US/runesReforged.json`).then(r => r.json()).then((trees: { id: number; name: string; slots: { runes: { id: number; name: string }[] }[] }[]) => {
    const rune = (r: { id: number; name: string }) => ({ id: r.id, name: r.name, winPct: null, pickPct: null, play: 0 });
    runeCatalog = {
      trees: trees.map(tree => ({ id: tree.id, name: tree.name, keystones: tree.slots[0].runes.map(rune), rows: tree.slots.slice(1).map((slot, i) => ({ kind: "row", label: `Row ${i + 1}`, runes: slot.runes.map(rune) })) })),
      shards: SHARD_ROWS.map((row, i) => ({ kind: "shard", label: `Shard ${i + 1}`, runes: row.map(id => ({ id, name: `Shard ${id}`, winPct: null, pickPct: null, play: 0 })) })),
    };
  }).catch(() => {});

  const ITEM_NAMES: Record<number, string> = {
    1055: "Doran's Blade", 2003: "Health Potion", 3047: "Plated Steelcaps", 3111: "Mercury's Treads", 6692: "Eclipse", 3053: "Sterak's Gage", 3071: "Black Cleaver", 6333: "Death's Dance", 3156: "Maw of Malmortius", 3065: "Spirit Visage", 3026: "Guardian Angel", 6610: "Sundered Sky",
    1037: "Pickaxe", 1036: "Long Sword", 3133: "Caulfield's Warhammer", 3067: "Kindlegem", 3044: "Phage", 3108: "Fiendish Codex",
    1056: "Doran’s Ring", 3118: "Malignance", 4628: "Horizon Focus", 3157: "Zhonya’s Hourglass", 3089: "Rabadon’s Deathcap", 3135: "Void Staff", 3020: "Sorcerer’s Shoes", 3802: "Lost Chapter", 2420: "Seeker’s Armguard",
  };
  const named = (id: number) => ({ id, name: ITEM_NAMES[id] ?? "Item" });
  const SKILLS = "QEWQQRQEQERWEEWRWW";
  const buildOf = (ids: number[], winPct: number, gamesCount: number, order: string) => ({
    starters: [{ ...named(1055), count: 1 }, { ...named(2003), count: 1 }], items: ids.map(named),
    options: [[6333, 4, 53.1, 4200], [3156, 4, 52.4, 1900], [3065, 5, 54, 2100], [3026, 6, 55.2, 1500]].map(([id, slot, wr, g]) => ({ ...named(id), slot, winPct: wr, games: g })),
    games: gamesCount, coreGames: Math.round(gamesCount / 3), coreLen: 3, coreWinPct: winPct, stale: false, updatedAt: null, skillPriority: null, skillOrder: order,
    buyFirst: (ids[0] === 3118 ? [3802, 3108] : [1037, 1036, 3133]).map(named), bootsAfter: 1,
  });
  const runePage = (primaryPageId: number, keystone: number, primaryRunes: number[], secondaryPageId: number, secondaryRunes: number[]) => ({ primaryPageId, keystone, primaryRunes, secondaryPageId, secondaryRunes, shards: [5005, 5008, 5001] });
  const ahriRunes = () => runePage(8100, 8112, [8126, 8138, 8106], 8200, [8226, 8210]);
  const ahriBuild = (matchup = false) => ({
    ...buildOf(matchup ? [3118, 3157, 3020, 3089, 3135, 4628] : [3118, 4628, 3020, 3089, 3135, 3157], matchup ? 48.9 : 52.8, matchup ? 3150 : 18200, "QWEQQRQWQWRWWEEREE"),
    starters: [{ ...named(1056), count: 1 }, { ...named(2003), count: 2 }],
    options: [3157, 4628, 3135].map((id, i) => ({ ...named(id), slot: i + 2, winPct: 51.8, games: 1200 })),
  });

  const searchCalls: { query: string; online: boolean; done: boolean }[] = [];
  const liveChecks: boolean[] = [];
  Object.assign(window, {
    searchCalls, liveChecks, previewNavigate: (target: string) => emit("navigate", target),
    async previewGamePhase(phase: string, supported = true, queueId = 420) {
      gameQueue = queueId;
      gamePhase = phase;
      gameSupported = supported;
      live = ["GameStart", "InProgress", "Reconnect"].includes(phase);
      await emit("live_game_state", live);
      await emit("champ_select", { phase, championId: 0, championName: "", position: "", locked: false });
    },
  });

  const customHandlers = options.overrides?.({
    getActiveId: () => state.activeId,
    isLive: () => live,
    isDraft: () => gamePhase === "ChampSelect",
  });

  mockIPC(async (cmd, args) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = (args ?? {}) as Record<string, any>;
    if (customHandlers?.[cmd]) {
      const result = await customHandlers[cmd](a);
      if (result !== undefined) return result;
    }
    const snap = currentSnapshot();
    if ((shellState.has("glass-draft") || shellState.has("draft-guide") || gamePhase === "ChampSelect") && (cmd === "get_runes" || cmd === "full_app_draft")) {
      const { fixtureView, fixtureDraft } = await import("./champ-select-fixtures");
      const fixture = shellState.has("draft-guide") ? "locked-guide" : "locked";
      return cmd === "get_runes" ? fixtureView(fixture) : { ...fixtureDraft(fixture), queueId: gameQueue, supported: gameSupported };
    }
    switch (cmd) {
      case "mods_list": return { mods: previewMods, regionBlocked: false, inGame: false, appliesNextGame: false, needsClose: false };
      case "mods_set_enabled": previewMods = previewMods.map(m => m.id === a.id ? { ...m, enabled: a.enabled } : m); return { mods: previewMods, regionBlocked: false, inGame: false, appliesNextGame: false, needsClose: false };
      case "mods_thumbnail": return a.id === "m4" ? null : `${DD}/img/champion/splash/${["Ahri", "Jinx", "Ezreal", "Aatrox", "Yasuo"][Number(String(a.id).slice(1)) % 5]}_0.jpg`;
      case "runeforge_thumbnail": return a.url;
      case "runeforge_list": return {
        total: 48, page: a.page, champions: [{ id: 103, name: "Ahri" }, { id: 222, name: "Jinx" }],
        mods: Array.from({ length: 8 }, (_, i) => ({
          id: i === 0 ? "rf-ahri" : `rf-${a.page}-${i}`, slug: `mod-${i}`, name: ["Star Guardian Ahri Reimagined With A Much Longer Title Than Usual", "Arcane Jinx", "Clean HUD", "Summoner's Rift Winter", "Pulsefire Ezreal", "Blood Moon Aatrox", "High Noon Yasuo", "Quiet Announcer"][i],
          author: ["Ada", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Hal"][i], category: "champion_skin", champions: ["Ahri"], status: i === 3 ? "broken" : "working",
          thumbnailUrl: i === 7 ? null : `${DD}/img/champion/splash/${["Ahri", "Jinx", "Ekko", "Ornn", "Ezreal", "Aatrox", "Yasuo", "Sona"][i]}_${i % 2}.jpg`,
          downloadCount: [1695, 48210, 920, 12, 3400, 1500000, 77, 5][i], viewCount: 0, likeCount: [7, 0, 120, 0, 3, 9800, 0, 1][i],
          publishedAt: `2026-${String(1 + i).padStart(2, "0")}-11T12:00:00Z`, updatedAt: null, licence: null, pageUrl: "https://runeforge.dev/mods/x", tags: [],
        })),
      };
      case "plugin:app|version": return "1.0.26";
      case "full_app_search_players": {
        const connected = !params.has("stale") && !params.has("disconnected");
        const call = { query: String(a.query), online: Boolean(a.online), done: false };
        searchCalls.push(call);
        if (a.online && params.has("search-slow")) await new Promise(resolve => setTimeout(resolve, 1000));
        const q = String(a.query).trim().toLowerCase();
        if (a.online && params.has("search-reorder") && q === "exam") await new Promise(resolve => setTimeout(resolve, 800));
        const saved = snap.games.flatMap(g => g.players.filter(p => !p.me && p.riotId.toLowerCase().startsWith(q)).map(p => ({
          riotId: p.riotId, icon: `${DD}/${VERSION}/img/profileicon/29.png`, level: null, ally: p.ally, lastPlayed: g.createdAt,
        })));
        const players: (PlayerHit & { live: boolean })[] = [...new Map(saved.reverse().map(p => [p.riotId, p])).values()].slice(0, 8).map(p => ({ ...p, live: false }));
        if (connected && a.online && q === "demo player#test") players.unshift({ riotId: "Demo Player#TEST", icon: `${DD}/${VERSION}/img/profileicon/29.png`, level: null, ally: false, lastPlayed: 0, live: false });
        if (connected && a.online && !params.has("search-online-fail") && "example".startsWith(q) && q.length >= 2) players.unshift({ riotId: "Example#TAG", icon: null, level: null, ally: null, lastPlayed: null, live: false });
        if (params.has("profile-live")) for (const player of players) player.live = player.riotId === "Player 1#DEMO";
        call.done = true;
        return { connected, players, message: connected ? q.includes("#") && !players.length ? "No player found for that Riot ID." : null : "Open League Client to load a profile. Showing saved players only." };
      }
      case "full_app_player_live": {
        liveChecks.push(Boolean(a.details));
        const active = params.has("profile-live") && !params.has("stale") && !params.has("disconnected");
        const view = active && a.details && !params.has("profile-live-fail") ? { ...liveView, gameTime: null, players: liveView.players.map(p => ({ ...p, isSelf: false, live: null })) } : null;
        return { live: active, view, message: a.details && !view ? "Live players are unavailable. Try again shortly." : null };
      }
      case "full_app_player_profile": {
        const { profileGame } = await import("./playerModel");
        if (params.has("search-slow")) await new Promise(resolve => setTimeout(resolve, 1000));
        if (params.has("search-error")) throw new Error("Preview profile unavailable");
        const isLive = !params.has("stale") && !params.has("disconnected");
        const riotId = String(a.riotId);
        return {
          region: isLive ? "EUW" : null,
          player: { riotId, icon: `${DD}/${VERSION}/img/profileicon/29.png`, level: isLive ? 184 : null, ally: true, lastPlayed: snap.games[0]?.createdAt ?? null },
          solo: isLive ? { ...rank("EMERALD", "II"), recordAvailable: !params.has("profile-no-record"), ...(params.has("profile-ugg-record") && { recordSource: "ugg" }) } : null,
          flex: null,
          profileIcons: Object.fromEntries(snap.games.flatMap(g => g.players.map(p => [p.riotId.toLowerCase(), `${DD}/${VERSION}/img/profileicon/${p.profileIcon}.png`]))),
          games: (riotId === "Demo Player#TEST" ? snap.games : snap.games.map(g => profileGame(g, riotId)).filter((g): g is NonNullable<typeof g> => g !== null))
            .map(g => {
              const me = g.players.find(p => p.me), team = g.players.filter(p => p.ally), minutes = g.duration / 60;
              const kills = team.reduce((sum, p) => sum + p.kills, 0), damage = team.reduce((sum, p) => sum + p.damage, 0);
              return isLive && me ? {
                ...g, spells: [4, g.role === "jungle" ? 11 : 12], keystone: 8010, level: 16, placement: 3,
                metrics: [(g.kills + g.assists) / Math.max(1, g.deaths), kills ? Math.min(100, 100 * (g.kills + g.assists) / kills) : null, g.cs / minutes, me.damage / minutes, damage ? 100 * me.damage / damage : null, me.vision / minutes],
                opponent: g.players.findIndex(p => !p.ally && p.role === g.role),
              } : g;
            })
            .map(g => params.has("profile-no-roles") ? { ...g, role: "" } : g),
          live: isLive, fetchedAt: snap.fetchedAt,
          message: params.has("search-partial") ? "Some profile data could not be loaded. Try again shortly." : null,
        };
      }
      case "get_state": return shellState.has("empty-accounts") ? { ...state, accounts: [], activeId: null } : { ...state, accounts: state.accounts.map(x => ({ ...x })) };
      case "dashboard_snapshot":
        if (params.has("slow")) await new Promise(resolve => setTimeout(resolve, 6000));
        if (shellState.has("loading")) await new Promise(resolve => setTimeout(resolve, 600000));
        if (shellState.has("disconnected")) return { snapshot: null, cards, stale: false, message: null };
        if (params.has("matchup-roles")) return { snapshot: { ...snap, games: [{ ...snap.games[0], championId: 7, role: "top" }] }, cards, stale: false, message: null };
        return { snapshot: snap, cards, stale: (shellState.has("stale") || params.has("stale")), message: (shellState.has("stale") || params.has("stale")) ? "League Client is not running." : null };
      case "full_app_match_detail": {
        if (params.has("detail-error")) throw new Error("Preview: match details unavailable");
        const original = snap.games.find(g => g.id === a.gameId) ?? snap.games[0];
        const { profileGame } = await import("./playerModel");
        let match = a.riotId ? profileGame(original, String(a.riotId)) ?? original : original;
        if (params.has("detail-flex")) match = { ...match, queue: "flex" };
        const detail = matchDetailFixture(match, RANKS.map(([tier, division]) => rank(tier, division)), params);
        if (params.has("slow-ranks")) {
          await emit("match_detail", { ...detail, players: detail.players.map(player => ({ ...player, riotId: player.me ? match.players.find(p => p.me)?.riotId ?? player.riotId : player.riotId, rank: null, rankLoaded: false })) });
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
        return detail;
      }
      case "objective_icon": return a.name === "grub"
        ? "https://raw.communitydragon.org/latest/game/assets/ux/minimap/icons/grub.png"
        : `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-match-history/global/default/${a.name}.png`;
      case "rank_icon": return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/${String(a.tier).replace(/_plus$/, "").replace(/^all$/, "unranked")}.svg`;
      case "rune_icon": await runeReady; if (runeIcons.has(a.id)) return runeIcons.get(a.id); throw new Error("Preview rune icon unavailable");
      case "dashboard_benchmarks": return Object.fromEntries((a.picks as [number, string][]).map(([id, role]) => [`${id}|${role}`, { kills: 5, deaths: 5, assists: 6, damage: 21000, gold: 11000, cs: 185, games: 9000 }]));
      case "get_current_patch": return "16.21";
      case "newest_patch_notes": return "26.21";
      case "patch_banner": return `${DD}/img/champion/splash/${a.version === "26.20" ? "Sett" : "Ekko"}_0.jpg`;
      case "get_latest_patch_notes": {
        if (params.has("pn-error")) throw new Error("Couldn't reach Riot patch notes.");
        if (a.version != null && a.version !== "26.21" && a.version !== "26.20") throw new Error("Only current and previous patches are available");
        const notes = {
          patch: "26.21", title: "League of Legends Patch 26.21 Notes",
          availablePatches: [{ version: "26.21", bannerUrl: null }, { version: "26.20", bannerUrl: null }],
          description: "True Damage has arrived with style! Plus tons to look forward to across SR, Mayhem, Classic, and Arena.",
          date: "2026-10-20T18:00:00.000Z", bannerUrl: `${DD}/img/champion/splash/Aatrox_0.jpg`,
          articleUrl: "https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-21-notes/",
          intro: ["Worlds has begun, but time still passes for the rest of us non-professional mortals, so here we've got 26.21. This is a pretty chunky patch, with changes to some chunks like Rammus, Sion, Nunu & Willump, as well as to a bunch of other champions across roles who've been on top of the game."],
          stale: false, fetchedAt: now,
          sections: [
            {
              title: "Champions", paragraphs: [], entries: [
                { name: "Azir", context: "We've kept the Emperor of the Sands' mana pool pretty dry, but this is overly restrictive now. We're buffing his Mana Growth so he can more freely use his abilities to contest lane.", notes: [], groups: [{ title: "Base Stats", lines: [{ label: "Mana Growth", before: "40/Level", after: "50/Level", text: null }] }] },
                { name: "Caitlyn", context: "Caitlyn's been at a very high pick and ban rate for months, so it's time to nerf her. We're moving some power from her late-game headshots into her early game Q damage.", notes: [], groups: [{ title: "Passive", lines: [{ label: "Damage", before: "60 - 100% AD", after: "60 - 80% AD", text: null }] }, { title: "Q", lines: [{ label: "Base Damage", before: "50 / 90 / 130 / 170 / 210", after: "50 / 95 / 140 / 185 / 230", text: null }] }] },
                { name: "Jinx", context: "Jinx is a touch weak after the item changes, so we're buffing her base attack speed to help her early trades.", notes: [], groups: [{ title: "Base Stats", lines: [{ label: "Attack Speed", before: "0.625", after: "0.645", text: null }] }] },
                { name: "Lee Sin", context: "Dragon’s Rage deals less damage at every rank.", notes: [], groups: [{ title: "R", lines: [{ label: "Kick Damage", before: "175 / 400 / 625 (+200% bonus AD)", after: "150 / 350 / 550 (+200% bonus AD)", text: null }] }, { title: "E - Tempest", lines: [{ label: "Cooldown", before: "12s", after: "15s", text: null }] }] },
              ],
            },
            {
              title: "Items", paragraphs: [], entries: [
                { name: "Dawncore", itemId: 6621, context: "Dawncore is the enchanter capstone that isn't. We're buffing its AP value to make it less purely bound to Healing and Shielding.", notes: [], groups: [{ title: null, lines: [{ label: "Ability Power per 100% Base Mana Regeneration", before: "10", after: "15", text: null }] }] },
                { name: "Hubris", itemId: 6697, context: "Hubris has been overperforming for ranged users, so we're hitting it with a nerf for ranged while helping melee.", notes: [], groups: [{ title: null, lines: [{ label: "Base Bonus Attack Damage", before: "12", after: "15 Melee / 10 Ranged", text: null }] }] },
                { name: "New Preview Relic", itemId: null, context: null, notes: [], groups: [{ title: null, lines: [{ label: "Health", before: "100", after: "120", text: null }] }] },
              ],
            },
            { title: "Runes", paragraphs: [], entries: [{ name: "Lethal Tempo", context: "Adjusting the early attack speed and late-game scaling.", notes: [], groups: [{ title: null, lines: [{ label: "Attack speed per stack", before: "5–9%", after: "6–8%", text: null }] }] }] },
            { title: "Summoner’s Rift Changes", paragraphs: [], entries: [{ name: "Jungle", context: "A small adjustment to jungle monster respawns.", notes: [], groups: [{ title: "Monster camps", lines: [{ label: "Respawn timer", before: "2:15", after: "2:10", text: null }, { label: "New", before: null, after: "The minimap timer appears 15 seconds before a camp respawns.", text: null }] }] }] },
            { title: "ARAM Mayhem", paragraphs: ["Mayhem-exclusive balance."], entries: [{ name: "Azir", context: "An ARAM buff.", notes: [], groups: [{ title: null, lines: [{ label: "Damage", before: "100%", after: "110%", text: null }] }] }] },
            { title: "Arena", paragraphs: ["Arena-exclusive changes."], entries: [] },
            { title: "Upcoming Skins", paragraphs: ["New cosmetic releases."], entries: [] },
            { title: "Bugfixes & QoL Changes", paragraphs: [], entries: [{ name: "", context: null, notes: [], groups: [{ title: null, lines: [{ label: null, before: null, after: null, text: "Fixed a bug where a tooltip displayed the wrong cooldown." }, { label: null, before: null, after: null, text: "Fixed a bug where Lee Sin’s ability could be cast twice in one frame." }] }] }] },
          ],
        };
        if (a.version === "26.20") return {
          ...notes, patch: "26.20", title: "League of Legends Patch 26.20 Notes", date: "2026-10-06T18:00:00.000Z",
          articleUrl: "https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-20-notes/",
          sections: [
            { title: "Champions", paragraphs: [], entries: [{ name: "Caitlyn", context: "Piltover Peacemaker gains damage at every rank.", notes: [], groups: [{ title: "Q", lines: [{ label: "Base Damage", before: "45 / 85 / 125 / 165 / 205", after: "50 / 90 / 130 / 170 / 210", text: null }] }] }, { name: "Lee Sin", context: "Tempest is available more often.", notes: [], groups: [{ title: "E - Tempest", lines: [{ label: "Cooldown", before: "12s", after: "10s", text: null }] }] }] },
            { title: "Items", paragraphs: [], entries: [{ name: "Dawncore", itemId: 6621, context: null, notes: [], groups: [{ title: null, lines: [{ label: "Ability Power", before: "50", after: "60", text: null }] }] }] },
            { title: "Runes", paragraphs: [], entries: [{ name: "Lethal Tempo", context: null, notes: [], groups: [{ title: null, lines: [{ label: "Attack Speed", before: "4%", after: "5%", text: null }] }] }] },
            notes.sections[notes.sections.length - 1],
          ],
        };
        return notes;
      }
      case "get_champion_list": return Object.entries(CHAMPIONS).map(([id, [name]]) => ({ id: Number(id), name, roles: TANK_IDS.has(Number(id)) ? ["tank"] : ["fighter"] }));
      case "champion_icon": return `${DD}/${VERSION}/img/champion/${key(a.id)}.png`;
      case "ambient_background":
        if (a.name !== "client") throw new Error("Unknown ambient background.");
        if (shellState.has("art-offline")) throw new Error("Preview artwork offline.");
        return "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/day1-background.jpg";
      case "champion_art": return `${DD}/img/champion/${a.kind === "splash" ? "splash" : a.kind === "loading" ? "loading" : "tiles"}/${key(a.id)}_0.jpg`;
      case "item_icon": return `${DD}/${VERSION}/img/item/${a.id}.png`;
      case "spell_icon": return `${DD}/${VERSION}/img/spell/${({ 1: "SummonerBoost", 3: "SummonerExhaust", 4: "SummonerFlash", 6: "SummonerHaste", 7: "SummonerHeal", 11: "SummonerSmite", 12: "SummonerTeleport", 14: "SummonerDot", 21: "SummonerBarrier" } as Record<number, string>)[a.id] ?? "SummonerFlash"}.png`;
      case "get_duo_list": {
        const duoState = params.get("duos");
        if (duoState === "loading") await new Promise(resolve => setTimeout(resolve, 1200));
        if (duoState === "error") throw new Error("Preview duo data unavailable.");
        const pairs: [number, number, string, number, number][] = [
          [222, 902, "S+", 54.8, 18420], [67, 412, "S", 53.9, 12680], [51, 89, "A", 53.2, 11450],
          [115, 902, "A", 54.1, 1420], [30, 412, "A", 55.0, 780], [81, 902, "A", 52.6, 9680],
          [115, 89, "B", 53.7, 1230], [50, 89, "B", 53.4, 940], [45, 412, "B", 53.1, 650], [910, 89, "B", 53.0, 750],
          [222, 412, "B", 51.9, 15230], [67, 89, "B", 51.4, 7840], [147, 902, "C", 52.4, 580],
          [63, 412, "C", 52.3, 560], [901, 902, "C", 51.8, 1310], [51, 412, "C", 50.7, 6420], [81, 89, "D", 49.8, 3910],
        ];
        if (duoState === "paged") {
          pairs.length = 0;
          for (const bot of [222, 67, 51, 81, 115, 30, 50, 45, 910, 147, 63, 901]) {
            for (const support of [902, 412, 89, 117]) pairs.push([bot, support, "B", 51.7, 2400]);
          }
        }
        return {
          rows: ["empty", "unavailable"].includes(duoState ?? "") ? [] : pairs.map(([adcId, supportId, tier, winPct, gamesCount]) => ({
            adcId, adcName: CHAMPIONS[adcId]?.[0] ?? DUO_CHAMPIONS[adcId], supportId, supportName: CHAMPIONS[supportId]?.[0] ?? DUO_CHAMPIONS[supportId], tier,
            winPct: a.tier === "diamond_plus" ? winPct - 0.9 : winPct, games: a.tier === "diamond_plus" ? Math.round(gamesCount / 2) : gamesCount,
          })),
          unavailable: duoState === "unavailable", stale: duoState === "stale", updatedAt: now - 3600000,
        };
      }
      case "get_tier_list": {
        const pool: Record<string, number[]> = { top: tiers.map(([id]) => id), jungle: [64, 11], mid: [103, 7, 157, 777, 268, 238], adc: [222, 67, 51, 81], support: [902, 412, 89] };
        const rows = (pool[a.position] ?? []).map((id, i) => {
          const ranked = tiers.find(([championId]) => championId === id);
          return { championId: id, name: CHAMPIONS[id][0], tier: ranked?.[1] ?? "B", winPct: ranked?.[2] ?? 50.5, pickPct: 9 - i * 0.5, banPct: 4 + i % 3, games: 24000 - i * 1200, prevTier: PREV_TIERS[id] ?? ranked?.[1] ?? "B", weekWinDelta: WEEK_DELTAS[id] ?? 0.3 };
        });
        if (a.position === "top") rows.push({ championId: 7, name: "LeBlanc", tier: "D", winPct: 49, pickPct: 0.2, banPct: 4, games: 775, prevTier: "D", weekWinDelta: 0 });
        return { unavailable: false, stale: false, updatedAt: null, rows };
      }
      case "full_app_matchups": return {
        championId: a.championId, championName: CHAMPIONS[a.championId]?.[0] ?? "Aatrox", position: "top", bestInto: [], unavailable: false, stale: false, updatedAt: null,
        beats: tiers.filter(([id]) => id !== a.championId).map(([id], i) => ({ championId: id, name: CHAMPIONS[id][0], winPct: 54 - i * 0.8, delta: 3.6 - i * 0.8, games: 3000 - i * 150, lowSample: i > 11 })),
      };
      case "draft_matchups": return { championId: a.championId, role: a.role, vsRole: a.vsRole, avgWinPct: 51.66, stale: false, rows: [] };
      case "recommended_picks": return { status: "ready", curatedPatch: "26.22", currentPatch: "26.23", picks: tiers.slice(0, 10).map(([id, , winPct]) => ({ championId: id, winRate: winPct, games: 20000, flex: false, reason: "Safe blind pick." })) };
      case "window_ready": case "onboarding_pending": return cmd === "onboarding_pending" ? false : null;
      case "window_settings": return { fullApp: true, lowMemory: false };
      case "live_game_auto_open": return true;
      case "plugin:autostart|is_enabled": return true;
      case "plugin:autostart|enable": case "plugin:autostart|disable": return null;
      case "get_overlay_settings": return { enabled: true, gold: true, objectives: true, skills: true, goldHotkey: 9, tft: { ...TFT_OVERLAY_DEFAULT, enabled: true } };
      case "set_overlay_settings": return a.settings;
      case "list_paired_lan_devices": return [];
      case "probe_remote": return state.remote;
      case "detect_account_identity": return { state: "notRunning" };
      case "begin_repair": case "begin_add": case "open_riot": case "create_account_shortcut": case "doctor_report": case "open_guide_source": return null;
      case "get_matchup_vods": case "get_champion_vods": case "get_all_vods": return [];
      case "plugin:window|is_maximized": return false;
      case "plugin:window|set_fullscreen": case "plugin:window|toggle_maximize": case "plugin:window|minimize": case "plugin:window|close": case "plugin:window|start_dragging": return null;
      case "plugin:window|inner_size": return { width: Math.round(innerWidth * devicePixelRatio), height: Math.round(innerHeight * devicePixelRatio) };
      case "plugin:window|scale_factor": return 1;
      case "plugin:webview|set_webview_zoom": Object.assign(window, { previewZoom: a.value }); return null;
      case "get_matchup_guide":
        if (params.has("guide-missing-command")) throw new Error("Unknown command get_matchup_guide");
        if (params.has("guide-null")) return null;
        return {
          guide: a.championId === 103 && a.enemyChampionId === 238 && a.position === "mid" ? ahriVsZed : null,
          record: { wins: a.championId === 103 && a.enemyChampionId === 238 ? 5 : 0, losses: a.championId === 103 && a.enemyChampionId === 238 ? 20 : 0 },
        };
      case "get_champion_overview":
        if (a.championId === 103) return {
          championId: 103, position: a.position, unavailable: false, damage: null,
          stats: { tier: "A", rank: 12, rankTotal: 58, winPct: 51.4, pickPct: 7.2, banPct: 3.1, games: 24000, patch: "16.21" },
          build: { runes: ahriRunes(), spells: [4, 12], items: ahriBuild(), skillOrder: "QWEQQRQWQWRWWEEREE" },
        };
        return {
          championId: a.championId, position: a.position, unavailable: false, damage: null,
          stats: { tier: "S+", rank: 1, rankTotal: 58, winPct: 52.6, pickPct: 9, banPct: 4, games: 24000, patch: "16.21" },
          build: { runes: runePage(8000, 8010, [9111, 9104, 8299], 8300, [8304, 8347]), spells: [4, 12], items: buildOf([6692, 3053, 3071, 6333, 3065, 3026], 52.8, 18200, SKILLS), skillOrder: SKILLS },
        };
      case "get_other_build": if (a.championId === 103) return null; return { preset: { index: 0, title: "Conqueror", ...runePage(8000, 8010, [9111, 9104, 8299], 8400, [8446, 8451]), winPct: 51.2, play: 4300, spells: [4, 12] }, build: buildOf([6692, 3053, 3071, 3065, 3026, 6333], 51.2, 4300, SKILLS) };
      case "get_keystone_build": if (a.championId === 103) return { ...ahriBuild(), highestWin: null, highestWinMatchesPick: false }; return { ...buildOf([6692, 3053, 3071, 6333, 3065, 3026], 52.8, 18200, SKILLS), highestWin: { preset: { index: 1, title: "Grasp", ...runePage(8400, 8437, [8446, 8429, 8451], 8000, [9111, 9104]), winPct: 54.1, play: 6100, spells: [4, 14] }, build: buildOf([6610, 3053, 3071, 3065, 3026, 6333], 54.3, 6100, "QWEQQRQEQERWEEWRWW") }, highestWinMatchesPick: false };
      case "get_matchup":
        if (a.championId === 103) return {
          enemyChampionId: a.enemyChampionId, enemyName: names[a.enemyChampionId], fallback: false,
          stats: { winPct: 48.2, avgWinPct: 51.4, delta: -3.2, games: 3150, patch: "16.21" },
          preset: { index: 0, title: "Electrocute", ...ahriRunes(), winPct: 48.2, play: 3150, spells: [4, 3] }, build: ahriBuild(true),
        };
        return { enemyChampionId: a.enemyChampionId, enemyName: CHAMPIONS[a.enemyChampionId]?.[0] ?? "Darius", fallback: false, stats: { winPct: 47.6, avgWinPct: 50.4, delta: -2.8, games: 3150, patch: "16.21" }, preset: { index: 0, title: "Conqueror", ...runePage(8000, 8010, [9111, 9105, 8299], 8400, [8444, 8242]), winPct: 47.6, play: 3150, spells: [4, 12] }, build: buildOf([6692, 3111, 3053, 3071, 3065, 3026], 48.9, 3150, "QEQWQRQEQERWEEWRWW") };
      case "full_app_rune_catalog": await catalogReady; if (runeCatalog) return runeCatalog; throw new Error("Rune catalog unavailable");
      case "full_app_item_names": return Object.fromEntries(Object.entries(ITEM_NAMES).map(([id, name]) => [id, name.replace(/’/g, "'")]));
      case "full_app_item_details": return Object.fromEntries(Object.entries(ITEM_NAMES).map(([id, name]) => [id, { name: name.replace(/’/g, "'"), price: 0, description: "" }]));
      case "champion_abilities":
        if (!params.has("patch-abilities-offline") && guideAbilities(a.championId, `${DD}/${VERSION}`)) return guideAbilities(a.championId, `${DD}/${VERSION}`);
        if (params.has("patch-abilities-offline")) throw new Error("Preview abilities unavailable");
        return {
          championId: a.championId, tooltipsReady: true, summoners: [],
          passive: a.championId === 51
            ? { name: "Headshot", iconPath: "/lol-game-data/assets/caitlyn-passive.png", description: "Caitlyn periodically fires an empowered attack.", tooltip: null }
            : { name: "Deathbringer Stance", iconPath: null, description: "Periodically, Aatrox's next basic attack deals bonus physical damage and heals him.", tooltip: "Periodically, Aatrox's next attack deals (+4–8% target max Health) physical damage and heals him for the damage dealt (based on level)." },
          spells: ["Q", "W", "E", "R"].map((spellKey, i) => ({
            key: spellKey, name: ["The Darkin Blade", "Infernal Chains", "Umbral Dash", "World Ender"][i], iconPath: null,
            description: ["Aatrox slams his greatsword down three times; each strike is stronger at the edge.", "Aatrox smashes the ground, damaging and slowing the first enemy hit, then pulls them back.", "Passive: Aatrox heals from champion damage. Active: Aatrox dashes, empowering his next attacks.", "Aatrox unleashes his demonic form, fearing nearby minions and gaining Attack Damage and healing."][i],
            tooltip: i === 0 ? "Aatrox slams his greatsword down, dealing 10/25/40/55/70 (+60/70/80/90/100% AD) physical damage.\n\nEnemies hit at the edge take increased damage and are knocked up." : null,
            cooldowns: spellKey === "R" ? [120, 100, 80] : [14, 12, 10, 8, 6], costs: [], ranges: spellKey === "R" ? [] : [625, 625, 625, 625, 625], charges: spellKey === "E" ? 2 : 0, recharge: spellKey === "E" ? [9, 8, 7, 6, 5] : [],
          })),
        };
      case "ability_icon": return typeof a.path === "string" && a.path.startsWith(`${DD}/`) ? a.path : `${DD}/${VERSION}/img/passive/Caitlyn_Headshot.png`;
      case "full_app_abilities":
        if (!params.has("patch-abilities-offline") && guideAbilities(a.championId, `${DD}/${VERSION}`)) return guideAbilities(a.championId, `${DD}/${VERSION}`)!.spells.map(spell => ({ key: spell.key, name: spell.name, icon: spell.iconPath }));
        if (params.has("patch-abilities-offline")) throw new Error("Preview abilities unavailable");
        if (a.championId === 51) return [{ key: "Q", name: "Piltover Peacemaker", icon: `${DD}/${VERSION}/img/spell/CaitlynQ.png` }];
        if (a.championId === 64) return [{ key: "R", name: "Dragon's Rage", icon: `${DD}/${VERSION}/img/spell/LeeSinR.png` }, { key: "E", name: "", icon: null }];
        if (previewAbilities(a.championId, `${DD}/${VERSION}`)) return previewAbilities(a.championId, `${DD}/${VERSION}`);
        return ["P", "Q", "W", "E", "R"].map(k => ({ key: k, name: `Ability ${k}`, icon: k === "P" ? null : `${DD}/${VERSION}/img/spell/Aatrox${k}.png` }));
      case "get_flash_key": return flashKey;
      case "set_flash_key":
        if (a.key === "d" || a.key === "f" || a.key === "keep") {
          flashKey = a.key;
          void emit("runes_changed");
        }
        return flashKey;
      case "get_runes": return { phase: gamePhase, championId: 0, championName: "", position: "top", presets: [], trees: [], shards: [], applied: null, autoApply: false, importItems: true, canApply: false, locked: false, spells: { spell1Id: 4, spell2Id: 12, available: [], applyWithRunes: true }, enemies: [], enemySlots: 5 };
      case "get_pro_builds": return { championId: 266, position: "top", role: "top", page: 1, hasMore: false, unavailable: false, message: null, stale: false, updatedAt: null, matches: [1, 2, 3].map(i => { const shortGame = i === 1; return { matchId: i, proName: `Pro player ${String.fromCharCode(64 + i)}`, team: `Team ${i}`, league: "LCK", region: "KR", role: "top", roleLabel: "Top", win: i % 2 === 1, playedAgo: `${i * 3}h ago`, patch: "16.21", ...runePage(8400, 8437, [8446, 8429, 8451], 8000, [9111, 9104]), kills: 4 + i, deaths: 2, assists: 6, spells: [4, 12], finalItems: (shortGame ? [3071, 6333, 3047] : [6610, 3053, 3071, 3047, 6333, 3026]).map(named), completedItems: (shortGame ? [3071, 6333, 3047] : [6610, 3053, 3071, 6333]).map(named), skillOrder: SKILLS.split(""), itemPath: shortGame ? [{ minute: 0, items: [{ ...named(1055), count: 1 }, { ...named(2003), count: 1 }] }] : [], otp: false, buyFirst: [1037, 3067, 3044].map(named), bootsAfter: 2, suggestion: shortGame ? { items: [3026, 3053, 3065].map(named), alternatives: [3156, 6610, 6692].map(named), similarGames: 6 } : null }; }) };
      case "role_icon": return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/svg/position-${a.role}.svg`;
      case "save_settings": {
        if (typeof a.useDeceive === "boolean") state.useDeceive = a.useDeceive;
        if ("riotExe" in a) state.riotExe = a.riotExe ?? null;
        return { ...state };
      }
      case "set_notifications_enabled": state.notificationsEnabled = Boolean(a.enabled); return { ...state };
      case "set_ranked5s_lookup": state.ranked5sLookup = Boolean(a.enabled); return { ...state };
      case "set_ready_check_notifications": state.readyCheckNotifications = Boolean(a.enabled); return { ...state };
      case "set_korean_font": state.koreanFont = Boolean(a.enabled); return { ...state };
      case "set_hotkey": state.hotkey = a.shortcut ?? null; return { ...state };
      case "client_health": return params.get("client") ?? "ok";
      case "running_clients": return { riotClient: false, league: params.get("client") !== "closed", valorant: false, tft: false };
      case "full_app_player_mmr": return { tier: "EMERALD", division: "I", lp: 18, games: 10, trend: -12 };
      case "update_status": return { state: params.has("update") ? "available" : "upToDate", checking: false, currentVersion: "1.0.21", availableVersion: params.has("update") ? "1.0.22" : null, notes: null, message: null, lastCheck: null };
      case "level_border": { const level = Number(a.level); const theme = level < 30 ? 1 : level < 50 ? 2 : 3 + Math.floor((Math.min(level, 500) - 50) / 25); return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/uikit/themed-borders/theme-${theme}-border.png`; }
      case "rank_emblem": return params.has("emblem") ? `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${a.tier}.png` : null;
      case "riot_client_icon": return null;
      case "restart_plan": return params.get("restart") ?? "restart";
      case "reorder_accounts": {
        if (params.has("reorder-fail")) throw "Couldn't save your account order. Try again.";
        state.accounts = (a.ids as string[]).map(id => state.accounts.find(x => x.id === id)!).filter(Boolean);
        setTimeout(() => void emit("accounts_changed"), 0);
        return { ...state };
      }
      case "set_launch_target":
        if (a.id == null) state.launchTarget = a.target ?? "league";
        else state.accounts = state.accounts.map(x => x.id === a.id ? { ...x, launchTarget: a.target } : x);
        setTimeout(() => void emit("accounts_changed"), 0);
        return { ...state };
      case "set_nickname": {
        const nick = String(a.name ?? "").trim() || null;
        state.accounts = state.accounts.map(x => x.id === a.id ? { ...x, nickname: nick, name: nick ?? (x.riotId?.split("#")[0] || x.name) } : x);
        setTimeout(() => void emit("accounts_changed"), 0);
        return { ...state };
      }
      case "remove_account": {
        state.accounts = state.accounts.filter(x => x.id !== a.id);
        if (state.activeId === a.id) state.activeId = state.accounts[0]?.id ?? null;
        setTimeout(() => void emit("accounts_changed"), 0);
        return { ...state };
      }
      case "switch_account": {
        const id = String(a.id);
        const account = state.accounts.find(x => x.id === id);
        const target = (a.target as LaunchTarget | undefined) ?? resolveLaunchTarget(account?.launchTarget, state.launchTarget);
        const delay = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 40 : 500;
        setTimeout(() => void emit("switch_started", { id, name: account?.name ?? "", target }), 0);
        const relaunch = state.activeId === id;
        setTimeout(() => {
          if (options.profiles || options.accounts) state.activeId = id;
          options.onSwitch?.(id);
          void emit("switch_done", { id, relaunch, view: { ...state, accounts: state.accounts.map(x => ({ ...x })) } });
        }, delay);
        return null;
      }
      case "champ_select_status": return { phase: gamePhase, championId: 0, championName: "", position: "", locked: false };
      case "live_game_active": return live;
      case "live_game_view": case "live_game_live": return live ? { ...liveView, supported: gameSupported } : null;
      case "comps_team": {
        const me = { puuid: "preview-self", riotId: snap.summoner.riotId };
        if (params.get("comps") === "solo") return { me, lobby: [], roster: [], suggested: [], overrides: { added: [], hidden: [] } };
        if (params.get("comps") === "lobby") return { me, lobby: [me, { puuid: "preview-1", riotId: "Player 1#DEMO" }, { puuid: "preview-2", riotId: "Player 2#DEMO" }, { puuid: "preview-3", riotId: "Player 3#DEMO" }, { puuid: "preview-4", riotId: "Player 4#DEMO" }], roster: [], suggested: [], overrides: { added: [], hidden: [] } };
        return {
          me, lobby: [],
          roster: [{ puuid: "preview-1", riotId: "Player 1#DEMO", nickname: null, roles: ["jungle"] }, { puuid: "preview-2", riotId: "Player 2#DEMO", nickname: null, roles: ["bot"] }, { puuid: "preview-3", riotId: "Player 3#DEMO", nickname: null, roles: ["support"] }, { puuid: "preview-4", riotId: "Player 4#DEMO", nickname: null, roles: ["top"] }],
          suggested: [{ puuid: "preview-1", riotId: "Player 1#DEMO", games: 23 }, { puuid: "preview-2", riotId: "Player 2#DEMO", games: 12 }, { puuid: "preview-3", riotId: "Player 3#DEMO", games: 6 }],
          overrides: { added: [], hidden: [] },
        };
      }
      case "comps_resolve": { const riotId = String(a.riotId ?? ""); if (!riotId.includes("#")) throw new Error("No player found for that Riot ID."); return { puuid: "preview-added", riotId }; }
      case "comps_pools": {
        const pools: Record<string, unknown> = {
          "preview-self": { puuid: "preview-self", error: null, profileIconId: 4568, entries: [{ championId: 61, role: "mid", reason: "Played 9 of last 20", games: 9 }, { championId: 103, role: "mid", reason: "Played 4 of last 20", games: 4 }, { championId: 115, role: "mid", reason: "Mastery 150k", masteryPoints: 150000, masteryLevel: 5 }, { championId: 268, role: "mid", reason: "Mastery 120k", masteryPoints: 120000, masteryLevel: 4 }] },
          "preview-1": { puuid: "preview-1", error: null, profileIconId: 29, entries: [{ championId: 113, role: "jungle", reason: "Played 6 of last 20", games: 6 }, { championId: 254, role: "jungle", reason: "Mastery 130k", masteryPoints: 130000, masteryLevel: 4 }] },
          "preview-2": { puuid: "preview-2", error: null, profileIconId: 5432, entries: [{ championId: 498, role: "bot", reason: "Played 5 of last 20", games: 5 }, { championId: 222, role: "bot", reason: "Played 3 of last 20", games: 3 }, { championId: 145, role: "bot", reason: "Mastery 110k", masteryPoints: 110000, masteryLevel: 4 }] },
          "preview-3": { puuid: "preview-3", error: null, profileIconId: 6271, entries: [{ championId: 497, role: "support", reason: "Mastery 340k", masteryPoints: 340000, masteryLevel: 11 }, { championId: 111, role: "support", reason: "Played 4 of last 20", games: 4 }, { championId: 117, role: "support", reason: "Mastery 130k", masteryPoints: 130000, masteryLevel: 4 }] },
          "preview-4": { puuid: "preview-4", error: null, profileIconId: 4652, entries: [{ championId: 516, role: "top", reason: "Mastery 210k", masteryPoints: 210000, masteryLevel: 7 }, { championId: 54, role: "top", reason: "Played 3 of last 20", games: 3 }, { championId: 126, role: "top", reason: "Played 2 of last 20", games: 2 }, { championId: 164, role: "top", reason: "Mastery 105k", masteryPoints: 105000, masteryLevel: 4 }] },
        };
        pools["preview-added"] = { puuid: "preview-added", error: null, profileIconId: 4568, entries: [{ championId: 58, role: "top", reason: "Played 5 of last 20", games: 5 }] };
        if (params.get("comps") === "empty-pools") return (a.puuids as string[]).map(id => ({ puuid: id, entries: [], error: null }));
        return (a.puuids as string[]).map(id => pools[id] ?? { puuid: id, entries: [], error: "Pool unavailable" });
      }
      case "comps_save_overrides": return null;
      case "comps_roster_load": return [];
      case "comps_roster_save": return a.members ?? [];
      case "comps_prefill_roles": return ["mid"];
      case "save_rune_preset": return [];
      default: throw new Error(`Not mocked: ${cmd}`);
    }
  }, { shouldMockEvents: true });

  mockWindows("full-app");
  (globalThis as { isTauri?: boolean }).isTauri = true;

  return {
    games: defaultGames,
    syncActiveId(id: string) {
      if (state.activeId === id || !state.accounts.some(a => a.id === id)) return;
      state.activeId = id;
      void emit("switch_done", { id, view: { ...state, accounts: state.accounts.map(x => ({ ...x })) } });
    },
  };
}
