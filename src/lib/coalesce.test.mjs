import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const exports = {};
const code = ts.transpileModule(readFileSync(new URL('./coalesce.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
new Function('exports', code)(exports);
const { coalesce } = exports;

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('overlapping triggers run one at a time with a single trailing run', async () => {
  const releases = [];
  let started = 0;
  const run = coalesce(() => { started++; return new Promise(resolve => releases.push(resolve)); });
  run();
  run();
  run();
  assert.equal(started, 1, 'no overlap while the first call is in flight');
  releases[0]();
  await tick();
  assert.equal(started, 2, 'the triggers made meanwhile collapse into one trailing run');
  releases[1]();
  await tick();
  assert.equal(started, 2, 'nothing more was asked for');
  run();
  assert.equal(started, 3, 'an idle trigger runs at once');
  releases[2]();
});

test('a failed run still serves the trailing trigger', async () => {
  let started = 0;
  const run = coalesce(() => { started++; return started === 1 ? Promise.reject(new Error('ipc')) : Promise.resolve(); });
  run();
  run();
  await tick();
  assert.equal(started, 2);
});
