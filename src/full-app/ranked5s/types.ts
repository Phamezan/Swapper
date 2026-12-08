export type ScoutRole = "top" | "jungle" | "mid" | "adc" | "support";
export type ScoutQueue = "ranked5s" | "clash" | "flex" | "solo" | "normal";
export type ScoutRank = { tier: string; division: string; lp: number };
/** `id` is the source's game id; equal ids on two enemies mean they played that game together. */
export type ScoutGame = { id: string; at: number; queue: ScoutQueue; role: ScoutRole | ""; championId: number; win: boolean | null; source: "local" | "opgg" | "ugg" | "client" | "card" };
export type ScoutMet = { championId: number; role: ScoutRole | ""; youWon: boolean; at: number; queue: ScoutQueue };
export type ScoutEnemy = {
  puuid: string; riotId: string; cellId: number; profileIconId: number | null;
  solo: ScoutRank | null; flex: ScoutRank | null;
  rankChecked?: boolean | null;
  positionGames: Partial<Record<ScoutRole, number>>;
  topChampions: { championId: number; games: number; wins: number }[];
  masteries: { championId: number; points: number }[];
  games: ScoutGame[]; met: ScoutMet[];
};
export type ScoutSourceState = "pending" | "ok" | "partial" | "failed" | "off";
export type RankedScout = { gameId: number; enemies: ScoutEnemy[]; sources: Record<"card" | "opgg" | "ugg" | "client", ScoutSourceState> };
