'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-m4-home-'));

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const state = require('../../src/pensieve-sdk/lib/state.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');

// ---------- workstreams: state.list carries status + running ----------

test('state.list: entries carry STATE.md status and a running flag; dead dirs degrade to null', () => {
  const home = process.env.PENSIEVE_HOME;
  const live = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-m4-eng-'));
  fs.writeFileSync(path.join(live, 'STATE.md'), fm.stringify({ status: 'testing' }, '\n# STATE\n'));
  fs.writeFileSync(path.join(home, 'engagements.json'), JSON.stringify({
    'eng-alive': { id: 'eng-alive', path: live, registered_at: '2026-09-22' },
    'eng-gone': { id: 'eng-gone', path: '/nonexistent/eng', registered_at: '2026-09-22' },
  }));
  const rows = state.list();
  assert.equal(rows.length, 2);
  const alive = rows.find((r) => r.id === 'eng-alive');
  assert.equal(alive.status, 'testing');
  assert.equal(typeof alive.running, 'boolean');
  const gone = rows.find((r) => r.id === 'eng-gone');
  assert.equal(gone.status, null, 'missing engagement dir → status null, no throw');
  assert.equal(gone.running, false);
});

// ---------- learnings loop ----------

function tmpPacks() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-m4-packs-'));
  const dir = path.join(root, 'web', 'testpack');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.yaml'), 'name: Test Pack\nslug: testpack\ntools:\n  - curl|A|builtin|curl\nchecklist: checklist.md\n');
  fs.writeFileSync(path.join(dir, 'checklist.md'), '# Test checklist\n\n| ID | Category | Status | Finding |\n|----|----------|--------|---------|\n| T1 | Example | | |\n\n## T1 — Example\n\n- test: existing row\n');
  return root;
}

test('pack.learn: unknown pack refused; candidate appended with provenance; ids increment', () => {
  const root = tmpPacks();
  assert.throws(() => pack.learn(root, 'no/such-pack', { item: 'x' }), /unknown pack/);
  const a = pack.learn(root, 'web/testpack', { item: 'Try jwt_tool with --offline on expired tokens', source: 'eng-2026-09' });
  assert.equal(a.id, 'L-001');
  const b = pack.learn(root, 'web/testpack', { item: 'Check HSTS preload before testing transport' });
  assert.equal(b.id, 'L-002');
  const ls = pack.learnings(root, 'web/testpack');
  assert.equal(ls.length, 2);
  assert.equal(ls[0].status, 'candidate');
  assert.match(ls[0].meta, /eng-2026-09/, 'provenance recorded');
});

test('pack.promote: candidate → checklist row under Engagement learnings; re-promote refused', () => {
  const root = tmpPacks();
  pack.learn(root, 'web/testpack', { item: 'Try jwt_tool with --offline on expired tokens' });
  const r = pack.promote(root, 'web/testpack', 'L-001');
  assert.equal(r.status, 'promoted');
  const checklist = fs.readFileSync(path.join(root, 'web', 'testpack', 'checklist.md'), 'utf8');
  assert.match(checklist, /## Engagement learnings\n\n- test: Try jwt_tool with --offline/);
  const ls = pack.learnings(root, 'web/testpack');
  assert.equal(ls[0].status, 'promoted');
  assert.throws(() => pack.promote(root, 'web/testpack', 'L-001'), /only candidates/);
  assert.throws(() => pack.promote(root, 'web/testpack', 'L-999'), /not found/);
});

test('pack.promote: second candidate joins the SAME Engagement learnings section (no duplicate heading)', () => {
  const root = tmpPacks();
  pack.learn(root, 'web/testpack', { item: 'first' });
  pack.learn(root, 'web/testpack', { item: 'second' });
  pack.promote(root, 'web/testpack', 'L-001');
  pack.promote(root, 'web/testpack', 'L-002');
  const checklist = fs.readFileSync(path.join(root, 'web', 'testpack', 'checklist.md'), 'utf8');
  const headings = checklist.match(/## Engagement learnings/g) || [];
  assert.equal(headings.length, 1, 'one section, two rows');
  assert.match(checklist, /- test: first\n- test: second/);
});
