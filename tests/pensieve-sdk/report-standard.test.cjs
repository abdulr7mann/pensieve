'use strict';
/**
 * report-standard.test.cjs — Phase 35 (REP-03 + REP-05, plan 35-01): what the
 * client READS follows reference/vulnerability-finding-standard.md.
 *
 *   - REPORT.md finding blocks render in the standard's 9-section order with
 *     evidence COMBINED into the PoC (extending the 20-01 step/figure
 *     interleave, not duplicating it): severity badge line (band + score +
 *     vector), affected-assets table, description, PoC with inline evidence,
 *     impact (demonstrated first, then potential; technical/business), ordered
 *     remediation, references, retest/validation with the closure vocabulary.
 *   - 9-section findings compile WITHOUT the '_pending_' prose gap (the 33-02
 *     follow-up): report.cjs sources the structured fields FIRST, legacy
 *     det['Summary'/'Attack Narrative'/...] prose as the fallback for legacy
 *     records — never fabricated, never placeholder prose for complete records.
 *   - risk_accepted findings appear in REPORT.md rows with the RISK ACCEPTED
 *     closure verdict + their closure block (the 34-02 follow-up).
 *   - the PDF payload carries the same 9-section shape (ordered sections; the
 *     payload feeds formal_report.py from the new fields).
 *   - report-level sections (exec summary / scope / methodology / limitations)
 *     stay REPORT-level — never inside a finding.
 *
 * Strict TDD: written RED before report.cjs / pdf.cjs / findings.cjs changed.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// isolated PENSIEVE_HOME so state/registry touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-report-standard-'));

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const report = require('../../src/pensieve-sdk/lib/report.cjs');
const pdf = require('../../src/pensieve-sdk/lib/pdf.cjs');

const V = {
  crit: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',   // 9.8 Critical
  med:  'CVSS:3.1/AV:L/PR:L/UI:N/S:U/C:L/I:N/A:N',        // 3.1 Low
};

/** minimal 1x1 PNG for figure-bearing evidence records */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
  + '0000000d4944415478da6360000002000155a2b6ee0000000049454e44ae426082', 'hex');

const RISK = { by: 'ciso@bank.example', note: 'Compensating WAF rule blocks the exploit path until the Q3 patch.' };

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-report-standard-eng-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'reporting' }, '\n# STATE\n'));
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n\n## Out of Scope\n\n- acme.com\n\n## Coverage notes\n\n- unauthenticated-only\n'
  );
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# X\n\n## Objectives\n\nAnswer the business question.\n');
  fs.writeFileSync(path.join(dir, 'ACCOUNTS.md'), '# Accounts\n\n- none (unauthenticated)\n');
  return dir;
}

function storeEvidence(dir, name, opts = {}) {
  const src = path.join(dir, name);
  fs.writeFileSync(src, `capture ${name}`);
  return evidence.store(dir, src, opts);
}

/** the full 33-01 structured field set (findings-document.test.cjs shape) */
function fullFieldSpec(e1, e2, eFig) {
  return {
    title: 'Broken Object Level Authorization on /api/v1/accounts/{id}',
    cwe: 'CWE-639',
    cvss_vector: V.crit,
    summary: 'Any authenticated user can read other users\' accounts.',
    description: 'The endpoint resolves the account straight from the path parameter without checking the caller owns it — the object-level authorization control is missing.',
    poc: [
      `Login as the low-privilege test account and capture the bearer token [${e1.id}]`,
      `GET /api/v1/accounts/104 returns another tenant's full account record [${e2.id}]`,
      'Incrementing the id enumerates every account (verified across 20 ids)',
    ],
    pocEvidence: { 3: [eFig.id] },
    impact: {
      demonstrated: ['Read access to 20 foreign account records (names, emails, plan tier)'],
      potential: ['Full tenant-wide PII disclosure if scripted across the id space'],
      technical: ['Confidentiality breach of the account object store'],
      business: ['Customer PII exposure with regulatory (GDPR) notification implications'],
    },
    remediation: [
      'Enforce an object-ownership check in the accounts resolver: compare the JWT sub claim against the record owner before serialization',
      'Return 404 (not 403) on mismatch to avoid confirming id existence',
    ],
    assets: ['app=Customer Portal', 'env=staging', 'host=api.acme.com', 'endpoint=/api/v1/accounts/{id}', 'method=GET', 'parameter=id', 'ip=10.0.0.5'],
    referencesOwasp: ['OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization'],
  };
}

/** a COMPLETE 9-section finding with two text captures + one figure, validated */
function addCompleteStandard(dir) {
  const e1 = storeEvidence(dir, 'login.txt', { note: 'login replay capture' });
  const e2 = storeEvidence(dir, 'bola.txt', { note: 'foreign account record response' });
  const fig = path.join(dir, 'shot.png');
  fs.writeFileSync(fig, TINY_PNG);
  const eFig = storeEvidence(dir, 'enum.txt', { screenshot: fig, caption: 'twenty foreign records enumerated' });
  const rec = findings.add(dir, fullFieldSpec(e1, e2, eFig));
  findings.setStatus(dir, rec.id, 'validated');
  return { rec, e1, e2, eFig };
}

/** hand-written LEGACY-format register file (pre-33 shape, as history on
 *  disk looks): no structured fields, real prose in the legacy sections */
function legacyFinding(dir, { id = 'F-001', title = 'SQL injection in login' } = {}) {
  const data = {
    id, title, cwe: 'CWE-89',
    cvss_vector: V.med, cvss_score: 3.1, severity: 'Low',
    status: 'validated', assets: ['AST-001'], evidence: [], created: '2026-01-01',
  };
  const rel = path.join('findings', `${id}-sql-injection-in-login.md`);
  fs.writeFileSync(path.join(dir, rel), fm.stringify(data,
    '\n## Summary\n\nlegacy one-liner: UNION-based extraction via the login form.\n'
    + '\n## Attack Narrative\n\nauthenticated POST /login with the marker payload returns a SQL error; the marker row is readable.\n'
    + '\n## Evidence\n\nthe login replay capture quotes the SQL error carrying the marker value.\n'
    + '\n## Remediation\n\nParameterize the login query.\n'));
  return rel;
}

/** the text of one finding's block in a compiled report: from its '### <id> '
 *  heading up to the next top-level '## ' report section */
function findingBlockText(txt, id) {
  const start = txt.indexOf(`### ${id} `);
  assert.ok(start > -1, `finding block present: ${id}`);
  const rest = txt.slice(start);
  const next = rest.indexOf('\n## ');
  return next > -1 ? rest.slice(0, next) : rest;
}

function compileClient(dir) {
  const r = report.compile(dir);
  assert.ok(r.written.endsWith('REPORT.md'));
  return fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
}

// ---------------------------------------------------------------- truth 1
// the 9-section block, in order, evidence combined into the PoC

test('REP-03: a complete 9-section finding compiles into REPORT.md with all 9 sections in the standard order', () => {
  const dir = tmpEngagement();
  const { rec, e1, e2, eFig } = addCompleteStandard(dir);
  assert.equal(rec.id, 'C-1');
  const txt = compileClient(dir);
  const block = findingBlockText(txt, 'C-1');

  // section 1: the Finding Title heading (ID + title + band + score)
  assert.match(block, /^### C-1 Broken Object Level Authorization on \/api\/v1\/accounts\/\{id\} — Critical \(CVSS 9\.8\)$/m);

  // the 9 sections present in the EXACT standard order (badge → assets →
  // description → PoC → impact → remediation → references → retest)
  const labels = [
    '**Severity & Risk Rating:**',
    '**Affected assets:**',
    '**Description.**',
    '**Technical Details / Proof of Concept.**',
    '**Impact.**',
    '**Remediation.**',
    '**References.**',
    '**Retest / Validation.**',
  ];
  let prev = -1;
  for (const label of labels) {
    const i = block.indexOf(label);
    assert.ok(i > -1, `section present: ${label}`);
    assert.ok(i > prev, `section in standard order: ${label} (at ${i}, previous at ${prev})`);
    prev = i;
  }

  // section 2: the severity badge line — band + score + vector in ONE line
  assert.match(block, /\*\*Severity & Risk Rating:\*\* Critical — CVSS 9\.8 — `CVSS:3\.1\/AV:N\/AC:L\/PR:N\/UI:N\/S:U\/C:H\/I:H\/A:H`/);

  // section 3: the affected-assets TABLE — the standard's fields as rows
  assert.match(block, /\| Field \| Value \|/);
  assert.match(block, /\| Application \| Customer Portal \|/);
  assert.match(block, /\| Environment \| staging \|/);
  assert.match(block, /\| Host \| api\.acme\.com \|/);
  assert.match(block, /\| Endpoint \| \/api\/v1\/accounts\/\{id\} \|/);
  assert.match(block, /\| HTTP Method \| GET \|/);
  assert.match(block, /\| Parameter \| id \|/);
  assert.match(block, /\| IP \| 10\.0\.0\.5 \|/);

  // section 4: the root-cause description — sourced from the structured field
  assert.match(block, /\*\*Description\.\*\* The endpoint resolves the account straight from the path parameter/);

  // section 5: the PoC — ordered steps, each IMMEDIATELY followed by its cited
  // evidence; the figure renders through the 20-01 interleave INSIDE the PoC
  const poc = block.slice(
    block.indexOf('**Technical Details / Proof of Concept.**'),
    block.indexOf('**Impact.**'));
  const lines = poc.split('\n');
  const s1 = lines.findIndex((l) => /^1\. Login as the low-privilege test account/.test(l));
  const s2 = lines.findIndex((l) => /^2\. GET \/api\/v1\/accounts\/104/.test(l));
  const s3 = lines.findIndex((l) => /^3\. Incrementing the id/.test(l));
  assert.ok(s1 >= 0 && s2 >= 0 && s3 >= 0, 'ordered steps 1..3');
  assert.ok(s1 < s2 && s2 < s3, 'step order preserved');
  assert.match(lines[s1], new RegExp(`\\[${e1.id}\\]`));
  assert.equal(lines[s1 + 2], `   - Evidence 1 — ${e1.id}: login replay capture`);
  assert.equal(lines[s2 + 2], `   - Evidence 2 — ${e2.id}: foreign account record response`);
  // step 3 cites the figure-bearing artifact via poc_evidence — it renders as
  // the Step N + relative image + what-to-look-at interleave, not detached
  assert.match(poc, /\*\*Step 1\.\*\* twenty foreign records enumerated/);
  assert.match(poc, new RegExp(`!\\[Step 1 — ${eFig.id}\\]\\(\\.\\./evidence/figures/[^)]+\\)`));
  assert.match(poc, /\*\*What to look at:\*\* twenty foreign records enumerated/);
  const iStep = poc.indexOf('**Step 1.**');
  const iImpact = block.indexOf('**Impact.**');
  assert.ok(iStep > -1 && iImpact > iStep, 'the figure interleave stays inside the PoC, before Impact');
  // there is NO standalone evidence section — everything cited lives in the PoC
  assert.doesNotMatch(block, /^## Evidence$/m);

  // section 6: impact — demonstrated FIRST, then potential; technical + business
  const impact = block.slice(block.indexOf('**Impact.**'), block.indexOf('**Remediation.**'));
  assert.ok(impact.indexOf('Demonstrated impact') < impact.indexOf('Potential impact'),
    'Demonstrated renders before Potential');
  assert.match(impact, /Demonstrated impact \(proved during this assessment\):/);
  assert.match(impact, /^- Read access to 20 foreign account records \(names, emails, plan tier\)$/m);
  assert.match(impact, /Potential impact \(substantiated, not demonstrated\):/);
  assert.match(impact, /^- Full tenant-wide PII disclosure if scripted across the id space$/m);
  assert.match(impact, /Technical impact:/);
  assert.match(impact, /^- Confidentiality breach of the account object store$/m);
  assert.match(impact, /Business impact:/);
  assert.match(impact, /^- Customer PII exposure with regulatory \(GDPR\) notification implications$/m);

  // section 7: ordered remediation
  const rem = block.slice(block.indexOf('**Remediation.**'), block.indexOf('**References.**'));
  assert.match(rem, /^1\. Enforce an object-ownership check in the accounts resolver/m);
  assert.match(rem, /^2\. Return 404 \(not 403\) on mismatch to avoid confirming id existence$/m);

  // section 8: references
  const refs = block.slice(block.indexOf('**References.**'), block.indexOf('**Retest / Validation.**'));
  assert.match(refs, /^- CWE: CWE-639$/m);
  assert.match(refs, /^- OWASP: OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization$/m);

  // section 9: retest/validation in the closure vocabulary
  const re = block.slice(block.indexOf('**Retest / Validation.**'));
  assert.match(re, /^- Current status: Open \(register state: validated\)$/m);
  assert.match(re, /^- Final status: _pending closure_$/m);

  // the 33-02 follow-up: a COMPLETE record compiles with no '_pending_' prose
  assert.doesNotMatch(block, /_pending_/, 'no placeholder prose for a complete record');
});

test('REP-03: report-level sections stay report-level — never inside a finding block', () => {
  const dir = tmpEngagement();
  addCompleteStandard(dir);
  const txt = compileClient(dir);

  // the report-level sections are still there, still numbered report-level
  assert.match(txt, /## 1\. Executive Summary/);
  assert.match(txt, /## 2\. Scope & Methodology/);
  assert.match(txt, /_TODO: reporter writes this/, 'the reporter placeholder stays report-level');
  assert.match(txt, /unauthenticated-only/, 'coverage limitations stay in the scope section');
  assert.match(txt, /## 4\. Compliance Mapping/, 'section numbering unshifted (no objective)');

  // the finding block carries NO report-level headings or prose
  const block = findingBlockText(txt, 'C-1');
  assert.doesNotMatch(block, /^## /, 'no report-level headings inside the finding block');
  assert.doesNotMatch(block, /Executive Summary|Scope & Methodology|Compliance/i);
  assert.doesNotMatch(block, /_TODO:/, 'the reporter never has to fill finding prose');
});

// ---------------------------------------------------------------- truth 2
// the legacy fallback (33-02 follow-up: '_pending_' gone)

test('REP-03: a legacy record compiles via the legacy-prose fallback — nothing fabricated, no _pending_', () => {
  const dir = tmpEngagement();
  legacyFinding(dir);   // F-001: no structured fields, real prose in the legacy sections
  const txt = compileClient(dir);
  const block = findingBlockText(txt, 'F-001');

  // the legacy Summary prose lands in the standard's Description section
  assert.match(block, /\*\*Description\.\*\* legacy one-liner: UNION-based extraction via the login form\./);
  // the legacy Attack Narrative + Evidence prose lands inside the PoC section
  const poc = block.slice(
    block.indexOf('**Technical Details / Proof of Concept.**'),
    block.indexOf('**Impact.**'));
  assert.match(poc, /authenticated POST \/login with the marker payload returns a SQL error/);
  assert.match(poc, /\*\*Evidence\.\*\* the login replay capture quotes the SQL error carrying the marker value\./);
  // the legacy Remediation prose lands in the Remediation section
  assert.match(block, /\*\*Remediation\.\*\*\n\nParameterize the login query\./);

  // sections the legacy record cannot fill render the explicit marker — never
  // fabricated content, never the '_pending_' placeholder
  assert.doesNotMatch(block, /_pending_/);
  const impact = block.slice(block.indexOf('**Impact.**'), block.indexOf('**Remediation.**'));
  assert.match(impact, /- _not recorded_/);

  // the severity badge + assets table still render from the register fields
  assert.match(block, /\*\*Severity & Risk Rating:\*\* Low — CVSS 3\.1 — `CVSS:3\.1\/AV:L\/PR:L\/UI:N\/S:U\/C:L\/I:N\/A:N`/);
  assert.match(block, /\| Registered asset \| AST-001 \|/);
  assert.match(block, /^- Current status: Open \(register state: validated\)$/m);
});

// ---------------------------------------------------------------- truth 3
// risk_accepted rows + closure block (34-02 follow-up)

test('REP-05: a risk_accepted finding renders its REPORT.md row with the RISK ACCEPTED verdict + its closure block', () => {
  const dir = tmpEngagement();
  const { rec } = addCompleteStandard(dir);
  findings.setStatus(dir, rec.id, 'risk_accepted', RISK);
  const txt = compileClient(dir);

  // the row: present in the findings table, carrying the closure verdict
  assert.match(txt, /\| C-1 \| Broken Object Level Authorization[^\n]*\| RISK ACCEPTED \|/,
    'the accepted finding appears in the findings table with the RISK ACCEPTED verdict');
  assert.match(txt, /\| Critical \| 1 \|/, 'the severity count includes the accepted finding');

  // the closure block: the standard's closure fields + the owner record
  const block = findingBlockText(txt, 'C-1');
  assert.match(block, /^- Current status: Risk Accepted \(register state: risk_accepted\)$/m);
  assert.match(block, /^- Final status: Risk Accepted$/m);
  assert.match(block, /^- Risk accepted by: ciso@bank\.example on \d{4}-\d{2}-\d{2} — Compensating WAF rule blocks the exploit path until the Q3 patch\.$/m);

  // register sync: the accepted row keeps report.verify green (filled prose)
  const file = path.join(dir, 'report', 'REPORT.md');
  fs.writeFileSync(file, txt.replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.'));
  const v = report.verifyReport(dir);
  assert.equal(v.ok, true, JSON.stringify(v));
});

test('REP-05: the retest variant lists the accepted row exactly ONCE (no duplication)', () => {
  const dir = tmpEngagement();
  const { rec } = addCompleteStandard(dir);
  findings.setStatus(dir, rec.id, 'risk_accepted', RISK);
  const r = report.compile(dir, { variant: 'retest' });
  const text = fs.readFileSync(r.written, 'utf8');
  assert.equal((text.match(/\| C-1 \|[^\n]*\| RISK ACCEPTED \|/g) || []).length, 1,
    'one verdict row for the accepted finding');
  assert.equal((text.match(/### C-1 — Closure/g) || []).length, 1,
    'one closure block for the accepted finding');
});

// ---------------------------------------------------------------- truth 4
// the PDF payload carries the same 9-section shape

test('REP-03: the PDF payload carries the same 9-section shape, in the standard order', () => {
  const dir = tmpEngagement();
  const { rec, e1, eFig } = addCompleteStandard(dir);
  compileClient(dir);
  const p = pdf.assemblePayload(dir);
  assert.equal(p.findings.length, 1);
  const f = p.findings[0];

  // the ordered sections — the pinned contract formal_report.py is fed from
  assert.deepEqual(f.sections.map((s) => s.key),
    ['title', 'severity', 'assets', 'description', 'poc', 'impact', 'remediation', 'references', 'retest']);
  assert.deepEqual(f.sections.map((s) => s.label), [
    'Finding Title',
    'Severity & Risk Rating',
    'Affected Assets',
    'Description',
    'Technical Details / Proof of Concept',
    'Impact',
    'Remediation',
    'References',
    'Retest / Validation',
  ]);

  // the sections carry the SAME content the REPORT.md block renders
  const sec = (k) => f.sections.find((s) => s.key === k).text;
  assert.match(sec('severity'), /Severity band: Critical/);
  assert.match(sec('severity'), /CVSS base score: 9\.8 \(SDK-computed\)/);
  assert.match(sec('assets'), /- Application: Customer Portal/);
  assert.match(sec('assets'), /- IP: 10\.0\.0\.5/);
  assert.match(sec('description'), /object-level authorization control is missing/);
  assert.match(sec('poc'), /^1\. Login as the low-privilege test account/m);
  assert.match(sec('poc'), new RegExp(`- Evidence 1 — ${e1.id}: login replay capture`));
  assert.match(sec('poc'), new RegExp(`- Figure 1 — ${eFig.id}: twenty foreign records enumerated`),
    'the figure caption is combined into the PoC section (payload mode)');
  assert.match(sec('impact'), /Demonstrated impact \(proved during this assessment\):/);
  assert.match(sec('remediation'), /^1\. Enforce an object-ownership check/m);
  assert.match(sec('references'), /- CWE: CWE-639/);
  assert.match(sec('retest'), /^- Current status: Open \(register state: validated\)$/m);

  // the legacy per-finding prose keys are fed from the new fields — never '_pending_'
  assert.ok(f.summary.includes('object-level authorization control is missing'));
  assert.ok(f.impact.includes('Demonstrated impact'));
  assert.ok(f.remediation.includes('Enforce an object-ownership check'));
  assert.doesNotMatch(JSON.stringify(f), /_pending_/);
});

test('REP-05: the PDF payload includes the risk_accepted finding with its closure block', () => {
  const dir = tmpEngagement();
  const { rec } = addCompleteStandard(dir);
  findings.setStatus(dir, rec.id, 'risk_accepted', RISK);
  compileClient(dir);
  const p = pdf.assemblePayload(dir);
  assert.equal(p.findings.length, 1, 'the accepted finding is in the PDF findings set');
  const f = p.findings[0];
  assert.equal(f.status, 'risk_accepted');
  const retest = f.sections.find((s) => s.key === 'retest').text;
  assert.match(retest, /- Current status: Risk Accepted \(register state: risk_accepted\)/);
  assert.match(retest, /- Final status: Risk Accepted/);
  assert.match(retest, /- Risk accepted by: ciso@bank\.example on \d{4}-\d{2}-\d{2} — Compensating WAF rule/);
});
