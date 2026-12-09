import { test } from 'node:test';
import assert from 'node:assert/strict';
import { championFilterOptions, filterPlayerGames, gamesInQueue, queueFilters, readRecents, remember, matchesPrefix, profileGame, profileStats, rankPlayers } from './playerModel.ts';

test('player search ranks exact names before prefixes, merges metadata and caps results', () => {
  const hit = (riotId, lastPlayed = null) => ({ riotId, lastPlayed, icon: null, level: null, ally: null });
  const local = [hit('Example Longer#TAG', 300), { ...hit('Example#TAG', 100), ally: true }];
  const online = [{ ...hit('example#tag'), level: 50, live: true }, hit('Unrelated#TAG')];
  const hits = rankPlayers([...online, ...local], ' EXAMPLE ');
  assert.deepEqual(hits.map(p => p.riotId.toLowerCase()), ['example#tag', 'example longer#tag']);
  assert.equal(hits[0].lastPlayed, 100);
  assert.equal(hits[0].ally, true);
  assert.equal(hits[0].level, 50);
  assert.equal(hits[0].live, true);
  assert.equal(rankPlayers(local, 'example#ta').length, 1);
  assert.equal(rankPlayers(Array.from({ length: 20 }, (_, i) => hit(`Example ${i}#TAG`)), 'example').length, 8);
});

test('recent searches are validated, deduplicated, bounded and reorder on selection', () => {
  let recent = [];
  for (let id = 1; id <= 12; id++) recent = remember(recent, { kind: 'champion', champion: { id, name: `Champion ${id}` } });
  assert.equal(recent.length, 8);
  recent = remember(recent, recent[4]);
  assert.equal(recent[0].champion.id, 8);
  assert.equal(new Set(recent.map(r => r.champion.id)).size, 8);
  assert.deepEqual(readRecents('broken'), []);
  assert.deepEqual(readRecents(' '.repeat(8193)), []);
  assert.deepEqual(readRecents(JSON.stringify([null, { kind: 'page' }, { kind: 'player', riotId: '' } ])), []);
  assert.deepEqual(readRecents(JSON.stringify(recent)), recent);
});

const sample = (id, championId, win, kills = 4, deaths = 2, assists = 6) => ({
  id, championId, win, kills, deaths, assists, createdAt: id * 1000, duration: 1200,
  role: 'adc', metrics: [5, 50, 6, 500, 25, 1], players: [
    { riotId: 'Target#TEST', me: true, ally: true },
    { riotId: id % 2 ? 'Friend#TEST' : 'friend#test', ally: true },
    { riotId: 'Enemy#TEST', ally: false },
    { riotId: 'Once#TEST', ally: id === 1 },
  ],
});

test('profile aggregates top three by games, combined KDA, allies and observed averages', () => {
  const games = [sample(1, 145, true), sample(2, 145, false, 10, 0, 2), sample(3, 236, true), sample(4, 222, false), sample(5, 103, true)];
  const stats = profileStats(games);
  assert.equal(stats.games, 5);
  assert.equal(stats.wins, 3);
  assert.deepEqual(stats.champions.map(c => c.id), [145, 103, 236]);
  assert.equal(stats.champions[0].kda, 11);
  assert.deepEqual([stats.champions[0].wins, stats.champions[0].losses], [1, 1]);
  assert.equal(stats.playedWith.length, 1);
  assert.equal(stats.playedWith[0].games, 5);
  assert.equal(stats.playedWith[0].wins, 3);
  assert.equal(stats.metrics[1].average, 50);
  assert.deepEqual(stats.roles, [{ role: 'adc', games: 5, wins: 3 }]);
});

test('a season summary sets the record, top champions and KDA while recent games keep trends, roles and allies', () => {
  const games = [sample(1, 145, true), sample(2, 145, false), sample(3, 236, true)];
  const champion = (id, games, wins) => ({ id, games, wins, kills: 2 * games, deaths: games, assists: 2 * games });
  const summary = { games: 120, wins: 70, kills: 300, deaths: 100, assists: 200,
    champions: [champion(222, 60, 40), champion(145, 40, 20), champion(103, 15, 8), champion(1, 5, 2)] };
  const stats = profileStats(games, {}, summary);
  assert.equal(stats.season, true);
  assert.deepEqual([stats.games, stats.wins, stats.recentGames], [120, 70, 3]);
  assert.deepEqual(stats.champions.map(c => [c.id, c.losses, c.kda]), [[222, 20, 4], [145, 20, 4], [103, 7, 4]]);
  assert.equal(stats.metrics[0].average, 5);
  assert.equal(stats.metrics[0].delta, 0);
  assert.deepEqual(stats.metrics[0].points, [5, 5, 5]);
  assert.equal(stats.metrics[1].average, 50);
  assert.deepEqual(stats.roles, [{ role: 'adc', games: 3, wins: 2 }]);
  assert.equal(stats.playedWith[0].games, 3);
});

test('without a usable season summary the recent games carry every number', () => {
  const games = [sample(1, 145, true), sample(2, 236, false)];
  for (const summary of [null, undefined, { games: 0, wins: 0, kills: 0, deaths: 0, assists: 0, champions: [] }]) {
    const stats = profileStats(games, {}, summary);
    assert.equal(stats.season, false);
    assert.deepEqual([stats.games, stats.wins, stats.recentGames], [2, 1, 2]);
    assert.deepEqual(stats.champions.map(c => c.id), [145, 236]);
  }
});

test('missing metrics stay absent, trends preserve chronology and duplicate games do not inflate a profile', () => {
  const first = { ...sample(1, 145, true), metrics: [null, 40, null, null, null, null], role: '' };
  const last = { ...sample(2, 145, false), metrics: [null, 60, NaN, Infinity, null, null] };
  const stats = profileStats([last, first, first]);
  assert.equal(stats.games, 2);
  assert.deepEqual(stats.metrics[1].points, [40, 60]);
  assert.equal(stats.metrics[1].average, 50);
  assert.equal(stats.metrics[2].average, null);
  assert.equal(stats.metrics[3].average, null);
  assert.equal(profileStats([]).metrics[0].average, null);
  assert.deepEqual(profileStats([]).playedWith, []);
});

test('played-with keeps only the five most frequent teammates', () => {
  const games = Array.from({ length: 14 }, (_, i) => ({ ...sample(i + 1, 145, true),
    players: [{ riotId: 'Target#TEST', me: true, ally: true }, { riotId: `Mate${i % 7}#TEST`, ally: true }] }));
  const stats = profileStats(games);
  assert.equal(stats.playedWith.length, 5);
  assert.ok(stats.playedWith.every(p => p.games === 2));
});

test('played-with icons come from the profile cache without inventing missing icons', () => {
  const stats = profileStats([sample(1, 145, true), sample(2, 145, false)], { 'friend#test': 'data:image/jpeg;base64,AA==' });
  assert.equal(stats.playedWith[0].icon, 'data:image/jpeg;base64,AA==');
  assert.equal(profileStats([sample(1, 145, true), sample(2, 145, false)]).playedWith[0].icon, null);
});

test('a saved profile recomputes the opposing role from the selected player perspective', () => {
  const roles = ['top', 'jungle', 'mid', 'adc', 'support'];
  const players = Array.from({ length: 10 }, (_, i) => ({ riotId: `Player ${i}#TEST`, championId: i + 1, me: i === 0, ally: i < 5, role: roles[i % 5], kills: 2, deaths: 1, assists: 4, cs: 120 }));
  const g = { ...sample(1, 1, true), players, opponent: 5 };
  const result = profileGame(g, 'Player 8#TEST');
  assert.equal(result.role, 'adc');
  assert.equal(result.opponent, 3);
  assert.equal(result.metrics[0], 6);
  assert.equal(result.metrics[1], 60);
});

test('saved player matching is a trimmed, case-insensitive name prefix', () => {
  assert.equal(matchesPrefix('Player One#TEST', ' player'), true);
  assert.equal(matchesPrefix('Player One#TEST', 'one'), false);
  assert.equal(matchesPrefix('Player One#TEST', 'PLAYER ONE#te'), true);
  assert.equal(matchesPrefix('Player One#TEST', ''), false);
});

test('an offline player row uses their perspective without inventing hidden stats', () => {
  const target = { riotId: 'Rival#TEST', championId: 103, me: false, ally: false, kills: 5, deaths: 2, assists: 3, cs: 100, role: 'mid', items: [1] };
  const own = { ...target, riotId: 'You#TEST', me: true, ally: true };
  const game = { id: 1, win: true, duration: 1200, players: [own, target], lpChange: 21, placement: 1, spells: [4], metrics: [1,2,3] };
  const result = profileGame(game, target.riotId);
  assert.equal(result.win, false);
  assert.equal(result.championId, 103);
  assert.equal(result.lpChange, null);
  assert.equal(result.placement, 0);
  assert.equal(result.players[1].me, true);
  assert.equal(result.players[0].ally, false);
  assert.equal(result.metrics[2], 5);
  assert.deepEqual(result.spells, []);
  assert.equal(profileGame(game, 'Missing#TEST'), null);
});

test('match history queue filters always offer Solo/Duo and Flex, and other queues only when played', () => {
  assert.deepEqual(queueFilters([]), ['all', 'solo', 'flex']);
  const games = [{ queue: 'normal' }, { queue: 'solo' }, { queue: 'aram' }, { queue: 'clash' }, { queue: 'normal' }, { queue: '' }];
  assert.deepEqual(queueFilters(games), ['all', 'solo', 'flex', 'clash', 'normal', 'aram']);
  assert.deepEqual(gamesInQueue(games, 'normal'), [games[0], games[4]]);
  assert.equal(gamesInQueue(games, 'all'), games);
  assert.deepEqual(gamesInQueue(games, 'flex'), []);
});

test('champion filter autocomplete aggregates played champions, normalizes punctuation and ranks matches', () => {
  const names = { 145: "Kai'Sa", 103: 'Ahri', 64: 'Lee Sin', 236: 'Lucian' };
  const games = [
    { ...sample(1, 145, true, 8, 2, 4), queue: 'solo' },
    { ...sample(2, 145, false, 4, 4, 4), queue: 'solo' },
    { ...sample(3, 145, true, 6, 1, 5), queue: 'flex' },
    { ...sample(4, 103, true, 5, 1, 7), queue: 'solo' },
    { ...sample(5, 64, false, 2, 5, 6), queue: 'solo' },
    { ...sample(6, 236, true, 9, 2, 3), queue: 'normal' },
  ];
  // Empty query lists every played champion ordered by games played, then wins, then name.
  const all = championFilterOptions(games, names, '');
  assert.deepEqual(all.map(c => [c.id, c.name, c.games, c.wins, c.losses]), [
    [145, "Kai'Sa", 3, 2, 1],
    [103, 'Ahri', 1, 1, 0],
    [236, 'Lucian', 1, 1, 0],
    [64, 'Lee Sin', 1, 0, 1],
  ]);
  // Punctuation- and space-insensitive matching works for Kai'Sa and Lee Sin.
  assert.deepEqual(championFilterOptions(games, names, 'kaisa').map(c => c.id), [145]);
  assert.deepEqual(championFilterOptions(games, names, 'leesin').map(c => c.id), [64]);
  // Prefix matches rank before substring matches.
  assert.deepEqual(championFilterOptions(games, names, 'a').map(c => c.id), [103, 145, 236]);
  // Combined queue + champion filtering works cleanly.
  assert.deepEqual(filterPlayerGames(games, 'all', 145).map(g => g.id), [1, 2, 3]);
  assert.deepEqual(filterPlayerGames(games, 'solo', 145).map(g => g.id), [1, 2]);
  assert.deepEqual(filterPlayerGames(games, 'flex', 103), []);
  assert.equal(filterPlayerGames(games, 'solo', null).length, 4);
});
