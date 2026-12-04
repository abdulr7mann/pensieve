'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-find-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  return dir;
}

const BASE = {
  title: 'Broken Object Level Authorization on /api/v1/accounts/{id}',
  cwe: 'CWE-639',
  cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',
  assets: ['AST-001'],
  summary: 'Any authenticated user can read other users\' accounts.',
};

// REP-02 (plan 34-01): a finding leaves draft for validated only when the
// standard is complete on the STORED record. addComplete stores an independent
// replay first (so the PoC can cite it inline) and fills the mandatory
// sections (assets / description / poc-with-inline-evidence / impact /
// remediation). references are recommended-only and are intentionally omitted.
// Base fields (title/cwe/cvss/assets/summary) come from BASE; any caller-supplied
// spec overrides them, then the mandatory sections are layered on top.
function addComplete(dir, spec = {}) {
  const merged = { ...BASE, ...spec };
  const title = merged.title || BASE.title;
  const src = path.join(dir, 'replay-complete.txt');
  fs.writeFileSync(src, 'independent replay: ' + title + '\n');
  const ev = evidence.store(dir, src);
  return findings.add(dir, {
    ...merged,
    evidence: [ev.id],
    description:
      'Independent replay of ' + title + ' confirmed the root cause.',
    poc: ['replay confirmed the condition [' + ev.id + ']'],
    impact: {
      demonstrated: [
        'Independent replay reproduced the condition named in the title.',
      ],
    },
    remediation: [
      'Apply the control named in the finding title before the affected path is served.',
    ],
  });
}

test('add creates the severity-letter file (bucket from the computed cvss) with draft status', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, BASE);
  // REP-01: 6.5 Medium -> M-1 (legacy F-### ids remain valid on old engagements)
  assert.equal(rec.id, 'M-1');
  assert.equal(rec.status, 'draft');
  assert.equal(rec.cvss_score, 6.5);
  assert.equal(rec.severity, 'Medium');
  const file = path.join(dir, rec.path);
  assert.ok(fs.existsSync(file));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /status: draft/);
  assert.match(text, /CWE-639/);
});

test('add increments ids and rebuilds INDEX.md as a table', () => {
  const dir = tmpEng();
  findings.add(dir, BASE);
  const second = findings.add(dir, { ...BASE, title: 'Reflected XSS in search' });
  assert.equal(second.id, 'M-2');
  const index = fs.readFileSync(path.join(dir, 'findings', 'INDEX.md'), 'utf8');
  assert.match(index, /M-1/);
  assert.match(index, /M-2/);
  assert.match(index, /\|/);
});

test('setStatus follows draft -> validated -> retest_pending -> retested_pass', () => {
  const dir = tmpEng();
  const rec = addComplete(dir);
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
  assert.equal(findings.setStatus(dir, rec.id, 'retest_pending').status, 'retest_pending');
  assert.equal(findings.setStatus(dir, rec.id, 'retested_pass').status, 'retested_pass');
});

test('setStatus rejects illegal jumps', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, BASE);
  assert.throws(() => findings.setStatus(dir, rec.id, 'retested_pass'), /transition/);
  assert.throws(() => findings.setStatus(dir, rec.id, 'bogus'), /unknown/i);
});

test('gate blocks reporting while drafts remain, opens when resolved', () => {
  const dir = tmpEng();
  const a = addComplete(dir);
  findings.add(dir, { ...BASE, title: 'Second finding' });
  let g = findings.gate(dir);
  assert.equal(g.total, 2);
  assert.equal(g.report_ready, false);
  findings.setStatus(dir, a.id, 'validated');
  findings.setStatus(dir, 'M-2', 'rejected');
  g = findings.gate(dir);
  assert.equal(g.report_ready, true);
  assert.deepEqual(g.validated, ['M-1']);
});

// ---------- v0.6 01-03 item 2: evidence-linked findings (findings.add) ----------

test('addFinding accepts and stores evidence ids (frontmatter list)', () => {
  const dir = tmpEng();
  fs.writeFileSync(path.join(dir, 'poc.txt'), 'payload proof\n');
  const ev1 = evidence.store(dir, path.join(dir, 'poc.txt'));
  const src2 = path.join(dir, 'poc2.txt');
  fs.writeFileSync(src2, 'second proof\n');
  const ev2 = evidence.store(dir, src2);
  const rec = findings.add(dir, { ...BASE, evidence: [ev1.id, ev2.id] });
  assert.deepEqual(rec.evidence, [ev1.id, ev2.id], 'every cited id stored');
  const file = fs.readFileSync(path.join(dir, rec.path), 'utf8');
  assert.match(file, new RegExp(ev1.id), 'first evidence id in frontmatter');
  assert.match(file, new RegExp(ev2.id), 'second evidence id in frontmatter');
});

test('addFinding verifies EVERY cited id against the evidence ledger (no id may be missing)', () => {
  const dir = tmpEng();
  fs.writeFileSync(path.join(dir, 'poc.txt'), 'payload proof\n');
  const ev = evidence.store(dir, path.join(dir, 'poc.txt'));
  // good ids alone must pass through to the finding
  findings.add(dir, { ...BASE, evidence: [ev.id] });
  assert.throws(
    () => findings.add(dir, { ...BASE, evidence: [ev.id, 'E-bogus'] }),
    /E-bogus/,
    'a single missing id in an otherwise-good list is refused'
  );
});

test('addFinding throws naming ANY missing evidence id', () => {
  const dir = tmpEng();
  fs.writeFileSync(path.join(dir, 'poc.txt'), 'payload proof\n');
  const ev = evidence.store(dir, path.join(dir, 'poc.txt'));
  // a single bad id among good ones -> refusal names the bad one
  assert.throws(
    () => findings.add(dir, { ...BASE, evidence: ['E-bogus', ev.id] }),
    /E-bogus/,
    'names the missing/unknown id'
  );
  assert.throws(
    () => findings.add(dir, { ...BASE, evidence: ['E-bogus'] }),
    /E-bogus/,
    'names the missing id'
  );
  // tampered ledger entry (hash mismatch) also refuses, naming the id
  const idxFile = path.join(dir, 'evidence', 'INDEX.md');
  const idxLines = fs.readFileSync(idxFile, 'utf8').split('\n');
  const recLine = idxLines.findIndex((l) => l.startsWith('{'));
  const rec = JSON.parse(idxLines[recLine]);
  rec.sha256 = '0'.repeat(64);  // corrupt
  idxLines[recLine] = JSON.stringify(rec);
  fs.writeFileSync(idxFile, idxLines.join('\n'));
  assert.throws(
    () => findings.add(dir, { ...BASE, evidence: [ev.id] }),
    /hash mismatch|tampered|invalid/i,
    'hash-tampered evidence id refused'
  );
});

test('list filters by status (regression: unchanged)', () => {
  const dir = tmpEng();
  const a = addComplete(dir);
  findings.add(dir, { ...BASE, title: 'Another' });
  findings.setStatus(dir, a.id, 'validated');
  assert.equal(findings.list(dir, { status: 'draft' }).length, 1);
  assert.equal(findings.list(dir, { status: 'validated' }).length, 1);
  assert.equal(findings.list(dir).length, 2);
});

// ---------- v0.6 01-03 item 3: white-box lane (validated-static, brief 1.5 / ADR-012) ----------

test('white-box: draft -> validated-static is a valid finding transition (brief 1.5)', () => {
  assert.ok(
    findings.TRANSITIONS.draft.includes('validated-static'),
    'TRANSITIONS allows draft -> validated-static (static-verified verdict)'
  );
  const dir = tmpEng();
  const rec = findings.add(dir, BASE);
  // a purely static (white-box) verdict must be settable without a dynamic replay
  const r = findings.setStatus(dir, rec.id, 'validated-static');
  assert.equal(r.status, 'validated-static');
  const rows = findings.list(dir).map((f) => f.status);
  assert.ok(rows.includes('validated-static'), 'finding carries the validated-static verdict');
});

test('white-box: validated-static findings count as passing in findings.gate (brief 1.5)', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, BASE);
  assert.equal(findings.gate(dir).report_ready, false, 'draft is not yet resolved');
  findings.setStatus(dir, rec.id, 'validated-static');
  const g = findings.gate(dir);
  assert.equal(g.report_ready, true, 'a static-verified finding opens the gate (white-box lane)');
  assert.ok(g.validatedStatic && g.validatedStatic.includes(rec.id), 'gate exposes validatedStatic');
  assert.ok(g.validated.includes(rec.id), 'gate counts it among resolved/accepted findings');
});

// ---------- v0.6 01-03 item 1: zero-findings gate (findings.attestClean) ----------

test('attestClean records an ATTESTATION entry in findings/INDEX.md for a clean register', () => {
  const dir = tmpEng();
  fs.writeFileSync(path.join(dir, 'clean-scan.txt'), 'scan output: no findings\n');
  const ev = evidence.store(dir, path.join(dir, 'clean-scan.txt'));
  const r = findings.attestClean(dir, [ev.id]);
  assert.ok(r.attested, 'attestation recorded');
  const index = fs.readFileSync(path.join(dir, 'findings', 'INDEX.md'), 'utf8');
  assert.match(index, /ATTESTATION/i, 'INDEX.md carries the attestation entry');
  assert.match(index, new RegExp(ev.id), 'attestation cites the backing evidence id');
});

test('attestClean lets findings.gate pass for a zero-findings engagement (and not before)', () => {
  const dir = tmpEng();
  assert.equal(findings.gate(dir).report_ready, false, 'clean but unattested -> gate still closed');
  fs.writeFileSync(path.join(dir, 'scan.txt'), 'no findings\n');
  const ev = evidence.store(dir, path.join(dir, 'scan.txt'));
  findings.attestClean(dir, [ev.id]);
  assert.equal(findings.gate(dir).report_ready, true, 'attested clean state opens the gate');
});

test('attestClean refuses when the findings register is non-empty', () => {
  const dir = tmpEng();
  findings.add(dir, BASE);
  fs.writeFileSync(path.join(dir, 'scan.txt'), 'no findings\n');
  const ev = evidence.store(dir, path.join(dir, 'scan.txt'));
  assert.throws(() => findings.attestClean(dir, [ev.id]), /register/i,
    'a non-empty register cannot be attested clean');
});

test('attestClean is evidence-bound (requires valid ledger evidence ids)', () => {
  const dir = tmpEng();
  // clean register, no evidence provided -> assertion without proof is refused
  assert.throws(() => findings.attestClean(dir, []), /evidence/i,
    'a clean verdict without evidence is an assertion');
  // clean register, unknown evidence id -> refusal names it
  assert.throws(() => findings.attestClean(dir, ['E-missing']), /E-missing/,
    'names the missing/invalid evidence id');
});

// ---------- phase 16 SWARM-04: producer != checker (swarm output stays draft) ----------

test('SWARM-04: a swarm finding is produced as draft, and a draft can ONLY leave via the validate transitions', () => {
  const dir = tmpEng();
  // producer: the swarm worker writes a finding -> it must be a draft, never
  // self-promoted to a validated/retested verdict.
  const rec = findings.add(dir, BASE);
  assert.equal(rec.status, 'draft', 'swarm output is a draft (producer never self-validates)');

  // the ONLY exits from draft are the independent-validate verdicts; there is
  // no shortcut to a retest/pass state. Pinning the exact allowed set stops a
  // future edit from quietly letting the producer grade its own work.
  assert.deepEqual(
    [...findings.TRANSITIONS.draft].sort(),
    ['rejected', 'validated', 'validated-static'].sort(),
    'draft may only move to validated / validated-static / rejected',
  );

  // a producer trying to jump straight past validate to a passing retest state is refused
  assert.throws(() => findings.setStatus(dir, rec.id, 'retested_pass'), /transition/,
    'draft -> retested_pass is refused (no producer self-pass)');
});

// ---------- Phase 21 (VAL-01): CWE-class-conditional validation controls ----------
//
// The record-path convention (validator agent contract, workflows/validate.md):
// a validator fills findings/VALIDATION-<id>.md BEFORE flipping status. The
// draft->validated transition now READS that record and enforces, fail-closed,
// the two hard-won control classes:
//   TLS-floor (CWE 319/310/326/327): 'forced-protocol:' + 'control-cipher:'
//     marker lines — a silent TLS1.3 negotiation once faked a NULL-cipher
//     acceptance, so the replay must prove the protocol was FORCED.
//   disclosure (CWE 200/209): a fenced ```body-quote block quoting the actual
//     response body — 200-with-friendly-error bodies are the endemic FP class,
//     so a status code alone is never proof.

function writeValidation(dir, id, body) {
  fs.writeFileSync(path.join(dir, 'findings', `VALIDATION-${id}.md`), body);
}

const TLS_RECORD_NO_MARKERS = [
  '---',
  'finding: F-001',
  'validator: pensieve-validator',
  'verdict: validated',
  '---',
  '# Validation — F-001',
  '',
  '## Replay (independent)',
  '',
  'openssl s_client replay against the endpoint; handshake completed.',
  '',
  '## Verdict',
  '',
  'validated — the weak exchange reproduced.',
  '',
].join('\n');

test('VAL-01 TLS-floor: draft -> validated is REFUSED without forced-protocol + control-cipher markers, status untouched', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, {
    ...BASE, title: 'Plaintext transmission of credentials', cwe: 'CWE-319',
  });
  writeValidation(dir, rec.id, TLS_RECORD_NO_MARKERS);
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'validated'),
    (e) => e.message.includes(rec.id)
      && /TLS-floor/.test(e.message)
      && /forced-protocol/.test(e.message)
      && /control-cipher/.test(e.message),
    'refusal names the finding id, the TLS-floor CWE class, and BOTH missing markers',
  );
  // fail-closed: the refusal left the register untouched
  assert.equal(findings.list(dir)[0].status, 'draft', 'finding stays draft after refusal');
});

test('VAL-01 TLS-floor: record with both markers passes the draft -> validated transition', () => {
  const dir = tmpEng();
  const rec = addComplete(dir, {
    title: 'Weak SSL cipher suite accepted', cwe: 'CWE-326',
  });
  writeValidation(dir, rec.id, TLS_RECORD_NO_MARKERS + [
    '',
    'forced-protocol: TLSv1.0 pinned via openssl s_client -tls1 (no negotiation)',
    'control-cipher: DES-CBC3-SHA observed ON the forced protocol (not the negotiated suite)',
    '',
  ].join('\n'));
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
});

test('VAL-01 TLS-floor: refusal names EXACTLY the missing control (one marker present)', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, {
    ...BASE, title: 'Broken crypto primitive usage', cwe: 'CWE-327',
  });
  writeValidation(dir, rec.id, TLS_RECORD_NO_MARKERS
    + '\nforced-protocol: TLSv1.1 forced via sslscan --tls1_1\n');
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'validated'),
    (e) => {
      const missing = e.message.slice(e.message.indexOf('missing'));
      return missing.includes('control-cipher') && !missing.includes('forced-protocol');
    },
    'only control-cipher is named missing when forced-protocol is present',
  );
});

test('VAL-01 TLS-floor: markers embedded mid-line or in prose do NOT count (line-prefix check)', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, {
    ...BASE, title: 'Missing encryption layer', cwe: 'CWE-310',
  });
  writeValidation(dir, rec.id, TLS_RECORD_NO_MARKERS
    + '\nreplay note: we would have used forced-protocol: and control-cipher: markers here\n');
  assert.throws(() => findings.setStatus(dir, rec.id, 'validated'), /missing/,
    'markers must start their own line — prose mentions are not controls');
});

// ---- disclosure class (CWE 200/209): the body-quote control ----
//
// The planted false-positive fixture: 200-with-friendly-error bodies are the
// endemic disclosure FP. A validation that says only "HTTP 200 returned"
// proves NOTHING about disclosure — the endpoint may have answered with a
// friendly error page. The record must quote the actual response BODY.

test('VAL-01 disclosure: status-only validation ("HTTP 200 returned") is REFUSED — the planted-FP fixture', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, {
    ...BASE, title: 'Sensitive data exposure in error responses', cwe: 'CWE-200',
  });
  writeValidation(dir, rec.id, [
    '---',
    `finding: ${rec.id}`,
    'validator: pensieve-validator',
    'verdict: validated',
    '---',
    `# Validation — ${rec.id}`,
    '',
    '## Replay (independent)',
    '',
    'curl -s -o /dev/null -w "%{http_code}" https://target/api/users/1 — HTTP 200 returned',
    '',
    '## Verdict',
    '',
    'validated — the endpoint returns 200, so the data is exposed.',
    '',
  ].join('\n'));
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'validated'),
    (e) => e.message.includes(rec.id)
      && /disclosure/.test(e.message)
      && /body-quote/.test(e.message)
      && /200/.test(e.message),
    'refusal names the id, the disclosure class, the body-quote control, and why status-only fails',
  );
  assert.equal(findings.list(dir)[0].status, 'draft', 'fail-closed: finding stays draft');
});

test('VAL-01 disclosure: a body-quote block holding only a trivial line is still refused', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, {
    ...BASE, title: 'Stack trace disclosed on failure', cwe: 'CWE-209',
  });
  writeValidation(dir, rec.id, [
    '---',
    `finding: ${rec.id}`,
    '---',
    `# Validation — ${rec.id}`,
    '',
    '## Replay (independent)',
    '',
    '```body-quote',
    'HTTP 200',
    '```',
    '',
  ].join('\n'));
  assert.throws(() => findings.setStatus(dir, rec.id, 'validated'), /body-quote/,
    'a fenced block quoting only a status line quotes no body at all');
});

test('VAL-01 disclosure: a real body-quote block (actual response body) passes', () => {
  const dir = tmpEng();
  const rec = addComplete(dir, {
    title: 'Error message exposes internals', cwe: 'CWE-209',
  });
  writeValidation(dir, rec.id, [
    '---',
    `finding: ${rec.id}`,
    '---',
    `# Validation — ${rec.id}`,
    '',
    '## Replay (independent)',
    '',
    '```body-quote',
    '{"error":"Internal Server Error","exception":"java.sql.SQLException: syntax error near \'\'"}',
    '```',
    '',
    '## Verdict',
    '',
    'validated — the body itself carries the stack internals.',
    '',
  ].join('\n'));
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
});

// ---- VAL-01 regression pins: everything outside the two classes is untouched ----

test('VAL-01 regression: a NON-classed CWE validates exactly as before (no validation record read)', () => {
  const dir = tmpEng();
  const rec = addComplete(dir);   // CWE-639 — outside both classes
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
});

test('VAL-01 regression: an absent cwe carries no controls either', () => {
  const dir = tmpEng();
  const rec = addComplete(dir, { cwe: undefined });
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
});

test('VAL-01 regression: classed finding with NO validation record is refused, naming the record path', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, { ...BASE, title: 'Weak TLS floor', cwe: 'CWE-319' });
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'validated'),
    (e) => e.message.includes(rec.id)
      && /TLS-floor/.test(e.message)
      && e.message.includes(`findings/VALIDATION-${rec.id}.md`),
    'no record -> controls cannot be checked -> fail-closed refusal naming the record path',
  );
  assert.equal(findings.list(dir)[0].status, 'draft', 'state untouched');
});

test('VAL-01 regression: validated-static (white-box lane) is EXEMPT — no replay, no controls', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, { ...BASE, title: 'Weak TLS floor', cwe: 'CWE-319' });
  // no VALIDATION-F-001.md exists at all — the static lane does not need one
  assert.equal(findings.setStatus(dir, rec.id, 'validated-static').status, 'validated-static');
  assert.ok(findings.gate(dir).report_ready, 'static verdict still opens the gate (brief 1.5)');
});

test('VAL-01 regression: draft -> rejected is untouched (rejection needs no controls)', () => {
  const dir = tmpEng();
  const rec = findings.add(dir, { ...BASE, title: 'Imagined disclosure', cwe: 'CWE-200' });
  assert.equal(findings.setStatus(dir, rec.id, 'rejected').status, 'rejected');
});

test('VAL-01 regression: the retest lane never consults validation controls', () => {
  const dir = tmpEng();
  fs.writeFileSync(path.join(dir, 'replay.txt'), 'fix-verified replay capture\n');
  const ev = evidence.store(dir, path.join(dir, 'replay.txt'));
  const rec = addComplete(dir, { title: 'Weak TLS floor', cwe: 'CWE-319' });
  writeValidation(dir, rec.id, TLS_RECORD_NO_MARKERS
    + '\nforced-protocol: TLSv1.0 pinned via openssl s_client -tls1\n'
    + 'control-cipher: AES128-SHA observed on the forced protocol\n');
  findings.setStatus(dir, rec.id, 'validated');
  findings.setStatus(dir, rec.id, 'retest_pending');
  // record markers stripped post-validation: the retest verdict is
  // evidence-bound (retestRecord), never marker-bound — path untouched
  fs.unlinkSync(path.join(dir, 'findings', `VALIDATION-${rec.id}.md`));
  const r = findings.retestRecord(dir, rec.id, { verdict: 'pass', evidence: [ev.id] });
  assert.equal(r.status, 'retested_pass');
});

// ---- VAL-01 docs: the template tells validators which markers to produce ----

test('VAL-01 docs: templates/VALIDATION.md documents the control markers and when each is required', () => {
  const tpl = fs.readFileSync(
    path.join(__dirname, '..', '..', 'templates', 'VALIDATION.md'), 'utf8');
  assert.match(tpl, /Control markers/, 'a named Control markers section exists');
  // TLS-floor class: which CWEs, which markers, line-prefix form
  assert.match(tpl, /319.*310.*326.*327/s, 'the TLS-floor CWE class is named');
  assert.match(tpl, /^forced-protocol:/m, 'the forced-protocol: marker line is shown verbatim');
  assert.match(tpl, /^control-cipher:/m, 'the control-cipher: marker line is shown verbatim');
  // disclosure class: which CWEs, the fenced block form
  assert.match(tpl, /200.*209/s, 'the disclosure CWE class is named');
  assert.match(tpl, /```body-quote/, 'the fenced body-quote block is shown verbatim');
  // and the marker lines must sit at line start (line-prefix grep), so the
  // template examples must not bury them inside list items or prose
  const lines = tpl.split('\n').filter((l) => l.startsWith('forced-protocol:') || l.startsWith('control-cipher:'));
  assert.ok(lines.length >= 2, 'marker examples start their own lines');
});
