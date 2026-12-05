'use strict';
// NPX-02 (v1.2): the installer picker — pure functions, GSD-parity shape.
// GSD exports buildRuntimePromptText/parseRuntimeInput for exactly this
// kind of test; ours match that contract.
const test = require('node:test');
const assert = require('node:assert');
const { buildRuntimePromptText, parseRuntimeInput } = require('../../src/installer/cli.cjs');

const ENTRIES = [
  { id: 'hermes', label: 'Hermes Agent', home: '~/.hermes', detected: true },
  { id: 'claude', label: 'Claude Code', home: '~/.claude', detected: true },
  { id: 'codex', label: 'OpenAI Codex', home: '~/.codex', detected: false },
  { id: 'opencode', label: 'OpenCode', home: '~/.config/opencode', detected: false },
  { id: 'cursor', label: 'Cursor', home: '~/.cursor', detected: false },
  { id: 'gemini', label: 'Gemini CLI', home: '~/.gemini', detected: false },
];

test('NPX-T1 prompt asks the GSD question with options, homes, All, hint', () => {
  const text = buildRuntimePromptText(ENTRIES);
  assert.ok(text.includes('Which runtime(s) would you like to install for?'), 'asks the question');
  for (const e of ENTRIES) {
    assert.ok(text.includes(e.label), `lists ${e.label}`);
    assert.ok(text.includes(e.home), `shows ${e.label} target home`);
  }
  assert.ok(/\d\)\s+All \(detected: Hermes Agent, Claude Code\)/.test(text), 'numbered All option with detected summary');
  assert.ok(text.includes('Select multiple: 1,2 or 1 2'), 'multi-select hint');
  assert.ok(text.includes('[detected]'), 'detection badge');
});

test('NPX-T2 single, multi (comma and space), order preserved, deduped', () => {
  assert.deepEqual(parseRuntimeInput('1', ENTRIES), ['hermes']);
  assert.deepEqual(parseRuntimeInput('1,2', ENTRIES), ['hermes', 'claude']);
  assert.deepEqual(parseRuntimeInput('2 1', ENTRIES), ['claude', 'hermes']);
  assert.deepEqual(parseRuntimeInput('1,1 1', ENTRIES), ['hermes']);
});

test('NPX-T3 All option and the word all map to all detected', () => {
  assert.deepEqual(parseRuntimeInput('7', ENTRIES), ['hermes', 'claude']);
  assert.deepEqual(parseRuntimeInput('all', ENTRIES), ['hermes', 'claude']);
});

test('NPX-T4 empty input defaults to all detected', () => {
  assert.deepEqual(parseRuntimeInput('', ENTRIES), ['hermes', 'claude']);
  assert.deepEqual(parseRuntimeInput(null, ENTRIES), ['hermes', 'claude']);
});

test('NPX-T5 invalid input returns [] so the picker re-asks (never silently installs)', () => {
  assert.deepEqual(parseRuntimeInput('99', ENTRIES), []);
  assert.deepEqual(parseRuntimeInput('xyz', ENTRIES), []);
});
