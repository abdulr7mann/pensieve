'use strict';
/**
 * findings-standard.test.cjs — Phase 33 (REP-01): structured standard fields on
 * findings.add + severity-letter finding IDs (C/H/M/L/I, per-severity counters,
 * immutable) + dual-format F-###/letter resolution in every consumer.
 *
 * Binding contract: reference/vulnerability-finding-standard.md (9 sections,
 * severity-letter IDs, evidence-combined PoC). This file pins the DATA layer
 * (33-01); the 9-section F-*.md rendering is 33-02.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// isolated PENSIEVE_HOME so state/registry touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-standard-'));

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const cvss = require('../../src/pensieve-sdk/lib/cvss.cjs');
const report = require('../../src/pensieve-sdk/lib/report.cjs');
const graph = require('../../src/pensieve-sdk/lib/graph.cjs');
const clientlist = require('../../src/pensieve-sdk/lib/clientlist.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// the severity bucket -> ID letter table from the standard (owner-directed)
const LETTER = { Critical: 'C', High: 'H', Medium: 'M', Low: 'L', None: 'I', Informational: 'I' };

const V = {
  crit: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',   // 9.8 Critical
  high: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',   // 7.5 High
  med:  'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',   // 6.5 Medium
  low:  'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N',   // 3.1 Low
  info: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N',   // 0.0 None -> I
};

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-standard-eng-'));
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

function storeEvidence(dir, name, text = 'replay capture') {
  const src = path.join(dir, name || `ev-${Math.random().toString(36).slice(2, 8)}.txt`);
  fs.writeFileSync(src, text);
  return evidence.store(dir, src).id;
}

function readRecord(dir, rel) {
  return fm.parse(fs.readFileSync(path.join(dir, rel), 'utf8')).data;
}

/** hand-written LEGACY-format register file — legacy data is never rewritten, only resolved */
function legacyFinding(dir, { id, title, vector, severity, status = 'draft', evidence = [] }) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  const data = {
    id, title, cwe: 'CWE-89',
    cvss_vector: vector, cvss_score: cvss.score(vector).score, severity,
    status, assets: ['AST-001'], evidence, created: '2026-01-01',
    // REP-02: a legacy record is NOT grandfathered — the ones this test
    // actually validates are "completed" (standard sections + a PoC that
    // cites stored evidence), exactly what the deferred findings.update
    // path would produce.
    description: 'Legacy-format fixture (' + id + ').',
    impact: { demonstrated: ['Independent replay confirmed the condition.'] },
    remediation: ['Apply the control named in the finding title.'],
  };
  if (evidence.length) {
    data.poc = ['legacy capture [' + evidence[0] + ']'];
  }
  const rel = path.join('findings', `${id}-${slug}.md`);
  fs.writeFileSync(path.join(dir, rel), fm.stringify(data, `\n## Summary\n\nlegacy-format fixture (${id}).\n`));
  return rel;
}

/** the full structured standard field set (33-01 data layer) */
function fullSpec(dir, e1, e2) {
  return {
    title: 'Broken Object Level Authorization on /api/v1/accounts/{id}',
    cwe: 'CWE-639',
    cvss_vector: V.crit,
    summary: 'Any authenticated user can read other users\' accounts.',
    evidence: [e1],
    description: 'The endpoint resolves the account straight from the path parameter without checking the caller owns it — the object-level authorization control is missing.',
    poc: [
      `Login as the low-privilege test account and capture the bearer token [${e1}]`,
      `GET /api/v1/accounts/104 returns another tenant's full account record [${e2}]`,
      'Incrementing the id enumerates every account (verified across 20 ids)',
    ],
    pocEvidence: { 3: [e1] },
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
    referencesOwasp: ['OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization (override)'],
  };
}

// ---------------------------------------------------------------- structured fields + ID contract

test('add with full structured fields assigns the severity-letter id for the SDK-computed bucket', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  const e2 = storeEvidence(dir, 'b.txt');
  const rec = findings.add(dir, fullSpec(dir, e1, e2));

  // ID letter comes from the SDK-computed CVSS bucket — never caller input
  const scored = cvss.score(V.crit);
  assert.equal(scored.severity, 'Critical');
  assert.equal(rec.id, 'C-1');
  assert.equal(rec.id[0], LETTER[scored.severity]);
  assert.equal(rec.severity, 'Critical', 'current severity is its own stored field');

  // every structured field round-trips through the file
  const data = readRecord(dir, rec.path);
  assert.equal(data.id, 'C-1');
  assert.equal(data.description, fullSpec(dir, e1, e2).description);
  assert.deepEqual(data.poc, fullSpec(dir, e1, e2).poc);
  assert.deepEqual(data.poc_evidence['3'], [e1]);
  assert.deepEqual(data.impact.demonstrated, ['Read access to 20 foreign account records (names, emails, plan tier)']);
  assert.deepEqual(data.impact.potential, ['Full tenant-wide PII disclosure if scripted across the id space']);
  assert.deepEqual(data.impact.technical, ['Confidentiality breach of the account object store']);
  assert.deepEqual(data.impact.business, ['Customer PII exposure with regulatory (GDPR) notification implications']);
  assert.deepEqual(data.remediation, fullSpec(dir, e1, e2).remediation);
  assert.deepEqual(data.affected, {
    app: 'Customer Portal', env: 'staging', host: 'api.acme.com',
    endpoint: '/api/v1/accounts/{id}', method: 'GET', parameter: 'id', ip: '10.0.0.5',
  });
  assert.deepEqual(data.references_owasp, ['OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization (override)']);
  assert.equal(typeof data.seq, 'number', 'global registration seq stored (register sort key)');
  assert.equal(data.status, 'draft');
  assert.deepEqual(data.evidence, [e1], 'explicit evidence list still stored + ledger-verified');

  // file + register carry the letter id
  assert.ok(rec.path.includes(path.join('findings', 'C-1-')), `file named for the letter id: ${rec.path}`);
  const index = fs.readFileSync(path.join(dir, 'findings', 'INDEX.md'), 'utf8');
  assert.match(index, /\| C-1 \|/);
});

test('per-severity counters are independent (C-1, H-1, C-2, M-1, L-1, I-1)', () => {
  const dir = tmpEngagement();
  const specs = [
    [V.crit, 'C-1', 'one'],
    [V.high, 'H-1', 'two'],
    [V.crit, 'C-2', 'three'],
    [V.med, 'M-1', 'four'],
    [V.low, 'L-1', 'five'],
    [V.info, 'I-1', 'six'],
  ];
  for (const [vector, expected, marker] of specs) {
    const rec = findings.add(dir, { title: `Finding ${marker}`, cwe: 'CWE-89', cvss_vector: vector, summary: 's' });
    assert.equal(rec.id, expected, `${vector} -> ${expected}`);
    assert.equal(rec.id[0], LETTER[cvss.score(vector).severity], 'letter always matches the computed bucket');
  }
});

test('poc inline citations and poc-evidence mappings are ledger-verified at add (fail-closed)', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  // inline citation resolves -> ok
  const ok = findings.add(dir, {
    title: 'XSS in search', cwe: 'CWE-79', cvss_vector: V.med,
    poc: [`payload reflected unescaped [${e1}]`],
  });
  assert.equal(ok.id, 'M-1');

  // inline citation NOT in the ledger -> refused naming the id
  assert.throws(() => findings.add(dir, {
    title: 'XSS in search 2', cwe: 'CWE-79', cvss_vector: V.med,
    poc: ['payload reflected unescaped [E-deadbeef]'],
  }), /E-deadbeef.*not in the ledger/);

  // poc-evidence mapping to an unknown id -> refused naming the id
  assert.throws(() => findings.add(dir, {
    title: 'XSS in search 3', cwe: 'CWE-79', cvss_vector: V.med,
    poc: ['step one'],
    pocEvidence: { 1: ['E-deadbeef'] },
  }), /E-deadbeef.*not in the ledger/);
});

// ---------------------------------------------------------------- immutability

test('the id is immutable: status transitions (and retests) never touch it', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  const rec = findings.add(dir, {
    title: 'RCE via deserialization', cwe: 'CWE-502', cvss_vector: V.crit, evidence: [e1], assets: ['AST-001'],
    // REP-02: mandatory standard sections + PoC citing stored evidence so the
    // draft->validated transition passes the findings-standard gate.
    description: 'An unauthenticated endpoint accepts arbitrary serialized objects, enabling remote code execution.',
    poc: ['replay achieved RCE via the deserialization endpoint [' + e1 + ']'],
    impact: { demonstrated: ['Remote code execution was demonstrated through the deserialization endpoint.'] },
    remediation: ['Validate and sanitize all deserialized input; disable unsafe deserialization.'],
  });
  assert.equal(rec.id, 'C-1');

  findings.setStatus(dir, 'C-1', 'validated');
  findings.retestRequest(dir, 'C-1');
  findings.retestRecord(dir, 'C-1', { verdict: 'fail', evidence: [e1], note: 'still reproducible' });

  const after = findings.list(dir).find((f) => f.title === 'RCE via deserialization');
  assert.equal(after.id, 'C-1', 'id unchanged after validated->retest_pending->retested_fail');
  assert.equal(after.severity, 'Critical', 'severity is the separate, displayed field');
  assert.equal(after.status, 'retested_fail');
  const data = readRecord(dir, after.path);
  assert.equal(data.id, 'C-1');

  // and the lane re-entry keeps it stable too
  findings.setStatus(dir, 'C-1', 'retest_pending');
  assert.equal(findings.list(dir, { status: 'retest_pending' })[0].id, 'C-1');

  // a later registration still counts independently
  const next = findings.add(dir, { title: 'Second critical', cwe: 'CWE-502', cvss_vector: V.crit });
  assert.equal(next.id, 'C-2');
});

// ---------------------------------------------------------------- dual-format resolution, every consumer

test('dual-format resolution: one legacy F-### and one letter id flow through EVERY consumer', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'a.txt');
  const e2 = storeEvidence(dir, 'b.txt');

  // legacy-format data (hand-written, as history on disk) + a new-format
  // finding. REP-02: the legacy records are validated below, so each is
  // "completed" with standard sections and a PoC citing stored evidence;
  // the letter-id finding likewise carries all five mandatory sections.
  legacyFinding(dir, { id: 'F-001', title: 'SQL injection in login', vector: V.high, severity: 'High', evidence: [e1] });
  legacyFinding(dir, { id: 'F-002', title: 'Verbose server banner', vector: V.low, severity: 'Low', evidence: [e2] });
  const c1 = findings.add(dir, {
    title: 'Broken Object Level Authorization on accounts', cwe: 'CWE-639', cvss_vector: V.crit,
    evidence: [e2], assets: ['AST-001', 'host=api.acme.com'],
    description: "An authenticated user can read another tenant's accounts via /api/v1/accounts/{id}.",
    poc: ['replay confirmed cross-tenant read [' + e2 + ']'],
    impact: { demonstrated: ["Cross-tenant read+write via the /api/v1/accounts endpoint."] },
    remediation: ['Enforce per-tenant ownership checks on every account resource route.'],
  });
  assert.equal(c1.id, 'C-1');

  // findings.status — both formats (plus the unpadded legacy form)
  findings.setStatus(dir, 'F-001', 'validated');
  findings.setStatus(dir, 'C-1', 'validated');
  findings.setStatus(dir, 'F-2', 'validated');   // unpadded legacy form resolves F-002
  assert.deepEqual(findings.list(dir, { id: 'F-002' }).map((r) => r.id), ['F-002']);

  // findings.list filters — both formats
  assert.deepEqual(findings.list(dir, { id: 'F-001' }).map((r) => r.id), ['F-001']);
  assert.deepEqual(findings.list(dir, { id: 'C-1' }).map((r) => r.id), ['C-1']);

  // gates — ids of both formats in the buckets (severity-desc register order)
  const g = findings.gate(dir);
  assert.deepEqual(g.validated, ['C-1', 'F-001', 'F-002']);
  assert.deepEqual(g.rejected, []);
  assert.equal(g.report_ready, true);
  assert.equal(g.total, 3);

  // retest verbs — both formats
  findings.retestRequest(dir, 'F-001');
  const r1 = findings.retestRecord(dir, 'F-001', { verdict: 'pass', evidence: [e1] });
  assert.deepEqual(r1, { id: 'F-001', status: 'retested_pass', evidence: [e1] });
  findings.retestRequest(dir, 'C-1');
  const r2 = findings.retestRecord(dir, 'C-1', { verdict: 'fail', evidence: [e2], note: 'still reproducible' });
  assert.deepEqual(r2, { id: 'C-1', status: 'retested_fail', evidence: [e2] });

  // report renderer — the register table carries both formats; verify sees no
  // drift once the reporter prose is filled (same strip as report.test.cjs —
  // the placeholder scan is not what this test is about)
  const compiled = report.compile(dir);
  const filled = fs.readFileSync(compiled.written, 'utf8')
    .replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.');
  fs.writeFileSync(compiled.written, filled);
  const rep = filled;
  const ids = report.parseFindingsRows(rep).map((r) => r.id);
  assert.ok(ids.includes('C-1') && ids.includes('F-001') && ids.includes('F-002'), `register rows: ${ids}`);
  const v = report.verifyReport(dir);
  assert.equal(v.ok, true, JSON.stringify(v));

  // graph building — the retested_fail letter id is a live finding node; the
  // retested_pass legacy id is a CLOSED route (dropped); the validated legacy
  // id is live — all three handled by format
  const gbuild = graph.build(dir);
  assert.equal(gbuild.ok, true, JSON.stringify(gbuild));
  const nodeIds = gbuild.graph.nodes.map((n) => n.id);
  assert.ok(nodeIds.includes('C-1'), 'letter id on the attack graph');
  assert.ok(nodeIds.includes('F-002'), 'validated legacy id on the attack graph');
  assert.ok(!nodeIds.includes('F-001'), 'retested_pass legacy id closed (dropped from the graph)');

  // clientlist finding-refs — verdicts cite both formats
  const csv = ['Item,Scenario,Result,Evidence,Notes',
    '1,"Accounts are tenant-scoped",,,',
    '2,"Login is injectable",,,'].join('\r\n') + '\r\n';
  const src = path.join(dir, 'client-check.csv');
  fs.writeFileSync(src, csv);
  clientlist.importWorkbook(dir, { file: src });
  clientlist.write(dir, { slug: 'client-check', id: 'CR-0-1', tier: 'yes', finding_id: 'C-1' });
  clientlist.write(dir, { slug: 'client-check', id: 'CR-0-2', tier: 'yes', finding_id: 'F-001' });
  const snapRows = JSON.parse(fs.readFileSync(path.join(dir, 'clientlist', 'client-check.json'), 'utf8'))
    .sheets[0].rows;
  assert.equal(snapRows[0].verdict.finding_id, 'C-1');
  assert.equal(snapRows[1].verdict.finding_id, 'F-001');

  // unknown ids of either shape still refuse cleanly
  assert.throws(() => findings.setStatus(dir, 'C-99', 'validated'), /not found: C-99/);
  assert.throws(() => findings.setStatus(dir, 'F-099', 'validated'), /not found: F-099/);
});

// ---------------------------------------------------------------- register ordering

test('register groups/sorts: severity desc, then registration order (both formats)', () => {
  const dir = tmpEngagement();
  legacyFinding(dir, { id: 'F-001', title: 'Medium legacy first', vector: V.med, severity: 'Medium' });
  legacyFinding(dir, { id: 'F-002', title: 'Critical legacy second', vector: V.crit, severity: 'Critical' });
  const m1 = findings.add(dir, { title: 'Medium new third', cwe: 'CWE-89', cvss_vector: V.med });   // seq 3
  const c1 = findings.add(dir, { title: 'Critical new fourth', cwe: 'CWE-89', cvss_vector: V.crit }); // seq 4
  findings.add(dir, { title: 'High new fifth', cwe: 'CWE-89', cvss_vector: V.high });                  // seq 5
  const c2 = findings.add(dir, { title: 'Critical new sixth', cwe: 'CWE-89', cvss_vector: V.crit });   // seq 6
  assert.equal(m1.id, 'M-1');
  assert.equal(c1.id, 'C-1');
  assert.equal(c2.id, 'C-2');

  const order = findings.list(dir).map((r) => r.id);
  assert.deepEqual(order, ['F-002', 'C-1', 'C-2', 'H-1', 'F-001', 'M-1'],
    'Critical (F-002 seq2, C-1 seq4, C-2 seq6) -> High (H-1 seq5) -> Medium (F-001 seq1, M-1 seq3)');

  const index = fs.readFileSync(path.join(dir, 'findings', 'INDEX.md'), 'utf8');
  // data rows only: the '|----|' separator row never matches '| '
  const rowIds = index.split('\n').filter((l) => l.startsWith('| ')).slice(1).map((l) => l.split('|')[1].trim());
  assert.deepEqual(rowIds, order, 'INDEX.md rows follow the same canonical order');
});

// ---------------------------------------------------------------- assets + OWASP derivation

test('assets accept legacy bare tokens AND key=value structured fields; unknown keys refuse', () => {
  const dir = tmpEngagement();
  const bare = findings.add(dir, { title: 'Bare assets', cwe: 'CWE-89', cvss_vector: V.med, assets: ['AST-001', 'api.acme.com'] });
  assert.deepEqual(bare.assets, ['AST-001', 'api.acme.com']);
  assert.deepEqual(bare.affected, {});

  const kv = findings.add(dir, {
    title: 'Structured assets', cwe: 'CWE-89', cvss_vector: V.med,
    assets: ['app=Portal', 'host=api.acme.com', 'endpoint=/api/x', 'method=GET', 'parameter=q', 'ip=10.0.0.5', 'env=prod'],
  });
  assert.deepEqual(kv.affected, {
    app: 'Portal', host: 'api.acme.com', endpoint: '/api/x',
    method: 'GET', parameter: 'q', ip: '10.0.0.5', env: 'prod',
  });
  assert.deepEqual(kv.assets, ['Portal', 'api.acme.com', '/api/x', 'GET', 'q', '10.0.0.5', 'prod'],
    'key=value values double as legacy asset tags (graph linkage)');

  assert.throws(() => findings.add(dir, {
    title: 'Bad key', cwe: 'CWE-89', cvss_vector: V.med, assets: ['appname=Portal'],
  }), /appname.*accepted keys.*app, env, host, endpoint, method, parameter, ip/);
});

test('OWASP references auto-derive from CWE (best-effort) and the override replaces them', () => {
  const dir = tmpEngagement();
  const bola = findings.add(dir, { title: 'BOLA', cwe: 'CWE-639', cvss_vector: V.crit });
  assert.ok(bola.references_owasp.some((r) => /A01.*Broken Access Control/.test(r)), JSON.stringify(bola.references_owasp));
  assert.ok(bola.references_owasp.some((r) => /API1.*Broken Object Level Authorization/.test(r)), 'CWE-639 also derives API1 BOLA');

  const sqli = findings.add(dir, { title: 'SQLi', cwe: 'CWE-89', cvss_vector: V.crit });
  assert.ok(sqli.references_owasp.some((r) => /A03.*Injection/.test(r)));

  const override = findings.add(dir, {
    title: 'Override', cwe: 'CWE-639', cvss_vector: V.crit,
    referencesOwasp: ['OWASP Top 10 A01:2021 – Broken Access Control (client-mapped)'],
  });
  assert.deepEqual(override.references_owasp, ['OWASP Top 10 A01:2021 – Broken Access Control (client-mapped)']);

  const unmapped = findings.add(dir, { title: 'Unmapped', cwe: 'CWE-1000', cvss_vector: V.low });
  assert.deepEqual(unmapped.references_owasp, [], 'no forced irrelevant references');
});

// ---------------------------------------------------------------- fail-closed unchanged

test('fail-closed unchanged: title+vector still required; evidence still ledger-verified', () => {
  const dir = tmpEngagement();
  assert.throws(() => findings.add(dir, { cvss_vector: V.med }), /requires title and cvss_vector/);
  assert.throws(() => findings.add(dir, { title: 'x' }), /requires title and cvss_vector/);
  assert.throws(() => findings.add(dir, { title: 'x', cvss_vector: V.med, evidence: ['E-deadbeef'] }), /E-deadbeef/);
  assert.throws(() => findings.add(dir, { title: 'x', cvss_vector: 'CVSS:9.9/x' }), /invalid CVSS/);
});

// ---------------------------------------------------------------- CLI surface (strict-args + new flags)

test('CLI: findings.add carries the new flags end-to-end and strict-args refuses typos', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-standard-cli-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-standard-cwd-'));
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

  // two real ledger artifacts — the inline citations must resolve against them
  fs.writeFileSync(path.join(cwd, 'login.txt'), 'login replay capture');
  fs.writeFileSync(path.join(cwd, 'bola.txt'), 'foreign account record response');
  const e1 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'login.txt')]).data.id;
  const e2 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'bola.txt')]).data.id;

  const r = run([
    'findings.add', '--engagement', dir,
    '--title', 'Broken Object Level Authorization on accounts',
    '--cwe', 'CWE-639',
    '--cvss', V.crit,
    '--summary', 'Any authenticated user can read other users accounts.',
    '--description', 'The endpoint resolves the account from the path parameter without an ownership check.',
    '--poc', `Login as the low-privilege test account [${e1}],GET /api/v1/accounts/104 returns a foreign record [${e2}]`,
    '--poc-evidence', `1=${e1},2=${e2}`,
    '--impact-demonstrated', 'Read access to 20 foreign accounts',
    '--impact-potential', 'Tenant-wide PII disclosure',
    '--impact-technical', 'Confidentiality breach',
    '--impact-business', 'GDPR notification implications',
    '--remediation', 'Enforce object-ownership in the resolver,Return 404 on mismatch',
    '--assets', 'app=Portal,host=api.acme.com,endpoint=/api/v1/accounts/{id}',
    '--references-owasp', 'OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization',
  ]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.id, 'C-1');
  assert.equal(r.data.severity, 'Critical');
  assert.deepEqual(r.data.affected, { app: 'Portal', host: 'api.acme.com', endpoint: '/api/v1/accounts/{id}' });
  assert.equal(r.data.remediation.length, 2, 'ordered remediation steps preserved');

  // strict-args: a typo'd new flag refuses, naming the flag + the accepted set
  const typo = run(['findings.add', '--engagement', dir, '--title', 'x', '--cvss', V.med, '--desciption', 'typo']);
  assert.equal(typo.ok, false);
  assert.match(typo.error, /unknown option --desciption for findings\.add/);
  assert.match(typo.error, /--description/);

  // strict-args must accept the existing flags (no regression)
  const legacy = run(['findings.add', '--engagement', dir, '--title', 'Legacy flags still fine', '--cwe', 'CWE-89', '--cvss', V.med, '--summary', 's', '--assets', 'AST-001']);
  assert.equal(legacy.ok, true, JSON.stringify(legacy));
  assert.equal(legacy.data.id, 'M-1');
});
