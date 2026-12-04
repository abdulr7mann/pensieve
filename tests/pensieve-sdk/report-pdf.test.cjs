'use strict';
/**
 * report-pdf.test.cjs — report.pdf (v0.6 01-04, brief 1.11 / ADR-014 lane-B).
 *
 * report.pdf renders the APPROVED report to a formal (keystone-style) PDF via
 * a Python/ReportLab renderer that runs as a lane-B HOST tool. The sdk stays
 * zero-dependency: it gates, assembles the engagement payload, probes for
 * python3+reportlab, and returns exact setup instructions when the probe
 * fails — it never crashes and never auto-installs.
 *
 * Gates (both named on refusal):
 *   1. report.verify — verifyReport(dir) must pass (no placeholders, table
 *      in sync with the register).
 *   2. approval:report — approvals.isApproved(dir, 'report') must be true
 *      (report/REPORT.md carries the approved checkpoint frontmatter).
 *
 * Strict TDD: these tests were written RED before lib/pdf.cjs existed.
 * The python round-trip test skips gracefully when the host has no
 * python3+reportlab; run it for real with a venv that has reportlab
 * installed (see commit body / PLAN.md verification section).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// isolated PENSIEVE_HOME so state.register writes never touch the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-report-pdf-'));

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const report = require('../../src/pensieve-sdk/lib/report.cjs');
const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const pdf = require('../../src/pensieve-sdk/lib/pdf.cjs');

const HIGH = {
  title: 'SQL injection in login',
  cwe: 'CWE-89',
  cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
  assets: ['AST-001'],
  summary: 'UNION-based extraction.',
};
const LOW = {
  title: 'Verbose server banner',
  cwe: 'CWE-200',
  cvss_vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N',
  assets: ['AST-001'],
  summary: 'Server header leaks version.',
};

function tmpEngagement(confYaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-pdf-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'reporting' }, '\n# STATE\n'));
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n\n## Out of Scope\n\n- acme.com\n\n## Coverage notes\n\n- unauthenticated-only\n'
  );
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# X\n\n## Objectives\n\nAnswer the business question.\n');
  fs.writeFileSync(path.join(dir, 'ACCOUNTS.md'), '# Accounts\n\n- none (unauthenticated)\n');
  if (confYaml !== undefined) fs.writeFileSync(path.join(dir, 'config.yaml'), confYaml);
  return dir;
}

function storeEvidence(dir, name = 'replay.txt') {
  const src = path.join(dir, name);
  fs.writeFileSync(src, 'replay capture');
  return evidence.store(dir, src);
}

// Phase 21 (VAL-01): classed-CWE findings (TLS-floor 319/310/326/327,
// disclosure 200/209) need a gate-satisfying validation record before the
// draft->validated flip. Non-classed CWEs need nothing (unchanged path).
function writeValidationRecord(dir, id, cwe) {
  const m = /(\d+)$/.exec(String(cwe || '').trim());
  const n = m ? parseInt(m[1], 10) : null;
  if (![319, 310, 326, 327, 200, 209].includes(n)) return;
  const body = [319, 310, 326, 327].includes(n)
    ? 'forced-protocol: TLSv1.2 forced via openssl s_client -tls1_2 (no negotiation)\n'
      + 'control-cipher: ECDHE-RSA-AES128-SHA observed on the forced protocol\n'
    : '```body-quote\nServer: nginx/1.18.0 (Ubuntu) — version banner disclosed in the body\n```\n';
  fs.writeFileSync(path.join(dir, 'findings', `VALIDATION-${id}.md`),
    `---\nfinding: ${id}\nverdict: validated\n---\n# Validation — ${id}\n\n## Replay\n\n${body}`);
}

// REP-02 (34-01): the findings-standard gate — a draft->validated flip needs
// the five mandatory sections plus a PoC step citing ledger-verified evidence.
// Reuse caller-supplied evidence when present (the assemblePayload link test
// passes real ids); otherwise store a fresh replay (unique name so repeated
// adds in one scratch engagement never collide in the ledger).
function addValidated(dir, spec, evidenceIds = []) {
  const ids = evidenceIds.length ? evidenceIds : [storeEvidence(
    dir, 'replay-' + Math.random().toString(16).slice(2) + '.txt').id];
  const rec = findings.add(dir, {
    ...spec,
    evidence: ids,
    description: spec.summary + ' (independent replay confirmed the root cause.)',
    poc: ['replay confirmed the condition [' + ids[0] + ']'],
    impact: { demonstrated: [spec.summary] },
    remediation: ['Apply the control for ' + spec.title + '.'],
  });
  writeValidationRecord(dir, rec.id, spec.cwe);   // Phase 21 VAL-01: classed-CWE gate
  findings.setStatus(dir, rec.id, 'validated');
  return rec;
}

function stripReporterPlaceholders(file) {
  let t = fs.readFileSync(file, 'utf8');
  t = t.replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.');
  return t;
}

/** compiled + reporter-filled REPORT.md (verify gate passes) */
function compiledFilled(dir) {
  report.compile(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  fs.writeFileSync(file, stripReporterPlaceholders(file));
  return file;
}

/** full ready state: filled REPORT.md + recorded approval */
function readyEngagement() {
  const dir = tmpEngagement();
  const ev = storeEvidence(dir);
  addValidated(dir, LOW, [ev.id]);
  addValidated(dir, HIGH);
  compiledFilled(dir);
  // the deliverable the human approves: report/REPORT.md
  const a = approvals.approve(dir, { artifact: 'report', by: 'client-pm' });
  assert.ok(a.ok, 'fixture: report approval recorded');
  return dir;
}

// ---------- 1. gating (brief 1.11: verify pass + recorded human approval) ----------

test('report.pdf REFUSES when report/REPORT.md is not approved (gate approval:report named)', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledFilled(dir);   // verify would pass; approval missing
  const r = pdf.render(dir);
  assert.equal(r.ok, false, 'unapproved report must be refused');
  assert.equal(r.gate, 'approval:report', 'the refusal names the approval gate');
  assert.match(r.error, /approve --engagement .* --artifact report/, 'refusal names the checkpoint command');
});

test('report.pdf REFUSES when report.verify fails, even with an approved REPORT.md (gate report.verify named)', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  report.compile(dir);   // REPORT.md keeps its _TODO: reporter placeholders
  // approve the compiled report — approval alone must not open the gate
  // (report.verify still refuses the unfilled report).
  const a = approvals.approve(dir, { artifact: 'report', by: 'client-pm' });
  assert.ok(a.ok);
  const r = pdf.render(dir);
  assert.equal(r.ok, false, 'a report failing verify must be refused regardless of approval');
  assert.equal(r.gate, 'report.verify', 'the refusal names the verify gate');
  assert.match(r.error, /placeholder|TODO/i, 'verify refusal reason is carried');
});

test('report.pdf REFUSES when no compiled report exists at all (fail-closed, no crash)', () => {
  const dir = tmpEngagement();
  const r = pdf.render(dir);
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'report.verify', 'missing report is a verify-gate refusal');
});

test('report.pdf REFUSES on a non-engagement dir (engagement marker required)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-pdf-noteng-'));
  const r = pdf.render(dir);
  assert.equal(r.ok, false);
  assert.match(r.error, /engagement|STATE\.md/i);
});

// ---------- 2. lane-B probe (ADR-014): instructions, never a crash ----------

test('report.pdf probe-miss (python binary absent) returns exact setup instructions, ok:false', () => {
  const dir = readyEngagement();
  const r = pdf.render(dir, { python: 'pensieve-pdf-no-such-python3-xyz' });
  assert.equal(r.ok, false, 'missing python must refuse, not crash');
  assert.equal(r.gate, 'renderer-probe');
  assert.match(r.error, /reportlab/, 'names the missing dependency');
  assert.match(r.error, /python3 -m venv/, 'instructions include venv creation');
  assert.match(r.error, /pip install reportlab/, 'instructions include the pip install line');
  assert.match(r.error, /PENSIEVE_PDF_PYTHON/, 'instructions name the python override env var');
});

test('report.pdf probe-miss (python present, reportlab NOT importable) returns instructions, ok:false', () => {
  const dir = readyEngagement();
  // 'false' is a real executable that exits 1 for any args — stands in for a
  // python3 without reportlab importable.
  const r = pdf.render(dir, { python: 'false' });
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'renderer-probe');
  assert.match(r.error, /reportlab/);
  assert.match(r.error, /pip install reportlab/);
});

// ---------- 3. payload assembly from fixture registers ----------

test('assemblePayload carries findings (sorted worst-first, sdk severities), evidence ledger, and meta', () => {
  const dir = readyEngagement();
  const p = pdf.assemblePayload(dir);
  assert.equal(p.meta.engagement, path.basename(dir));
  assert.equal(p.meta.approved_by, 'client-pm', 'approval checkpoint feeds document control');
  assert.equal(p.findings.length, 2);
  assert.equal(p.findings[0].id, 'C-1', 'HIGH (9.8) sorts before LOW (3.1) — REP-01 letter ids');
  assert.equal(p.findings[0].severity, 'Critical', 'severity is the sdk-computed register value');
  assert.equal(p.findings[1].severity, 'Low');
  assert.equal(p.findings[0].cvss_vector, HIGH.cvss_vector);
  assert.ok(Array.isArray(p.evidence) && p.evidence.length === 1, 'evidence ledger is in the payload');
  assert.equal(p.evidence[0].finding_id, null);
  assert.match(p.evidence[0].sha256, /^[0-9a-f]{64}$/);
  assert.ok(p.scope.in_scope.includes('AST-001'), 'scope metadata is in the payload');
  assert.ok(p.branding.companyName, 'branding is resolved into the payload');
  assert.match(p.branding.accentColor, /^[0-9A-Fa-f]{6}$/, 'accent is normalized bare hex');
});

test('assemblePayload links finding-cited evidence ids into the finding entry', () => {
  const dir = readyEngagement();
  const p = pdf.assemblePayload(dir);
  const low = p.findings.find((f) => f.title === LOW.title);
  assert.equal(low.evidence.length, 1, 'the finding keeps its cited evidence id');
  assert.match(low.evidence[0], /^E-[0-9a-f]{8}$/);
});

test('assemblePayload honors per-engagement config.yaml branding/classification overrides', () => {
  const dir = tmpEngagement('pdf_brand_org: "Acme Security"\npdf_brand_accent: "#112233"\npdf_classification: "SECRET"\npdf_tlp: "RED"\n');
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledFilled(dir);
  approvals.approve(dir, { artifact: 'report', by: 'client-pm' });
  const p = pdf.assemblePayload(dir);
  assert.equal(p.branding.companyName, 'Acme Security');
  assert.equal(p.branding.accentColor, '112233', 'leading # is stripped');
  assert.equal(p.meta.classification, 'SECRET');
  assert.equal(p.meta.tlp, 'RED');
});

// ---------- 4. python round-trip (skip-gated: host may lack reportlab) ----------

const HAS_RENDERER = spawnSync('python3', ['-c', 'import reportlab'], { encoding: 'utf8' }).status === 0;

test('report.pdf end-to-end: produces a valid non-empty REPORT.pdf with matching sha256', {
  skip: HAS_RENDERER ? false : 'python3 with reportlab not available on this host (lane-B host tool — see commit body for how to run for real)',
}, () => {
  const dir = readyEngagement();
  const r = pdf.render(dir);
  assert.ok(r.ok, `render failed: ${r.error}`);
  const out = path.join(dir, 'report', 'REPORT.pdf');
  assert.equal(r.data.written, out);
  const buf = fs.readFileSync(out);
  assert.ok(buf.length > 1000, 'a formal multi-section PDF is non-trivial in size');
  assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-', 'output is a real PDF');
  const sha = require('node:crypto').createHash('sha256').update(buf).digest('hex');
  assert.equal(r.data.sha256, sha, 'returned sha256 matches the bytes on disk');
});
