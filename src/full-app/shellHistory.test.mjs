import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replaceCurrentPage } from './shellHistory.ts';

const tft = page => ({ page, game: 'tft' });
const league = { page: 'Dashboard', game: 'league' };

test('replacing the current page keeps the entries around it', () => {
  assert.deepEqual(
    replaceCurrentPage({ stack: [tft('TFT Comps'), tft('TftComp:a'), league], index: 1 }, 'TftComp:b'),
    { stack: [tft('TFT Comps'), tft('TftComp:b'), league], index: 1 },
  );
});

test('replacing a removed comp drops equal entries before and after it', () => {
  assert.deepEqual(
    replaceCurrentPage({ stack: [league, tft('TftComp:a'), tft('TFT Comps')], index: 1 }, 'TFT Comps'),
    { stack: [league, tft('TFT Comps')], index: 1 },
  );
  assert.deepEqual(
    replaceCurrentPage({ stack: [tft('TFT Comps'), tft('TftComp:a'), tft('TFT Comps'), league], index: 1 }, 'TFT Comps'),
    { stack: [tft('TFT Comps'), league], index: 0 },
  );
});
