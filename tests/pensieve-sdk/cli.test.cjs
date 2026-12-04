'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// Test isolation (2026-12-03): every CLI child must resolve $PENSIEVE_HOME to a
// scratch dir — the registry (engagements.json) lives there, and without this
// the spawned `init` runs register scratch engagements in the REAL ~/.pensieve
// (observed live: three leaked entries after a suite run). Same pattern as
// aiapprove/checkpoint/clientlist tests.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-home-'));

function run(args, opts = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...opts.env }, cwd: opts.cwd });
    return JSON.parse(out);
  } catch (e) {
    // non-zero exit still carries the JSON envelope on stdout
    if (e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

test('cvss.score returns JSON envelope with computed score', () => {
  const r = run(['cvss.score', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H']);
  assert.equal(r.ok, true);
  assert.equal(r.data.score, 9.8);
  assert.equal(r.data.severity, 'Critical');
});

// v0.6 03-01 (VIZ-05 / brief 3.5): --methodology through the CLI init path
test('init CLI wires --methodology into config.yaml + STATE.md frontmatter', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-methodology-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const r = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--methodology', 'api', '--cwd', cwd], { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.methodology, 'api');
  const dir = r.data.path;
  const loaded = run(['config.load', '--engagement', dir], { env });
  assert.equal(loaded.data.cfg.methodology, 'api', 'config.yaml carries it');
  const state = run(['frontmatter.get', path.join(dir, 'STATE.md'), 'methodology'], { env });
  assert.equal(state.data.value, 'api', 'STATE.md frontmatter carries it');
});

test('init + findings.add + findings.gate end-to-end over the CLI', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const initRes = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env });
  assert.equal(initRes.ok, true);
  const dir = initRes.data.path;

  const addRes = run(['findings.add', '--engagement', dir, '--title', 'BOLA on accounts',
    '--cvss', 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N', '--cwe', 'CWE-639'], { env });
  assert.equal(addRes.ok, true);
  assert.equal(addRes.data.id, 'M-1');   // REP-01: 6.5 Medium -> M-1

  const gateRes = run(['findings.gate', '--engagement', dir], { env });
  assert.equal(gateRes.ok, true);
  assert.equal(gateRes.data.report_ready, false);
});

test('scope.check reads SCOPE.md from the engagement and verdicts', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli2-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  const allow = run(['scope.check', '--engagement', dir, 'https://api.acme.com/v1'], { env });
  assert.equal(allow.data.verdict, 'allow');
  const deny = run(['scope.check', '--engagement', dir, 'https://evil.example.org'], { env });
  assert.equal(deny.data.verdict, 'deny');
});

test('unknown command returns ok:false with error', () => {
  const r = run(['nope.nope']);
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown/i);
});

// v0.6 01-03 item 5 (ADR-023): the approve checkpoint writer + the gates it opens
test('approve CLI records the scope checkpoint and opens the scoped -> recon gate', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-approve-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;

  const bad = run(['approve', '--engagement', dir, '--artifact', 'bogus', '--by', 'alice'], { env });
  assert.equal(bad.ok, false, 'unsupported artifact refuses through the envelope');
  assert.match(bad.error, /bogus/);

  const scoped = run(['state.set-status', '--engagement', dir, 'scoped'], { env });
  assert.equal(scoped.ok, true);

  const refused = run(['state.set-status', '--engagement', dir, 'recon'], { env });
  assert.equal(refused.ok, false, 'ADR-023: recon refuses without the recorded scope checkpoint');
  assert.match(refused.error, /SCOPE/);

  const r = run(['approve', '--engagement', dir, '--artifact', 'scope', '--by', 'alice'], { env });
  assert.equal(r.ok, true);
  assert.equal(r.data.artifact, 'scope');
  assert.equal(r.data.approved_by, 'alice');
  assert.ok(r.data.approved_at, 'checkpoint carries an ISO timestamp');

  // v0.6 05-02 (BOX-02/03): scoped -> recon also requires a box level (init writes
  // box: null). Set black so the box gate passes alongside the scope checkpoint.
  const box = run(['scope.set-box', 'black', '--engagement', dir], { env });
  assert.equal(box.ok, true, JSON.stringify(box));

  const recon = run(['state.set-status', '--engagement', dir, 'recon'], { env });
  assert.equal(recon.ok, true, 'recorded checkpoint opens the gate');
});

test('state.current honors --engagement: validates and uses it instead of cwd traversal (v0.6 01-02)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-current-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  // from an unrelated cwd, --engagement wins (no upward walk needed)
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-elsewhere-'));
  const r = run(['state.current', '--engagement', dir], { env, cwd: elsewhere });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.engagement, dir);
  // a dir that is NOT an engagement must fail loud, not silently walk/fall back
  const bare = path.join(cwd, 'bare');
  fs.mkdirSync(bare);
  const r2 = run(['state.current', '--engagement', bare], { env, cwd: elsewhere });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /STATE\.md/);
  // no flag: cwd traversal still works (unchanged default)
  const nested = path.join(dir, 'evidence');
  const r3 = run(['state.current'], { env, cwd: nested });
  assert.equal(r3.ok, true);
  assert.equal(r3.data.engagement, dir);
});

test('state.sync CLI repairs a stripped STATE.md (works even though the dir fails the engagement marker)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-sync-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  // human strips the frontmatter; the engagement marker is now broken
  const body = '# State\n\nhuman notes only\n';
  fs.writeFileSync(path.join(dir, 'STATE.md'), body);
  const broken = run(['state.resume', '--engagement', dir], { env });
  assert.equal(broken.ok, false, 'engagement commands fail closed on stripped STATE.md');
  const r = run(['state.sync', '--engagement', dir], { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.status, 'initialized');
  const out = fs.readFileSync(path.join(dir, 'STATE.md'), 'utf8');
  assert.ok(out.endsWith(body), 'body preserved');
  const resumed = run(['state.resume', '--engagement', dir], { env });
  assert.equal(resumed.ok, true, 'engagement works again after sync');
});

test('state.prune CLI reports dropped and kept_closed lists in the JSON envelope', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-prune-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  // registry gains a stale open entry (dir deleted) and a stale closed entry
  fs.rmSync(dir, { recursive: true, force: true });
  const id = path.basename(dir);
  const regFile = path.join(env.PENSIEVE_HOME, 'engagements.json');
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  reg['old-closed-20260901'] = { id: 'old-closed-20260901', path: path.join(cwd, 'old-closed-20260901'), closed_at: '2026-09-10T00:00:00.000Z' };
  fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n');
  const r = run(['state.prune'], { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.dropped, [id]);
  assert.deepEqual(r.data.kept_closed, ['old-closed-20260901']);
});

test('errors are sanitized (no absolute paths leak)', () => {
  const r = run(['findings.gate', '--engagement', '/nonexistent/nowhere-12345']);
  assert.equal(r.ok, false);
  assert.ok(!r.error.includes('/nonexistent/nowhere-12345'), `leaked path in: ${r.error}`);
});

test('engagement commands require STATE.md with status frontmatter (the flat engagement marker)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-marker-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const bare = path.join(cwd, 'bare');
  fs.mkdirSync(bare);
  const r1 = run(['findings.gate', '--engagement', bare], { env });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /STATE\.md/);
  // STATE.md present but without a status field -> still not an engagement
  fs.writeFileSync(path.join(bare, 'STATE.md'), '# just notes\n');
  const r2 = run(['findings.gate', '--engagement', bare], { env });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /STATE\.md/);
  // a legacy .pentest-only dir is no longer accepted — engagement.migrate first
  const legacy = path.join(cwd, 'legacy');
  fs.mkdirSync(path.join(legacy, '.pentest'), { recursive: true });
  const r3 = run(['findings.gate', '--engagement', legacy], { env });
  assert.equal(r3.ok, false);
  assert.match(r3.error, /STATE\.md/);
});

test('findings.add accepts both --cvss and --cvss_vector (live M1-4)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-cvss-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'A', '--target', 'a.example.com', '--cwd', cwd], env).data.path;
  const base = ['findings.add', '--engagement', dir, '--title', 't'];
  const a = run([...base, '--cvss', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N'], env);
  const b = run([...base, '--cvss_vector', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N'], env);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(a.data.cvss_score, 5.3);
  assert.equal(b.data.cvss_score, 5.3);
});

test('findings.ingest imports SARIF results as DRAFTS (ingest is not a verdict)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-ingest-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'A', '--target', 'a.example.com', '--cwd', cwd], env).data.path;
  const log = { version: '2.1.0', runs: [{ tool: { driver: { name: 'semgrep', rules: [
      { id: 'r1', shortDescription: { text: 'subprocess shell=True' }, properties: { cwe: 'CWE-78' } }] } },
    results: [
      { ruleId: 'r1', level: 'warning', message: { text: 'shell=True on user input' } },
      { ruleId: 'r1', kind: 'pass', message: { text: 'clean' } },
    ] }] };
  const file = path.join(cwd, 'tool.sarif');
  fs.writeFileSync(file, JSON.stringify(log));
  const r = run(['findings.ingest', '--engagement', dir, '--file', file], env);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.imported, 1);
  const listed = run(['findings.list', '--engagement', dir], env);
  assert.equal(listed.data.length, 1);
  assert.equal(listed.data[0].status, 'draft', 'ingested rows are drafts — the gate still decides');
  assert.equal(listed.data[0].cwe, 'CWE-78');
  const fm = fs.readFileSync(path.join(dir, listed.data[0].path), 'utf8');
  assert.match(fm, /semgrep/);
});

test('env.status emits a warnings[] entry when a stale provisioning window is open (v0.6 01-02, brief 1.7)', () => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-wincli-'));
  const env = { PENSIEVE_HOME: path.join(workdir, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', workdir], { env }).data.path;
  const envDir = path.join(dir, 'env');
  fs.mkdirSync(envDir, { recursive: true });
  // Simulate a crashed install (ADR-014, retargeted by 13-CONTEXT): the host-side
  // pre-window backup is now of the PROVISION lane. env.status must surface a WARN
  // in the JSON data (warnings[]) and name the provision backup path for restore —
  // without failing.
  const backupFile = path.join(envDir, 'provision.pre-provision.bak');
  fs.writeFileSync(backupFile, '');
  fs.writeFileSync(path.join(envDir, 'provision.txt'), 'pypi.org\nfiles.pythonhosted.org\n');
  fs.writeFileSync(path.join(envDir, 'allowlist.txt'), 'api.acme.com\n');
  fs.writeFileSync(path.join(envDir, 'provisioning-window.open'),
    JSON.stringify({ opened_at: '2026-09-26T01:00:00.000Z', pid: 999999999 }));
  const r = run(['env.status', '--engagement', dir], { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(Array.isArray(r.data.warnings), 'warnings field present in the JSON data');
  assert.equal(r.data.warnings.length, 1, 'stale window -> exactly one warning');
  assert.match(r.data.warnings[0], /no install/i, 'names the condition (window open, no install running)');
  assert.ok(r.data.warnings[0].includes(backupFile), 'names the backup path for restore');
  assert.match(r.data.warnings[0], /env\.render/, 'names the restore step');
});

// ---------- v0.6 01-03 item 4: report.verify CLI (brief 1.6) ----------

// Build a minimal engagement with one validated finding + evidence, and compile
// the client report. Returns the engagement dir.
function engagementWithCompiledReport(cwd, env) {
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  const raw = path.join(cwd, 'replay.txt');
  fs.writeFileSync(raw, 'poc response\n');
  const put = run(['evidence.put', '--engagement', dir, raw], { env });
  assert.equal(put.ok, true, JSON.stringify(put));
  const add = run([
    'findings.add', '--engagement', dir, '--title', 'BOLA on accounts',
    '--cwe', 'CWE-639', '--cvss', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
    // REP-02: a validated finding must carry the mandatory standard sections
    // (title/assets are auto; description/poc/impact/remediation are not).
    // Evidence is stored before findings.add so the inline PoC [E-id] citation
    // is ledger-verified at add time.
    '--assets', 'AST-001',
    '--summary', 'Cross-tenant read/write.',
    '--evidence', put.data.id,
    '--description',
      'An authenticated user can read accounts belonging to another tenant via /api/v1/accounts/{id}. (independent replay confirmed the root cause.)',
    '--poc', 'authenticated request to /api/v1/accounts/other-tenant returned [' + put.data.id + ']',
    '--impact-demonstrated', 'Cross-tenant read/write confirmed by the replay.',
    '--remediation', 'Enforce tenant-scoped authorization checks on /api/v1/accounts.',
  ], { env });
  assert.equal(add.ok, true, JSON.stringify(add));
  run(['findings.status', '--engagement', dir, add.data.id, 'validated'], { env });
  const c = run(['report.compile', '--engagement', dir, '--variant', 'client'], { env });
  assert.equal(c.ok, true, JSON.stringify(c));
  return dir;
}

test('report.verify CLI: a freshly compiled report FAILS (reporter TODO placeholders remain) (brief 1.6)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-verify-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = engagementWithCompiledReport(cwd, env);
  const r = run(['report.verify', '--engagement', dir], { env });
  assert.equal(r.ok, false, 'fresh client report still carries the _TODO: placeholders');
  assert.match(r.error, /placeholder|TODO/i, 'error names the placeholder problem');
});

test('report.verify CLI: a report whose table lists a phantom finding FAILS (brief 1.6)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-verify-phantom-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = engagementWithCompiledReport(cwd, env);
  // fill the placeholder, then inject a register row for a finding that does not exist.
  const draft = path.join(dir, 'report', 'REPORT.md');
  let t = fs.readFileSync(draft, 'utf8');
  t = t.replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.');
  fs.writeFileSync(draft, t.replace(
    /\n\| M-1 \|\s*/g,
    '\n| F-999 | Phantom finding | CWE-9999 | 1.0 | Low | validated |\n| M-1 |'
  ));
  const r = run(['report.verify', '--engagement', dir], { env });
  assert.equal(r.ok, false, 'a report row with no register backing must be refused');
  assert.match(r.error, /F-999/, 'the refusal names the phantom finding id');
});

test('report.verify CLI: a missing register finding FAILS (brief 1.6)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-verify-missing-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = engagementWithCompiledReport(cwd, env);
  const draft = path.join(dir, 'report', 'REPORT.md');
  let t = fs.readFileSync(draft, 'utf8');
  t = t.replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.');
  fs.writeFileSync(draft, t.replace(/\| M-1 \|.+\n?/, ''));
  const r = run(['report.verify', '--engagement', dir], { env });
  assert.equal(r.ok, false, 'a register finding absent from the table must be refused');
  assert.match(r.error, /M-1/, 'the refusal names the missing finding id');
});

test('report.verify CLI: a severity divergence FAILS (brief 1.6)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-verify-sev-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = engagementWithCompiledReport(cwd, env);
  const draft = path.join(dir, 'report', 'REPORT.md');
  let t = fs.readFileSync(draft, 'utf8');
  t = t.replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: this section is now written by the reporter.');
  // register is Medium (CVSS 5.3); report says Low -> divergence
  fs.writeFileSync(draft, t.replace(/\| M-1 \|\s*[^|]*\|[^|]*\|[^|]*\| Medium /, '| M-1 |  |  |  | Low '));
  const r = run(['report.verify', '--engagement', dir], { env });
  assert.equal(r.ok, false, 'a report whose severity disagrees with the register must be refused');
  assert.match(r.error, /M-1/, 'the refusal names the finding');
  assert.match(r.error, /severity/i, 'the refusal names the severity divergence');
});

// v0.6 03-01 (VIZ-04 / brief 3.4): unlinked-evidence warning on evidence.put
// REACH-06 (v1.1): the warning is PHASE-GATED — quiet before testing (recon
// evidence has no findings to trace to yet), live from testing onward.
test('evidence.put without --finding_id: quiet pre-testing, warns from testing, linked stays clean', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cli-evwarn-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  const src = path.join(cwd, 'capture.txt');
  fs.writeFileSync(src, 'HTTP/1.1 200 OK\nproof\n');

  // early phase (initialized): recon evidence cannot trace to findings that
  // do not exist yet — no unlinked warning
  const early = run(['evidence.put', '--engagement', dir, src], { env });
  assert.equal(early.ok, true, JSON.stringify(early));
  assert.deepEqual(early.data.warnings, [], 'pre-testing unlinked put is quiet (REACH-06)');

  // bump the ladder: from testing the convention warning applies
  const stateFile = path.join(dir, 'STATE.md');
  fs.writeFileSync(stateFile, fs.readFileSync(stateFile, 'utf8').replace(/^status: initialized$/m, 'status: testing'));

  fs.writeFileSync(src, 'HTTP/1.1 200 OK\nproof v2\n');
  const unlinked = run(['evidence.put', '--engagement', dir, src], { env });
  assert.equal(unlinked.ok, true, JSON.stringify(unlinked));
  assert.ok(Array.isArray(unlinked.data.warnings), 'unlinked put must carry data.warnings');
  assert.equal(unlinked.data.warnings.length, 1);
  assert.match(unlinked.data.warnings[0], /unlinked/i);
  assert.match(unlinked.data.warnings[0], /finding_id/);
  // the store itself still succeeds — the warning is a convention, not a gate
  assert.match(unlinked.data.id, /^E-[0-9a-f]{8}$/);

  fs.writeFileSync(src, 'HTTP/1.1 200 OK\nproof v3\n');
  const linked = run(['evidence.put', '--engagement', dir, src, '--finding_id', 'F-001'], { env });
  assert.equal(linked.ok, true, JSON.stringify(linked));
  assert.deepEqual(linked.data.warnings, [], 'linked put carries no warnings');
});

module.exports = run;
