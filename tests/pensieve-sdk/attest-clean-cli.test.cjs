'use strict';
/**
 * attest-clean-cli.test.cjs — CLI registration for findings.attest-clean.
 *
 * v0.6 01-03 shipped lib/findings.cjs attestClean() but never registered the
 * command in bin (caught by the 02-01 executor: 'unknown command'). This is
 * the RED test for that fix: the command must exist, refuse without evidence
 * ids, refuse bogus evidence ids, and open the zero-findings gate with a
 * valid one.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

function run(args, opts = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...opts.env }, cwd: opts.cwd });
    return JSON.parse(out);
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

function cleanEngagement() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-attest-cli-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  const raw = path.join(cwd, 'clean-recon.txt');
  fs.writeFileSync(raw, 'full recon log, nothing exploitable\n');
  const put = run(['evidence.put', '--engagement', dir, raw], { env });
  assert.equal(put.ok, true, JSON.stringify(put));
  return { dir, env, eid: put.data.id };
}

test('findings.attest-clean is a registered CLI command (not unknown)', () => {
  const { dir, env, eid } = cleanEngagement();
  const r = run(['findings.attest-clean', '--engagement', dir, '--evidence', eid], { env });
  assert.notEqual(r.ok === false && /unknown command/.test(r.error || ''), true,
    'command must be registered');
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('findings.attest-clean refuses with no evidence ids (clean verdict needs proof)', () => {
  const { dir, env } = cleanEngagement();
  const r = run(['findings.attest-clean', '--engagement', dir], { env });
  assert.equal(r.ok, false);
  assert.match(r.error, /evidence/i);
});

test('findings.attest-clean refuses a bogus evidence id, naming it', () => {
  const { dir, env } = cleanEngagement();
  const r = run(['findings.attest-clean', '--engagement', dir, '--evidence', 'E-deadbeef'], { env });
  assert.equal(r.ok, false);
  assert.match(r.error, /E-deadbeef/);
});

test('findings.attest-clean opens the zero-findings gate', () => {
  const { dir, env, eid } = cleanEngagement();
  const before = run(['findings.gate', '--engagement', dir], { env });
  assert.equal(before.data.report_ready, false, 'gate closed before attestation');
  const r = run(['findings.attest-clean', '--engagement', dir, '--evidence', eid], { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  const after = run(['findings.gate', '--engagement', dir], { env });
  assert.equal(after.data.report_ready, true, 'gate opens after attestation');
});

test('findings.attest-clean refuses when the register is non-empty', () => {
  const { dir, env, eid } = cleanEngagement();
  const add = run(['findings.add', '--engagement', dir, '--title', 'BOLA',
    '--cwe', 'CWE-639', '--cvss', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N'], { env });
  assert.equal(add.ok, true);
  const r = run(['findings.attest-clean', '--engagement', dir, '--evidence', eid], { env });
  assert.equal(r.ok, false);
  assert.match(r.error, /non-empty/i);
});
