'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-m3-home-'));

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const report = require('../../src/pensieve-sdk/lib/report.cjs');
const closeLib = require('../../src/pensieve-sdk/lib/close.cjs');
const state = require('../../src/pensieve-sdk/lib/state.cjs');

function tmpEngagement(status = 'delivered') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-m3-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status }, '\n# STATE\n'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'), '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n\n## Out of Scope\n\n- acme.com\n\n## Coverage notes\n\n- unauthenticated-only\n');
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# X\n\n## Objectives\n\nAnswer the business question.\n');
  fs.writeFileSync(path.join(dir, 'ACCOUNTS.md'), '# Accounts\n\n- none (unauthenticated)\n');
  return dir;
}

const HIGH = { title: 'SQL injection in login', cwe: 'CWE-89', cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', assets: ['AST-001'], summary: 'UNION-based extraction.' };
const LOW = { title: 'Verbose server banner', cwe: 'CWE-200', cvss_vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N', assets: ['AST-001'], summary: 'Server header leaks version.' };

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

// REP-02 (plan 34-01): the stored record must carry the mandatory standard
// sections (assets / description / poc-with-inline-evidence / impact /
// remediation) and a PoC step citing a ledger entry, or the draft ->
// validated flip is refused. Store a fresh independent replay (unique name so
// repeated adds in one scratch engagement do not collide in the ledger) and
// layer the mandatory sections on top.
function addValidated(dir, spec) {
  const title = spec.title;
  const evSrc = path.join(dir, 'replay-complete-' + Math.random().toString(16).slice(2) + '.txt');
  fs.writeFileSync(evSrc, 'independent replay: ' + title + '\n');
  const ev = evidence.store(dir, evSrc);
  const rec = findings.add(dir, {
    ...spec,
    evidence: [ev.id],
    description:
      'Independent replay of ' + title + ' confirmed the root cause.',
    poc: ['replay confirmed the condition [' + ev.id + ']'],
    impact: { demonstrated: ['Independent replay reproduced the condition.'] },
    remediation: ['Apply the control named in the finding title.'],
  });
  writeValidationRecord(dir, rec.id, spec.cwe);   // Phase 21 VAL-01: classed-CWE gate
  findings.setStatus(dir, rec.id, 'validated');
  return rec;
}

function storeEvidence(dir, name = 'replay.txt') {
  const src = path.join(dir, name);
  fs.writeFileSync(src, 'replay capture');
  return evidence.store(dir, src);
}

// ---------- report.compile ----------

test('report.compile refuses while drafts exist (gate is code)', () => {
  const dir = tmpEngagement('reporting');
  findings.add(dir, HIGH);   // stays draft
  assert.throws(() => report.compile(dir), /unresolved drafts: C-1/);   // REP-01: 9.8 Critical -> C-1
});

test('report.compile client: severity-sorted, sections inlined, manifests + placeholders', () => {
  const dir = tmpEngagement('reporting');
  addValidated(dir, LOW);
  addValidated(dir, HIGH);
  const rej = findings.add(dir, { ...LOW, title: 'Imaginary CSRF' });
  findings.setStatus(dir, rej.id, 'rejected');
  addValidated(dir, { ...LOW, title: 'Token disclosure', cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N' }); // 0.0 → Informational band
  const ev = storeEvidence(dir);
  const r = report.compile(dir);
  const text = fs.readFileSync(r.written, 'utf8');
  assert.ok(r.written.endsWith('REPORT.md'));
  assert.ok(text.indexOf('SQL injection in login') < text.indexOf('Verbose server banner'),
    'higher CVSS sorts first');
  // REP-02: standard (9-section) body — the report inlines the finding's
  // rendered sections; for a standard-shape record that is the Remediation
  // block (the legacy `## Summary` heading is not part of the 9-section form).
  assert.match(text, /Apply the control named in the finding title\./,
    'finding Remediation section inlined');
  assert.match(text, /_TODO: reporter writes this/, 'exec summary placeholder');
  assert.match(text, /unauthenticated-only/, 'coverage limitations verbatim');
  assert.match(text, /Imaginary CSRF — rejected at independent replay/, 'rejected one-liner');
  assert.match(text, new RegExp(ev.id), 'evidence manifest cites the E-id');
  assert.match(text, /\| Critical \| 1 \|/, 'severity count table');
  assert.match(text, /\| Informational \| 1 \|/, 'CVSS 0.0 lands in the Informational band, not dropped');
});

test('report.compile exec variant: counts + register only', () => {
  const dir = tmpEngagement('reporting');
  addValidated(dir, HIGH);
  const r = report.compile(dir, { variant: 'exec' });
  const text = fs.readFileSync(r.written, 'utf8');
  assert.ok(r.written.endsWith('EXEC.md'));
  assert.match(text, /\| Critical \| 1 \|/);
  assert.doesNotMatch(text, /Coverage limitations/, 'exec stays one page');
});

test('report.compile refuses on a broken evidence chain (ADR-016 gate)', () => {
  const dir = tmpEngagement('reporting');
  addValidated(dir, HIGH);
  storeEvidence(dir);
  const idx = path.join(dir, 'evidence', 'INDEX.md');
  const lines = fs.readFileSync(idx, 'utf8').split('\n');
  const rec = JSON.parse(lines.find((l) => l.startsWith('{')));
  rec.entry_hash = '0'.repeat(64);   // tamper
  fs.writeFileSync(idx, lines.map((l) => (l.startsWith('{') ? JSON.stringify(rec) : l)).join('\n'));
  assert.throws(() => report.compile(dir), /evidence chain broken/);
});

test('REGRESSION (fm round-trip): an empty assets array parses back as [] (not a "[]" string)', () => {
  const dir = tmpEngagement('reporting');
  // REP-02: affected-assets is MANDATORY, so a zero-asset finding is refused
  // at draft -> validated (the report's `Affected assets: n/a` branch is no
  // longer reachable through a validated finding). This regression pins the
  // fm-only round-trip, which the gate does not touch: an `assets: []`
  // must stringify and parse back as a real empty array, not the string "[]".
  const rec = findings.add(dir, {
    title: 'Header missing', cwe: 'CWE-693',
    cvss_vector: LOW.cvss_vector, summary: 'x-frame-options absent.',
    assets: [],   // intentionally empty
  });
  const again = findings.list(dir)[0];
  assert.ok(Array.isArray(again.assets), 'empty array parses back as array, not "[]" string');
  assert.equal(again.assets.length, 0, 'empty assets remain empty through the fm round-trip');
});

// ---------- retest lane ----------

test('retestRequest moves all validated; refuses when none qualify', () => {
  const dir = tmpEngagement('delivered');
  addValidated(dir, HIGH);
  addValidated(dir, LOW);
  const moved = findings.retestRequest(dir);
  assert.deepEqual(moved.map((m) => m.id), ['C-1', 'L-1']);   // REP-01 letter ids, severity-desc order
  assert.equal(findings.list(dir, { status: 'retest_pending' }).length, 2);
  const empty = tmpEngagement('delivered');
  assert.throws(() => findings.retestRequest(empty), /no validated findings/);
});

test('retestRecord: evidence bar enforced, verdict recorded, section appended', () => {
  const dir = tmpEngagement('delivered');
  const rec = addValidated(dir, HIGH);
  findings.retestRequest(dir);
  assert.throws(() => findings.retestRecord(dir, rec.id, { verdict: 'pass' }), /requires replay evidence/);
  assert.throws(() => findings.retestRecord(dir, rec.id, { verdict: 'pass', evidence: ['E-deadbeef'] }), /retest evidence invalid/);
  const ev = storeEvidence(dir);
  const r = findings.retestRecord(dir, rec.id, { verdict: 'pass', evidence: [ev.id], note: 'patched in release 42' });
  assert.equal(r.status, 'retested_pass');
  const text = fs.readFileSync(path.join(dir, rec.path), 'utf8');
  assert.match(text, /## Retest — /);
  assert.match(text, /FIX VERIFIED/);
  assert.match(text, new RegExp(ev.id));
  assert.match(text, /patched in release 42/);
  assert.equal(findings.list(dir, { status: 'retested_pass' })[0].id, rec.id);
});

test('retest fail → re-request → pass; retest variant emits verdict table', () => {
  const dir = tmpEngagement('delivered');
  const rec = addValidated(dir, HIGH);
  findings.retestRequest(dir);
  const ev1 = storeEvidence(dir, 'still-vuln.txt');
  findings.retestRecord(dir, rec.id, { verdict: 'fail', evidence: [ev1.id] });
  assert.equal(findings.list(dir, { status: 'retested_fail' }).length, 1);
  findings.retestRequest(dir, rec.id);
  const ev2 = storeEvidence(dir, 'fixed.txt');
  findings.retestRecord(dir, rec.id, { verdict: 'pass', evidence: [ev2.id] });
  const r = report.compile(dir, { variant: 'retest' });
  const text = fs.readFileSync(r.written, 'utf8');
  assert.match(text, /\| C-1 \| SQL injection in login \| Critical \| PASS \|/);
  assert.match(text, /STILL REPRODUCIBLE/, 'earlier failed retest section kept');
});

// ---------- close-out ----------

test('close refuses before delivered; delivered→closed stamps registry + RETROSPECTIVE', () => {
  const early = tmpEngagement('initialized');
  assert.throws(() => closeLib.close(early), /requires status delivered\|retesting/);

  const dir = tmpEngagement('delivered');
  addValidated(dir, HIGH);
  storeEvidence(dir);
  const r = closeLib.close(dir, { note: 'M3 test close' });
  assert.equal(r.closed, path.basename(dir));
  assert.ok(fs.existsSync(r.retrospective));
  const retro = fs.readFileSync(r.retrospective, 'utf8');
  assert.match(retro, /1 validated, 0 rejected, 0 retested/);
  assert.match(retro, /Learnings → pack candidates/);
  const reg = JSON.parse(fs.readFileSync(path.join(process.env.PENSIEVE_HOME, 'engagements.json'), 'utf8'));
  assert.ok(reg[path.basename(dir)].closed_at, 'registry stamped');
  assert.equal(state.readStatus(dir), 'closed');
});

test('state: close edge only from delivered|retesting', () => {
  const dir = tmpEngagement('reporting');
  assert.throws(() => state.setStatus(dir, 'closed'), /invalid transition/);
  const dir2 = tmpEngagement('retesting');
  assert.equal(state.setStatus(dir2, 'closed'), 'closed');
});
