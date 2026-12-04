'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-aiapprove-'));
  process.env.PENSIEVE_HOME = path.join(dir, 'pensieve-home');
  const eng = path.join(dir, 'e1');
  fs.mkdirSync(path.join(eng, 'plans'), { recursive: true });
  fs.mkdirSync(path.join(eng, 'report'), { recursive: true });
  fs.mkdirSync(path.join(eng, 'env'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'SCOPE.md'), '# Scope\n\n## In Scope\n\n- AST-001 example-gate.test (primary)\n\n## Out of Scope\n\n- none\n');
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), '# Accounts\n\n| Account | Role | Source | Created by | Status |\n|---|---|---|---|---|\n| t@x | user | provided | human | active |\n');
  fs.writeFileSync(path.join(eng, 'ROE.md'), '# Rules of Engagement\n\nauthorized testing.\n');
  fs.writeFileSync(path.join(eng, 'plans', 'PLAN-001.md'), '---\nplan: 001\n---\n# Plan\n');
  return eng;
}

const base = { artifact: 'plan:001', by: 'pensieve-planner', confidence: 0.9, reasoning: 'in scope, standard methodology', evidence: ['E-1'] };

test('ai-approve: in-guardrails + high confidence -> approved (auto-accepted, gate passes)', () => {
  const eng = tmpEng();
  const r = approvals.aiApprove(eng, { ...base });
  assert.equal(r.ok, true);
  assert.equal(r.data.verdict, 'approved');
  assert.equal(r.data.approved, true);
  assert.equal(approvals.isApproved(eng, 'plan:001'), true, 'gate now sees the AI approval');
});

test('ai-approve: low confidence -> escalate, NOT approved', () => {
  const eng = tmpEng();
  const r = approvals.aiApprove(eng, { ...base, confidence: 0.4 });
  assert.equal(r.ok, true);
  assert.equal(r.data.verdict, 'escalate');
  assert.equal(approvals.isApproved(eng, 'plan:001'), false, 'escalation is NOT an approval');
});

test('ai-approve: scope not defined -> escalate naming the scope guardrail', () => {
  const eng = tmpEng();
  fs.writeFileSync(path.join(eng, 'SCOPE.md'), '# Scope\n\n## In Scope\n\n## Out of Scope\n'); // zero assets
  const r = approvals.aiApprove(eng, { ...base });
  assert.equal(r.data.verdict, 'escalate');
  assert.ok(r.data.guardrails.some((g) => g.name === 'scope' && !g.ok));
});

test('ai-approve: accounts gap marker -> escalate', () => {
  const eng = tmpEng();
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), '# Accounts\n\n## HUMAN NEEDED accounts\n\nneed privileged test account\n');
  const r = approvals.aiApprove(eng, { ...base, confidence: 0.95 });
  assert.equal(r.data.verdict, 'escalate');
  assert.ok(r.data.guardrails.some((g) => g.name === 'accounts' && !g.ok));
});

test('ai-approve: active WAF block -> escalate even at high confidence', () => {
  const eng = tmpEng();
  fs.writeFileSync(path.join(eng, 'env', 'waf-alerts.log'), `${new Date().toISOString()} [waf_blocking] 60% 403 over window\n`);
  const r = approvals.aiApprove(eng, { ...base, confidence: 0.95 });
  assert.equal(r.data.verdict, 'escalate');
  assert.ok(r.data.guardrails.some((g) => g.name === 'waf' && !g.ok));
});

test('ai-approve: refuses a rubber stamp (empty reasoning / no evidence on a plan)', () => {
  const eng = tmpEng();
  const r = approvals.aiApprove(eng, { artifact: 'plan:001', by: 'pensieve-planner', confidence: 0.95, reasoning: '', evidence: [] });
  assert.equal(r.ok, false);
});

test('ai-approve: escalation writes a HUMAN-NEEDED.md record the human can scan', () => {
  const eng = tmpEng();
  approvals.aiApprove(eng, { ...base, confidence: 0.3 });
  const hn = path.join(eng, 'HUMAN-NEEDED.md');
  assert.ok(fs.existsSync(hn));
  assert.match(fs.readFileSync(hn, 'utf8'), /escalate|HUMAN NEEDED/i);
});

test('ai-approve dial: config.yaml ai_confidence_floor raises the bar', () => {
  const eng = tmpEng();
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'ai_confidence_floor: 0.95\n');
  // 0.9 >= default 0.8 but < the dialled 0.95 -> escalate
  const r = approvals.aiApprove(eng, { ...base, confidence: 0.9 });
  assert.equal(r.data.verdict, 'escalate');
  assert.ok(r.data.escalation_reasons.some((x) => /floor 0.95/.test(x)));
  // 0.97 clears the dialled floor -> approved
  const r2 = approvals.aiApprove(eng, { ...base, confidence: 0.97 });
  assert.equal(r2.data.verdict, 'approved');
});

test('ai-approve dial: an out-of-range floor falls back to the 0.8 default', () => {
  const eng = tmpEng();
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'ai_confidence_floor: 9.9\n');
  // invalid dial ignored -> default 0.8 applies -> 0.9 approves
  const r = approvals.aiApprove(eng, { ...base, confidence: 0.9 });
  assert.equal(r.data.verdict, 'approved');
});
