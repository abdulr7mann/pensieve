'use strict';
/**
 * workflows-clientlist.test.cjs — prompt-layer sync for the client checklist
 * lane (Phase 19 19-02, SC4) and the retest fingerprint gate (Phase 22 22-02).
 *
 * The engine is SDK-enforced (lib/clientlist.cjs), but the workflows that
 * drive testers are the prompt layer: they must know the lane exists and
 * address client rows by their CR-<sheet>-<position> id, the same way they
 * address pack checklist ids. Structure test (grep-class), RED-first.
 *
 * 22-02 adds the same class of pins for the fingerprint wiring: retest.md
 * must gate on recon.fingerprint-diff FIRST (drift aborts) and name the
 * outcome→status mappings; recon.md must capture the baseline at start.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOWS = path.join(__dirname, '..', '..', 'workflows');

for (const name of ['test.md', 'quick.md']) {
  test(`workflows/${name} addresses client checklist rows by CR id (clientlist lane)`, () => {
    const text = fs.readFileSync(path.join(WORKFLOWS, name), 'utf8');
    assert.match(text, /clientlist/, 'names the clientlist lane');
    assert.match(text, /CR-/, 'addresses client rows by their CR- id');
    assert.match(text, /clientlist\.write/, 'points at the write verb for verdicts');
  });
}

test('docs/ARCHITECTURE.md documents the client-checklist lane', () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, '..', 'docs', 'ARCHITECTURE.md'), 'utf8');
  assert.match(text, /clientlist/, 'the lane is named');
  assert.match(text, /CR-/, 'position-keyed row ids documented');
});

// --- 22-02: retest fingerprint gate wiring (prompt-layer sync) ---

test('workflows/retest.md gates the retest on the fingerprint diff FIRST', () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, 'retest.md'), 'utf8');
  assert.match(text, /recon\.fingerprint-diff/, 'runs the diff verb');
  const diffAt = text.indexOf('recon.fingerprint-diff');
  const requestAt = text.indexOf('findings.retest-request');
  assert.ok(diffAt > -1 && requestAt > -1 && diffAt < requestAt,
    'the diff step precedes findings.retest-request (diff-first gate)');
  assert.match(text, /same:true/, 'names the proceed condition');
  assert.match(text, /drift/i, 'names the abort condition');
  assert.match(text, /void/i, 'drifted-build verdicts are void');
  assert.match(text, /re-fingerprint/, 'drift routes to re-fingerprint guidance');
});

test('workflows/retest.md names outcomes fixed/retained/worse with SDK mappings', () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, 'retest.md'), 'utf8');
  assert.match(text, /fixed/, 'fixed outcome named');
  assert.match(text, /retained/, 'retained outcome named');
  assert.match(text, /worse/, 'worse outcome named');
  assert.match(text, /retested_pass/, 'fixed -> retested_pass mapping');
  assert.match(text, /retested_fail/, 'retained -> retested_fail mapping');
  assert.match(text, /NEW finding/, 'worse = new finding registration, never overwrite');
  assert.match(text, /Retest Verdict Flips/, 'cites the report flip summary');
});

test('workflows/recon.md captures the fingerprint at recon start', () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, 'recon.md'), 'utf8');
  assert.match(text, /recon\.fingerprint\b/, 'uses the fingerprint verb');
  assert.match(text, /FINGERPRINT\.md/, 'writes the baseline file');
  assert.match(text, /headers/i, 'markers from headers');
  assert.match(text, /cookie/i, 'markers from cookie names');
  assert.match(text, /version strings/i, 'markers from version strings');
});

test('docs/ARCHITECTURE.md documents the retest-fingerprint lane in the retest section', () => {
  const text = fs.readFileSync(path.join(WORKFLOWS, '..', 'docs', 'ARCHITECTURE.md'), 'utf8');
  const start = text.indexOf('ADR-020');
  const end = text.indexOf('ADR-021');
  assert.ok(start > -1 && end > start, 'the ADR-020 retest section exists');
  const section = text.slice(start, end);
  assert.match(section, /fingerprint/i, 'the fingerprint gate is named');
  assert.match(section, /recon\.fingerprint-diff/, 'the diff-first gate verb is named');
  assert.match(section, /re-fingerprint/, 'drift routes to re-fingerprint + redo');
  assert.match(section, /retested_pass/, 'fixed -> retested_pass documented');
  assert.match(section, /retested_fail/, 'retained -> retested_fail documented');
  assert.match(section, /NEW finding/, 'worse = new finding registration documented');
});
