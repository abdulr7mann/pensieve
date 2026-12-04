'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const migrate = require('../../src/pensieve-sdk/lib/migrate.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

function run(args, opts = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...opts.env } });
    return JSON.parse(out);
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

/** build a legacy .pentest/ engagement fixture (pre-01-01 layout) */
function tmpLegacy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-migrate-'));
  const pe = path.join(dir, '.pentest');
  fs.mkdirSync(path.join(pe, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(pe, 'evidence', 'raw'), { recursive: true });
  fs.writeFileSync(path.join(pe, 'STATE.md'), '---\nstatus: testing\n---\n# State\n');
  fs.writeFileSync(path.join(pe, 'SCOPE.md'), '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com\n');
  fs.writeFileSync(path.join(pe, 'config.yaml'), 'cvss_version: "4.0"\n');
  fs.writeFileSync(path.join(pe, 'findings', 'INDEX.md'), '# Findings Index\n');
  return dir;
}

test('migrate moves .pentest contents up to the engagement root and removes .pentest', () => {
  const dir = tmpLegacy();
  const r = migrate.migrate(dir);
  assert.equal(r.migrated, true);
  assert.equal(r.already_flat, false);
  for (const name of ['STATE.md', 'SCOPE.md', 'config.yaml', 'findings', 'evidence']) {
    assert.ok(r.moved.includes(name), `moved lists ${name}`);
    assert.ok(fs.existsSync(path.join(dir, name)), `${name} now at engagement root`);
  }
  assert.ok(fs.existsSync(path.join(dir, 'findings', 'INDEX.md')), 'nested contents move with their dir');
  assert.ok(!fs.existsSync(path.join(dir, '.pentest')), '.pentest removed');
  // the migrated engagement satisfies the flat marker
  const state = require('../../src/pensieve-sdk/lib/state.cjs');
  assert.equal(state.isEngagement(dir), true);
  assert.equal(state.readStatus(dir), 'testing');
});

test('migrate REFUSES on any filename collision, lists them, and moves nothing', () => {
  const dir = tmpLegacy();
  fs.writeFileSync(path.join(dir, 'SCOPE.md'), '# root scope — do not clobber\n');
  fs.mkdirSync(path.join(dir, 'findings'));
  assert.throws(
    () => migrate.migrate(dir),
    (e) => /collision/i.test(e.message) && e.message.includes('SCOPE.md') && e.message.includes('findings'),
    'error names every colliding entry'
  );
  // nothing moved, nothing deleted
  assert.equal(fs.readFileSync(path.join(dir, 'SCOPE.md'), 'utf8'), '# root scope — do not clobber\n');
  assert.ok(fs.existsSync(path.join(dir, '.pentest', 'SCOPE.md')), 'legacy copy untouched');
  assert.ok(fs.existsSync(path.join(dir, '.pentest')), '.pentest kept for retry after the human resolves');
});

test('migrate is idempotent — a second run reports already-flat and changes nothing', () => {
  const dir = tmpLegacy();
  migrate.migrate(dir);
  const again = migrate.migrate(dir);
  assert.equal(again.migrated, false);
  assert.equal(again.already_flat, true);
  assert.deepEqual(again.moved, []);
  assert.ok(fs.existsSync(path.join(dir, 'STATE.md')));
});

test('migrate errors on a dir that is neither legacy nor a flat engagement', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-migrate-none-'));
  assert.throws(() => migrate.migrate(dir), /not an engagement|no .pentest/i);
});

test('migrate errors on a missing dir', () => {
  const dir = path.join(os.tmpdir(), 'pensieve-migrate-missing-' + process.pid);
  assert.throws(() => migrate.migrate(dir), /not found/i);
});

test('CLI: engagement.migrate prints the ok envelope and accepts a legacy dir (bypasses the flat-marker gate)', () => {
  const dir = tmpLegacy();
  const r = run(['engagement.migrate', '--engagement', dir]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.migrated, true);
  assert.ok(!fs.existsSync(path.join(dir, '.pentest')));
  // second CLI run: already flat
  const again = run(['engagement.migrate', '--engagement', dir]);
  assert.equal(again.ok, true);
  assert.equal(again.data.already_flat, true);
  // after migration the engagement passes the flat-marker gate
  const gate = run(['state.resume', '--engagement', dir]);
  assert.equal(gate.ok, true, JSON.stringify(gate));
  assert.equal(gate.data.status, 'testing');
});

test('CLI: engagement.migrate collision refusal surfaces the colliding names in the error envelope', () => {
  const dir = tmpLegacy();
  fs.writeFileSync(path.join(dir, 'STATE.md'), '# clashing root state\n');
  const r = run(['engagement.migrate', '--engagement', dir]);
  assert.equal(r.ok, false);
  assert.match(r.error, /collision/i);
  assert.match(r.error, /STATE\.md/);
  assert.ok(fs.existsSync(path.join(dir, '.pentest')), 'nothing moved on refusal');
});
