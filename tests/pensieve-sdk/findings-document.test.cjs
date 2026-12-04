'use strict';
/**
 * findings-document.test.cjs — Phase 33 (REP-01, plan 33-02): the finding
 * DOCUMENT layer. The .md a client reads renders the 9 sections of
 * reference/vulnerability-finding-standard.md in the EXACT standard order,
 * with evidence COMBINED into the PoC (each step immediately followed by its
 * cited artifacts), Demonstrated-before-Potential impact separation, the
 * current machine status in the standard vocabulary, deterministic
 * byte-identical re-render, and explicit '_not recorded — legacy format_'
 * markers for records lacking the 33-01 structured fields (never fabricated).
 *
 * This file pins the DOCUMENT layer; the data layer is findings-standard.test.cjs.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// isolated PENSIEVE_HOME so state/registry touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-document-'));

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const sub = require('../../src/pensieve-sdk/lib/subagent.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const AGENTS = path.join(__dirname, '..', '..', 'agents');

const V = {
  crit: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',   // 9.8 Critical
  med:  'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',   // 6.5 Medium
};

const MARKER = '_not recorded — legacy format_';

// the standard's 9 sections, in the EXACT order of the binding contract
// (section 1 is the ID+Title document heading; 2–9 are the ## sections)
const SECTION_HEADERS = [
  '## Severity & Risk Rating',
  '## Affected Assets',
  '## Description',
  '## Technical Details / Proof of Concept',
  '## Impact',
  '## Remediation',
  '## References',
  '## Retest / Validation',
];

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-document-eng-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'testing' }, '\n# STATE\n'));
  return dir;
}

function storeEvidence(dir, name, text, opts = {}) {
  const src = path.join(dir, name);
  fs.writeFileSync(src, text || `capture ${name}`);
  return evidence.store(dir, src, opts);
}

/** minimal 1x1 PNG for figure-bearing evidence records */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
  + '0000000d4944415478da6360000002000155a2b6ee0000000049454e44ae426082', 'hex');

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

function addFullField(dir) {
  const e1 = storeEvidence(dir, 'login.txt', 'login replay capture', { note: 'login replay capture' });
  const e2 = storeEvidence(dir, 'bola.txt', 'foreign account record response', { note: 'foreign account record response' });
  const fig = path.join(dir, 'shot.png');
  fs.writeFileSync(fig, TINY_PNG);
  const eFig = storeEvidence(dir, 'enum.txt', 'id enumeration sweep', { screenshot: fig, caption: 'twenty foreign records enumerated' });
  return { rec: findings.add(dir, fullFieldSpec(e1, e2, eFig)), e1, e2, eFig };
}

/** the ## section headers of a finding document body, in order */
function headers(body) {
  return body.split('\n').filter((l) => /^## /.test(l));
}

function section(body, header) {
  const m = body.split('\n').findIndex((l) => l === header);
  assert.ok(m >= 0, `section present: ${header}`);
  const rest = body.split('\n').slice(m + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

/** hand-written LEGACY-format register file (as history on disk looks) */
function legacyFinding(dir, { id = 'F-001', title = 'SQL injection in login', vector = V.med } = {}) {
  const data = {
    id, title, cwe: 'CWE-89',
    cvss_vector: vector, cvss_score: 6.5, severity: 'Medium',
    status: 'validated', assets: [], evidence: [], created: '2026-01-01',
  };
  const rel = path.join('findings', `${id}-sql-injection-in-login.md`);
  fs.writeFileSync(path.join(dir, rel), fm.stringify(data,
    `\n## Summary\n\nlegacy one-liner (${id}).\n\n## Attack Narrative\n\n_pending_\n\n## Evidence\n\n_pending_\n\n## Remediation\n\n_pending_\n`));
  return rel;
}

// ---------------------------------------------------------------- the 9-section contract

test('a full-field finding renders ALL 9 standard sections in the exact order, evidence COMBINED into the PoC', () => {
  const dir = tmpEngagement();
  const { rec, e1, e2, eFig } = addFullField(dir);
  assert.equal(rec.id, 'C-1');

  const text = fs.readFileSync(path.join(dir, rec.path), 'utf8');
  const { data, body } = fm.parse(text);

  // section 1: ID + Title as the document heading
  assert.match(body, new RegExp(`^# C-1: ${rec.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  // the summary lead is preserved (italic line under the title)
  assert.match(body, /_Any authenticated user can read other users' accounts\._/);

  // sections 2-9 present, EXACT standard order, nothing extra
  assert.deepEqual(headers(body), SECTION_HEADERS, 'the 8 ## sections in the standard order (section 1 is the H1)');
  assert.doesNotMatch(body, /^## Evidence$/m, 'NO standalone evidence section — evidence is combined into the PoC');

  // section 2: band, SDK score, vector, business context
  const sev = section(body, '## Severity & Risk Rating');
  assert.match(sev, /- Severity band: Critical/);
  assert.match(sev, /- CVSS base score: 9\.8 \(SDK-computed\)/);
  assert.match(sev, /- CVSS vector: `CVSS:3\.1\/AV:N\/AC:L\/PR:N\/UI:N\/S:U\/C:H\/I:H\/A:H`/);
  assert.match(sev, /- Business context: Customer PII exposure with regulatory \(GDPR\) notification implications/);

  // section 3: the structured map as label/value rows (all 7 standard fields)
  const assets = section(body, '## Affected Assets');
  assert.match(assets, /- Application: Customer Portal/);
  assert.match(assets, /- Environment: staging/);
  assert.match(assets, /- Host: api\.acme\.com/);
  assert.match(assets, /- Endpoint: \/api\/v1\/accounts\/\{id\}/);
  assert.match(assets, /- HTTP Method: GET/);
  assert.match(assets, /- Parameter: id/);
  assert.match(assets, /- IP: 10\.0\.0\.5/);

  // section 4: the root-cause description, verbatim
  assert.ok(section(body, '## Description').includes('object-level authorization control is missing'));

  // section 5: ordered steps, each IMMEDIATELY followed by its cited evidence
  const poc = section(body, '## Technical Details / Proof of Concept');
  const lines = poc.split('\n');
  const step1 = lines.findIndex((l) => /^1\. Login as the low-privilege test account/.test(l));
  const step2 = lines.findIndex((l) => /^2\. GET \/api\/v1\/accounts\/104/.test(l));
  const step3 = lines.findIndex((l) => /^3\. Incrementing the id/.test(l));
  assert.ok(step1 >= 0 && step2 >= 0 && step3 >= 0, 'ordered steps 1..3');
  assert.ok(step1 < step2 && step2 < step3, 'step order preserved');
  // step 1 keeps its inline [E-id] citation AND the numbered Evidence entry directly beneath
  assert.match(lines[step1], new RegExp(`\\[${e1.id}\\]`));
  assert.equal(lines[step1 + 2], `   - Evidence 1 — ${e1.id}: login replay capture`);
  // step 2's evidence is numbered 2, immediately beneath the step
  assert.equal(lines[step2 + 2], `   - Evidence 2 — ${e2.id}: foreign account record response`);
  // step 3 cites via poc_evidence — the figure-bearing artifact renders id + caption + linked figure
  assert.equal(lines[step3 + 2], `   - Evidence 3 — ${eFig.id}: twenty foreign records enumerated`);
  assert.match(lines[step3 + 3], new RegExp(`^   - Figure — Evidence 3: !\\[${eFig.id}\\]\\(\\.\\./evidence/figures/[^)]+\\)$`));
  // no Evidence entry drifts away from its step (each step's evidence block is <=3 lines below it)
  assert.ok(!lines.slice(step1 + 4, step2).some((l) => /^ {3}- Evidence/.test(l)), 'no orphan evidence between steps 1 and 2');

  // section 6: Demonstrated FIRST, then Potential — clearly separated; technical + business lists
  const impact = section(body, '## Impact');
  assert.ok(impact.indexOf('Demonstrated impact') < impact.indexOf('Potential impact'),
    'Demonstrated renders before Potential');
  assert.match(impact, /Demonstrated impact \(proved during this assessment\):/);
  assert.match(impact, /Potential impact \(substantiated, not demonstrated\):/);
  assert.match(impact, /^- Read access to 20 foreign account records \(names, emails, plan tier\)$/m);
  assert.match(impact, /^- Full tenant-wide PII disclosure if scripted across the id space$/m);
  assert.match(impact, /Technical impact:/);
  assert.match(impact, /^- Confidentiality breach of the account object store$/m);
  assert.match(impact, /Business impact:/);
  assert.match(impact, /^- Customer PII exposure with regulatory \(GDPR\) notification implications$/m);

  // section 7: ordered, actionable remediation
  const rem = section(body, '## Remediation');
  assert.match(rem, /^1\. Enforce an object-ownership check in the accounts resolver/m);
  assert.match(rem, /^2\. Return 404 \(not 403\) on mismatch/m);

  // section 8: CWE + the overridden OWASP mapping
  const refs = section(body, '## References');
  assert.match(refs, /- CWE: CWE-639/);
  assert.match(refs, /- OWASP: OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization/);

  // section 9: the current machine status in the standard vocabulary
  const re = section(body, '## Retest / Validation');
  assert.match(re, /- Current status: Open \(register state: draft\)/);

  // the record still round-trips (frontmatter untouched by rendering)
  assert.equal(data.id, 'C-1');
  assert.equal(data.status, 'draft');
});

test('register evidence not cited by any PoC step still renders inside the PoC section (no standalone section)', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt', 'capture a', { note: 'cited artifact' });
  const e2 = storeEvidence(dir, 'b.txt', 'capture b', { note: 'register-level artifact' });
  const rec = findings.add(dir, {
    title: 'XSS in search', cwe: 'CWE-79', cvss_vector: V.med,
    description: 'reflected input reaches the DOM unescaped', evidence: [e1.id, e2.id],
    poc: [`search reflects the payload unescaped [${e1.id}]`],
  });
  const { body } = fm.parse(fs.readFileSync(path.join(dir, rec.path), 'utf8'));
  const poc = section(body, '## Technical Details / Proof of Concept');
  assert.match(poc, new RegExp(`^ {3}- Evidence 1 — ${e1.id}: cited artifact$`, 'm'));
  assert.match(poc, new RegExp(`^- Evidence 2 — ${e2.id}: register-level artifact$`, 'm'));
  assert.match(poc, /Additional register evidence \(not cited by a PoC step\):/);
  assert.doesNotMatch(body, /^## Evidence$/m);
});

// ---------------------------------------------------------------- determinism

test('rendering is deterministic: idempotent re-render is byte-identical (no timestamps in section bodies)', () => {
  const dir = tmpEngagement();
  const { rec } = addFullField(dir);

  const before = fs.readFileSync(path.join(dir, rec.path), 'utf8');
  // an explicit re-render of the SAME record must not change one byte
  findings.renderDocument(dir, 'C-1');
  const after = fs.readFileSync(path.join(dir, rec.path), 'utf8');
  assert.equal(after, before, 're-render is byte-identical');

  // and a second explicit re-render is stable too
  findings.renderDocument(dir, 'c-1');   // dual-format resolve
  assert.equal(fs.readFileSync(path.join(dir, rec.path), 'utf8'), after);

  // no ISO timestamps leak into the section bodies
  const { body } = fm.parse(after);
  assert.doesNotMatch(body, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
});

test('status changes keep section 9 current (the machine status re-renders, still deterministic)', () => {
  const dir = tmpEngagement();
  const { rec, e1 } = addFullField(dir);
  findings.setStatus(dir, 'C-1', 'validated');
  let body = fm.parse(fs.readFileSync(path.join(dir, rec.path), 'utf8')).body;
  assert.match(section(body, '## Retest / Validation'), /- Current status: Open \(register state: validated\)/);
  // determinism across the status flip: re-render of the same state is byte-stable
  findings.renderDocument(dir, 'C-1');
  assert.equal(fm.parse(fs.readFileSync(path.join(dir, rec.path), 'utf8')).body, body);

  // the retest lane renders the closure fields from the recorded verdict
  findings.retestRequest(dir, 'C-1');
  findings.retestRecord(dir, 'C-1', { verdict: 'pass', evidence: [e1.id], note: 'patched in release 42' });
  body = fm.parse(fs.readFileSync(path.join(dir, rec.path), 'utf8')).body;
  const re = section(body, '## Retest / Validation');
  assert.match(re, /- Current status: Fixed \(register state: retested_pass\)/);
  assert.match(re, /^- Retest date: \d{4}-\d{2}-\d{2}$/m);
  assert.match(re, /- Observed result: FIX VERIFIED — the reproduction no longer succeeds/);
  assert.match(re, new RegExp(`- Supporting evidence: ${e1.id}`));
  assert.match(re, /- Final status: Fixed/);
  assert.match(re, /- Note: patched in release 42/);
  // the historical retest log section is preserved on re-render — byte-identically
  assert.match(body, /^## Retest — /m);
  const before = fs.readFileSync(path.join(dir, rec.path), 'utf8');
  findings.renderDocument(dir, 'C-1');
  assert.equal(fs.readFileSync(path.join(dir, rec.path), 'utf8'), before,
    're-render after a retest append is byte-identical (trailing-newline stability)');
  assert.match(fm.parse(fs.readFileSync(path.join(dir, rec.path), 'utf8')).body, /^## Retest — /m,
    're-render preserves the appended retest log');
});

// ---------------------------------------------------------------- legacy compath

test('legacy records render EXPLICIT markers — never fabricated content', () => {
  const dir = tmpEngagement();
  legacyFinding(dir);   // F-001, no structured fields, legacy body

  const r = findings.renderDocument(dir, 'F-001');
  const text = fs.readFileSync(path.join(dir, r.path), 'utf8');
  const { body } = fm.parse(text);

  // the 9 sections in the standard order, headed by the legacy id + title
  assert.match(body, /^# F-001: SQL injection in login$/m);
  assert.deepEqual(headers(body), SECTION_HEADERS);

  // the legacy Summary prose is preserved as the lead line (harvested, not fabricated)
  assert.match(body, /_legacy one-liner \(F-001\)\._/);

  // every section the record cannot fill carries the explicit marker
  assert.ok(section(body, '## Description').split('\n').includes(MARKER));
  assert.ok(section(body, '## Technical Details / Proof of Concept').split('\n').includes(MARKER));
  const impact = section(body, '## Impact');
  assert.match(impact, /Demonstrated impact \(proved during this assessment\):\n\n- _not recorded — legacy format_/);
  assert.match(impact, /Potential impact \(substantiated, not demonstrated\):\n\n- _not recorded — legacy format_/);
  assert.match(impact, /Technical impact:\n\n- _not recorded — legacy format_/);
  assert.match(impact, /Business impact:\n\n- _not recorded — legacy format_/);
  assert.ok(section(body, '## Remediation').split('\n').includes(MARKER));
  assert.ok(section(body, '## References').includes(`- CWE: CWE-89`), 'fields the record HAS render for real');
  assert.match(section(body, '## References'), new RegExp(`- OWASP: ${MARKER.replace(/[—]/g, '—')}`));
  assert.match(section(body, '## Severity & Risk Rating'), new RegExp(`- Business context: ${MARKER}`));
  assert.ok(section(body, '## Affected Assets').split('\n').includes(MARKER), 'no structured map, no asset tags');

  // the machine status renders in the standard vocabulary for the legacy state too
  assert.match(section(body, '## Retest / Validation'), /- Current status: Open \(register state: validated\)/);

  // idempotent: a second render is byte-identical
  findings.renderDocument(dir, 'F-1');   // unpadded legacy form resolves
  assert.equal(fs.readFileSync(path.join(dir, r.path), 'utf8'), text);
});

test('a legacy-format ADD (no structured fields) keeps the legacy template — the report byte-pin contract', () => {
  const dir = tmpEngagement();
  const rec = findings.add(dir, {
    title: 'Verbose server banner', cwe: 'CWE-200', cvss_vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N',
    summary: 'Server header leaks version.', assets: ['AST-001'],
  });
  const { body } = fm.parse(fs.readFileSync(path.join(dir, rec.path), 'utf8'));
  assert.match(body, /^## Summary$/m);
  assert.match(body, /Server header leaks version\./);
  assert.match(body, /^## Attack Narrative$/m);
  assert.match(body, /^## Evidence$/m);
  assert.match(body, /^## Remediation$/m);
});

// ---------------------------------------------------------------- agent-contract follow-ups (33-01)

test('subagent artifact globs accept BOTH id formats: a worker receipt per format verifies', () => {
  // the declared tester glob is format-neutral
  const tester = sub.list({ agentsDir: AGENTS }).find((a) => a.name === 'tester');
  assert.ok(tester.files.includes('findings/<id>-*.md'),
    `tester declares the dual-format findings glob: ${JSON.stringify(tester.files)}`);
  const auditor = sub.list({ agentsDir: AGENTS }).find((a) => a.name === 'code-auditor');
  assert.ok(auditor.files.includes('findings/<id>-*.md'),
    `code-auditor declares the dual-format findings glob: ${JSON.stringify(auditor.files)}`);

  // legacy-format receipt: findings/F-###-*.md on disk satisfies the glob
  const engLegacy = tmpEngagement();
  fs.mkdirSync(path.join(engLegacy, 'runs'));
  fs.writeFileSync(path.join(engLegacy, 'runs', 'RUN-abc123.md'), 'run log');
  fs.writeFileSync(path.join(engLegacy, 'findings', 'F-001-sql-injection.md'), 'finding');
  sub.record({ engagementDir: engLegacy, agent: 'tester', unit: 'PLAN-001',
    marker: '## TEST RUN COMPLETE plan=PLAN-001 findings=1 tripwires=0' });
  let v = sub.verify({ engagementDir: engLegacy, agent: 'tester', agentsDir: AGENTS });
  assert.equal(v.verdict, 'pass', `legacy-format artifacts verify: ${JSON.stringify(v.missing)}`);

  // letter-format receipt: findings/C-1-*.md on disk satisfies the SAME glob
  const engLetter = tmpEngagement();
  fs.mkdirSync(path.join(engLetter, 'runs'));
  fs.writeFileSync(path.join(engLetter, 'runs', 'RUN-def456.md'), 'run log');
  fs.writeFileSync(path.join(engLetter, 'findings', 'C-1-bola-on-accounts.md'), 'finding');
  sub.record({ engagementDir: engLetter, agent: 'tester', unit: 'PLAN-002',
    marker: '## TEST RUN COMPLETE plan=PLAN-002 findings=1 tripwires=0' });
  v = sub.verify({ engagementDir: engLetter, agent: 'tester', agentsDir: AGENTS });
  assert.equal(v.verdict, 'pass', `letter-format artifacts verify: ${JSON.stringify(v.missing)}`);

  // and the auditor contract accepts the letter format too
  fs.writeFileSync(path.join(engLetter, 'findings', 'H-2-audit-draft.md'), 'finding');
  v = sub.verify({ engagementDir: engLetter, agent: 'code-auditor', agentsDir: AGENTS });
  assert.equal(v.verdict, 'pass', `code-auditor letter-format artifacts verify: ${JSON.stringify(v.missing)}`);
});

// ---------------------------------------------------------------- formal_report.py prose (33-01 follow-up)

test('formal_report.py no longer claims finding ids are "(F-nnn)"', () => {
  const py = fs.readFileSync(
    path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'lib', 'renderers', 'formal_report.py'), 'utf8');
  assert.doesNotMatch(py, /\(F-nnn\)/, 'the format-specific prose is gone');
  assert.match(py, /register id/, 'prose stays id-format neutral');
});
