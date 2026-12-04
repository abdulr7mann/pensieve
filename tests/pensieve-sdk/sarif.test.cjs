'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const sarif = require('../../src/pensieve-sdk/lib/sarif.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-sarif-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence', 'raw'), { recursive: true });
  return dir;
}

function seed(dir) {
  const evSrc = path.join(dir, 'replay-complete.txt');
  fs.writeFileSync(evSrc, 'independent replay: broken access control\n');
  const ev = evidence.store(dir, evSrc);
  // REP-02: the validated finding must carry the five mandatory standard
  // sections and a PoC that cites stored evidence inline.
  const f = findings.add(dir, {
    title: 'Broken Object Level Authorization on /api/v1/accounts/{id}',
    cwe: 'CWE-639',
    cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    assets: ['AST-001'],
    summary: 'Cross-tenant read+write.',
    evidence: [ev.id],
    description: "Independent replay confirmed cross-tenant read+write via the /api/v1/accounts endpoint.",
    poc: ['replay confirmed the condition [' + ev.id + ']'],
    impact: { demonstrated: ["An authenticated user can read other users' accounts."] },
    remediation: ['Enforce per-tenant ownership checks on every account resource route.'],
  });
  findings.setStatus(dir, f.id, 'validated');
  const d = findings.add(dir, {
    title: 'Weak password policy', cwe: 'CWE-521',
    cvss_vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N',
    assets: ['AST-001'], summary: 'still draft',
  });
  return { validated: f, draft: d };
}

test('export produces SARIF 2.1.0 with driver, rules and results', () => {
  const dir = tmpEng();
  seed(dir);
  const log = sarif.buildSarif(findings.list(dir), { engagement: 'test-eng' });
  assert.equal(log.version, '2.1.0');
  assert.ok(log.$schema.includes('sarif-2.1.0'));
  const run = log.runs[0];
  assert.equal(run.tool.driver.name, 'PENSIEVE');
  assert.equal(run.tool.driver.rules.length, 1);
  assert.equal(run.results.length, 1);
});

test('severity maps to SARIF levels (critical/high=error, medium=warning, low=note)', () => {
  assert.equal(sarif.levelFor('Critical'), 'error');
  assert.equal(sarif.levelFor('High'), 'error');
  assert.equal(sarif.levelFor('Medium'), 'warning');
  assert.equal(sarif.levelFor('Low'), 'note');
  assert.equal(sarif.levelFor('None'), 'none');
});

test('result carries ruleId, message, cwe relationship and evidence fingerprint', () => {
  const dir = tmpEng();
  const { validated } = seed(dir);
  const log = sarif.buildSarif(findings.list(dir), { engagement: 'x' });
  const res = log.runs[0].results[0];
  assert.equal(res.ruleId, validated.id);
  assert.match(res.message.text, /BOLA|Object Level/i);
  assert.equal(res.level, 'error');
  const rule = log.runs[0].tool.driver.rules[0];
  assert.ok(JSON.stringify(rule).includes('CWE-639'));
  assert.ok(res.partialFingerprints['pensieve/cvss'], 'cvss fingerprint present');
});

test('export includes only validated findings by default; drafts excluded', () => {
  const dir = tmpEng();
  seed(dir);
  const log = sarif.buildSarif(findings.list(dir, { status: 'validated' }), { engagement: 'x' });
  assert.equal(log.runs[0].results.length, 1);
});

// ---------- M1: SARIF ingest lane (tool-native SARIF -> DRAFT findings; ingest is not a verdict) ----------

test('parseSarif round-trips our own export (cwe/vector/title survive)', () => {
  const rows = [
    { id: 'F-001', title: 'Exposed FTP directory', cwe: 'CWE-548',
      cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N', cvss_score: 5.3,
      severity: 'Medium', status: 'validated', assets: ['AST-001'], evidence: [] },
    { id: 'F-002', title: 'Broken auth', cwe: 'CWE-287',
      cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', cvss_score: 9.8,
      severity: 'Critical', status: 'validated', assets: ['AST-001'], evidence: [] },
  ];
  const parsed = sarif.parseSarif(sarif.buildSarif(rows, { engagement: 'x' }));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].cwe, 'CWE-548');
  assert.equal(parsed[0].cvss_vector, 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N');
  assert.match(parsed[0].title, /Exposed FTP/);
  assert.match(parsed[0].summary, /PENSIEVE/); // provenance: tool name recorded
});

test('parseSarif handles external (semgrep-style) logs and skips pass/notApplicable', () => {
  const external = {
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'semgrep', rules: [
        { id: 'python.lang.security.audit.dangerous-subprocess-use',
          shortDescription: { text: 'subprocess with shell=True' },
          properties: { cwe: 'CWE-78' } },
      ] } },
      results: [
        { ruleId: 'python.lang.security.audit.dangerous-subprocess-use', level: 'warning',
          message: { text: 'shell=True on user input' } },
        { ruleId: 'python.lang.security.audit.dangerous-subprocess-use', kind: 'pass',
          message: { text: 'clean call' } },
        { ruleId: 'python.lang.security.audit.dangerous-subprocess-use', kind: 'notApplicable',
          message: { text: 'n/a' } },
      ],
    }],
  };
  const parsed = sarif.parseSarif(external);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].cwe, 'CWE-78');
  assert.match(parsed[0].summary, /semgrep/);
  assert.match(parsed[0].summary, /shell=True on user input/);
});

test('parseSarif supplies an unscored placeholder vector when the tool gave none', () => {
  const external = { version: '2.1.0', runs: [{ tool: { driver: { name: 'zap', rules: [] } },
    results: [{ level: 'warning', message: { text: 'X-Frame-Options header missing' } }] }] };
  const parsed = sarif.parseSarif(external);
  assert.equal(parsed.length, 1);
  assert.match(parsed[0].cvss_vector, /^CVSS:3\.1\//);
  assert.equal(parsed[0].title, 'X-Frame-Options header missing');
});

test('parseSarif rejects malformed logs', () => {
  assert.throws(() => sarif.parseSarif(null), /sarif/i);
  assert.throws(() => sarif.parseSarif({ version: '2.1.0' }), /sarif/i);
  assert.throws(() => sarif.parseSarif({ version: '2.1.0', runs: 'nope' }), /sarif/i);
});
