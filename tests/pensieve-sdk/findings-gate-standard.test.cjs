'use strict';
/**
 * findings-gate-standard.test.cjs — Phase 34 (REP-02): the mandatory-sections
 * gate at the draft->validated transition. The vulnerability-finding standard
 * (reference/vulnerability-finding-standard.md) stops being a template and
 * becomes FRAMEWORK-ENFORCED: no finding counts as validated until its
 * MANDATORY sections exist on the stored record.
 *
 * Gate contract (34-01-PLAN must_haves):
 *   - findings.status <id> validated REFUSES when any mandatory section is
 *     missing, naming EVERY missing section in ONE message (in standard
 *     order): affected-assets, description, poc-with-inline-evidence,
 *     impact (at least demonstrated), remediation. Title+severity are
 *     computed at add and can never be missing.
 *   - PoC evidence rule: at least one step AND at least one ledger-verified
 *     [E-id] citation — a zero-citation PoC refuses naming
 *     'poc: no evidence citations'. The gate re-verifies the DOCUMENT state
 *     (every cited id re-checked against the ledger, not just at add).
 *   - References are recommended-only: they NEVER block.
 *   - Legacy / field-less records (F-### or letter ids without the 33-01
 *     fields) refuse the SAME way — no grandfathering into validated.
 *   - Non-destructive: a refusal changes nothing; completing the record and
 *     re-running validation passes.
 *   - validated-static (white-box lane) keeps the VAL-01 exemption.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// isolated PENSIEVE_HOME so registry touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-gate-std-'));

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const cvss = require('../../src/pensieve-sdk/lib/cvss.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

const V = {
  crit: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',   // 9.8 Critical
  med:  'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',   // 6.5 Medium
};

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-gate-eng-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  return dir;
}

function storeEvidence(dir, name, text = 'gate proof capture') {
  const src = path.join(dir, name || `ev-${Math.random().toString(36).slice(2, 8)}.txt`);
  fs.writeFileSync(src, text);
  return evidence.store(dir, src).id;
}

/** the REFUSAL parsing helpers: the sections named in one gate message */
function gateSections(err) {
  const m = /missing mandatory sections: (.+?)(?:\. A finding leaves draft|$)/s.exec(err.message);
  assert.ok(m, `refusal carries the 'missing mandatory sections:' list: ${err.message}`);
  return m[1].split('; ').map((s) => s.replace(/\s*\(.*$/, '').trim());
}

function readRecord(dir, rel) {
  return fm.parse(fs.readFileSync(path.join(dir, rel), 'utf8')).data;
}

/** a COMPLETE record per the 33-01 field shapes (everything mandatory present) */
function completeSpec(dir, e1, e2, over = {}) {
  const a = e1 || storeEvidence(dir, 'a.txt');
  const b = e2 || storeEvidence(dir, 'b.txt');
  return {
    title: 'Broken Object Level Authorization on /api/v1/accounts/{id}',
    cwe: 'CWE-639',
    cvss_vector: V.crit,
    assets: ['app=Customer Portal', 'host=api.acme.com', 'endpoint=/api/v1/accounts/{id}'],
    description: 'The endpoint resolves the account straight from the path parameter without checking the caller owns it — the object-level authorization control is missing.',
    poc: [
      `Login as the low-privilege test account and capture the bearer token [${a}]`,
      `GET /api/v1/accounts/104 returns another tenant's full account record [${b}]`,
    ],
    impact: {
      demonstrated: ['Read access to 20 foreign account records (names, emails, plan tier)'],
      potential: ['Full tenant-wide PII disclosure if scripted across the id space'],
    },
    remediation: ['Enforce an object-ownership check in the accounts resolver before serialization'],
    ...over,
  };
}

/** hand-written LEGACY-format register file (field-less, as history on disk) */
function legacyFieldless(dir, id) {
  const data = {
    id, title: 'SQL injection in login', cwe: 'CWE-89',
    cvss_vector: V.med, cvss_score: cvss.score(V.med).score, severity: 'Medium',
    status: 'draft', assets: ['AST-001'], evidence: [], created: '2026-01-01',
  };
  const rel = path.join('findings', `${id}-sql-injection-in-login.md`);
  fs.writeFileSync(path.join(dir, rel), fm.stringify(data, '\n## Summary\n\nlegacy-format fixture.\n'));
  return rel;
}

// ---------------------------------------------------------------- the refusal

test('REP-02: a field-less record refuses naming ALL five missing mandatory sections in ONE message', () => {
  const dir = tmpEngagement();
  // title + vector only — no assets, no structured fields at all
  const rec = findings.add(dir, { title: 'BOLA on accounts', cwe: 'CWE-639', cvss_vector: V.crit });
  assert.throws(
    () => findings.setStatus(dir, rec.id, 'validated'),
    (e) => e.message.includes(rec.id)
      && /findings-standard/.test(e.message)
      && e.gate === 'findings-standard',
    'the refusal names the finding id and the findings-standard gate',
  );
  // ONE message, EVERY section — parse the list and pin it exactly, in the
  // standard's section order (3..7): affected-assets, description, poc, impact, remediation
  let caught;
  try { findings.setStatus(dir, rec.id, 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught), [
    'affected-assets', 'description', 'poc-with-inline-evidence', 'impact', 'remediation',
  ], 'every missing mandatory section is named, in standard order');
  // title/severity are computed at add — they can never appear as missing
  assert.ok(!gateSections(caught).includes('title'));
  assert.ok(!gateSections(caught).includes('severity'));
  assert.equal(findings.list(dir)[0].status, 'draft', 'fail-closed: the finding stays draft');
});

test('REP-02: missing description + remediation -> the refusal names BOTH at once (present sections not named)', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  const rec = findings.add(dir, completeSpec(dir, e1, null, {
    description: '', remediation: [],
  }));
  let caught;
  try { findings.setStatus(dir, rec.id, 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught), ['description', 'remediation'],
    'the two missing sections are named together — one round trip, not one per section');
});

test('REP-02: impact requires DEMONSTRATED (potential/technical/business alone refuse naming impact)', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  const rec = findings.add(dir, completeSpec(dir, e1, null, {
    impact: {
      demonstrated: [],
      potential: ['Full tenant-wide PII disclosure if scripted'],
      technical: ['Confidentiality breach'],
      business: ['GDPR implications'],
    },
  }));
  let caught;
  try { findings.setStatus(dir, rec.id, 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught), ['impact'],
    'undemonstrated impact is not impact — the standard never lets potential pass for proved');
});

test('REP-02: an empty poc refuses naming poc-with-inline-evidence', () => {
  const dir = tmpEngagement();
  const rec = findings.add(dir, completeSpec(dir, null, null, { poc: [] }));
  let caught;
  try { findings.setStatus(dir, rec.id, 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught), ['poc-with-inline-evidence']);
  assert.match(caught.message, /no reproduction steps/);
});

test('REP-02: a PoC with ZERO evidence citations refuses naming "poc: no evidence citations"', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  // steps exist, register evidence exists — but NO step cites an [E-id]:
  // evidence detached from the steps it proves is exactly the anti-pattern
  const rec = findings.add(dir, completeSpec(dir, e1, null, {
    poc: ['Login as the low-privilege test account', 'GET /api/v1/accounts/104 returns a foreign record'],
    pocEvidence: {},
  }));
  let caught;
  try { findings.setStatus(dir, rec.id, 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught), ['poc-with-inline-evidence']);
  assert.match(caught.message, /poc: no evidence citations/,
    'the zero-citation PoC is named for exactly what it is');
});

test('REP-02: ledger drift — a citation that no longer verifies refuses naming the id (document state re-verified)', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  const rec = findings.add(dir, completeSpec(dir, e1, null));
  // add-time verification passed; now corrupt the ledger entry for e1
  const idxFile = path.join(dir, 'evidence', 'INDEX.md');
  const idxLines = fs.readFileSync(idxFile, 'utf8').split('\n');
  const line = idxLines.findIndex((l) => {
    if (!l.startsWith('{')) return false;
    try { return JSON.parse(l).id === e1; } catch { return false; }
  });
  assert.ok(line >= 0, 'the ledger line for the cited id exists');
  const row = JSON.parse(idxLines[line]);
  row.sha256 = '0'.repeat(64);   // tamper
  idxLines[line] = JSON.stringify(row);
  fs.writeFileSync(idxFile, idxLines.join('\n'));
  let caught;
  try { findings.setStatus(dir, rec.id, 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught), ['poc-with-inline-evidence']);
  assert.ok(caught.message.includes(e1), 'the drifted citation id is named');
  assert.equal(findings.list(dir)[0].status, 'draft', 'fail-closed');
});

// ---------------------------------------------------------------- the pass paths

test('REP-02: a COMPLETE record (33-01 full field set) validates and opens the findings gate', () => {
  const dir = tmpEngagement();
  const rec = findings.add(dir, completeSpec(dir));
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
  const g = findings.gate(dir);
  assert.deepEqual(g.validated, [rec.id]);
  assert.equal(g.report_ready, true);
});

test('REP-02: references NEVER block — an unmapped CWE with zero OWASP refs still validates', () => {
  const dir = tmpEngagement();
  const rec = findings.add(dir, completeSpec(dir, null, null, {
    cwe: 'CWE-1000', referencesOwasp: [],
  }));
  assert.deepEqual(rec.references_owasp, [], 'nothing forced for an unmapped CWE');
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated',
    'references are recommended-only — their absence never refuses validation');
});

test('REP-02: a legacy field-less F-### record refuses the SAME way (no grandfathering)', () => {
  const dir = tmpEngagement();
  const rel = legacyFieldless(dir, 'F-001');
  let caught;
  try { findings.setStatus(dir, 'F-001', 'validated'); } catch (e) { caught = e; }
  assert.deepEqual(gateSections(caught),
    ['description', 'poc-with-inline-evidence', 'impact', 'remediation'],
    'legacy history refuses with the same naming — assets were recorded, the 33-01 fields were not');
  assert.match(caught.message, /findings-standard/);
  // the refusal left the historical record untouched
  assert.equal(readRecord(dir, rel).status, 'draft');
});

// ---------------------------------------------------------------- non-destructive

test('REP-02: the refusal is non-destructive (record + index byte-identical); completing a NEW record then validates', () => {
  const dir = tmpEngagement();
  const incomplete = findings.add(dir, { title: 'BOLA on accounts', cwe: 'CWE-639', cvss_vector: V.med });
  const idx = path.join(dir, 'findings', 'INDEX.md');
  const before = fs.readFileSync(path.join(dir, incomplete.path), 'utf8');
  const idxBefore = fs.readFileSync(idx, 'utf8');

  assert.throws(() => findings.setStatus(dir, incomplete.id, 'validated'), /findings-standard/);

  assert.equal(fs.readFileSync(path.join(dir, incomplete.path), 'utf8'), before,
    'the refused finding file is byte-identical');
  assert.equal(fs.readFileSync(idx, 'utf8'), idxBefore, 'the register index is byte-identical');

  // completion path (a findings.update verb is DEFERRED — 34-01 SUMMARY):
  // a NEW record registered with the full add-time field set validates
  const complete = findings.add(dir, completeSpec(dir));
  assert.notEqual(complete.id, incomplete.id);
  assert.equal(findings.setStatus(dir, complete.id, 'validated').status, 'validated');
  // and the still-incomplete record remains exactly what it was
  assert.equal(findings.list(dir, { id: incomplete.id })[0].status, 'draft');
  assert.equal(fs.readFileSync(path.join(dir, incomplete.path), 'utf8'), before);
});

test('REP-02: validated-static (white-box lane) and rejected keep their VAL-01 exemptions', () => {
  const dir = tmpEngagement();
  const a = findings.add(dir, { title: 'Static-only issue', cwe: 'CWE-319', cvss_vector: V.med });
  assert.equal(findings.setStatus(dir, a.id, 'validated-static').status, 'validated-static',
    'the white-box lane needs no replay controls and no complete standard record (VAL-01 precedent)');
  const b = findings.add(dir, { title: 'Imagined issue', cwe: 'CWE-200', cvss_vector: V.med });
  assert.equal(findings.setStatus(dir, b.id, 'rejected').status, 'rejected',
    'rejection is not validation — no sections required');
});

// ---------------------------------------------------------------- CLI surface

test('CLI: findings.status validated on an incomplete finding answers ok:false + gate findings-standard, naming every section', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-gate-std-cli-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-gate-std-cwd-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const init = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  assert.equal(init.ok, true, JSON.stringify(init));
  const dir = init.data.path;
  const add = run(['findings.add', '--engagement', dir, '--title', 'BOLA on accounts',
    '--cwe', 'CWE-639', '--cvss', V.crit]);
  assert.equal(add.ok, true, JSON.stringify(add));

  const r = run(['findings.status', '--engagement', dir, add.data.id, 'validated']);
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'findings-standard', 'the envelope carries the gate name');
  for (const section of ['affected-assets', 'description', 'poc-with-inline-evidence', 'impact', 'remediation']) {
    assert.ok(r.error.includes(section), `the refusal names ${section}`);
  }
  assert.ok(r.error.includes(add.data.id));
  // non-destructive through the CLI too
  const row = run(['findings.list', '--engagement', dir, '--status', 'draft']);
  assert.deepEqual(row.data.map((f) => f.id), [add.data.id], 'the record is still draft');
});

test('CLI: findings.status validated on a COMPLETE finding passes (ok:true)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-gate-std-cli2-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-gate-std-cwd2-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const init = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  const dir = init.data.path;
  fs.writeFileSync(path.join(cwd, 'replay.txt'), 'foreign account record response\n');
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
  const r = run(['findings.status', '--engagement', dir, add.data.id, 'validated']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data, { id: add.data.id, status: 'validated' });
});
