import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextGameIndex } from './gameSwitchKeys.ts';

test('arrows move one game and wrap at both ends', () => {
  assert.equal(nextGameIndex(2, 0, 'ArrowRight'), 1);
  assert.equal(nextGameIndex(2, 1, 'ArrowRight'), 0);
  assert.equal(nextGameIndex(2, 0, 'ArrowLeft'), 1);
  assert.equal(nextGameIndex(3, 1, 'ArrowDown'), 2);
  assert.equal(nextGameIndex(3, 1, 'ArrowUp'), 0);
});

test('Home and End jump to the first and last game', () => {
  assert.equal(nextGameIndex(3, 1, 'Home'), 0);
  assert.equal(nextGameIndex(3, 0, 'End'), 2);
});

test('other keys leave the selection alone', () => {
  assert.equal(nextGameIndex(2, 0, 'Enter'), null);
  assert.equal(nextGameIndex(2, 0, 'a'), null);
});
