'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const init = require('../../src/pensieve-sdk/lib/init.cjs');

function tmpCwd() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-init-'));
  process.env.PENSIEVE_HOME = path.join(dir, 'pensieve-home');
  return dir;
}

test('init creates engagement dir with full FLAT layout (no .pentest layer)', () => {
  const cwd = tmpCwd();
  const { id, path: engPath } = init.initEngagement({ client: 'Acme Bank', target: 'api.acme.com', cwd, date: new Date('2026-09-20') });
  assert.equal(id, 'acme-bank-api-acme-com-20260920');
  assert.equal(engPath, path.join(cwd, id));
  for (const f of ['PROJECT.md', 'SCOPE.md', 'ROE.md', 'STATE.md', 'ATTACK-SURFACE.md', 'ACCOUNTS.md', 'config.yaml']) {
    assert.ok(fs.existsSync(path.join(engPath, f)), `missing ${f} at engagement root`);
  }
  for (const d of ['recon', 'plans', 'findings', 'evidence/raw', 'research', 'report', 'runs']) {
    assert.ok(fs.existsSync(path.join(engPath, d)), `missing dir ${d} at engagement root`);
  }
  assert.ok(!fs.existsSync(path.join(engPath, '.pentest')), '.pentest layer must not be created');
});

test('init writes STATE.md with status initialized and SCOPE.md with target pre-filled', () => {
  const cwd = tmpCwd();
  const { path: engPath } = init.initEngagement({ client: 'Acme', target: 'api.acme.com', cwd, date: new Date('2026-09-20') });
  const state = fs.readFileSync(path.join(engPath, 'STATE.md'), 'utf8');
  assert.match(state, /status: initialized/);
  const scope = fs.readFileSync(path.join(engPath, 'SCOPE.md'), 'utf8');
  assert.match(scope, /## In Scope/);
  assert.match(scope, /## Out of Scope/);
  assert.match(scope, /api\.acme\.com/);
});

test('init registers the engagement in the state registry', () => {
  const cwd = tmpCwd();
  const { id, path: engPath } = init.initEngagement({ client: 'Acme', target: 'api.acme.com', cwd, date: new Date('2026-09-20') });
  const state = require('../../src/pensieve-sdk/lib/state.cjs');
  const reg = state.list().find((e) => e.id === id);
  assert.ok(reg, 'registered');
  assert.equal(reg.path, engPath);
});

test('init refuses to overwrite an existing engagement dir', () => {
  const cwd = tmpCwd();
  init.initEngagement({ client: 'Acme', target: 'api.acme.com', cwd, date: new Date('2026-09-20') });
  assert.throws(
    () => init.initEngagement({ client: 'Acme', target: 'api.acme.com', cwd, date: new Date('2026-09-20') }),
    /exists/i
  );
});

test('init writes config.yaml with defaults', () => {
  const cwd = tmpCwd();
  const { path: engPath } = init.initEngagement({ client: 'Acme', target: 'api.acme.com', cwd, date: new Date('2026-09-20') });
  const config = require('../../src/pensieve-sdk/lib/config.cjs');
  const { cfg } = config.load(engPath);
  assert.deepEqual(cfg, config.defaults());
});

// v0.6 03-01 (VIZ-05 / brief 3.5): --methodology is real engagement metadata —
// wire it into config.yaml + STATE.md frontmatter (it was asked at
// /pensieve-new-engagement but discarded).
test('init wires --methodology into config.yaml AND STATE.md frontmatter', () => {
  const cwd = tmpCwd();
  const { path: engPath } = init.initEngagement({ client: 'Acme', target: 'api.acme.com', methodology: 'api', cwd, date: new Date('2026-09-20') });
  const config = require('../../src/pensieve-sdk/lib/config.cjs');
  const { cfg, warnings } = config.load(engPath);
  assert.equal(cfg.methodology, 'api', 'config.yaml carries the methodology');
  assert.deepEqual(warnings, [], 'methodology is a known config key (no unknown-key warning)');
  const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
  const state = fs.readFileSync(path.join(engPath, 'STATE.md'), 'utf8');
  assert.equal(fm.get(state, 'methodology'), 'api', 'STATE.md frontmatter carries the methodology');
});

test('init defaults methodology to web when not given', () => {
  const cwd = tmpCwd();
  const { path: engPath } = init.initEngagement({ client: 'Acme', target: 'api.acme.com', cwd, date: new Date('2026-09-20') });
  const config = require('../../src/pensieve-sdk/lib/config.cjs');
  assert.equal(config.load(engPath).cfg.methodology, 'web');
  const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
  const state = fs.readFileSync(path.join(engPath, 'STATE.md'), 'utf8');
  assert.equal(fm.get(state, 'methodology'), 'web');
});
