'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pack = require('../../src/pensieve-sdk/lib/pack.cjs');

function tmpPack() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-learn-'));
  const slug = 'web/test-pack';
  const dir = path.join(root, slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.yaml'), 'name: Test Pack\ntier: DEFAULT\nchecklist: checklist.md\n');
  fs.writeFileSync(path.join(dir, 'checklist.md'), '# Test Pack\n\n| ID | Test | Status |\n|---|---|---|\n| T-1 | thing | |\n');
  return { root, slug };
}

test('learn appends a candidate; confirm accrues a confirmation WITHOUT promoting below threshold', () => {
  const { root, slug } = tmpPack();
  const { id } = pack.learn(root, slug, { item: 'WAF bypass via header X', source: 'eng-1' });
  assert.equal(id, 'L-001');
  const r1 = pack.confirm(root, slug, id, { by: 'eng-2' });
  assert.equal(r1.status, 'candidate');
  assert.equal(r1.confirmations, 1);
  assert.equal(r1.auto, false);
  const cl = fs.readFileSync(path.join(root, slug, 'checklist.md'), 'utf8');
  assert.ok(!cl.includes('WAF bypass via header X'), 'not promoted below threshold');
});

test('confirm AUTO-PROMOTES at the threshold (2 independent confirmations) — no human pick', () => {
  const { root, slug } = tmpPack();
  const { id } = pack.learn(root, slug, { item: 'Captcha tokens are a money-flow control', source: 'eng-1' });
  pack.confirm(root, slug, id, { by: 'eng-2' });
  const r2 = pack.confirm(root, slug, id, { by: 'eng-3' });   // 2nd -> auto-promote
  assert.equal(r2.status, 'promoted');
  assert.equal(r2.auto, true);
  const cl = fs.readFileSync(path.join(root, slug, 'checklist.md'), 'utf8');
  assert.ok(cl.includes('## Engagement learnings'));
  assert.ok(cl.includes('- test: Captcha tokens are a money-flow control'));
  const l = pack.learnings(root, slug).find((x) => x.id === id);
  assert.equal(l.status, 'promoted');
  assert.equal(l.confirmations.length, 2, 'provenance of both confirmations kept');
});

test('revert is the human veto: demotes a promoted learning AND removes the checklist row', () => {
  const { root, slug } = tmpPack();
  const { id } = pack.learn(root, slug, { item: 'Technique Y', source: 'eng-1' });
  pack.confirm(root, slug, id, { by: 'eng-2' });
  pack.confirm(root, slug, id, { by: 'eng-3' });   // auto-promoted
  let cl = fs.readFileSync(path.join(root, slug, 'checklist.md'), 'utf8');
  assert.ok(cl.includes('- test: Technique Y'));
  const r = pack.revert(root, slug, id);
  assert.equal(r.status, 'candidate');
  assert.equal(r.veto, true);
  cl = fs.readFileSync(path.join(root, slug, 'checklist.md'), 'utf8');
  assert.ok(!cl.includes('- test: Technique Y'), 'checklist row removed');
  const l = pack.learnings(root, slug).find((x) => x.id === id);
  assert.equal(l.status, 'candidate', 'demoted back to candidate');
});

test('guards: confirm refuses a non-candidate; revert refuses a non-promoted learning', () => {
  const { root, slug } = tmpPack();
  const { id } = pack.learn(root, slug, { item: 'Technique Z', source: 'eng-1' });
  assert.throws(() => pack.revert(root, slug, id), /only promoted/);
  pack.confirm(root, slug, id, { by: 'eng-2' });
  pack.confirm(root, slug, id, { by: 'eng-3' });   // promoted
  assert.throws(() => pack.confirm(root, slug, id, { by: 'eng-4' }), /only candidates/);
});
