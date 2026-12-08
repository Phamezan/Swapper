import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextualChampion } from './lookModel.ts';

test('only contextual pages use their champion', () => {
  const ids = { champion: 266, player: 64, draft: 103 };
  for (const page of ['Dashboard', 'Tierlist', 'Accounts', 'Settings', 'Live Game']) {
    assert.equal(contextualChampion(page, ids, null), null);
  }
  assert.equal(contextualChampion('Tier list & Builds', ids, null), 266);
  assert.equal(contextualChampion('Matchups', ids, null), 266);
  assert.equal(contextualChampion('Player:Player 1#DEMO', ids, null), 64);
  assert.equal(contextualChampion('Champion select', ids, null), 103);
  assert.equal(contextualChampion('Match:10', ids, 122), 122);
});

test('Matchups has artwork before a champion is picked', () => {
  const ids = { champion: null, player: null, draft: null };
  assert.equal(contextualChampion('Matchups', ids, null), 157);
  assert.equal(contextualChampion('Tier list & Builds', ids, null), null);
});
