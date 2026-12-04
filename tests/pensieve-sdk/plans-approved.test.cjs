'use strict';
/**
 * plans-approved.test.cjs — SWARM-02 (phase 16, plan 01). NEW CODE, RED now.
 *
 * Requirement (16 locked decisions): "only approved plans ever run". The swarm
 * work-list query `approvals.approvedPlans(dir)` must report exactly which
 * plans are approved and which are not, so the orchestrator fans out ONLY the
 * approved ones.
 *
 * RED today: `approvals.approvedPlans` does not exist (calling it throws
 * TypeError). The intent asserted here is the partition (approved vs
 * unapproved) and the safety invariant: an unapproved plan is NEVER in the
 * approved list.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const init = require('../../src/pensieve-sdk/lib/init.cjs');

// Test isolation (2026-12-03): in-process initEngagement registers the
// engagement in $PENSIEVE_HOME/engagements.json (default ~/.pensieve) — isolate
// so the suite never writes to the real user home.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-plans-home-'));
const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

function writePlan(dir, id, checklistId) {
  const file = path.join(paths.plansDir(dir), `PLAN-${id}.md`);
  fs.writeFileSync(file, fm.stringify(
    { id: `PLAN-${id}`, pack: 'web/owasp-testing-checklist', checklist: [checklistId] },
    '\n## Objective\n\n_per-item plan_\n',
  ));
}

test('SWARM-02: approvedPlans partitions plans into approved vs unapproved and excludes the unapproved id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-plansapp-'));
  const { path: dir } = init.initEngagement({
    client: 'example', target: 'api.example.com', methodology: 'web', cwd: tmp,
  });

  // three per-item plans; approve the first and the third, leave the second
  writePlan(dir, '001', 'WSTG-ATHZ-01');
  writePlan(dir, '002', 'WSTG-ATHZ-02');
  writePlan(dir, '003', 'WSTG-ATHZ-03');

  assert.ok(approvals.approve(dir, { artifact: 'plan:001', by: 'tester' }).ok, 'plan 001 approved');
  assert.ok(approvals.approve(dir, { artifact: 'plan:003', by: 'tester' }).ok, 'plan 003 approved');

  const result = approvals.approvedPlans(dir);
  assert.deepEqual(result, { approved: ['001', '003'], unapproved: ['002'], total: 3 },
    'exactly the two approved ids, the one unapproved id, and the total count');
  assert.ok(!result.approved.includes('002'),
    'the unapproved plan is NEVER reported as runnable (ROE gate intact)');
});
