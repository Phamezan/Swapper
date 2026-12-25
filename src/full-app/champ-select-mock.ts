// Mocked Tauri IPC for the dev-only previews (champ-select-preview, ../flyout-preview).
// Icons and the rune catalog come from Data Dragon; everything else is fixture data.
import { mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { RuneTree, RunesView } from "../runes/types";
import { fixtureDraft, fixtureView, type FixtureName } from "./champ-select-fixtures";
import { takenIds } from "./champ-select-model";
import { guideAbilities } from "./fixtures/guideAbilities";
import { previewAbilities } from "./fixtures/previewAbilities";
import { inventedScout } from "./ranked5s/simulatorEnemies";
import blindPicks from "../../src-tauri/resources/guides/blind-picks.json";

const DD = "https://ddragon.leagueoflegends.com/cdn";
const VERSION = "16.23.1";
const CHAMPIONS: Record<number, [string, string]> = {
  238: ["Zed", "Zed"],
  266: ["Aatrox", "Aatrox"], 122: ["Darius", "Darius"], 103: ["Ahri", "Ahri"], 64: ["Lee Sin", "LeeSin"], 222: ["Jinx", "Jinx"],
  157: ["Yasuo", "Yasuo"], 777: ["Yone", "Yone"], 893: ["Aurora", "Aurora"], 875: ["Sett", "Sett"], 233: ["Briar", "Briar"], 902: ["Milio", "Milio"],
  67: ["Vayne", "Vayne"], 133: ["Quinn", "Quinn"], 17: ["Teemo", "Teemo"], 85: ["Kennen", "Kennen"], 150: ["Gnar", "Gnar"], 126: ["Jayce", "Jayce"],
  10: ["Kayle", "Kayle"], 54: ["Malphite", "Malphite"], 2: ["Olaf", "Olaf"], 86: ["Garen", "Garen"], 24: ["Jax", "Jax"], 58: ["Renekton", "Renekton"],
  164: ["Camille", "Camille"], 82: ["Mordekaiser", "Mordekaiser"], 516: ["Ornn", "Ornn"], 897: ["K'Sante", "KSante"], 98: ["Shen", "Shen"],
  79: ["Gragas", "Gragas"], 68: ["Rumble", "Rumble"], 799: ["Ambessa", "Ambessa"], 114: ["Fiora", "Fiora"],
  84: ["Akali", "Akali"], 201: ["Braum", "Braum"], 113: ["Sejuani", "Sejuani"], 145: ["Kai'Sa", "Kaisa"], 111: ["Nautilus", "Nautilus"],
  59: ["Jarvan IV", "JarvanIV"], 61: ["Orianna", "Orianna"], 81: ["Ezreal", "Ezreal"], 43: ["Karma", "Karma"],
  432: ["Bard", "Bard"], 147: ["Seraphine", "Seraphine"], 99: ["Lux", "Lux"], 115: ["Ziggs", "Ziggs"],
  117: ["Lulu", "Lulu"], 804: ["Yunara", "Yunara"], 236: ["Lucian", "Lucian"], 267: ["Nami", "Nami"], 22: ["Ashe", "Ashe"], 89: ["Leona", "Leona"],
};
const TANK_IDS = new Set([2, 54, 58, 59, 86, 98, 111, 113, 122, 150, 201, 516, 875, 897]);
const ITEMS: Record<number, string> = { 1055: "Doran's Blade", 2003: "Health Potion", 3047: "Plated Steelcaps", 3111: "Mercury's Treads", 6692: "Eclipse", 3053: "Sterak's Gage", 3071: "Black Cleaver", 6333: "Death's Dance", 3156: "Maw of Malmortius", 3065: "Spirit Visage", 3026: "Guardian Angel", 6610: "Sundered Sky", 3074: "Ravenous Hydra", 1037: "Pickaxe", 1036: "Long Sword", 3133: "Caulfield's Warhammer", 3067: "Kindlegem", 3044: "Phage", 3802: "Lost Chapter", 3108: "Fiendish Codex" };
Object.assign(ITEMS, { 3118: "Malignance", 4628: "Horizon Focus", 3020: "Sorcerer's Shoes", 3089: "Rabadon's Deathcap", 3135: "Void Staff", 3157: "Zhonya's Hourglass", 2420: "Seeker's Armguard" });
const SPELLS: Record<number, string> = { 4: "SummonerFlash", 12: "SummonerTeleport", 14: "SummonerDot", 6: "SummonerHaste" };
const item = (id: number) => ({ id, name: ITEMS[id] ?? "Item" });
const option = (id: number, slot: number, winPct: number, games: number) => ({ ...item(id), slot, winPct, games });
const SHARDS = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]];
const page = (primaryPageId: number, keystone: number, primaryRunes: number[], secondaryPageId: number, secondaryRunes: number[], shards: number[]) => ({ primaryPageId, keystone, primaryRunes, secondaryPageId, secondaryRunes, shards });
const build = (items: number[], winPct: number, games: number, skillOrder: string, extra = {}) => ({
  starters: [{ ...item(1055), count: 1 }, { ...item(2003), count: 1 }], items: items.map(item), options: [option(6333, 4, 53.1, 4200), option(3156, 4, 52.4, 1900), option(3065, 5, 54.0, 2100), option(3026, 6, 55.2, 1500)],
  games, coreGames: Math.round(games / 3), coreLen: 3, coreWinPct: winPct, stale: false, updatedAt: null, skillPriority: null, skillOrder,
  buyFirst: (items[0] === 3118 ? [3802, 3108] : [1037, 1036, 3133]).map(item), bootsAfter: 1, ...extra,
});
const ORDER = "QEWQQRQEQERWEEWRWW";
const counters = [[67, 46.1, 2400], [133, 46.8, 1300], [17, 47.2, 3100], [85, 47.5, 900], [150, 48.1, 2100], [126, 48.4, 1800], [10, 48.6, 1500], [54, 49.0, 2800], [2, 49.4, 700], [98, 49.8, 1100]];
const tiers: [number, string, number][] = [
  [266, "S+", 51.6], [24, "S", 51.4], [875, "S+", 52.2], [86, "S", 51.1], [58, "A", 50.6], [164, "S", 50.9], [82, "A", 51.0],
  [516, "A", 50.4], [897, "B", 49.2], [54, "A", 51.3], [122, "S", 50.8], [799, "A", 51.1], [67, "A", 52.4], [133, "A", 52.1],
  [85, "A", 51.8], [150, "A", 51.0], [126, "B", 50.2], [10, "A", 52.3], [79, "A", 50.9], [68, "B", 50.1], [114, "A", 51.2], [98, "A", 51.5],
];
const ROLE_POOLS: Record<string, number[]> = {
  top: tiers.map(([id]) => id),
  jungle: [59, 64, 113, 233, 24, 79],
  mid: [103, 61, 84, 238, 157, 777, 893, 68],
  adc: [222, 145, 67, 81, 115, 804, 236, 22],
  support: [43, 432, 147, 99, 98, 164, 117, 267, 201, 111, 902, 89],
};
const DRAFT_MATCHUPS: Record<string, { avgWinPct: number; rows: { championId: number; winPct: number; games: number; delta: number }[] }> = {
  // Enemy Darius top vs top: Vayne/Quinn/Kennen/Gnar/Ambessa counter Darius; Ornn loses hard (warning).
  "122:top:top": {
    avgWinPct: 51.66,
    rows: [
      { championId: 67, winPct: 45.4, games: 2400, delta: -4.8 },
      { championId: 133, winPct: 46.1, games: 1300, delta: -4.2 },
      { championId: 85, winPct: 46.9, games: 1450, delta: -3.5 },
      { championId: 150, winPct: 47.6, games: 2100, delta: -2.9 },
      { championId: 799, winPct: 47.2, games: 2600, delta: -3.1 },
      { championId: 10, winPct: 47.9, games: 1500, delta: -2.4 },
      { championId: 516, winPct: 56.2, games: 3100, delta: 3.4 },
      { championId: 58, winPct: 55.4, games: 2800, delta: 2.9 },
    ],
  },
  // Enemy Jax top vs top (for hidden-roles fixture).
  "24:top:top": {
    avgWinPct: 51.66,
    rows: [
      { championId: 54, winPct: 45.8, games: 3400, delta: -5.1 },
      { championId: 79, winPct: 46.5, games: 2200, delta: -4.3 },
      { championId: 85, winPct: 47.2, games: 1600, delta: -3.6 },
    ],
  },
  // Cross-lane enemy Ahri mid vs top: Ambessa gets a cross-lane counter badge too (triggering +n with Lee/Akali/Darius/Kai'Sa).
  "103:mid:top": {
    avgWinPct: 51.66,
    rows: [
      { championId: 799, winPct: 46.4, games: 2200, delta: -5.4 },
      { championId: 79, winPct: 46.8, games: 1900, delta: -5.0 },
    ],
  },
  // Cross-lane enemy Kai'Sa bot vs top: Malphite and Ambessa get cross-lane badges.
  "145:adc:top": {
    avgWinPct: 51.66,
    rows: [
      { championId: 54, winPct: 46.9, games: 4100, delta: -5.6 },
      { championId: 799, winPct: 47.1, games: 2400, delta: -5.2 },
    ],
  },
  // Cross-lane hovering enemy Sejuani jungle vs top: dashed red cross-lane badge on Gwen/Mordekaiser.
  "113:jungle:top": {
    avgWinPct: 51.66,
    rows: [
      { championId: 82, winPct: 46.2, games: 1800, delta: -5.5 },
      { championId: 799, winPct: 46.5, games: 1500, delta: -5.6 },
    ],
  },
  // Ally Jinx bot vs top: Malphite is Jinx's #1 worst top matchup -> Deny badge on Malphite!
  "222:adc:top": {
    avgWinPct: 51.66,
    rows: [
      { championId: 54, winPct: 47.8, games: 4820, delta: -5.9 },
      { championId: 164, winPct: 48.9, games: 3100, delta: -2.4 },
      { championId: 85, winPct: 49.5, games: 1800, delta: -1.8 },
    ],
  },
};

let fixture: FixtureName = (new URLSearchParams(location.search).get("fixture") as FixtureName) || "planning";
let selectedChampion = fixtureView(fixture).championId;
let applied: RunesView["applied"] = new URLSearchParams(location.search).has("rune-fail") ? null : fixtureView(fixture).applied;
let spells = fixtureView(fixture).spells;
let runePresets: { name: string; selection: unknown }[] = [];
let banHover = 0;
/** Commands a page adds to, or overrides in, the champion select ones (the flyout preview). */
export const extra: Record<string, (args: Record<string, any>) => unknown> = {};
export const listeners = new Set<() => void>();
export const current = (): RunesView => ({ ...fixtureView(fixture), championId: selectedChampion, championName: CHAMPIONS[selectedChampion]?.[0] ?? "", trees: catalog?.trees ?? [], shards: catalog?.shards ?? [], applied, spells });
const currentDraft = () => {
  const draft = fixtureDraft(fixture);
  draft.allies = draft.allies.map(member => member.local ? { ...member, championId: selectedChampion, hoverId: member.locked ? 0 : selectedChampion } : member);
  if (fixture === "ranked5s") draft.banTurn = banHover;
  const params = new URLSearchParams(location.search);
  if (params.has("turn")) draft.canLock = false;
  if (params.get("turn") === "ban") draft.banTurn = banHover;
  if (params.get("turn") === "intent") draft.timer!.phase = "PLANNING";
  draft.pickable = Object.keys(CHAMPIONS).map(Number).filter(id => !params.has("unavailable") || id !== 266);
  return draft;
};
const change = (next: FixtureName, championId = selectedChampion) => { fixture = next; selectedChampion = championId; applied = fixtureView(next).applied; spells = fixtureView(next).spells; listeners.forEach(listener => listener()); void emit("draft_changed", currentDraft()); };
function previewScout(state: string | null) {
  if (state === "error") throw new Error("Preview: scouting unavailable");
  if (state === "null") return null;
  const scout = inventedScout(Date.now());
  if (state === "pending") return { ...scout, enemies: [], sources: { card: "pending", opgg: "pending", ugg: "pending", client: "pending" } };
  if (state === "empty") return { ...scout, enemies: [] };
  if (state === "off") return { ...scout, sources: { ...scout.sources, opgg: "off", ugg: "off" } };
  if (state === "failed") return { ...scout, sources: { ...scout.sources, opgg: "failed" } };
  return scout;
}
let catalog: { trees: RuneTree[]; shards: { kind: string; label: string; runes: { id: number; name: string; winPct: null; pickPct: null; play: number }[] }[] } | null = null;
const runeIcons = new Map<number, string>(Object.entries({ 5008: "AdaptiveForce", 5005: "AttackSpeed", 5007: "CDRScaling", 5010: "MovementSpeed", 5001: "HealthPlus", 5011: "HealthScaling", 5013: "Tenacity" }).map(([id, name]) => [Number(id), `${DD}/img/perk-images/StatMods/StatMods${name}Icon.png`]));
const ready = fetch(`${DD}/${VERSION}/data/en_US/runesReforged.json`).then(r => r.json()).then((trees: { id: number; name: string; slots: { runes: { id: number; name: string; icon: string }[] }[] }[]) => {
  const rune = (r: { id: number; name: string; icon: string }) => { runeIcons.set(r.id, `${DD}/img/${r.icon}`); return { id: r.id, name: r.name, winPct: null, pickPct: null, play: 0 }; };
  catalog = {
    trees: trees.map(tree => ({ id: tree.id, name: tree.name, keystones: tree.slots[0].runes.map(rune), rows: tree.slots.slice(1).map((slot, i) => ({ kind: "row", label: `Row ${i + 1}`, runes: slot.runes.map(rune) })) })),
    shards: SHARDS.map((row, i) => ({ kind: "shard", label: `Shard ${i + 1}`, runes: row.map(id => ({ id, name: `Shard ${id}`, winPct: null, pickPct: null, play: 0 })) })),
  };
}).catch(() => {});

mockIPC(async (cmd, args) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const a = (args ?? {}) as Record<string, any>;
  if (extra[cmd]) return extra[cmd](a);
  switch (cmd) {
    case "get_runes": return current();
    case "full_app_draft": return currentDraft();
    case "get_champion_list": return Object.entries(CHAMPIONS).map(([id, [name]]) => ({ id: Number(id), name, roles: TANK_IDS.has(Number(id)) ? ["tank"] : ["fighter"] }));
    case "champion_icon": return `${DD}/${VERSION}/img/champion/${CHAMPIONS[a.id]?.[1] ?? "Aatrox"}.png`;
    // Same crops as the client's art: 380 px tiles and the centred splash.
    case "champion_art": return `${DD}/img/champion/${a.kind === "splash" ? "splash" : a.kind === "loading" ? "loading" : "tiles"}/${CHAMPIONS[a.id]?.[1] ?? "Aatrox"}_0.jpg`;
    case "item_icon": return `${DD}/${VERSION}/img/item/${a.id}.png`;
    case "spell_icon": return `${DD}/${VERSION}/img/spell/${SPELLS[a.id] ?? "SummonerFlash"}.png`;
    case "rune_icon": await ready; if (runeIcons.has(a.id)) return runeIcons.get(a.id); throw new Error("no icon");
    case "role_icon": return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/svg/position-${a.role}.svg`;
    case "rank_icon": return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/${String(a.tier).replace(/_plus$/, "").replace(/^all$/, "unranked")}.svg`;
    case "full_app_rune_catalog": await ready; if (catalog) return catalog; throw new Error("Rune catalog unavailable");
    case "get_matchup_vods": case "get_champion_vods": return [];
    case "get_matchup_guide": return { guide: null, record: new URLSearchParams(location.search).has("no-record") ? { wins: 0, losses: 0 }
      : fixture === "locked-guide" || new URLSearchParams(location.search).has("record") ? { wins: 5, losses: 20 } : null };
    case "full_app_abilities": return previewAbilities(a.championId, `${DD}/${VERSION}`)
      ?? guideAbilities(a.championId, `${DD}/${VERSION}`)?.spells.map(spell => ({ key: spell.key, name: spell.name, icon: spell.iconPath }))
      ?? ["P", "Q", "W", "E", "R"].map(key => ({ key, name: `Aatrox ${key}`, icon: key === "P" ? null : `${DD}/${VERSION}/img/spell/Aatrox${key}.png` }));
    case "champion_abilities": return guideAbilities(a.championId, `${DD}/${VERSION}`) ?? { championId: a.championId, tooltipsReady: true, passive: { name: "Passive", iconPath: null, description: "This champion's innate effect.", tooltip: null }, spells: ["Q", "W", "E", "R"].map(key => ({ key, name: `Enemy ${key}`, iconPath: null, description: "Deals damage to enemies.", tooltip: key === "Q" ? "Deals 60/90/120/150/180 (+50% AP) magic damage." : null, cooldowns: key === "R" ? [120, 100, 80] : [12, 11, 10, 9, 8], costs: [], ranges: [], charges: 0, recharge: [] })), summoners: [] };
    case "get_champion_overview": return { championId: a.championId, position: a.position ?? "top", stats: null, damage: null, unavailable: false, build: { runes: fixture === "locked-guide" ? current().presets[0] : page(8000, 8010, [9111, 9104, 8299], 8300, [8304, 8347], [5005, 5008, 5001]), spells: [4, 12], items: build(fixture === "locked-guide" ? [3118, 4628, 3020, 3089, 3135, 3157] : [6692, 3053, 3071, 6333, 3065, 3026], 52.8, 18200, ORDER), skillOrder: ORDER } };
    case "get_keystone_build": return { ...build(fixture === "locked-guide" ? [3118, 4628, 3020, 3089, 3135, 3157] : [6692, 3053, 3071, 6333, 3065, 3026], 52.8, 18200, ORDER), highestWin: { preset: { index: 1, title: "Grasp", ...page(8400, 8437, [8446, 8429, 8451], 8000, [9111, 9104], [5005, 5008, 5001]), winPct: 54.1, play: 6100, spells: [4, 14] }, build: build([6610, 3053, 3071, 3065, 3026, 6333], 54.3, 6100, "QWEQQRQEQERWEEWRWW") }, highestWinMatchesPick: false };
    case "get_matchup": return { enemyChampionId: a.enemyChampionId, enemyName: CHAMPIONS[a.enemyChampionId]?.[0] ?? "Opponent", fallback: false, stats: { winPct: 47.6, avgWinPct: 50.4, delta: -2.8, games: 3150, patch: "16.21" }, preset: { index: 0, title: "Conqueror", ...page(8000, 8010, [9111, 9105, 8299], 8400, [8444, 8242], [5005, 5008, 5011]), winPct: 47.6, play: 3150, spells: [4, 12] }, build: build([6692, 3111, 3053, 3071, 3065, 3026], 48.9, 3150, "QEQWQRQEQERWEEWRWW") };
    case "full_app_matchups": return { championId: a.championId, championName: "Darius", position: "top", bestInto: [], unavailable: false, stale: false, updatedAt: null, beats: counters.map(([id, winPct, games]) => ({ championId: id, name: CHAMPIONS[id][0], winPct, delta: winPct - 50.4, games, lowSample: false })) };
    case "draft_matchups": {
      const entry = DRAFT_MATCHUPS[`${a.championId}:${a.role}:${a.vsRole}`];
      return { championId: a.championId, role: a.role, vsRole: a.vsRole, avgWinPct: entry?.avgWinPct ?? 51.66, stale: false, rows: entry?.rows ?? [] };
    }
    case "get_tier_list": {
      const ids = ROLE_POOLS[a.position ?? "top"] ?? ROLE_POOLS.top;
      return {
        unavailable: false, stale: false, updatedAt: null,
        rows: ids.map(id => {
          const found = tiers.find(([cid]) => cid === id);
          return { championId: id, name: CHAMPIONS[id]?.[0] ?? `Champion ${id}`, tier: found?.[1] ?? "A", winPct: found?.[2] ?? 51.0, pickPct: 6, banPct: 3, games: 20000 };
        }),
      };
    }
    case "recommended_picks": {
      const role = (a.role ?? "top") as keyof typeof blindPicks.lists[0]["lanes"];
      const list = blindPicks.lists[0];
      return { status: "ready", curatedPatch: list.patch, currentPatch: list.patch,
        picks: (list.lanes[role] ?? []).map(pick => ({ championId: pick.champion, reason: pick.reason,
          winRate: tiers.find(([id]) => id === pick.champion)?.[2] ?? 0,
          games: tiers.some(([id]) => id === pick.champion) ? 20000 : 0, flex: false })) };
    }
    case "get_pro_builds": {
      if (new URLSearchParams(location.search).has("pro-error")) throw new Error("Preview: pro provider unavailable");
      const proPage = a.page ?? 1;
      return { championId: 266, position: "top", role: "top", page: proPage, hasMore: proPage < Number(new URLSearchParams(location.search).get("pro-pages") ?? 2), unavailable: false, message: null, stale: false, updatedAt: null,
        matches: new URLSearchParams(location.search).has("pro-empty") ? [] : [1, 2, 3, 4].map(n => { const i = n + (proPage - 1) * 4; const shortGame = i === 1; return {
          matchId: i, proName: `Pro player ${String.fromCharCode(64 + i)}`, team: `Team ${i}`, league: "LCK", region: "KR", role: "top", roleLabel: "Top", win: i % 2 === 1, playedAgo: `${i * 3}h ago`, patch: "16.21",
          ...page(8400, 8437, [8446, 8429, 8451], 8000, [9111, 9104], [5005, 5008, 5001]), kills: 4 + i, deaths: 2, assists: 6, spells: [4, 12],
          finalItems: (shortGame ? [3071, 6333, 3047, 3340] : [6610, 3053, 3071, 3047, 6333, 3026]).map(item),
          completedItems: (shortGame ? [3071, 6333, 3047] : [6610, 3053, 3071, 6333]).map(item), skillOrder: "QWEQQRQEQERWEEWRWW".split(""),
          itemPath: [{ minute: 0, items: [{ ...item(1055), count: 1 }, { ...item(2003), count: 1 }] }], otp: false,
          buyFirst: [1037, 3067, 3044].map(item), bootsAfter: 2,
          suggestion: shortGame ? { items: [3026, 3053, 3065].map(item), alternatives: [3156, 6610, 3074].map(item), similarGames: 6 } : null,
        }; }) };
    }
    case "full_app_hover_champion":
      if (!currentDraft().pickable?.includes(a.championId) || takenIds(currentDraft()).has(a.championId)) throw new Error("That champion is not currently pickable.");
      change("hover", a.championId); return null;
    case "full_app_hover_ban":
      if (currentDraft().banTurn === undefined) throw new Error("It is not your ban turn.");
      banHover = a.championId; listeners.forEach(listener => listener()); void emit("draft_changed", currentDraft()); return null;
    case "full_app_ban":
      if (currentDraft().banTurn !== a.championId) throw new Error("Your ban changed. Check it and try again.");
      document.body.dataset.banned = String(a.championId); return null;
    case "full_app_lock_in": {
      document.body.dataset.lockCalls = String(Number(document.body.dataset.lockCalls ?? 0) + 1);
      if (new URLSearchParams(location.search).has("lock-delay")) await new Promise(resolve => setTimeout(resolve, 200));
      if (new URLSearchParams(location.search).has("lock-fail")) throw new Error("Lock in failed. Try again.");
      if (!currentDraft().canLock || selectedChampion !== a.championId) throw new Error("Wait for your pick turn to lock in.");
      change("locked"); return null;
    }
    case "apply_rune_page": if (new URLSearchParams(location.search).has("rune-fail")) throw new Error("Your rune pages are full. Remove one in League, then try again."); applied = { name: "Swapper", championId: 266, ...a.selection, presetIndex: null }; if (a.spells) spells = { ...spells, spell1Id: a.spells[0], spell2Id: a.spells[1] }; return null;
    case "apply_spell": spells = a.slot === "d" ? { ...spells, spell1Id: a.spellId } : { ...spells, spell2Id: a.spellId }; return null;
    case "import_full_item_build": return null;
    // No private fixture file here, so the simulator invents its players. ?scout=error|null|pending|off|empty covers the scouting column.
    case "ranked5s_fixture": return null;
    case "ranked5s_scout": return previewScout(new URLSearchParams(location.search).get("scout"));
    case "get_rune_presets": return runePresets;
    case "save_rune_preset": runePresets = [...runePresets.filter(p => p.name.toLowerCase() !== a.name.trim().toLowerCase()), { name: a.name.trim(), selection: a.selection }]; return runePresets;
    case "delete_rune_preset": runePresets = runePresets.filter(p => p.name !== a.name); return runePresets;
    default: throw new Error(`Not mocked: ${cmd}`);
  }
}, { shouldMockEvents: true });
(globalThis as { isTauri?: boolean }).isTauri = true;
