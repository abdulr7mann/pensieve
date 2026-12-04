'use strict';
/**
 * report.test.cjs — report.verify (v0.6 01-03, brief 1.6).
 *
 * verifyReport(engagementDir) is the "report gate": it refuses a report that
 * still carries reporter placeholders (TODO/FIXME/REDACTED) or whose findings
 * table has drifted from the findings register (findings/INDEX.md). This is
 * the gate that would have caught the 20260924 delivery (report marked
 * REVIEW-READY while the register was empty / inconsistent).
 *
 * Strict TDD: the tests below document the refusal contract; report.cjs only
 * gains verifyReport + a CLI wiring in the GREEN phase of this item.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// isolated PENSIEVE_HOME so state.register writes never touch the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-report-verify-'));

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const report = require('../../src/pensieve-sdk/lib/report.cjs');
const graph = require('../../src/pensieve-sdk/lib/graph.cjs');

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

function tmpEngagement(status = 'reporting') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-verify-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status }, '\n# STATE\n'));
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n\n## Out of Scope\n\n- acme.com\n\n## Coverage notes\n\n- unauthenticated-only\n'
  );
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# X\n\n## Objectives\n\nAnswer the business question.\n');
  fs.writeFileSync(path.join(dir, 'ACCOUNTS.md'), '# Accounts\n\n- none (unauthenticated)\n');
  return dir;
}

// REP-02: a validated finding must be COMPLETE — the five mandatory standard
// sections plus a PoC that cites stored evidence — or the draft->validated
// flip is refused by the findings-standard gate. Reuse the finding's cited
// evidence when the test supplied it (EVID-01 figure tests); otherwise store
// a fresh replay. The legacy section names the report reads (Summary /
// Attack Narrative / Evidence / Remediation) are left as-is by the renderer;
// assertions that pinned the byte-identical pre-REP-02 output are updated to
// match the standard-body rendering.
function addValidated(dir, spec) {
  const slug = spec.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  const evidence = spec.evidence && spec.evidence.length
    ? spec.evidence
    : [storeEvidence(dir, `replay-${slug}.txt`).id];
  const merged = {
    ...spec,
    evidence,
    description: spec.summary + ' (independent replay confirmed the root cause.)',
    poc: ['replay confirmed the condition [' + evidence[0] + ']'],
    impact: { demonstrated: [spec.summary] },
    remediation: ['Apply the control for ' + spec.title + '.'],
  };
  const rec = findings.add(dir, merged);
  writeValidationRecord(dir, rec.id, spec.cwe);   // Phase 21 VAL-01: classed-CWE gate
  findings.setStatus(dir, rec.id, 'validated');
  return rec;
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

function compiledClient(dir) {
  const r = report.compile(dir);
  assert.ok(r.written.endsWith('REPORT.md'), 'compile emitted the client report');
  return r;
}

function stripReporterPlaceholders(file) {
  let t = fs.readFileSync(file, 'utf8');
  t = t.replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.');
  return t;
}

// ---------- ADR-025: Attack Path / Defensive Implications ----------

// Replicates the Juice Shop lab engagement (lab/run.sh): SCOPE asset AST-001
// juice-shop, finding H-1 (CWE-548, /ftp/ directory listing; REP-01: 7.5 High), evidence,
// crown-artifact objective `credentials`.
function makeJuiceShop(dir) {
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'reporting' }, '\n# STATE\n'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '# Scope — juice-shop-lab\n\n' +
    '## In Scope\n\n- AST-001 juice-shop (juice-shop lab target, ports 3000)\n\n' +
    '## Out of Scope\n\n- _to be confirmed_');
  fs.writeFileSync(path.join(dir, 'PROJECT.md'),
    '---\nclient: juice-shop-lab\nobjective: credentials\ncrown_artifact: incident-support.kdbx\n---\n\n' +
    '# juice-shop lab\n\n## Objectives\n\nObtain the credential vault (incident-support.kdbx).\n');
  fs.mkdirSync(dir, { recursive: true });
  const evSrc = path.join(dir, 'pre.txt');
  fs.writeFileSync(evSrc,
    '=== GET /ftp/ ===\nincident-support.kdbx\napp.js\nencrypt.pyc\n');
  const e1 = evidence.store(dir, evSrc, { note: 'pre-fix: GET /ftp/ returns directory listing with sensitive artifacts' });
  const f = findings.add(dir, {
    title: 'Sensitive data exposure via /ftp/ directory listing',
    cwe: 'CWE-548',
    cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    assets: ['juice-shop'],
    summary: 'GET /ftp/ returns a directory listing exposing incident-support.kdbx.',
    evidence: [e1.id],
    // REP-02: standard sections + PoC citing stored evidence so the
    // draft->validated flip passes the findings-standard gate.
    description: 'GET /ftp/ lists the incident-support.kdbx password vault to unauthenticated clients.',
    poc: ['GET /ftp/ served the vault file [' + e1.id + ']'],
    impact: { demonstrated: ['The vault file was served at 200 OK without authentication.'] },
    remediation: ['Auth-protect or remove the /ftp/ directory listing.'],
  });
  findings.setStatus(dir, f.id, 'validated');
  graph.build(dir);
  return { dir, f };
}

test('compile: with an objective+finding graph, the client report gains an Attack Path table (one row per hop)', () => {
  const { dir, f } = makeJuiceShop(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-')));
  const r = compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert.match(txt, /## \d+\. Attack Path/, 'Attack Path section heading present');
  const sec = txt.split(/## \d+\. Attack Path/)[1];
  assert.match(sec, /\| AST-001 /, 'first hop leaves the in-scope foothold asset AST-001');
  assert.match(sec, /\| H-1 /, 'a hop carries the /ftp/ finding (REP-01 severity-letter id)');
  assert.match(sec, /credentials/, 'path terminates at the objective label');
});

test('REGRESSION (dogfood 2026-10-05): graph built at mapped (no findings) is refreshed at report.compile so the Attack Path still carries the finding', () => {
  // Real lifecycle order: the graph is built at `mapped` BEFORE any finding
  // exists, then testing/validating create the finding. If report.compile reads
  // the stale mapped-time graph, the Attack Path has no finding hop. compile
  // must rebuild the graph from the current register.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-order-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'reporting' }, '\n# STATE\n'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 juice-shop (lab, ports 3000)\n\n## Out of Scope\n\n- _tbc_');
  fs.writeFileSync(path.join(dir, 'PROJECT.md'),
    '---\nobjective: credentials\ncrown_artifact: incident-support.kdbx\n---\n\n# lab\n');
  graph.build(dir); // mapped-time build: NO findings yet → finding-less graph
  // testing/validating: finding created AFTER the graph was built
  const evSrc = path.join(dir, 'pre.txt');
  fs.writeFileSync(evSrc, '=== GET /ftp/ ===\nincident-support.kdbx\n');
  const e1 = evidence.store(dir, evSrc, { note: 'pre-fix: GET /ftp/ directory listing' });
  const f = findings.add(dir, {
    title: 'Sensitive data exposure via /ftp/ directory listing',
    cwe: 'CWE-548',
    cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    assets: ['juice-shop'],
    summary: 'GET /ftp/ exposes incident-support.kdbx.',
    evidence: [e1.id],
    // REP-02: standard sections + PoC citing stored evidence so the
    // draft->validated flip passes the findings-standard gate.
    description: 'GET /ftp/ lists the incident-support.kdbx password vault to unauthenticated clients.',
    poc: ['GET /ftp/ served the vault file [' + e1.id + ']'],
    impact: { demonstrated: ['The vault file was served at 200 OK without authentication.'] },
    remediation: ['Auth-protect or remove the /ftp/ directory listing.'],
  });
  findings.setStatus(dir, f.id, 'validated');
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert.match(txt, /## \d+\. Attack Path/, 'Attack Path section present');
  const sec = txt.split(/## \d+\. Attack Path/)[1] || '';
  assert.match(sec, /\| H-1 /, 'Attack Path carries the finding despite the graph predating it');
});

test('compile: with an objective, the client report gains a Defensive Implications section naming the chokepoints', () => {
  const { dir, f } = makeJuiceShop(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-')));
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert.match(txt, /## \d+\. Defensive Implications/, 'Defensive Implications heading present');
  assert.match(txt, /chokepoint/i, 'section names the chokepoint concept');
  assert.match(txt, /H-1/, 'chokepoint list includes the /ftp/ finding (severity-letter id)');
});

test('compile: with NO objective (plain fixture), the Attack Path and Defensive Implications sections are omitted entirely', () => {
  const dir = tmpEngagement('reporting');
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert(!txt.match(/Attack Path/, 'no objective → no Attack Path section (not a placeholder)'));
  assert(!txt.match(/Defensive Implications/, 'no objective → no Defensive Implications section'));
  // baseline structure still intact
  assert.match(txt, /## 4\. Compliance Mapping/, 'existing sections retain their numbering');
});

test('verifyReport: passes when the attack path cites only registered findings and a named objective', () => {
  const { dir } = makeJuiceShop(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-')));
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  fs.writeFileSync(file, stripReporterPlaceholders(file));
  const v = report.verifyReport(dir);
  assert.equal(v.ok, true, 'in-sync graph-backed report passes the gate');
  assert.equal(v.error, null);
});

test('verifyReport: refuses an attack path that cites a finding absent from the register', () => {
  const { dir } = makeJuiceShop(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-')));
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  let t = fs.readFileSync(file, 'utf8');
  // Scope the tamper to the Attack Path section (the Findings table appears
  // earlier and would be hit first by a plain document-wide replace).
  const apStart = t.indexOf('## ');
  const apIdx = t.indexOf('## ');
  const apSection = t.slice(t.indexOf('## '));
  // Find the Attack Path heading precisely.
  const hp = t.search(/## \d+\. Attack Path/);
  const nxt = t.search(/## \d+\. Defensive Implications/, hp);
  const seg = t.slice(hp, nxt > hp ? nxt : hp + 400);
  const m = seg.match(/\| H-1 /);   // the /ftp/ hop (REP-01 severity-letter id)
  assert.ok(m, 'a finding hop exists in the Attack Path to tamper with');
  t = t.replace(seg, seg.replace(m[0], '| F-999 |'));
  fs.writeFileSync(file, t);
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'attack path citing an unregistered finding is refused');
  assert.match(v.error, /F-999/, 'the refusal names the unregistered finding');
});

test('verifyReport: refuses an attack path with no objective named in the report', () => {
  const { dir } = makeJuiceShop(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-')));
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  // fill the prose so the placeholder scan is satisfied before the objective check
  fs.writeFileSync(file, stripReporterPlaceholders(file));
  let t = fs.readFileSync(file, 'utf8');
  // baseline names the objective in the Attack Path section
  assert.match(t, /\*\*Objective:\*\* credentials/, 'baseline Attack Path names the objective');
  // strip the declared objective label -> verify must refuse
  t = t.replace(/\*\*Objective:\*\* credentials/, '**Objective:** unregistered-asset');
  fs.writeFileSync(file, t);
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'attack path section without the declared objective is refused');
  assert.match(v.error, /objective/i, 'the refusal names the objective problem');
});

test('verifyReport: refuses an attack-path node that is not in scope', () => {
  const { dir, f } = makeJuiceShop(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-arp-')));
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  let t = fs.readFileSync(file, 'utf8');
  // Replace the AST-001 hop with an out-of-scope asset id.
  assert.match(t, /\| AST-001 /, 'baseline first hop is the in-scope asset');
  t = t.replace(/\| AST-001 /, '| OUTSIDE-ASSET |');
  fs.writeFileSync(file, t);
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'attack path node outside the scope is refused');
  assert.match(v.error, /OUTSIDE-ASSET/, 'the refusal names the out-of-scope node');
});

test('verifyReport refuses a fresh (unfilled) client report — reporter TODO placeholders remain', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  const r = compiledClient(dir);
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'a just-compiled report still carries the _TODO: reporter placeholders');
  assert.match(v.error, /placeholder|TODO/i, 'error names the placeholder problem');
});

test('verifyReport passes a filled-in report (no TODO/FIXME/REDACTED remain) with a matching table', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledClient(dir);
  // the reporter agent has filled the prose; simulate by stripping the markers
  const file = path.join(dir, 'report', 'REPORT.md');
  fs.writeFileSync(file, stripReporterPlaceholders(file));
  const v = report.verifyReport(dir);
  assert.equal(v.ok, true, 'filled prose + matching table → gate passes');
  assert.equal(v.error, null, 'no error when the report is clean and in sync');
});

// ---------- 2. findings-table vs register divergence (brief 1.6) ----------

test('verifyReport refuses when the report table lists a finding the register has no entry for', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  // a "finding" that exists nowhere in the register (tampered / hallucinated row)
  const t = fs.readFileSync(file, 'utf8');
  const idx = t.indexOf('| L-1 |');
  assert.ok(idx > -1, 'found the real L-1 row to anchor the edit');
  fs.writeFileSync(file, t.replace(`\n| L-1 |`, '\n| F-999 | Phantom finding | CWE-9999 | 1.0 | Low | validated |\n| L-1 |'));
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'a report row with no register backing must be refused');
  assert.match(v.error, /F-999/, 'the refusal names the offending finding id');
});

test('verifyReport refuses when a reportable finding is missing from the report table', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  let t = fs.readFileSync(file, 'utf8');
  t = t.replace(/\| L-1 \|.*\n?/, '');   // drop the only finding row from the table
  fs.writeFileSync(file, t);
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'a register finding absent from the table must be refused');
  assert.match(v.error, /L-1/, 'the refusal names the missing finding id');
});

test('verifyReport refuses on a severity divergence between the report and the register', () => {
  const dir = tmpEngagement();
  addValidated(dir, HIGH);
  storeEvidence(dir);
  compiledClient(dir);
  const file = path.join(dir, 'report', 'REPORT.md');
  const t0 = fs.readFileSync(file, 'utf8');
  // the register says Critical (9.8); the (edited) report says Low → divergence
  assert.match(t0, /\| C-1 \|.+Critical/, 'baseline row carries the computed Critical severity');
  fs.writeFileSync(file, t0.replace(/\| C-1 \|\s*[^|]*\|[^|]*\|[^|]*\| Critical /, '| C-1 |  |  |  | Low '));
  const v = report.verifyReport(dir);
  assert.equal(v.ok, false, 'a report whose severity disagrees with the register must be refused');
  assert.match(v.error, /C-1/, 'the refusal names the finding');
  assert.match(v.error, /severity/i, 'the refusal names the severity divergence');
});

test('verifyReport passes when the report and register agree (list and severity)', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  addValidated(dir, HIGH);
  storeEvidence(dir);
  compiledClient(dir);
  // fill the prose so the placeholder scan is satisfied
  const file = path.join(dir, 'report', 'REPORT.md');
  fs.writeFileSync(file, stripReporterPlaceholders(file));
  const v = report.verifyReport(dir);
  assert.equal(v.ok, true, 'in-sync report (two findings, severities copied by the sdk) passes');
  assert.equal(v.error, null);
});

test('verifyReport throws when no compiled report exists at the engagement (fail-closed)', () => {
  const dir = tmpEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  // nothing has been compiled; report/ is absent
  assert.throws(() => report.verifyReport(dir), /no compiled report|report\/REPORT\.md/i,
    'verifyReport must refuse to "pass" a non-existent report');
});
// --- BOX-04: box level rendered from the structured config.yaml field (plan 05-03) ---

test('compile: client report renders the box level read from config.yaml (not recovered from prose)', () => {
  const dir = tmpEngagement('reporting');
  addValidated(dir, LOW);
  storeEvidence(dir);
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'box: white\n');
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  const sec = txt.split(/## \d+\. Scope & Methodology/)[1] || '';
  assert.match(sec, /box level/i, 'Scope & Methodology names the box level');
  assert.match(sec, /white/i, 'box level value (white) rendered from the structured field');
});

test('compile: box unset (no config.yaml) compiles and renders a deterministic not-recorded marker', () => {
  const dir = tmpEngagement('reporting');
  addValidated(dir, LOW);
  storeEvidence(dir);
  // no config.yaml written → box is the null un-scoped sentinel
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  const sec = txt.split(/## \d+\. Scope & Methodology/)[1] || '';
  assert.match(sec, /box level/i, 'box level line present even when unset');
  assert.match(sec, /not recorded/i, 'unset box renders a deterministic not-recorded marker');
});

// ---------- Phase 20 (EVID-01, plan 20-01): Step N + figure + caption interleave ----------
//
// Findings whose evidence records carry a screenshot render the client-standard
// reproduction interleave: 'Step N' prose block + markdown image (relative to
// the report location) + 'What to look at:' caption line. Findings with NO
// figure evidence must render without Step blocks (the invariant pinned by the
// tests below). The former exact-output byte-pin (PINNED_NO_FIGURE_REPORT) was
// removed in 36-01: it described the pre-v0.18 legacy finding-block shape
// (Attack narrative / Evidence / Remediation placeholder lanes) that the
// REP-02 standard renderer no longer produces, and no test referenced it.

// minimal 1x1 PNG — the "figure" for figure-bearing evidence records
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
  + '0000000d4944415478da6360000002000155a2b6ee0000000049454e44ae426082',
  'hex'
);

// same fixture as tmpEngagement() but a FIXED dir name (the report title embeds
// the basename — the byte-pin needs it deterministic) and a TS normalizer that
// folds the per-store timestamp inside evidence paths.
function pinnedEngagement() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-pin-'));
  const dir = path.join(parent, 'fixed-eng');
  fs.mkdirSync(dir, { recursive: true });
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

function normalizeStoreTimestamps(t) {
  return t.replace(/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-/g, 'TS-');
}

function putFigureEvidence(dir, name, opts = {}) {
  const src = path.join(dir, name);
  fs.writeFileSync(src, `replay capture ${name}\n`);
  const fig = path.join(dir, `${name}.png`);
  fs.writeFileSync(fig, TINY_PNG);
  return evidence.store(dir, src, { screenshot: fig, caption: opts.caption });
}

test('EVID-01 pin: a finding with NO figure evidence compiles without Step blocks (post-REP-02 standard body)', () => {
  const dir = pinnedEngagement();
  addValidated(dir, LOW);
  storeEvidence(dir);
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  // the single validated finding is present with correct severity/status
  assert.match(
    txt,
    /\| L-1 \| Verbose server banner \| CWE-200 \| 3\.1 \| Low \| validated \|/,
    'findings table carries the single validated finding');
  assert.match(
    txt,
    /### L-1 Verbose server banner — Low \(CVSS 3\.1\)/,
    'finding body heading present');
  // no figure evidence → no Step blocks (the pre-20 invariant: figure work
  // must not alter the finding body when no figures are cited)
  assert.doesNotMatch(txt, /\*\*Step 1\./, 'no figure → no step blocks');
  // REP-02: the standard body renders the mandatory sections
  assert.match(
    txt,
    /Apply the control for Verbose server banner\./,
    'standard-body Remediation rendered');
  assert.match(
    txt,
    /Current status: Open \(register state: validated\)/,
    'standard-body Retest / Validation rendered');
  // structure: section numbering intact
  assert.match(txt, /## 4\. Compliance Mapping/, 'existing sections retain their numbering');
});

test('EVID-01: a screenshot evidence record renders Step N + relative image link + What to look at caption', () => {
  const dir = pinnedEngagement();
  const e1 = putFigureEvidence(dir, 'replay.txt', { caption: 'the admin panel rendered as the tester' });
  addValidated(dir, { ...LOW, evidence: [e1.id] });
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert.match(txt, /\*\*Step 1\.\*\* the admin panel rendered as the tester/,
    'Step prose block carries the caption');
  const m = txt.match(/!\[Step 1 — (E-[0-9a-f]{8})\]\(([^)]+)\)/);
  assert.ok(m, 'markdown image link for the figure (alt text names the step + evidence id)');
  assert.match(m[2], /^\.\.\/evidence\/figures\//, 'link is relative to the emitted report location');
  assert.ok(fs.existsSync(path.resolve(dir, 'report', m[2])), `linked figure exists on disk: ${m[2]}`);
  assert.match(txt, /\*\*What to look at:\*\* the admin panel rendered as the tester/,
    'the what-to-look-at line quotes the caption');
  // interleave position: inside the finding body, before the Remediation prose.
  // REP-02 standard bodies carry no legacy '## Evidence' section, so the figure
  // step now interleaves between the Summary placeholder and the Remediation line.
  const iStep = txt.indexOf('**Step 1.**');
  const iRem = txt.indexOf('**Remediation.**');
  assert.ok(iStep > -1 && iRem > iStep,
    'the step block is inside the finding body and precedes the Remediation prose');
  assert.doesNotMatch(txt, /\*\*Step 2\./, 'a single figure renders exactly one step');
});

test('EVID-01: figures number Step 1..N in the finding citation order; text-only records do not consume step numbers', () => {
  const dir = pinnedEngagement();
  const plainSrc = path.join(dir, 'plain.txt');
  fs.writeFileSync(plainSrc, 'text-only capture');
  const ePlain = evidence.store(dir, plainSrc);
  const e1 = putFigureEvidence(dir, 'one.txt', { caption: 'first figure' });
  const e2 = putFigureEvidence(dir, 'two.txt', { caption: 'second figure' });
  addValidated(dir, { ...LOW, evidence: [ePlain.id, e1.id, e2.id] });
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert.match(txt, /\*\*Step 1\.\*\* first figure/);
  assert.match(txt, /\*\*Step 2\.\*\* second figure/);
  const i1 = txt.indexOf('**Step 1.**');
  const i2 = txt.indexOf('**Step 2.**');
  assert.ok(i1 > -1 && i2 > i1, 'steps render in citation order');
  assert.match(txt, /!\[Step 2 — E-[0-9a-f]{8}\]/, 'both figures are linked');
  assert.equal((txt.match(/\*\*What to look at:\*\*/g) || []).length, 2, 'one what-to-look-at line per step');
});

test('EVID-01: a screenshot stored without a caption renders a deterministic generic caption', () => {
  const dir = pinnedEngagement();
  const e1 = putFigureEvidence(dir, 'replay.txt');
  assert.equal(e1.caption, null);
  addValidated(dir, { ...LOW, evidence: [e1.id] });
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  const generic = /terminal capture E-[0-9a-f]{8} \(no caption recorded\)/;
  assert.match(txt, new RegExp(`\\*\\*Step 1\\.\\*\\* ${generic.source}`),
    'step prose falls back to a deterministic generic caption');
  assert.match(txt, new RegExp(`\\*\\*What to look at:\\*\\* ${generic.source}`),
    'what-to-look-at falls back to the same generic caption');
});

// ---------- Phase 20 (EVID-01, plan 20-02): host-lane figure tools ----------
//
// tools/termshot.py + tools/annotate_term.py are HOST tools (lane B, ADR-014):
// the sdk never imports them and they add no runtime dependency. What the
// suite CAN pin structurally: --help exits 0 WITHOUT Pillow installed (the
// probe-and-instruct resolution must sit after argument parsing) and names
// the dependency set; the sources stay GENERIC (no engagement-root-derived
// defaults, no codenames, no absolute paths) and every write derives from
// the tool's --out argument. Live behavior is proven by the lab transcript
// recorded in the plan SUMMARY.

const { spawnSync } = require('node:child_process');
const REPO_ROOT = path.join(__dirname, '..', '..');
const TERMSHOT = path.join(REPO_ROOT, 'tools', 'termshot.py');
const ANNOTATE = path.join(REPO_ROOT, 'tools', 'annotate_term.py');

// python3 that may lack PIL — exactly the host the probe-and-instruct path
// must still serve a working --help for.
function python3Available() {
  const r = spawnSync('python3', ['-c', 'print(1)'], { encoding: 'utf8' });
  return !(r.error);
}

test('20-02 structural: termshot.py --help exits 0 (without Pillow) and names its dependency set', { skip: python3Available() ? false : 'python3 not on host' }, () => {
  const r = spawnSync('python3', [TERMSHOT, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `--help must exit 0 (stderr: ${r.stderr})`);
  const help = r.stdout;
  assert.match(help, /--run/, 'usage shows the command flag');
  assert.match(help, /--out/, 'usage shows the output-dir flag');
  for (const dep of [/Pillow/, /Xvfb/, /xterm/, /xdotool/]) {
    assert.match(help, dep, `--help names dependency ${dep}`);
  }
});

test('20-02 structural: annotate_term.py --help exits 0 (without Pillow) and names its dependency set', { skip: python3Available() ? false : 'python3 not on host' }, () => {
  const r = spawnSync('python3', [ANNOTATE, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `--help must exit 0 (stderr: ${r.stderr})`);
  const help = r.stdout;
  assert.match(help, /--png/, 'usage shows the input flag');
  assert.match(help, /--match/, 'usage shows the match flag');
  for (const dep of [/Pillow/, /tesseract/]) {
    assert.match(help, dep, `--help names dependency ${dep}`);
  }
});

test('20-02 structural: both tools are generic — every write derives from --out; no engagement-root or codename defaults', () => {
  const term = fs.readFileSync(TERMSHOT, 'utf8');
  const ann = fs.readFileSync(ANNOTATE, 'utf8');
  for (const [name, src] of [['termshot.py', term], ['annotate_term.py', ann]]) {
    assert.doesNotMatch(src, /os\.path\.dirname\(os\.path\.dirname/, `${name}: no engagement-root-derived default output path`);
    assert.doesNotMatch(src, /\/home\/|\/Users\/|\bwritelines?\(['"]\//, `${name}: no absolute-path writes`);
  }
  // genericity pinned positively: the shipped defaults are repo-generic, not
  // engagement- or client-derived labels (the pre-commit guard is the
  // denylist backstop; the suite pins the generic shape).
  assert.match(term, /'operator@pensieve:lab\$ '/, 'termshot ships a generic prompt default');
  assert.match(term, /'termshot'/, 'termshot ships a generic window title');
  // termshot writes: capture png, sidecar .cmd.txt, and the temp script all
  // join out_dir; TERM_SHOT_DIR env is honored for the --out default.
  assert.match(term, /TERM_SHOT_DIR/, 'TERM_SHOT_DIR env honored');
  assert.match(term, /script_path = os\.path\.join\(out_dir,/, 'temp script lives in --out');
  assert.match(term, /out_png = os\.path\.join\(out_dir,/, 'capture png derives from --out');
  assert.match(term, /args\.name \+ '\.cmd\.txt'/, 'cmd.txt sidecar derives from --out');
  // annotate writes: annotated png, pristine .orig.png backup, tesseract tsv
  // all derive from the OUTPUT png path.
  assert.match(ann, /im\.save\(out_png\)/, 'annotated image written to the out path');
  assert.match(ann, /shutil\.copyfile\(src_png, orig\)/, 'pristine backup derives from the out path');
  assert.match(ann, /tsv_path = out_png \+ '\.tsv'/, 'tesseract tsv derives from the out path');
});

// ---------- Phase 20 (EVID-01, plan 20-02): report.compile --deliverable-dir ----------
//
// The deliverable folder is the CLIENT handoff package assembled by COPY from
// the engagement (the repo stays the source of truth — nothing moves):
//   <dir>/README.md   auto-README (engagement id, date, status, clientlist
//                     progress digest, findings counts, figures manifest)
//   <dir>/workbook/   clientlist.export output — PRESENT only when a
//                     clientlist snapshot exists
//   <dir>/sheets/     per-sheet markdown status tables (same condition)
//   <dir>/figures/    every evidence screenshot, named <evidence-id>.<ext>

const clientlist = require('../../src/pensieve-sdk/lib/clientlist.cjs');

function clientlistFixture(dir) {
  const csv = path.join(dir, 'checklist.csv');
  fs.writeFileSync(csv,
    'No,Scenario,Result,Evidence,Notes\n' +
    '1,Verify TLS certificate validation on the public endpoint,,,\n' +
    '2,Confirm the administrative console is not internet-exposed,,,\n');
  const imp = clientlist.importWorkbook(dir, { file: csv });
  clientlist.write(dir, {
    slug: imp.slug, id: 'CR-0-1', tier: 'no_done',
    done: 'reviewed endpoint config; certificate validation is enforced',
  });
  return imp;
}

test('20-02 deliverable: assembles README/workbook/sheets/figures with COPY semantics (sources stay in place)', () => {
  const dir = pinnedEngagement();
  const imp = clientlistFixture(dir);
  const e1 = putFigureEvidence(dir, 'replay.txt', { caption: 'the red-boxed command output' });
  addValidated(dir, { ...LOW, evidence: [e1.id] });
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-deliv-'));
  const pkgDir = path.join(parent, 'client-package'); // deliberately NOT created
  const r = report.compile(dir, { deliverableDir: pkgDir });
  assert.ok(r.deliverable, 'compile result carries the deliverable block');

  // README.md — engagement id, status, findings + clientlist digest, manifest
  const readme = fs.readFileSync(path.join(pkgDir, 'README.md'), 'utf8');
  assert.match(readme, /fixed-eng/, 'README names the engagement id');
  assert.match(readme, /reporting/, 'README carries the engagement status');
  assert.match(readme, new RegExp(`${imp.slug} 1/2 answered`), 'README carries the clientlist progress digest');
  assert.match(readme, /1 reportable/, 'README carries the findings count');
  assert.match(readme, new RegExp(`- ${e1.id}\\.png — the red-boxed command output \\(cited by L-1\\)`),
    'figures manifest line: evidence id, caption, citing finding');

  // workbook/ — the updated client checklist export
  const wb = fs.readFileSync(path.join(pkgDir, 'workbook', 'checklist-updated.csv'), 'utf8');
  assert.match(wb, /certificate validation is enforced/, 'workbook export carries the written verdict');

  // sheets/ — per-sheet status table
  const sheet = fs.readFileSync(path.join(pkgDir, 'sheets', `${imp.slug}--checklist.md`), 'utf8');
  assert.match(sheet, /Verify TLS certificate validation/, 'sheet table lists the scenario');
  assert.match(sheet, /No \(done: reviewed endpoint config/, 'sheet table renders the no_done verdict');
  assert.match(sheet, /not answered/, 'untouched row is visibly not answered (never fabricated coverage)');

  // figures/ — the evidence screenshot, named <evidence-id>.<ext>
  const fig = path.join(pkgDir, 'figures', `${e1.id}.png`);
  assert.ok(fs.existsSync(fig), 'figure collected as <evidence-id>.png');
  const engFig = pathsResolveFig(dir, e1);
  assert.deepEqual(fs.readFileSync(fig), fs.readFileSync(engFig), 'collected figure is byte-identical to the ledger copy');

  // COPY semantics — the engagement (source of truth) is untouched
  assert.ok(fs.existsSync(engFig), 'engagement figure still in place (copied, not moved)');
  assert.ok(fs.existsSync(path.join(dir, 'report', 'REPORT.md')), 'the report itself stays in the engagement');
  const pristine = fs.readFileSync(path.join(dir, 'clientlist', 'source', 'checklist.csv'), 'utf8');
  assert.doesNotMatch(pristine, /certificate validation is enforced/, 'pristine clientlist copy untouched by the export');
  assert.equal(clientlist.progressDigest(dir), `${imp.slug} 1/2 answered (no_done 1, no_na 0, yes 0, blocked 0, untouched 1)`);
});

function pathsResolveFig(dir, rec) {
  // engagement figure path recorded at put time (engagement-relative)
  const pathMod = require('node:path');
  return pathMod.resolve(dir, rec.screenshot);
}

test('20-02 deliverable: no clientlist -> README + figures only (workbook/ and sheets/ omitted)', () => {
  const dir = pinnedEngagement();
  const e1 = putFigureEvidence(dir, 'replay.txt', { caption: 'figure without any checklist' });
  addValidated(dir, { ...LOW, evidence: [e1.id] });
  const pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-deliv-none-'));
  const r = report.compile(dir, { deliverableDir: pkgDir });
  assert.ok(r.deliverable, 'deliverable block present');
  assert.ok(fs.existsSync(path.join(pkgDir, 'README.md')), 'README assembled');
  assert.ok(fs.existsSync(path.join(pkgDir, 'figures', `${e1.id}.png`)), 'figure collected');
  assert.equal(fs.existsSync(path.join(pkgDir, 'workbook')), false, 'no clientlist -> no workbook/ (documented shape)');
  assert.equal(fs.existsSync(path.join(pkgDir, 'sheets')), false, 'no clientlist -> no sheets/ (documented shape)');
  const readme = fs.readFileSync(path.join(pkgDir, 'README.md'), 'utf8');
  assert.match(readme, /none imported/i, 'README states no clientlist was imported');
});

test('20-02 CLI: report.compile --deliverable-dir works end-to-end; strict args refuse a typo\'d flag', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-rep-cli-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const { execFileSync } = require('node:child_process');
  const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
  // refusals still print the JSON envelope but exit 1 — parse either way
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }));
    } catch (e) {
      return JSON.parse(e.stdout);
    }
  };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home]).data.path;
  const src = path.join(home, 'capture.txt');
  fs.writeFileSync(src, 'replay capture\n');
  const fig = path.join(home, 'shot.png');
  fs.writeFileSync(fig, TINY_PNG);
  const put = run(['evidence.put', '--engagement', dir, src, '--screenshot', fig, '--caption', 'cli caption']);
  run(['findings.add', '--engagement', dir, '--title', 'Verbose server banner', '--cwe', 'CWE-200',
    '--cvss', 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N', '--assets', 'AST-001',
    '--summary', 'Server header leaks version.', '--evidence', put.data.id,
    // REP-02: a validated finding must carry the mandatory standard sections
    // (title/assets are auto; the rest must be supplied or the status flip
    // is refused by the findings-standard gate).
    '--description', 'Server header leaks version. (independent replay confirmed the root cause.)',
    '--poc', 'replay confirmed the condition [' + put.data.id + ']',
    '--impact-demonstrated', 'Server header leaks version.',
    '--remediation', 'Suppress or mask the version banner.']);
  writeValidationRecord(dir, 'L-1', 'CWE-200');   // Phase 21 VAL-01 gate
  const statusOut = run(['findings.status', '--engagement', dir, 'L-1', 'validated']);
  assert.equal(statusOut.ok, true, 'draft->validated passes once the record is complete');
  const pkg = path.join(home, 'client-pkg');
  const r = run(['report.compile', '--engagement', dir, '--deliverable-dir', pkg]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(fs.existsSync(path.join(pkg, 'README.md')), 'CLI deliverable README written');
  assert.ok(fs.existsSync(path.join(pkg, 'figures', `${put.data.id}.png`)), 'CLI deliverable figure collected');
  // strict args: a typo'd deliverable flag must refuse, not silently drop
  const bad = run(['report.compile', '--engagement', dir, '--deliverable-dur', pkg]);
  assert.equal(bad.ok, false, 'typo\'d flag refuses the whole verb');
  assert.match(bad.error, /--deliverable-dur\b/, 'the unknown flag is named');
  assert.match(bad.error, /--deliverable-dir/, 'the accepted set lists the new flag');
  assert.match(bad.error, /--variant/, 'the accepted set keeps the pre-existing flags');
});

// ---------- Phase 22 (RETEST-01, plan 22-01): Retest verdict flips ----------
//
// Upgrades flip verdicts BOTH ways: retested_pass = the fix HELD (fixed) and
// retested_fail = still vulnerable (retained) — both gate-passing statuses.
// The client report gains a 'Retest Verdict Flips' section WHEN (and only
// when) any finding carries a retested_* status: both lists with counts, the
// explicit both-directions statement, and the one-line rule that a WORSE
// post-upgrade finding is a NEW registration (never an overwrite). Reports
// without retested findings render byte-identically (pinned).

function addRetested(dir, spec, verdict) {
  const rec = addValidated(dir, spec);
  const ev = storeEvidence(dir, `retest-${rec.id}-${verdict}.txt`);
  findings.retestRequest(dir, rec.id);
  findings.retestRecord(dir, rec.id, { verdict, evidence: [ev.id] });
  return rec;
}

test('22-01 flip summary: retested_pass + retested_fail render both lists with counts, the both-ways statement, and the worse=new-finding rule', () => {
  const dir = tmpEngagement('reporting');
  addRetested(dir, HIGH, 'pass');    // C-1 fixed — the fix held
  addRetested(dir, LOW, 'fail');     // L-1 retained — still vulnerable
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  assert.match(txt, /## \d+\. Retest Verdict Flips/, 'flip section heading present');
  const sec = txt.split(/## \d+\. Retest Verdict Flips/)[1].split(/## \d+\. /)[0];
  // BOTH directions listed with counts
  assert.match(sec, /Fixed.*retested_pass.*1/s, 'fixed list carries its count');
  assert.match(sec, /Retained.*retested_fail.*1/s, 'retained list carries its count');
  assert.match(sec, /C-1 SQL injection in login/, 'fixed list names the retested_pass finding');
  assert.match(sec, /L-1 Verbose server banner/, 'retained list names the retested_fail finding');
  // verdicts flip both ways — stated explicitly, fixes are not the only outcome
  assert.match(sec, /BOTH directions/i, 'the section states verdicts flip both ways');
  // the one-line worse-registration rule
  assert.match(sec, /new finding/i, 'the worse-outcome rule is stated');
  assert.match(sec, /never overwritten/i, 'the rule says worse findings are never overwritten');
});

test('22-01 flip summary: section sits AFTER the findings summary and before compliance mapping', () => {
  const dir = tmpEngagement('reporting');
  addRetested(dir, HIGH, 'pass');
  addRetested(dir, LOW, 'fail');
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  const iFindings = txt.search(/## \d+\. Findings\n/);
  const iFlips = txt.search(/## \d+\. Retest Verdict Flips/);
  const iCompliance = txt.search(/## \d+\. Compliance Mapping/);
  assert.ok(iFindings > -1 && iFlips > iFindings, 'flip section renders after the findings summary');
  assert.ok(iCompliance > iFlips, 'flip section renders before compliance mapping');
});

test('22-01 flip summary: one direction only still renders BOTH lists (empty list says none)', () => {
  const dir = tmpEngagement('reporting');
  addRetested(dir, HIGH, 'pass');   // every retest held — no retained findings
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  const sec = txt.split(/## \d+\. Retest Verdict Flips/)[1].split(/## \d+\. /)[0];
  assert.match(sec, /C-1 /, 'the fixed list renders');
  assert.match(sec, /retested_fail/i, 'the retained direction is still shown');
  assert.match(sec, /0|none/i, 'the empty retained list is visibly empty, not omitted');
});

test('22-01 pin: a report with NO retested findings omits the flip section — numbering unshifted (post-REP-02 standard body)', () => {
  const dir = pinnedEngagement();
  addValidated(dir, LOW);           // validated only — no retest lane
  storeEvidence(dir);
  compiledClient(dir);
  const txt = fs.readFileSync(path.join(dir, 'report', 'REPORT.md'), 'utf8');
  // no retested findings → flip section omitted, numbering unshifted
  assert.doesNotMatch(txt, /Retest Verdict Flips/,
    'the flip section does not render without retested findings');
  assert.match(txt, /## 4\. Compliance Mapping/, 'section numbering unshifted (4 = compliance, not 5)');
  assert.match(txt, /## 5\. Appendix/, 'appendix stays at 5');
  assert.match(txt, /\| L-1 \| Verbose server banner \|/, 'the single finding is present');
});
