'use strict';
/**
 * autonomy.test.cjs — NPX-05 (v1.2): the autonomy dial.
 *
 * supervised | semi-autonomous | autonomous (full walk-away). The matrix:
 *   - supervised: nothing auto-records (the pre-v1.2 default, byte-identical)
 *   - semi-autonomous: nothing auto-records either — plans go through
 *     aiApprove; scope + report stay human
 *   - autonomous: scope + plans + report auto-RECORDED with provenance
 *     approved_by autonomous-mode, at the state boundaries
 *   - blockers still stop: a failing guardrail refuses the auto-record and
 *     the boundary surfaces the refusal (autonomy is not silence)
 *   - mechanical gates untouched: missing artifacts are not created
 *   - legacy vocabulary read-side aliased (interactive|semi|yolo)
 *   - scope.set-autonomy validates and writes config.yaml
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const config = require('../../src/pensieve-sdk/lib/config.cjs');
const scope = require('../../src/pensieve-sdk/lib/scope.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

function mkEng(autonomy) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-autonomy-'));
  const w = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  };
  w('SCOPE.md', '---\nname: "scope"\n---\n\n# Scope\n\n## In Scope\n\n- AST-001 target.example.com (primary target, fixture, ports 443)\n');
  w('ROE.md', '---\nname: "roe"\n---\n\n# ROE\n\nAuthorization: fixture authorization.\n');
  w('config.yaml', `autonomy: ${autonomy}\n`);
  w('report/REPORT.md', '---\ntitle: "report"\n---\n\n# Report\n\nNo findings.\n');
  w('plans/PLAN-001.md', '---\nname: "Plan 001"\n---\n\n# Plan 001\n');
  w('plans/PLAN-002.md', '---\nname: "Plan 002"\n---\n\n# Plan 002\n');
  return { dir, w };
}

const fmData = (dir, rel) => fm.parse(fs.readFileSync(path.join(dir, rel), 'utf8')).data;

/* ------------------------------------------------------------------ */

test('AUT-01 supervised: nothing auto-records (pre-v1.2 default, unchanged)', () => {
  const { dir } = mkEng('supervised');
  for (const r of [approvals.autoApproveScope(dir), approvals.autoApprovePlans(dir), approvals.autoApproveReport(dir)]) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.data.auto_approved, false);
  }
  assert.strictEqual(approvals.isApproved(dir, 'scope'), false);
  assert.strictEqual(approvals.isApproved(dir, 'plan:001'), false);
  assert.strictEqual(approvals.isApproved(dir, 'report'), false);
  assert.strictEqual(fmData(dir, 'SCOPE.md').approved, undefined, 'no frontmatter was invented');
});

test('AUT-02 semi-autonomous: plans go through ai-approve; scope + report stay human', () => {
  const { dir } = mkEng('semi-autonomous');
  for (const r of [approvals.autoApproveScope(dir), approvals.autoApprovePlans(dir), approvals.autoApproveReport(dir)]) {
    assert.strictEqual(r.data.auto_approved, false, 'no auto-record at any checkpoint');
  }
  // The ai-approve path still records plan checkpoints (semi's mechanism).
  const r = approvals.aiApprove(dir, {
    artifact: 'plan:001', by: 'test-approver', confidence: 0.9,
    reasoning: 'plan is inside scope; no guardrail concerns', evidence: ['E-001'],
  });
  assert.strictEqual(r.data.verdict, 'approved', 'semi-autonomous plans ARE approvable via the AI approver');
  assert.strictEqual(fmData(dir, 'plans/PLAN-001.md').approved_by, 'test-approver');
});

test('AUT-03 autonomous: scope + every plan + report auto-RECORDED with provenance', () => {
  const { dir } = mkEng('autonomous');
  const s = approvals.autoApproveScope(dir);
  assert.strictEqual(s.data.auto_approved, true);
  assert.strictEqual(s.data.approved_by, approvals.AUTONOMOUS_MODE_BY);
  const p = approvals.autoApprovePlans(dir);
  assert.deepStrictEqual(p.data.stamped, ['plan:001', 'plan:002'], 'every unapproved plan stamped');
  const r = approvals.autoApproveReport(dir);
  assert.strictEqual(r.data.auto_approved, true);
  assert.strictEqual(r.data.approved_by, approvals.AUTONOMOUS_MODE_BY);
  for (const rel of ['SCOPE.md', 'plans/PLAN-001.md', 'plans/PLAN-002.md', 'report/REPORT.md']) {
    const d = fmData(dir, rel);
    assert.strictEqual(d.approved, true, `${rel} checkpoint recorded, not skipped`);
    assert.strictEqual(d.approved_by, 'autonomous-mode', `${rel} provenance`);
  }
});

test('AUT-04 autonomous: idempotent — re-running neither duplicates nor flips provenance', () => {
  const { dir } = mkEng('autonomous');
  approvals.autoApproveScope(dir);
  approvals.autoApproveScope(dir);
  const text = fs.readFileSync(path.join(dir, 'SCOPE.md'), 'utf8');
  assert.strictEqual((text.match(/approved_by:/g) || []).length, 1, 'exactly one approved_by key');
  assert.strictEqual(fmData(dir, 'SCOPE.md').approved_by, 'autonomous-mode');
});

test('AUT-05 blockers still stop: a failing guardrail refuses the auto-record', () => {
  const { dir, w } = mkEng('autonomous');
  w('ROE.md', '---\nname: "roe"\n---\n\n# ROE\n\n## HUMAN NEEDED\n\n- authorization letter missing\n');
  const r = approvals.autoApproveScope(dir);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.auto_approved, false, 'the auto-record is refused');
  assert.ok(r.data.blocked.some((b) => /roe/i.test(b)), 'the refusal names the blocker');
  assert.strictEqual(approvals.isApproved(dir, 'scope'), false, 'nothing was recorded over the blocker');
});

test('AUT-06 mechanical gates untouched: a missing report is not created or approved', () => {
  const { dir } = mkEng('autonomous');
  fs.rmSync(path.join(dir, 'report'), { recursive: true, force: true });
  const r = approvals.autoApproveReport(dir);
  assert.strictEqual(r.data.auto_approved, false);
  assert.ok(Array.isArray(r.data.blocked) && r.data.blocked.length, 'blocked: the report must be compiled first');
});

test('AUT-07 legacy vocabulary aliases on read (interactive | semi | yolo)', () => {
  const cases = [
    ['interactive', 'supervised'],
    ['semi', 'semi-autonomous'],
    ['yolo', 'autonomous'],
  ];
  for (const [legacy, modern] of cases) {
    const { dir } = mkEng(legacy);
    const { cfg, warnings } = config.load(dir);
    assert.strictEqual(cfg.autonomy, modern, `${legacy} reads as ${modern}`);
    assert.ok(warnings.some((w) => w.includes('pre-v1.2 vocabulary')), 'the alias is warned, not silent');
    if (legacy === 'yolo') {
      assert.ok(warnings.some((w) => /FULL WALK-AWAY/.test(w)), 'the yolo expansion is called out');
    }
  }
});

test('AUT-08 scope.set-autonomy validates then writes config.yaml', () => {
  const { dir } = mkEng('supervised');
  const r = scope.recordAutonomy(dir, { level: 'autonomous' });
  assert.strictEqual(r.autonomy, 'autonomous');
  assert.strictEqual(config.load(dir).cfg.autonomy, 'autonomous', 'config.yaml is the source of truth');
  // Unknown levels are refused outright — no silent fallback.
  assert.throws(() => scope.recordAutonomy(dir, { level: 'yolo' }), /invalid autonomy level/,
    'the pre-v1.2 vocabulary is refused on WRITE (read-side alias only)');
  assert.throws(() => scope.recordAutonomy(dir, { level: 'walk-away' }), /invalid autonomy level/);
});

test('AUT-09 autonomous-mode approval satisfies the close-time approval audit', () => {
  // The close path and approvalGate read the SAME frontmatter; the recorded
  // autonomous-mode provenance must be indistinguishable from a human record
  // to every consumer of approved/approved_by (that is the point of
  // RECORD-instead-of-skip: the audit trail never has a hole).
  const { dir } = mkEng('autonomous');
  approvals.autoApproveScope(dir);
  approvals.autoApprovePlans(dir);
  approvals.autoApproveReport(dir);
  const g = approvals.approvalGate(dir);
  assert.strictEqual(g.ok, true, 'the gate sees recorded checkpoints, not skipped ones');
  assert.deepStrictEqual(g.errors, []);
});
