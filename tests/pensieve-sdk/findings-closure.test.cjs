'use strict';
/**
 * findings-closure.test.cjs — Phase 34 (REP-04, plan 34-02): Risk Accepted as
 * a REAL terminal status + the standard's closure vocabulary.
 *
 * reference/vulnerability-finding-standard.md section 9 lists the closure
 * statuses: Open, Fixed, Partially Fixed, Not Fixed, Risk Accepted, Not
 * Applicable. This plan gives Risk Accepted a REAL, owner-gated machine
 * state and renders every machine status in that vocabulary — WITHOUT
 * inventing machine states the engine does not have (Partially Fixed /
 * Not Applicable stay documentation-only, entered via the retest note).
 *
 * Contract (34-02-PLAN must_haves):
 *   - risk_accepted: reachable ONLY from validated (draft / rejected /
 *     retest_pending / retested_fail / validated-static cannot reach it);
 *     findings.status <id> risk_accepted --by <owner> --note '<justification>'
 *     BOTH REQUIRED — a missing one refuses fail-closed naming what is
 *     missing; the record stores who/when/why; TERMINAL like retested_pass
 *     (no outbound transitions).
 *   - Closure vocabulary rendered everywhere a status shows: validated →
 *     'Open'; retest_pending → 'Open (retest requested)'; retested_pass →
 *     'Fixed'; retested_fail → 'Not Fixed'; risk_accepted → 'Risk Accepted';
 *     rejected → 'Not Fixed (rejected at validation)'.
 *   - PASSING_STATUSES membership UNCHANGED: risk_accepted is a terminal
 *     CLOSURE state, not validation coverage — goal.verify must still GAP a
 *     path whose only finding is risk_accepted.
 *   - RETEST.md closure entries render per the standard (retest date, tested
 *     endpoint, validation steps, observed result, final status, supporting
 *     evidence) from the existing retest-record data + the risk record.
 *
 * RED today: findings.cjs has no risk_accepted transition, no closure
 * vocabulary export, and report.cjs renders no closure entries.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// isolated PENSIEVE_HOME so registry touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-closure-'));

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const report = require('../../src/pensieve-sdk/lib/report.cjs');
const loop = require('../../src/pensieve-sdk/lib/loop.cjs');
const graph = require('../../src/pensieve-sdk/lib/graph.cjs');
const init = require('../../src/pensieve-sdk/lib/init.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

const V = {
  crit: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',   // 9.8 Critical
  med:  'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',   // 6.5 Medium
};

/* ---------------------------------------------------------------------------
 * Fixtures (m3.test.cjs / findings-gate-standard.test.cjs patterns).
 * ------------------------------------------------------------------------- */

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-closure-eng-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'delivered' }, '\n# STATE\n'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n\n## Out of Scope\n\n- acme.com\n\n## Coverage notes\n\n- unauthenticated-only\n');
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# X\n\n## Objectives\n\nAnswer the business question.\n');
  fs.writeFileSync(path.join(dir, 'ACCOUNTS.md'), '# Accounts\n\n- none (unauthenticated)\n');
  return dir;
}

/** a COMPLETE standard finding (REP-02 gate satisfied) + independent evidence */
function addComplete(dir, spec = {}) {
  const src = path.join(dir, 'replay-' + Math.random().toString(16).slice(2) + '.txt');
  fs.writeFileSync(src, 'independent replay capture\n');
  const ev = evidence.store(dir, src);
  return findings.add(dir, {
    title: 'SQL injection in login',
    cwe: 'CWE-89',
    cvss_vector: V.crit,
    assets: ['AST-001'],
    summary: 'UNION-based extraction.',
    evidence: [ev.id],
    description: 'The login resolver concatenates user input into the query.',
    poc: ['replay confirmed the condition [' + ev.id + ']'],
    impact: { demonstrated: ['Independent replay extracted a foreign record.'] },
    remediation: ['Parameterize the login query.'],
    ...spec,
  });
}

/** section text of a rendered document body (findings-document.test.cjs pattern) */
function section(body, header) {
  const m = body.split('\n').findIndex((l) => l === header);
  assert.ok(m >= 0, `section present: ${header}`);
  const rest = body.split('\n').slice(m + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

const RISK = { by: 'ciso@bank.example', note: 'Compensating WAF rule blocks the exploit path until the Q3 patch.' };

/* ---------------------------------------------------------------------------
 * The risk_accepted status machine.
 * ------------------------------------------------------------------------- */

test('risk_accepted is TERMINAL and reachable ONLY from validated (TRANSITIONS pins)', () => {
  assert.deepEqual(
    [...findings.TRANSITIONS.validated].sort(),
    ['retest_pending', 'risk_accepted'].sort(),
    'validated may move to retest_pending or risk_accepted — nothing else'
  );
  assert.deepEqual(findings.TRANSITIONS.risk_accepted, [],
    'risk_accepted is terminal: no outbound transitions, like retested_pass');
  // no other state can reach it: the producer (draft), the refused (rejected),
  // the white-box lane (validated-static), and the retest lane states
  // (retest_pending / retested_pass / retested_fail) all lack the edge.
  for (const from of ['draft', 'rejected', 'validated-static', 'retest_pending', 'retested_pass', 'retested_fail']) {
    assert.ok(!findings.TRANSITIONS[from].includes('risk_accepted'),
      `${from} -> risk_accepted must not exist`);
  }
  // and the draft producer set itself is unchanged (the swarm pin)
  assert.deepEqual(
    [...findings.TRANSITIONS.draft].sort(),
    ['rejected', 'validated', 'validated-static'].sort()
  );
});

test('validated -> risk_accepted records who/when/why and closes the finding', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  findings.setStatus(dir, rec.id, 'validated');

  const r = findings.setStatus(dir, rec.id, 'risk_accepted', RISK);
  assert.deepEqual(r, { id: rec.id, status: 'risk_accepted' });

  const row = findings.list(dir, { id: rec.id })[0];
  assert.equal(row.status, 'risk_accepted');
  assert.equal(row.risk_acceptance.by, 'ciso@bank.example', 'WHO accepted');
  assert.match(String(row.risk_acceptance.date), /^\d{4}-\d{2}-\d{2}$/, 'WHEN (recorded once, like retest.date)');
  assert.equal(row.risk_acceptance.note, RISK.note, 'WHY — the justification');

  // the standard-shape document re-renders section 9 in the closure vocabulary
  const { body } = fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8'));
  const sec = section(body, '## Retest / Validation');
  assert.match(sec, /- Current status: Risk Accepted \(register state: risk_accepted\)/);
  assert.match(sec, /- Final status: Risk Accepted$/m, 'terminal closure: the final status IS the vocabulary word');
  assert.match(sec,
    /- Risk accepted by: ciso@bank\.example on \d{4}-\d{2}-\d{2} — Compensating WAF rule blocks the exploit path/);

  // deterministic: the record (not a live clock) is the render input
  const before = fs.readFileSync(path.join(dir, row.path), 'utf8');
  findings.renderDocument(dir, rec.id);
  assert.equal(fs.readFileSync(path.join(dir, row.path), 'utf8'), before);
});

test('risk_accepted without --by and/or --note refuses fail-closed, naming what is missing', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  findings.setStatus(dir, rec.id, 'validated');

  // BOTH missing — one refusal names both
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'risk_accepted', {}),
    (e) => e.message.includes(rec.id)
      && /--by/.test(e.message) && /--note/.test(e.message)
      && /Nothing was changed/i.test(e.message)
  );
  // only --by supplied — names the missing --note
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'risk_accepted', { by: RISK.by }),
    (e) => /--note/.test(e.message) && e.message.includes(rec.id)
  );
  // only --note supplied — names the missing --by
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'risk_accepted', { note: RISK.note }),
    (e) => /--by/.test(e.message) && e.message.includes(rec.id)
  );

  // fail-closed: state untouched, no risk record written
  const row = findings.list(dir, { id: rec.id })[0];
  assert.equal(row.status, 'validated', 'still validated — nothing was changed');
  assert.equal(row.risk_acceptance, undefined, 'no acceptance record was written');
});

test('risk_accepted is unreachable from draft / retest_pending / retested_fail / rejected / validated-static', () => {
  const dir = tmpEngagement();

  // the producer (draft) cannot self-accept: the ONLY exits from draft are the
  // independent-validate verdicts
  const d = addComplete(dir, { title: 'Draft finding' });
  assert.throws(() => findings.setStatus(dir, d.id, 'risk_accepted'), /invalid transition: draft -> risk_accepted/);
  assert.equal(findings.list(dir, { id: d.id })[0].status, 'draft', 'state untouched');

  // the retest lane: a suspended finding (retest_pending) must go through the
  // retest verdict — risk acceptance happens on the validated open finding
  const p = addComplete(dir, { title: 'Suspended finding' });
  findings.setStatus(dir, p.id, 'validated');
  findings.retestRequest(dir, p.id);
  assert.throws(() => findings.setStatus(dir, p.id, 'risk_accepted'), /invalid transition: retest_pending -> risk_accepted/);
  assert.equal(findings.list(dir, { id: p.id })[0].status, 'retest_pending');

  // a refuted fix (retested_fail) re-enters the retest lane; it is past the
  // risk-acceptance point
  const f = addComplete(dir, { title: 'Refuted finding' });
  findings.setStatus(dir, f.id, 'validated');
  findings.retestRequest(dir, f.id);
  const src = path.join(dir, 'still-vuln.txt');
  fs.writeFileSync(src, 'still reproducible\n');
  const ev = evidence.store(dir, src);
  findings.retestRecord(dir, f.id, { verdict: 'fail', evidence: [ev.id] });
  assert.throws(() => findings.setStatus(dir, f.id, 'risk_accepted'), /invalid transition: retested_fail -> risk_accepted/);

  // rejected at validation and the white-box lane both refuse too
  const rej = addComplete(dir, { title: 'Rejected finding' });
  findings.setStatus(dir, rej.id, 'rejected');
  assert.throws(() => findings.setStatus(dir, rej.id, 'risk_accepted'), /invalid transition: rejected -> risk_accepted/);
  const st = addComplete(dir, { title: 'Static finding' });
  findings.setStatus(dir, st.id, 'validated-static');
  assert.throws(() => findings.setStatus(dir, st.id, 'risk_accepted'), /invalid transition: validated-static -> risk_accepted/);
});

test('risk_accepted is terminal: every outbound move is refused (allowed: none)', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  findings.setStatus(dir, rec.id, 'validated');
  findings.setStatus(dir, rec.id, 'risk_accepted', RISK);

  for (const next of ['retest_pending', 'retested_pass', 'retested_fail', 'validated', 'rejected']) {
    assert.throws(
      () => findings.setStatus(dir, rec.id, next),
      /invalid transition: risk_accepted -> |allowed: none/,
      `risk_accepted -> ${next} refused`
    );
  }
  assert.equal(findings.list(dir, { id: rec.id })[0].status, 'risk_accepted', 'still accepted');
  assert.ok(findings.list(dir, { id: rec.id })[0].risk_acceptance, 'the acceptance record survives');
});

/* ---------------------------------------------------------------------------
 * PASSING_STATUSES membership UNCHANGED: closure is not validation coverage.
 * ------------------------------------------------------------------------- */

test('PASSING_STATUSES unchanged: risk_accepted is NOT passing — goal.verify still gaps the path', () => {
  const packsRoot = buildGoalPacks();
  const { dir, f } = mkGoalEng(packsRoot);

  // the confirming finding validated -> the path is covered (clean)
  findings.setStatus(dir, f.id, 'validated');
  const clean = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(clean.ok, true, JSON.stringify(clean));
  assert.equal(clean.data.verdict, 'clean', 'sanity: validated covers the path');

  // ...then the owner accepts the risk: closure, NOT coverage — the path
  // re-opens as a gap exactly like a draft/retest_pending confirmation does
  findings.setStatus(dir, f.id, 'risk_accepted', RISK);
  const g = findings.gate(dir);
  assert.ok(!g.validated.includes(f.id), 'risk_accepted is outside the passing set (gate().validated)');
  assert.ok(g.report_ready, 'closure does not block the report gate (no drafts)');

  const r = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.verdict, 'gap', 'a risk_accepted-only confirmation still gaps the path');
  assert.equal(r.data.reason, 'uncovered-edges');
  assert.deepEqual(r.data.path, ['AST-001', 'H-1', 'objective'], 'the route is still asserted');
  assert.equal(r.data.gaps.length, 2, 'both legs are named gaps');
  for (const gap of r.data.gaps) {
    assert.deepEqual(gap.findings, [f.id], 'the gap names the risk-accepted finding as the (non-covering) confirmation');
  }
});

/* ---------------------------------------------------------------------------
 * The closure vocabulary (truth 2) — the standard's section-9 wording.
 * ------------------------------------------------------------------------- */

test('the closure vocabulary maps every machine status to the standard wording', () => {
  assert.equal(findings.closureStatus('draft'), 'Open');
  assert.equal(findings.closureStatus('validated'), 'Open');
  assert.equal(findings.closureStatus('validated-static'), 'Open');
  assert.equal(findings.closureStatus('retest_pending'), 'Open (retest requested)');
  assert.equal(findings.closureStatus('retested_pass'), 'Fixed');
  assert.equal(findings.closureStatus('retested_fail'), 'Not Fixed');
  assert.equal(findings.closureStatus('risk_accepted'), 'Risk Accepted');
  assert.equal(findings.closureStatus('rejected'), 'Not Fixed (rejected at validation)');
});

test('document section 9 renders the vocabulary: retest_pending and rejected', () => {
  const dir = tmpEngagement();

  // retest_pending — Open, and the retest request is what "Open" means here
  const p = addComplete(dir, { title: 'Suspended for retest' });
  findings.setStatus(dir, p.id, 'validated');
  findings.retestRequest(dir, p.id);
  let row = findings.list(dir, { id: p.id })[0];
  let sec = section(fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8')).body, '## Retest / Validation');
  assert.match(sec, /- Current status: Open \(retest requested\) \(register state: retest_pending\)/);
  assert.match(sec, /- Final status: _pending closure_/, 'not closed yet');

  // rejected at validation — the standard's Not Fixed wording
  const rej = addComplete(dir, { title: 'Rejected at validation' });
  findings.setStatus(dir, rej.id, 'rejected');
  row = findings.list(dir, { id: rej.id })[0];
  sec = section(fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8')).body, '## Retest / Validation');
  assert.match(sec, /- Current status: Not Fixed \(rejected at validation\) \(register state: rejected\)/);
  assert.match(sec, /- Final status: Not Fixed \(rejected at validation\)$/m, 'rejected is closed');
});

test('retest outputs render the vocabulary: the appended retest log lane carries the final status', () => {
  const dir = tmpEngagement();

  const laneOf = (row) => {
    const body = fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8')).body;
    const lines = body.split('\n');
    const start = lines.findIndex((l) => /^## Retest — /.test(l));
    assert.ok(start >= 0, 'a retest log lane exists');
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^## /.test(l));
    return (end === -1 ? rest : rest.slice(0, end)).join('\n');
  };

  // a passing retest: the lane states the standard final status
  const rec = addComplete(dir);
  findings.setStatus(dir, rec.id, 'validated');
  findings.retestRequest(dir, rec.id);
  const src = path.join(dir, 'fixed.txt');
  fs.writeFileSync(src, 'fix verified\n');
  const ev = evidence.store(dir, src);
  findings.retestRecord(dir, rec.id, { verdict: 'pass', evidence: [ev.id], note: 'patched in release 42' });
  assert.match(laneOf(findings.list(dir, { id: rec.id })[0]), /- Final status: Fixed/,
    'passing retest lane states the standard final status');

  // a failing retest: Not Fixed
  const f = addComplete(dir, { title: 'Refuted fix', cwe: 'CWE-639', cvss_vector: V.med });
  findings.setStatus(dir, f.id, 'validated');
  findings.retestRequest(dir, f.id);
  const src2 = path.join(dir, 'still.txt');
  fs.writeFileSync(src2, 'still reproducible\n');
  const ev2 = evidence.store(dir, src2);
  findings.retestRecord(dir, f.id, { verdict: 'fail', evidence: [ev2.id] });
  assert.match(laneOf(findings.list(dir, { id: f.id })[0]), /- Final status: Not Fixed/,
    'failing retest lane states Not Fixed');
});

test('Partially Fixed / Not Applicable are documentation-only — NO machine states invented', () => {
  const dir = tmpEngagement();

  // no such machine states exist — the engine refuses them as unknown
  assert.throws(() => findings.setStatus(dir, 'C-1', 'partially_fixed'), /unknown finding status: partially_fixed/);
  assert.throws(() => findings.setStatus(dir, 'C-1', 'not_applicable'), /unknown finding status: not_applicable/);
  assert.ok(!('partially_fixed' in findings.TRANSITIONS), 'no partially_fixed transition table');
  assert.ok(!('not_applicable' in findings.TRANSITIONS), 'no not_applicable transition table');

  // they enter the record as documentation: the retest NOTE carries them
  const rec = addComplete(dir);
  findings.setStatus(dir, rec.id, 'validated');
  findings.retestRequest(dir, rec.id);
  const src = path.join(dir, 'partial.txt');
  fs.writeFileSync(src, 'two of three endpoints patched\n');
  const ev = evidence.store(dir, src);
  findings.retestRecord(dir, rec.id, {
    verdict: 'fail', evidence: [ev.id],
    note: 'Partially Fixed — the patch covers 2 of 3 affected endpoints; /legacy/login is still injectable.',
  });
  const row = findings.list(dir, { id: rec.id })[0];
  const sec = section(fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8')).body, '## Retest / Validation');
  assert.match(sec, /- Note: Partially Fixed — the patch covers 2 of 3 affected endpoints/,
    'the documentation-only status rides the note, exactly as the standard allows');
  assert.equal(row.status, 'retested_fail', 'the machine state stays a real one — nothing invented');
});

/* ---------------------------------------------------------------------------
 * RETEST.md closure entries (truth 3) — the standard's six fields.
 * ------------------------------------------------------------------------- */

test('RETEST.md closure entries render the standard six fields from the retest + risk records', () => {
  const dir = tmpEngagement();

  // one finding closed by a verified fix, one closed by owner acceptance
  const fixed = addComplete(dir, { title: 'SQL injection in login' });   // Critical -> C-1
  findings.setStatus(dir, fixed.id, 'validated');
  findings.retestRequest(dir, fixed.id);
  const src = path.join(dir, 'fixed.txt');
  fs.writeFileSync(src, 'fix verified\n');
  const ev = evidence.store(dir, src);
  findings.retestRecord(dir, fixed.id, {
    verdict: 'pass', evidence: [ev.id],
    note: 'Partially Fixed — patch covers 2 of 3 endpoints, release 42 completes it.',
  });

  const accepted = addComplete(dir, { title: 'Verbose server banner', cwe: 'CWE-639', cvss_vector: V.med }); // Medium -> M-1
  findings.setStatus(dir, accepted.id, 'validated');
  findings.setStatus(dir, accepted.id, 'risk_accepted', RISK);

  const r = report.compile(dir, { variant: 'retest' });
  const text = fs.readFileSync(r.written, 'utf8');

  // the verdict table: the retested row keeps its verdict, the accepted row
  // is present with its own closure verdict
  assert.match(text, /\| C-1 \| SQL injection in login \| Critical \| PASS \|/);
  assert.match(text, /\| M-1 \| Verbose server banner \| Medium \| RISK ACCEPTED \|/);

  // C-1 — the six standard fields from the retest record; unfilled fields
  // render the explicit marker (never fabricated)
  const c1 = text.slice(text.indexOf('### C-1 — Closure'), text.indexOf('### M-1 — Closure'));
  assert.match(c1, /- Retest date: \d{4}-\d{2}-\d{2}/);
  assert.match(c1, /- Tested endpoint: _not recorded_/);
  assert.match(c1, /- Validation steps: _not recorded_/);
  assert.match(c1, /- Observed result: FIX VERIFIED — the reproduction no longer succeeds/);
  assert.match(c1, /- Final status: Fixed/);
  assert.match(c1, new RegExp(`- Supporting evidence: ${ev.id}`));
  assert.match(c1, /- Note: Partially Fixed — patch covers 2 of 3 endpoints/);

  // M-1 — the risk record: who/when/why + the closure vocabulary
  const m1 = text.slice(text.indexOf('### M-1 — Closure'));
  assert.match(m1, /- Retest date: _not recorded_/);
  assert.match(m1, /- Observed result: _not recorded_/);
  assert.match(m1, /- Final status: Risk Accepted/);
  assert.match(m1, /- Risk accepted by: ciso@bank\.example \(\d{4}-\d{2}-\d{2}\) — Compensating WAF rule blocks the exploit path/);
});

/* ---------------------------------------------------------------------------
 * 36-01 (TD-02): retestRecord closure fields — --endpoint / --steps.
 * The standard's section-9 closure fields (tested endpoint, validation steps)
 * become REAL inputs instead of permanent '_not recorded_' markers.
 * ------------------------------------------------------------------------- */

test('retestRecord --endpoint/--steps: stored in the closure record, rendered in document section 9 + RETEST.md', () => {
  const dir = tmpEngagement();

  // one finding closed WITH the closure fields, one WITHOUT (markers stay)
  const withFields = addComplete(dir, { title: 'SQL injection in login' });   // C-1
  findings.setStatus(dir, withFields.id, 'validated');
  findings.retestRequest(dir, withFields.id);
  const src = path.join(dir, 'fixed.txt');
  fs.writeFileSync(src, 'fix verified\n');
  const ev = evidence.store(dir, src);
  findings.retestRecord(dir, withFields.id, {
    verdict: 'pass', evidence: [ev.id],
    endpoint: 'https://api.acme.com/api/v1/login',
    steps: 'Replayed the original UNION payload with the parameterized resolver active; the foreign record is no longer returned.',
  });

  // stored in the closure record (the frontmatter retest block)
  let row = findings.list(dir, { id: withFields.id })[0];
  assert.equal(row.retest.endpoint, 'https://api.acme.com/api/v1/login');
  assert.equal(row.retest.steps, 'Replayed the original UNION payload with the parameterized resolver active; the foreign record is no longer returned.');

  // document section 9 renders BOTH fields (the _not recorded_ markers replaced)
  let sec = section(fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8')).body, '## Retest / Validation');
  assert.match(sec, /- Tested endpoint: https:\/\/api\.acme\.com\/api\/v1\/login/);
  assert.match(sec, /- Validation steps: Replayed the original UNION payload/);
  assert.doesNotMatch(sec, /- Tested endpoint: _not recorded_/);
  assert.doesNotMatch(sec, /- Validation steps: _not recorded_/);

  // a record closed WITHOUT them keeps the honest markers — never fabricated
  const without = addComplete(dir, { title: 'Verbose server banner', cwe: 'CWE-639', cvss_vector: V.med }); // M-1
  findings.setStatus(dir, without.id, 'validated');
  findings.retestRequest(dir, without.id);
  const src2 = path.join(dir, 'banner.txt');
  fs.writeFileSync(src2, 'banner suppressed\n');
  const ev2 = evidence.store(dir, src2);
  findings.retestRecord(dir, without.id, { verdict: 'pass', evidence: [ev2.id] });
  row = findings.list(dir, { id: without.id })[0];
  assert.equal(row.retest.endpoint, undefined, 'no field stored when not supplied');
  sec = section(fm.parse(fs.readFileSync(path.join(dir, row.path), 'utf8')).body, '## Retest / Validation');
  assert.match(sec, /- Tested endpoint: _not recorded_/, 'the honest marker stays');
  assert.match(sec, /- Validation steps: _not recorded_/);

  // RETEST.md closure entries render both fields when present, markers otherwise
  const r = report.compile(dir, { variant: 'retest' });
  const text = fs.readFileSync(r.written, 'utf8');
  const c1 = text.slice(text.indexOf('### C-1 — Closure'), text.indexOf('### M-1 — Closure'));
  assert.match(c1, /- Tested endpoint: https:\/\/api\.acme\.com\/api\/v1\/login/);
  assert.match(c1, /- Validation steps: Replayed the original UNION payload/);
  const m1 = text.slice(text.indexOf('### M-1 — Closure'));
  assert.match(m1, /- Tested endpoint: _not recorded_/);
  assert.match(m1, /- Validation steps: _not recorded_/);
});

test('CLI: findings.retest-record --endpoint/--steps ride the verb', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-retest-cli-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-retest-cwd-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const initR = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  assert.equal(initR.ok, true, JSON.stringify(initR));
  const dir = initR.data.path;
  fs.writeFileSync(path.join(cwd, 'replay.txt'), 'independent replay capture\n');
  const e1 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'replay.txt')]).data.id;
  const add = run([
    'findings.add', '--engagement', dir, '--title', 'BOLA on accounts',
    '--cwe', 'CWE-639', '--cvss', V.crit,
    '--assets', 'app=Portal,endpoint=/api/v1/accounts/{id}',
    '--description', 'The resolver skips the ownership check on the path parameter.',
    '--poc', `GET /api/v1/accounts/104 returns a foreign record [${e1}]`,
    '--impact-demonstrated', 'Read access to 20 foreign account records',
    '--remediation', 'Enforce object-level ownership in the accounts resolver',
  ]);
  run(['findings.status', '--engagement', dir, add.data.id, 'validated']);
  run(['findings.retest-request', '--engagement', dir, add.data.id]);

  const ok = run([
    'findings.retest-record', '--engagement', dir, add.data.id,
    '--verdict', 'pass', '--evidence', e1,
    '--endpoint', 'https://api.acme.com/api/v1/accounts/104',
    '--steps', 'Replayed the object-id swap with the ownership check active; the foreign record is refused.',
  ]);
  assert.equal(ok.ok, true, JSON.stringify(ok));

  const row = run(['findings.list', '--engagement', dir]).data[0];
  assert.equal(row.status, 'retested_pass');
  assert.equal(row.retest.endpoint, 'https://api.acme.com/api/v1/accounts/104');
  assert.equal(row.retest.steps, 'Replayed the object-id swap with the ownership check active; the foreign record is refused.');
});

/* ---------------------------------------------------------------------------
 * CLI wiring: the owner-gated verb, fail-closed, strict flags, vocabulary.
 * ------------------------------------------------------------------------- */

test('CLI: findings.status <id> risk_accepted --by --note works; refusal without them; vocabulary in findings.list', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-closure-cli-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-closure-cwd-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const initR = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  assert.equal(initR.ok, true, JSON.stringify(initR));
  const dir = initR.data.path;
  fs.writeFileSync(path.join(cwd, 'replay.txt'), 'independent replay capture\n');
  const e1 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'replay.txt')]).data.id;
  const add = run([
    'findings.add', '--engagement', dir, '--title', 'BOLA on accounts',
    '--cwe', 'CWE-639', '--cvss', V.crit,
    '--assets', 'app=Portal,host=api.acme.com,endpoint=/api/v1/accounts/{id}',
    '--description', 'The resolver skips the ownership check on the path parameter.',
    '--poc', `GET /api/v1/accounts/104 returns a foreign record [${e1}]`,
    '--impact-demonstrated', 'Read access to 20 foreign account records',
    '--remediation', 'Enforce object-ownership in the accounts resolver',
  ]);
  assert.equal(add.ok, true, JSON.stringify(add));
  run(['findings.status', '--engagement', dir, add.data.id, 'validated']);

  // refusal without the owner gate — one message names BOTH missing inputs
  const refused = run(['findings.status', '--engagement', dir, add.data.id, 'risk_accepted']);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /--by/);
  assert.match(refused.error, /--note/);
  let row = run(['findings.list', '--engagement', dir, '--status', 'validated']).data[0];
  assert.equal(row.status, 'validated', 'fail-closed: still validated through the CLI');

  // the real acceptance: owner + justification recorded
  const ok = run([
    'findings.status', '--engagement', dir, add.data.id, 'risk_accepted',
    '--by', 'ciso@bank.example',
    '--note', 'Compensating WAF rule blocks the exploit path until the Q3 patch.',
  ]);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.data, { id: add.data.id, status: 'risk_accepted' });

  // findings.list renders the closure vocabulary alongside the machine status
  row = run(['findings.list', '--engagement', dir]).data[0];
  assert.equal(row.status, 'risk_accepted', 'the machine state stays machine-y');
  assert.equal(row.closure_status, 'Risk Accepted', 'the standard vocabulary renders next to it');
  assert.equal(row.risk_acceptance.by, 'ciso@bank.example');
  assert.match(String(row.risk_acceptance.date), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(row.risk_acceptance.note, 'Compensating WAF rule blocks the exploit path until the Q3 patch.');

  // strict flags (19-02): a typo\'d --bu must refuse, not silently drop the owner
  const typo = run([
    'findings.status', '--engagement', dir, add.data.id, 'risk_accepted',
    '--bu', 'someone', '--note', 'x',
  ]);
  assert.equal(typo.ok, false, 'typo\'d flag refuses the whole verb');
  assert.match(typo.error, /unknown option --bu/);
  assert.match(typo.error, /--engagement/);
  assert.match(typo.error, /--by/);
  assert.match(typo.error, /--note/);
});

test('CLI: goal.verify still gaps a risk_accepted-only path (the coverage check through the verb)', () => {
  const packsRoot = buildGoalPacks();
  const { dir, f } = mkGoalEng(packsRoot);
  findings.setStatus(dir, f.id, 'validated');
  findings.setStatus(dir, f.id, 'risk_accepted', RISK);

  const r = sdkRun(packsRoot, ['goal.verify', '--engagement', dir, '--json']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.verdict, 'gap', 'risk_accepted does not cover the objective path');
  assert.deepEqual(r.data.gaps.map((g) => [g.from, g.to]), [['AST-001', 'H-1'], ['H-1', 'objective']]);
});

/* ---------------------------------------------------------------------------
 * goal fixture (goal-verify.test.cjs shape: scratch packs + engagement).
 * ------------------------------------------------------------------------- */

function buildGoalPacks() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-closure-packs-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content, 'utf-8');
  };
  write('webgoal/pack.yaml', [
    'name: "Closure fixture web pack"', 'slug: webgoal', 'version: "1.0"', 'tier: DEFAULT',
    'applies_to:', '  - web', 'checklist: checklist.md',
  ].join('\n'));
  write('webgoal/checklist.md', [
    '| ID | title | status |', '|----|-------|--------|',
    '| GLV-548 | Directory listing exposure check (CWE-548) | - |',
  ].join('\n') + '\n');
  return root;
}

function mkGoalEng(packsRoot) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-closure-goal-'));
  const { path: dir } = init.initEngagement({ client: 'example', target: 'api.example.com', methodology: 'web', cwd: tmp });
  pack.enable(dir, 'webgoal');
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 juice-shop (juice-shop lab target, ports 3000)\n\n## Out of Scope\n\n- _none_\n');
  fs.writeFileSync(path.join(dir, 'PROJECT.md'),
    '---\nclient: juice-shop-lab\nobjective: credentials\ncrown_artifact: incident-support.kdbx\n---\n\n# juice-shop lab\n');
  const evSrc = path.join(dir, 'pre.txt');
  fs.writeFileSync(evSrc, '=== GET /ftp/ ===\nincident-support.kdbx\n');
  const e1 = evidence.store(dir, evSrc, { note: 'pre-fix: /ftp/ directory listing' });
  const f = findings.add(dir, {
    title: 'Sensitive data exposure via /ftp/ directory listing',
    cwe: 'CWE-548',
    cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    assets: ['juice-shop'],
    summary: 'GET /ftp/ exposes incident-support.kdbx unauthenticated.',
    evidence: [e1.id],
    description: 'GET /ftp/ lists the incident-support.kdbx password vault to unauthenticated clients.',
    poc: ['GET /ftp/ served the vault file [' + e1.id + ']'],
    impact: { demonstrated: ['The vault file was served at 200 OK without authentication.'] },
    remediation: ['Auth-protect or remove the /ftp/ directory listing.'],
  });
  // stage the claimed route: validate -> build the graph -> register back to draft
  findings.setStatus(dir, f.id, 'validated');
  graph.build(dir);
  const findingFile = path.join(dir, f.path);
  fs.writeFileSync(findingFile, fm.set(fs.readFileSync(findingFile, 'utf8'), 'status', 'draft'));
  return { dir, f, e1 };
}

function sdkRun(packsRoot, argv) {
  const res = execFileSync(process.execPath, [BIN, ...argv], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_PACKS_DIR: packsRoot },
  });
  return JSON.parse(res);
}
