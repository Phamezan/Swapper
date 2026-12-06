import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const exports = {};
const code = ts.transpileModule(readFileSync(new URL('./disableContextMenu.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
new Function('exports', code)(exports);
const { isEditableTarget } = exports;

const el = (tagName, { type = null, isContentEditable = false } = {}) => ({
  nodeType: 1,
  tagName,
  isContentEditable,
  getAttribute: (name) => (name === 'type' ? type : null),
});

test('allows native context menu only on editable text controls', () => {
  assert.equal(isEditableTarget(el('INPUT')), true);
  assert.equal(isEditableTarget(el('INPUT', { type: 'search' })), true);
  assert.equal(isEditableTarget(el('INPUT', { type: 'password' })), true);
  assert.equal(isEditableTarget(el('TEXTAREA')), true);
  assert.equal(isEditableTarget(el('DIV', { isContentEditable: true })), true);
  assert.equal(isEditableTarget({ nodeType: 3, parentElement: el('DIV', { isContentEditable: true }) }), true);

  assert.equal(isEditableTarget(el('INPUT', { type: 'checkbox' })), false);
  assert.equal(isEditableTarget(el('BUTTON')), false);
  assert.equal(isEditableTarget(el('DIV')), false);
  assert.equal(isEditableTarget({ nodeType: 3, parentElement: el('SPAN') }), false);
  assert.equal(isEditableTarget(null), false);
});
