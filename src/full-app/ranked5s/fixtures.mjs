// Invented players and games for the ranked5s tests.
export const NOW = Date.UTC(2026, 5, 30);
export const DAY = 86_400_000;
export const ROLES = ["top", "jungle", "mid", "adc", "support"];

let nextId = 0;
export const game = (role, championId = 1, extra = {}) =>
  ({ id: `g${++nextId}`, at: NOW - DAY, queue: "ranked5s", role, championId, win: true, source: "opgg", ...extra });
export const games = (n, role, championId, extra) => Array.from({ length: n }, () => game(role, championId, extra));
export const enemy = (puuid, list = [], extra = {}) => ({
  puuid, riotId: `Example ${puuid}#TEST`, cellId: 0, profileIconId: null, solo: null, flex: null,
  positionGames: {}, topChampions: [], masteries: [], games: list, met: [], ...extra,
});
/** Deep freeze: modules run in strict mode, so any mutation of an input throws. */
export const freeze = value => {
  if (value && typeof value === "object") Object.values(Object.freeze(value)).forEach(freeze);
  return value;
};
