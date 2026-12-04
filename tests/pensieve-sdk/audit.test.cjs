'use strict';
/**
 * audit.test.cjs — v0.6 03-01 (VIZ-01 + VIZ-02 / brief 3.1–3.2).
 * engagement.audit: deterministic compliance report. One clean fixture and
 * one fixture per drift type; each drift test names the failing check.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
const audit = require('../../src/pensieve-sdk/lib/audit.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const CVSS = 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N';   // 6.5 High

function run(args, env = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    return JSON.parse(out);
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

/** init a scratch engagement; returns { dir, env } (PENSIEVE_HOME isolated). */
function mkEngagement() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-audit-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], env).data.path;
  return { dir, env };
}

function cliAudit(dir, env) {
  return run(['engagement.audit', '--engagement', dir], env);
}

function driftOf(envelope) {
  assert.equal(envelope.ok, true, `envelope must be ok:true (audit ran): ${JSON.stringify(envelope)}`);
  return envelope.data;
}

// ---------- clean fixture ----------
test('clean engagement: audit ok, every check passes, drift empty', () => {
  const { dir, env } = mkEngagement();
  const data = driftOf(cliAudit(dir, env));
  assert.equal(data.ok, true, JSON.stringify(data));
  assert.deepEqual(data.drift, []);
  const names = data.checks.map((c) => c.name);
  for (const expected of ['state-frontmatter', 'status-ladder', 'findings-index-sync',
    'evidence-ledger', 'report-freshness', 'approvals-consistency', 'env-running-idle']) {
    assert.ok(names.includes(expected), `missing check ${expected}`);
  }
  for (const c of data.checks) {
    assert.equal(typeof c.name, 'string');
    assert.equal(typeof c.ok, 'boolean');
    assert.equal(typeof c.detail, 'string');
    assert.equal(c.ok, true, `${c.name}: ${c.detail}`);
  }
});

test('engagement.audit appears in help output and is an engagement command', () => {
  const help = run(['help']);
  assert.ok(help.data.commands.includes('engagement.audit'));
  // engagement commands require the flat marker
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-audit-bare-'));
  const r = run(['engagement.audit', '--engagement', bare], { PENSIEVE_HOME: path.join(bare, 'h') });
  assert.equal(r.ok, false);
  assert.match(r.error, /STATE\.md/);
});

// ---------- drift: state-frontmatter ----------
test('drift: STATE.md status not in STATUSES -> state-frontmatter fails', () => {
  const { dir, env } = mkEngagement();
  const file = path.join(dir, 'STATE.md');
  fs.writeFileSync(file, fm.set(fs.readFileSync(file, 'utf8'), 'status', 'pwned'));
  const data = driftOf(cliAudit(dir, env));
  assert.equal(data.ok, false);
  assert.ok(data.drift.includes('state-frontmatter'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'state-frontmatter');
  assert.match(check.detail, /pwned/);
});

// ---------- drift: status-ladder ----------
test('drift: findings registered while status is scoped -> status-ladder fails', () => {
  const { dir, env } = mkEngagement();
  run(['findings.add', '--engagement', dir, '--title', 'BOLA on accounts', '--cvss', CVSS, '--cwe', 'CWE-639'], env);
  const data = driftOf(cliAudit(dir, env));
  assert.equal(data.ok, false);
  assert.ok(data.drift.includes('status-ladder'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'status-ladder');
  assert.match(check.detail, /F-001|finding/i);
});

// ---------- drift: findings-index-sync ----------
test('drift: INDEX.md diverges from F-*.md register (status) -> findings-index-sync fails', () => {
  const { dir, env } = mkEngagement();
  run(['findings.add', '--engagement', dir, '--title', 'BOLA on accounts', '--cvss', CVSS, '--cwe', 'CWE-639'], env);
  const index = path.join(dir, 'findings', 'INDEX.md');
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('| draft |', '| validated |'));
  const data = driftOf(cliAudit(dir, env));
  assert.ok(data.drift.includes('findings-index-sync'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'findings-index-sync');
  assert.match(check.detail, /M-1/);
});

// ---------- drift: evidence-ledger ----------
test('drift: unledgered artifact in evidence/raw -> evidence-ledger fails', () => {
  const { dir, env } = mkEngagement();
  fs.writeFileSync(path.join(dir, 'evidence', 'raw', 'smuggled-output.txt'), 'raw capture never evidence.put\n');
  const data = driftOf(cliAudit(dir, env));
  assert.ok(data.drift.includes('evidence-ledger'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'evidence-ledger');
  assert.match(check.detail, /smuggled-output\.txt/);
});

test('drift: tampered ledgered artifact -> evidence-ledger fails', () => {
  const { dir, env } = mkEngagement();
  const src = path.join(dir, 'poc.txt');
  fs.writeFileSync(src, 'proof\n');
  const put = run(['evidence.put', '--engagement', dir, src], env);
  assert.equal(put.ok, true);
  fs.appendFileSync(path.join(dir, put.data.path), 'tampered\n');
  const data = driftOf(cliAudit(dir, env));
  assert.ok(data.drift.includes('evidence-ledger'), JSON.stringify(data.drift));
});

// ---------- drift: report-freshness ----------
test('drift: compiled report findings table missing register finding -> report-freshness fails', () => {
  const { dir, env } = mkEngagement();
  run(['findings.add', '--engagement', dir, '--title', 'BOLA on accounts', '--cvss', CVSS, '--cwe', 'CWE-639'], env);
  fs.writeFileSync(path.join(dir, 'report', 'REPORT.md'), [
    '# Penetration Test Report — stale', '',
    '## 3. Findings', '',
    '| ID | Title | CWE | CVSS | Severity | Status |',
    '|----|-------|-----|------|----------|--------|',
    '',
  ].join('\n'));
  const data = driftOf(cliAudit(dir, env));
  assert.ok(data.drift.includes('report-freshness'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'report-freshness');
  assert.match(check.detail, /M-1/);
});

// ---------- drift: approvals-consistency (ADR-023) ----------
test('drift: status testing with no scope approval and an unapproved plan -> approvals-consistency fails', () => {
  const { dir, env } = mkEngagement();
  // simulate human hand-edit walking past the gates (the drift ADR-023 exists to catch)
  const file = path.join(dir, 'STATE.md');
  fs.writeFileSync(file, fm.set(fs.readFileSync(file, 'utf8'), 'status', 'testing'));
  fs.writeFileSync(path.join(dir, 'plans', 'PLAN-web.md'), '---\nplan: web\n---\n\n# Plan\n');
  const data = driftOf(cliAudit(dir, env));
  assert.ok(data.drift.includes('approvals-consistency'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'approvals-consistency');
  assert.match(check.detail, /scope/i);
  assert.match(check.detail, /plan:web/);
});

// ---------- drift: env-running-idle (VIZ-02) ----------
test('drift (VIZ-02): compose stack running while status is initialized -> env-running-idle fails', () => {
  const { dir } = mkEngagement();
  const data = audit.audit(dir, { isRunning: () => true });
  assert.equal(data.ok, false);
  assert.ok(data.drift.includes('env-running-idle'), JSON.stringify(data.drift));
  const check = data.checks.find((c) => c.name === 'env-running-idle');
  assert.match(check.detail, /running-stack-with-idle-status/);
});

test('no drift (VIZ-02): stack running during testing is legitimate; idle + down is clean', () => {
  const { dir } = mkEngagement();
  const file = path.join(dir, 'STATE.md');
  fs.writeFileSync(file, fm.set(fs.readFileSync(file, 'utf8'), 'status', 'testing'));
  const active = audit.audit(dir, { isRunning: () => true });
  const check = active.checks.find((c) => c.name === 'env-running-idle');
  assert.equal(check.ok, true, check.detail);

  const idle = audit.audit(dir, { isRunning: () => false });
  assert.equal(idle.checks.find((c) => c.name === 'env-running-idle').ok, true);
});

test('audit lib tolerates a stripped STATE.md (reports drift, never throws)', () => {
  const { dir } = mkEngagement();
  fs.writeFileSync(path.join(dir, 'STATE.md'), '# human notes only\n');
  const data = audit.audit(dir, { isRunning: () => false });
  assert.equal(data.ok, false);
  assert.ok(data.drift.includes('state-frontmatter'), JSON.stringify(data.drift));
});
