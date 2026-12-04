'use strict';
// QUICK-02 no-bypass structure proxy (Phase 11-02). Not a runtime workflow run:
// it asserts, at the TEXT layer, that the --item lane rides the existing gates and
// that the SDK resolver (runbook.find) is write-free and scope-free. If someone
// later forks a bypass loop or teaches the resolver to write/decide scope, this
// fails.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const QUICK = path.join(__dirname, '..', '..', 'workflows', 'quick.md');
const RUNBOOK = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'lib', 'runbook.cjs');

test('quick.md --item lane references the resolver + all three gates (QUICK-02)', () => {
  const md = fs.readFileSync(QUICK, 'utf8');
  assert.ok(md.includes('--item'), 'SC1/QUICK-01: --item lane must be documented');
  assert.ok(md.includes('runbook-item'), 'SC1: --item must resolve via `pensieve-sdk runbook-item`');
  assert.ok(md.includes('scope.check'), 'SC2: --item must ride the scope.check gate');
  assert.ok(md.includes('evidence.put'), 'SC3: --item must ride evidence.put');
  assert.ok(/validat(or|ion|ed)/i.test(md), 'SC3: --item must ride independent validation');
  assert.ok(md.includes('--full'), 'standard-pipeline lane must remain');
});

test('runbook.find() is write-free and scope-free (resolver cannot be a bypass vector)', () => {
  const src = fs.readFileSync(RUNBOOK, 'utf8');
  const start = src.indexOf('function find(');
  assert.ok(start !== -1, 'find() must exist in runbook.cjs');
  // find() is the last function; its region runs to module.exports.
  const end = src.indexOf('module.exports', start);
  assert.ok(end !== -1, 'module.exports must follow find()');
  const body = src.slice(start, end);
  for (const token of ['writeFileSync', 'mkdirSync', 'appendFileSync', 'rmSync']) {
    assert.ok(!body.includes(token), `find() must not write (found ${token})`);
  }
  assert.ok(!/scope/i.test(body), 'find() must make no scope decision (found "scope")');
});
