import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { barWidth, farmStat, matchSourceNote, placementLabel, rankLabel, scoreTone, teamAverageDamage, teamTotals, percent } from './MatchDetailModel.ts';
import { fmtCompact } from './ui/format.ts';
import { bestValues, buildStatGroups, comparisonRows, recapRows, filterStatGroups, matchFacts, timelineChart, resolveTimelineEvents, groupKillEvents, timelineLanes, mapPosition, filterTimelineEvents } from './MatchDetailModel.ts';

test('scoreboard farm shows CS/min with total CS for every role and the Stats dash when missing', () => {
  assert.deepEqual(farmStat({ cs: 210 }, 1800), { rate: '7.0', total: '210 CS' });
  assert.deepEqual(farmStat({ cs: 68 }, 1860), { rate: '2.2', total: '68 CS' });
  assert.deepEqual(farmStat({ cs: null }, 1800), { rate: '–', total: '–' });
  assert.deepEqual(farmStat({ cs: 120 }, 0), { rate: '–', total: '120 CS' });
});

test('current rank labels include observed LP and hide apex divisions', () => {
  assert.equal(rankLabel({tier: 'MASTER', division: 'I', lp: 200}, true), 'Master 200 LP');
  assert.equal(rankLabel({tier: 'DIAMOND', division: 'II', lp: 45}, true), 'Diamond II 45 LP');
  assert.equal(rankLabel({tier: 'GRANDMASTER', division: 'NA', lp: 0}, true), 'Grandmaster 0 LP');
  assert.equal(rankLabel({tier: 'CHALLENGER', division: '', lp: 1200}, true), 'Challenger 1200 LP');
  assert.equal(rankLabel({tier: 'GOLD', division: 'IV', lp: null}, true), 'Gold IV');
  assert.equal(rankLabel(null, true), 'Unranked');
  assert.equal(rankLabel(null, false), 'Rank unavailable');
});

test('row leaders share ties, prefer fewer deaths, and never rank unknown or uniform rows', () => {
  assert.deepEqual(bestValues([4, 9, 9, 0], 'high'), [1, 2]);
  assert.deepEqual(bestValues([0, 2, 0, 4], 'low'), [0, 2]);
  assert.deepEqual(bestValues([0, 0, 0], 'high'), []);
  assert.deepEqual(bestValues([3, null, 7], 'high'), []);
  assert.deepEqual(bestValues([false, true, false], 'high'), [1]);
  assert.deepEqual(bestValues([3, 8], 'none'), []);
});

test('named stat groups retain zeroes, omit unlisted fields, and derive CS only from both sources', () => {
  const players = [
    { stats: { kills: 0, deaths: 2, assists: 3, totalMinionsKilled: 80, neutralMinionsKilled: 9, firstBloodKill: false, futureStat: 7 } },
    { stats: { kills: 4, deaths: 0, assists: 1, totalMinionsKilled: 0, firstBloodKill: true } },
  ];
  const groups = buildStatGroups(players);
  const rows = groups.flatMap(g => g.rows);
  assert.deepEqual(rows.find(r => r.key === 'kills').values, [0, 4]);
  assert.deepEqual(rows.find(r => r.key === 'totalCs').values, [89, null]);
  assert.deepEqual(rows.find(r => r.key === 'kda').values, [1.5, 5]);
  assert.ok(!rows.some(r => r.key === 'futureStat'));
  assert.ok(groups.every(g => ['Combat', 'Damage dealt', 'Damage taken & healed', 'Vision', 'Income', 'Objectives'].includes(g.label)));
  assert.deepEqual(buildStatGroups([{stats: {perk0: 8010, item0: 1001, futureStat: 7}}]), []);
  assert.ok(!rows.some(r => r.key === 'totalDamageShieldedOnTeammates'));
  assert.equal(filterStatGroups(groups, 'first blood')[0].rows.length, 1);
  assert.equal(filterStatGroups(groups, 'neutralMinionsKilled')[0].rows.length, 1);
  assert.deepEqual(filterStatGroups(groups, 'absent'), []);
});

test('comparison and hero facts use full teams and distinguish final totals from a timeline lead', () => {
  const players = Array.from({length: 10}, (_, i) => ({ participantId: i + 1, teamId: i < 5 ? 100 : 200, me: i === 0,
    kills: i < 5 ? 4 : 2, deaths: 2, assists: 3, gold: i < 5 ? 10000 : 9000, damage: 20000, vision: 20 }));
  const teams = [100, 200].map(teamId => ({teamId, objectives: [{label: 'Towers', kills: teamId === 100 ? 9 : 3}]}));
  assert.deepEqual(comparisonRows(players, teams).find(r => r.label === 'Gold earned').values, [50000, 45000]);
  const facts = matchFacts(players, teams);
  assert.equal(facts[0].value, '+5,000');
  assert.match(facts[0].label, /team gold/i);
  assert.equal(facts[1].value, '9 : 3');
  assert.equal(facts[2].value, '20%');
  assert.deepEqual(facts.map(f => f.kind), ['gold', 'towers', 'damage']);
  assert.deepEqual(facts[0].values, [50000, 45000]);
  assert.deepEqual(facts[1].values, [9, 3]);
  assert.equal(facts[2].share, 20);
  assert.deepEqual(matchFacts(players.filter(p => !p.me), teams), []);
  assert.equal(comparisonRows(players.slice(1), teams)[0].values[0], null);
});

test('a support sees kill participation instead of damage share', () => {
  const players = Array.from({length: 10}, (_, i) => ({ teamId: i < 5 ? 100 : 200, me: i === 0, role: i === 0 ? 'support' : 'mid',
    kills: i < 5 ? 4 : 2, deaths: 2, assists: i === 0 ? 11 : 3, gold: 10000, damage: 20000, vision: 20 }));
  const teams = [100, 200].map(teamId => ({teamId, objectives: [{label: 'Towers', kills: 2}]}));
  const facts = matchFacts(players, teams);
  assert.deepEqual(facts.map(f => f.kind), ['gold', 'towers', 'participation']);
  assert.equal(facts[2].value, '75%');
  assert.deepEqual([facts[2].takedowns, facts[2].teamKills], [15, 20]);
});

test('hero visuals keep your side first on red and preserve ties, zeroes and missing totals', () => {
  const players = Array.from({length: 10}, (_, i) => ({teamId: i < 5 ? 100 : 200, me: i === 5,
    kills: 0, gold: i < 5 ? 10000 : 9000, damage: i === 5 ? 0 : 100, vision: 0}));
  const teams = [100, 200].map(teamId => ({teamId, objectives: [{label: 'Towers', kills: 0}]}));
  const facts = matchFacts(players, teams);
  assert.equal(facts[0].teamId, 200);
  assert.equal(facts[0].value, '−5,000');
  assert.deepEqual(facts[0].values, [45000, 50000]);
  assert.deepEqual(facts[1].values, [0, 0]);
  assert.equal(facts[2].share, 0);
  assert.equal(facts[2].teamDamage, 400);
  const equal = matchFacts(players.map(p => ({...p, gold: 0, damage: 0})), teams);
  assert.equal(equal[0].value, '0');
  assert.deepEqual(equal[0].values, [0, 0]);
  assert.ok(!equal.some(f => f.kind === 'damage'));
  const partial = matchFacts(players.filter((_, i) => i !== 9), []);
  assert.deepEqual(partial.map(f => [f.kind, f.value]), [['vision', '0']]);
  const missing = matchFacts(players.map((p, i) => i === 6 ? {...p, damage: null} : p), teams);
  assert.ok(!missing.some(f => f.kind === 'damage'));
});

test('timeline geometry preserves time spacing, signed leads and event placement without inventing extra samples', () => {
  const data = { frames: [{timestamp: 0, goldDiff: 0}, {timestamp: 60000, goldDiff: -2000}, {timestamp: 180000, goldDiff: 4000}],
    events: [{timestamp: 120000, teamId: 200, label: 'Dragon'}] };
  const chart = timelineChart(data);
  assert.equal(chart.points.length, 3);
  assert.ok(Math.abs(chart.points[1].x - 100 / 3) < 1e-8);
  assert.equal(chart.points[1].y, 75);
  assert.equal(chart.events[0].y, 37.5);
  assert.equal(chart.limit, 4000);
  assert.equal(timelineChart({frames: [], events: []}), null);
});

test('timeline resolves kills through participant IDs and skips unknown or allied participants', () => {
  const players = [
    {participantId: 7, teamId: 200, championId: 266, me: true},
    {participantId: 2, teamId: 100, championId: 122, me: false},
    {participantId: 3, teamId: 100, championId: 64, me: false},
  ];
  const event = (timestamp, killerId, victimId) => ({timestamp, teamId: 100, label: 'Champion kill', killerId, victimId});
  const events = resolveTimelineEvents([
    event(1000, 7, 2), event(2000, 3, 7), event(3000, 0, 7), event(4000, 2, 99), event(5000, 2, 3),
    {timestamp: 6000, teamId: 200, label: 'Dragon'},
    {timestamp: 7000, teamId: 100, label: 'Unknown monster'},
  ], players);
  assert.deepEqual(events.map(e => e.kind), ['kill', 'kill', 'objective']);
  assert.equal(events[0].killer.championId, 266);
  assert.equal(events[0].teamId, 200);
  assert.equal(events[0].victim.championId, 122);
  assert.equal(events[1].victim.me, true);
  assert.equal(events[2].objective, 'Dragons');
  const hiddenChampion = resolveTimelineEvents([event(1000, 7, 2)], players.map(p => ({...p, championId: 0})));
  assert.deepEqual(hiddenChampion, []);
});

test('kill clusters stay on the killing team and span at most ten seconds without chaining', () => {
  const players = [{participantId: 1, teamId: 100, championId: 266, me: true}, {participantId: 6, teamId: 200, championId: 122, me: false}];
  const events = resolveTimelineEvents([60000, 65000, 70000, 71000, 160000].map(timestamp => ({timestamp, teamId: 100, label: 'Champion kill', killerId: 1, victimId: 6})), players);
  events.splice(1, 0, resolveTimelineEvents([{timestamp: 62000, killerId: 6, victimId: 1}], players)[0]);
  const clusters = groupKillEvents(events);
  assert.deepEqual(clusters.map(c => c.events.length), [3, 1, 1, 1]);
  assert.deepEqual(clusters.map(c => c.teamId), [100, 200, 100, 100]);
  assert.deepEqual(clusters.map(c => c.timestamp), [60000, 62000, 71000, 160000]);
  assert.deepEqual(groupKillEvents([]), []);
});

test('lanes and filters use participant IDs, retain objectives and identify actual multi-kills', () => {
  const players = [1, 2, 6, 7].map(id => ({participantId: id, teamId: id < 6 ? 100 : 200, championId: 100 + id, me: id === 1}));
  const kills = [[1000, 2, 6], [9000, 2, 7], [10000, 6, 1], [30000, 7, 2]].map(([timestamp, killerId, victimId]) => ({timestamp, killerId, victimId}));
  const events = resolveTimelineEvents([...kills, {timestamp: 15000, teamId: 200, label: 'Dragon'}], players);
  assert.deepEqual(timelineLanes(events).map(l => [l.teamId, l.marks.length]), [[100, 1], [200, 3]]);
  assert.deepEqual(filterTimelineEvents(events, 'Key moments').map(e => e.timestamp), [1000, 9000, 10000, 15000]);
  assert.deepEqual(filterTimelineEvents(events, 'All', 6).map(e => e.timestamp), [1000, 10000, 15000]);
  assert.deepEqual(filterTimelineEvents(events, 'Kills', 1).map(e => e.timestamp), [10000]);
  assert.deepEqual(filterTimelineEvents(events, 'Objectives', 1).map(e => e.timestamp), [15000]);
});

test('map coordinates invert y and reject missing, invalid or out-of-bounds positions', () => {
  assert.deepEqual(mapPosition({x: 0, y: 15000}), {x: 0, y: 0});
  assert.deepEqual(mapPosition({x: 7500, y: 3750}), {x: 50, y: 75});
  assert.deepEqual(mapPosition({x: 15000, y: 0}), {x: 100, y: 100});
  for (const position of [undefined, null, {x: -1, y: 3}, {x: NaN, y: 1}, {x: 1, y: Infinity}, {x: 16000, y: 3}]) assert.equal(mapPosition(position), null);
});

test('placement labels include MVP, losing-team ACE and correct ordinals', () => {
  assert.equal(placementLabel(1, true, true), 'MVP');
  assert.equal(placementLabel(2, false, true), 'ACE');
  assert.equal(placementLabel(2, true, true), 'MVP', "the winning team's best is MVP even when a loser scored higher");
  assert.equal(placementLabel(2, null, true), '2nd');
  assert.deepEqual([1, 2, 3, 4, 10, null].map(p => placementLabel(p, true, false)), ['1st', '2nd', '3rd', '4th', '10th', '–']);
});
test('team totals never turn an unknown stat into zero', () => {
  const players = [{ kills: 0, deaths: 2, assists: 4, gold: 1000, damage: 20 }, { kills: 3, deaths: 1, assists: 2, gold: null, damage: 30 }];
  const zeros = Array.from({ length: 3 }, () => ({ kills: 0, deaths: 0, assists: 0, gold: 0, damage: 0 }));
  assert.deepEqual(teamTotals([...players, ...zeros]), { kills: 3, deaths: 3, assists: 6, gold: null, damage: 50 });
  assert.deepEqual(teamTotals(players), { kills: null, deaths: null, assists: null, gold: null, damage: null });
  assert.deepEqual(teamTotals([]), { kills: null, deaths: null, assists: null, gold: null, damage: null });
});
test('ratios guard missing and zero team totals', () => {
  assert.equal(percent(3, 0), null);
  assert.equal(percent(null, 10), null);
  assert.equal(percent(3, 10), 30);
  assert.equal(percent(12, 10), 100);
});
test('score tone, team damage average and bar width never invent values', () => {
  assert.deepEqual([null, 86, 70, 69, 45, 44].map(scoreTone), ['none', 'high', 'high', 'mid', 'mid', 'low']);
  assert.equal(teamAverageDamage([10, 20, 30, 40, 50].map(damage => ({ damage }))), 30);
  assert.equal(teamAverageDamage([10, 20, 30, 40].map(damage => ({ damage }))), null);
  assert.equal(teamAverageDamage([10, 20, 30, 40, null].map(damage => ({ damage }))), null);
  assert.deepEqual([barWidth(50, 200), barWidth(null, 200), barWidth(5, 0), barWidth(300, 200)], [25, 0, 0, 100]);
});

test("the recap ladder splits elders out of drakes and marks the leading side", () => {
  const player = (teamId, kills, gold) => ({ teamId, kills, deaths: 2, assists: 3, gold });
  const players = [...Array(5)].flatMap((_, i) => [player(100, i, 10000), player(200, 1, 9000)]);
  const teams = [{ teamId: 100, win: true, objectives: [{ label: "Dragons", kills: 3 }, { label: "Towers", kills: 9 }] },
    { teamId: 200, win: false, objectives: [{ label: "Dragons", kills: 1 }, { label: "Towers", kills: 2 }] }];
  const events = [{ timestamp: 1, teamId: 100, label: "Elder" }, { timestamp: 2, teamId: 100, label: "Dragon" }];
  const rows = recapRows(players, teams, events);
  assert.deepEqual(rows.map(r => r.label), ["K/D/A", "Gold", "Towers", "Drakes", "Elders"]);
  assert.deepEqual(rows[0].values, ["10/10/15", "5/10/15"]);
  assert.deepEqual(rows[1].values, [fmtCompact(50000), fmtCompact(45000)]);
  assert.deepEqual(rows.find(r => r.label === "Drakes").values, ["2", "1"]);
  assert.deepEqual(rows.find(r => r.label === "Elders").values, ["1", "0"]);
  assert.ok(rows.every(r => r.lead === 100));
  // Without a timeline League's dragon count stands, elders included, and there is no elder row.
  assert.deepEqual(recapRows(players, teams).find(r => r.label === "Drakes").values, ["3", "1"]);
  assert.equal(recapRows(players, teams).some(r => r.label === "Elders"), false);
});

test("online fallback source note distinguishes u.gg matches with and without timeline data", () => {
  assert.equal(matchSourceNote({ source: null, timeline: null }), null);
  assert.equal(matchSourceNote({ timeline: null }), null);
  const withTimeline = matchSourceNote({ source: "ugg", timeline: { frames: [], events: [] } });
  assert.equal(withTimeline.label, "Loaded from u.gg");
  assert.match(withTimeline.tooltip, /Minor runes/);
  const withoutTimeline = matchSourceNote({ source: "ugg", timeline: null });
  assert.equal(withoutTimeline.label, "Loaded from u.gg");
  assert.match(withoutTimeline.tooltip, /Timeline graphs and kill map/);
});

test("recap totals and leads require a full roster on each side", () => {
  const blue = { teamId: 100, kills: 12, deaths: 2, assists: 3, gold: 10000 };
  const red = { ...blue, teamId: 200, kills: 1, gold: 1000 };
  assert.deepEqual(recapRows([blue, ...Array(5).fill(red)], []), [
    { label: "K/D/A", values: [null, "5/10/15"], lead: null },
    { label: "Gold", values: [null, fmtCompact(5000)], lead: null },
  ]);
});
