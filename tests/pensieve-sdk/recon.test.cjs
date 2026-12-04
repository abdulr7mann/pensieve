'use strict';
/**
 * recon.test.cjs — per-engagement structured recon surface (GRAPH-06, plan 06-01).
 *
 * TDD suite for lib/recon.cjs. The writer (recordHost) and reader (readSurface)
 * persist recon/surface.json: a deterministic, machine-readable host/service set
 * the attack graph (plan 02) reads instead of parsing recon/SUMMARY.md prose.
 * Modeled on scope.recordBox — fail-closed, preserve-existing, dedupe-on-write.
 * All deterministic — no docker, no network.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const recon = require('../../src/pensieve-sdk/lib/recon.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

function makeEngagement() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-recon-'));
}

test('readSurface returns { hosts: [] } when no surface file exists (no throw)', () => {
  const dir = makeEngagement();
  assert.deepEqual(recon.readSurface(dir), { hosts: [] });
});

test('recordHost normalizes the host (lowercase, :port stripped) and writes surface.json', () => {
  const dir = makeEngagement();
  recon.recordHost(dir, { host: 'API.Acme.com:443' });
  const surface = recon.readSurface(dir);
  assert.equal(surface.hosts.length, 1);
  assert.equal(surface.hosts[0].host, 'api.acme.com');
  assert.ok(fs.existsSync(paths.reconSurfaceFile(dir)));
});

test('recordHost dedupes a host recorded twice and merges services without duplicate ports', () => {
  const dir = makeEngagement();
  recon.recordHost(dir, { host: 'api.acme.com', services: [{ port: 443, proto: 'https' }] });
  recon.recordHost(dir, { host: 'API.acme.com', services: [{ port: 443, proto: 'https' }, { port: 80, proto: 'http' }] });
  const surface = recon.readSurface(dir);
  assert.equal(surface.hosts.length, 1, 'host deduped');
  const ports = surface.hosts[0].services.map((s) => s.port).sort((a, b) => a - b);
  assert.deepEqual(ports, [80, 443], 'services merged, port 443 not duplicated');
});

test('recordHost is fail-closed: empty host and missing host throw and write nothing', () => {
  const dir = makeEngagement();
  assert.throws(() => recon.recordHost(dir, { host: '' }));
  assert.throws(() => recon.recordHost(dir, {}));
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'no file written on failure');
});

test('recordHost fail-closed: out-of-range port throws and writes nothing', () => {
  const dir = makeEngagement();
  assert.throws(() => recon.recordHost(dir, { host: 'api.acme.com', services: [{ port: 99999 }] }));
  assert.throws(() => recon.recordHost(dir, { host: 'api.acme.com', services: [{ port: 0 }] }));
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'no file written on invalid port');
});

test('services round-trip through readSurface intact', () => {
  const dir = makeEngagement();
  recon.recordHost(dir, { host: 'api.acme.com', services: [{ port: 443, proto: 'https' }] });
  const surface = recon.readSurface(dir);
  assert.deepEqual(surface.hosts[0].services, [{ port: 443, proto: 'https' }]);
});

test('readSurface returns { hosts: [] } on a corrupt/unparseable surface.json (never throws)', () => {
  const dir = makeEngagement();
  fs.mkdirSync(paths.reconDir(dir), { recursive: true });
  fs.writeFileSync(paths.reconSurfaceFile(dir), '{ this is not: valid json ]');
  assert.deepEqual(recon.readSurface(dir), { hosts: [] });
});

test('recordHost fail-closed: a host with markdown/control chars is rejected, nothing written (plan 06-03)', () => {
  const dir = makeEngagement();
  for (const bad of ['acme.com|evil', 'acme.com\nx', 'acme.com\rx', 'a[c]me.com', 'a<b>.com', 'acme`x.com']) {
    assert.throws(() => recon.recordHost(dir, { host: bad }), /char|invalid/i,
      `rejects host ${JSON.stringify(bad)}`);
  }
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'no surface file written for any injection host');
});

test('recordHost fail-closed: a non-numeric service port is rejected, nothing written (plan 06-03)', () => {
  const dir = makeEngagement();
  assert.throws(() => recon.recordHost(dir, { host: 'acme.com', services: [{ port: 'eighty' }] }), /port/i);
  assert.throws(() => recon.recordHost(dir, { host: 'acme.com', services: [{ port: '80|evil' }] }), /port/i);
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'no surface file written for non-numeric port');
});

// ---------- Phase 22 (RETEST-01, plan 22-01): recon fingerprint capture ----------
//
// recon.fingerprint(engagementDir, markers) persists recon/FINGERPRINT.md — the
// version/build baseline the retest pass diffs (22-02 wires the workflow).
// Markers are caller-supplied key=value strings (the SDK NEVER fetches):
// headers, version/build strings, cookie names — whatever the recon pass
// observed. Human-inspectable markdown: frontmatter (captured_at, count) + a
// `## Markers` block of `- `key`: value` lines the diff re-parses. Deterministic:
// keys sorted, values trimmed and case-sensitive. Fail-closed on an empty or
// malformed marker set. Overwrite KEEPS HISTORY (a `## History` block carrying
// the superseded capture — the ONE mechanism, pinned here).

const FINGERPRINT_FILE = (dir) => path.join(dir, 'recon', 'FINGERPRINT.md');

test('22-01 fingerprint: writes recon/FINGERPRINT.md with captured_at frontmatter, count, and one `key: value` line per marker (sorted)', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server_header=nginx/1.18.0', 'build_sha=9f2c1ab', 'x-powered-by=Express']);
  const file = FINGERPRINT_FILE(dir);
  assert.ok(fs.existsSync(file), 'recon/FINGERPRINT.md written');
  const txt = fs.readFileSync(file, 'utf8');
  // frontmatter: captured_at (ISO) + count
  assert.match(txt, /^---\n/, 'frontmatter present');
  assert.match(txt, /captured_at: "?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, 'captured_at is an ISO timestamp');
  assert.match(txt, /count: 3/, 'count reflects the marker set');
  // markers: one `- `key`: value` line each, key-sorted, values case-sensitive
  const m = txt.split('## Markers')[1];
  assert.ok(m, '## Markers block present');
  const lines = m.split('\n').filter((l) => l.startsWith('- '));
  assert.deepEqual(lines, [
    '- `build_sha`: 9f2c1ab',
    '- `server_header`: nginx/1.18.0',
    '- `x-powered-by`: Express',
  ], 'one line per marker, sorted by key, case-sensitive values');
});

test('22-01 fingerprint: accepts a plain-object / JSON marker set alongside key=value pairs', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['cookie_session=SESSIONID']);
  const dir2 = makeEngagement();
  recon.fingerprint(dir2, { server_header: 'nginx/1.18.0', build: '9f2c1ab' });
  const read = recon.readFingerprint(dir2);
  assert.deepEqual(read.markers, { build: '9f2c1ab', server_header: 'nginx/1.18.0' });
  const dir3 = makeEngagement();
  recon.fingerprint(dir3, ['{"server_header":"nginx/1.18.0","build":"9f2c1ab"}']);
  assert.deepEqual(recon.readFingerprint(dir3).markers, { build: '9f2c1ab', server_header: 'nginx/1.18.0' });
});

test('22-01 fingerprint is fail-closed: an empty marker set is refused and nothing is written', () => {
  const dir = makeEngagement();
  assert.throws(() => recon.fingerprint(dir, []), /empty|at least one marker/i,
    'empty marker set refuses (a fingerprint with no markers is meaningless)');
  assert.throws(() => recon.fingerprint(dir, ['  ', '']), /empty|at least one marker/i);
  assert.equal(fs.existsSync(FINGERPRINT_FILE(dir)), false, 'no FINGERPRINT.md written for an empty set');
});

test('22-01 fingerprint is fail-closed: malformed pairs are refused naming the pair; nothing is written', () => {
  const dir = makeEngagement();
  assert.throws(() => recon.fingerprint(dir, ['server_header=nginx', 'build']), /build/,
    'a pair without "=" is refused and named');
  assert.equal(fs.existsSync(FINGERPRINT_FILE(dir)), false, 'no partial write on a malformed pair');
  const dir2 = makeEngagement();
  assert.throws(() => recon.fingerprint(dir2, ['a=1', 'a=2']), /duplicate/i,
    'duplicate keys are refused (a marker means exactly one thing)');
  assert.equal(fs.existsSync(FINGERPRINT_FILE(dir2)), false, 'no partial write on duplicate keys');
});

test('22-01 fingerprint is fail-closed: unsafe key/value chars (markdown/control) are refused; nothing is written', () => {
  const dir = makeEngagement();
  const bad = [
    ['bad key=x'], ['key`inj=x'], ['key:x=v'], ['key=x\nmore'],
    ['key=va`lue'], ['=nokey'],
  ];
  for (const markers of bad) {
    assert.throws(() => recon.fingerprint(dir, markers), /marker|unsafe|key/i,
      `refuses ${JSON.stringify(markers)}`);
  }
  assert.equal(fs.existsSync(FINGERPRINT_FILE(dir)), false, 'no FINGERPRINT.md written for any unsafe marker');
});

test('22-01 fingerprint: keys and values are trimmed at write; case is preserved (round-trip via readFingerprint)', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['  server_header =  NginX/1.18  ']);
  const read = recon.readFingerprint(dir);
  assert.deepEqual(read.markers, { server_header: 'NginX/1.18' });
  assert.equal(read.count, 1);
  assert.ok(read.captured_at, 'readFingerprint surfaces the captured_at frontmatter');
});

test('22-01 fingerprint overwrite keeps history: the prior capture lands in a `## History` block; Markers holds the new baseline', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server_header=nginx/1.17.0', 'build_sha=aaa111']);
  const first = recon.readFingerprint(dir);
  recon.fingerprint(dir, ['server_header=nginx/1.18.0', 'build_sha=9f2c1ab']);
  const txt = fs.readFileSync(FINGERPRINT_FILE(dir), 'utf8');
  const read = recon.readFingerprint(dir);
  assert.deepEqual(read.markers, { build_sha: '9f2c1ab', server_header: 'nginx/1.18.0' },
    'current markers are the NEW capture');
  const hist = txt.split('## History')[1];
  assert.ok(hist, '## History block present after overwrite');
  assert.ok(hist.includes(first.captured_at), 'history entry names the superseded captured_at');
  assert.ok(hist.includes('nginx/1.17.0'), 'history entry keeps the prior marker values');
  // history accumulates: a third capture keeps BOTH prior ones
  recon.fingerprint(dir, ['server_header=nginx/1.19.1']);
  const txt2 = fs.readFileSync(FINGERPRINT_FILE(dir), 'utf8');
  assert.ok(txt2.includes('nginx/1.17.0') && txt2.includes('nginx/1.18.0'),
    'history retains every superseded capture');
  assert.deepEqual(recon.readFingerprint(dir).markers, { server_header: 'nginx/1.19.1' });
});

test('22-01 readFingerprint returns null when no fingerprint exists (absent, not guessed)', () => {
  const dir = makeEngagement();
  assert.equal(recon.readFingerprint(dir), null);
});

// ---------- Phase 22 (RETEST-01, plan 22-01): deterministic fingerprint diff ----------
//
// recon.fingerprintDiff(engagementDir, liveMarkers) compares the live markers
// against the STORED baseline (recon/FINGERPRINT.md ## Markers — history is
// never diffed). Returns { same, drift, added, removed }:
//   - a marker whose value changed IS drift (named, with both values);
//   - re-running with identical markers returns same:true;
//   - added = keys only the live set has; removed = keys only the baseline has.
// The diff gate (22-02) aborts the retest on any drift / addition / removal.

test('22-01 diff: identical markers return same:true with empty drift/added/removed', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server_header=nginx/1.18.0', 'build_sha=9f2c1ab']);
  const r = recon.fingerprintDiff(dir, ['build_sha=9f2c1ab', 'server_header=nginx/1.18.0']);
  assert.deepEqual(r, {
    same: true,
    drift: [],
    added: [],
    removed: [],
  }, 'order of live markers is irrelevant; identical set is same');
});

test('22-01 diff: a changed value IS drift — the key is named with both stored and live values', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server_header=nginx/1.18.0', 'build_sha=9f2c1ab']);
  const r = recon.fingerprintDiff(dir, ['server_header=nginx/1.19.1', 'build_sha=9f2c1ab']);
  assert.equal(r.same, false);
  assert.deepEqual(r.drift, [{ key: 'server_header', stored: 'nginx/1.18.0', live: 'nginx/1.19.1' }],
    'drift names the key and both values');
  assert.deepEqual(r.added, []);
  assert.deepEqual(r.removed, []);
});

test('22-01 diff: value comparison is case-sensitive and trimmed (nginx vs Nginx is drift)', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server=nginx']);
  const r = recon.fingerprintDiff(dir, ['  server=Nginx  ']);
  assert.equal(r.same, false, 'case difference in a version string is a different build observation');
  assert.deepEqual(r.drift, [{ key: 'server', stored: 'nginx', live: 'Nginx' }]);
});

test('22-01 diff: added and removed markers are reported by key; either breaks same', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server_header=nginx/1.18.0', 'build_sha=9f2c1ab', 'cookie_session=SESSIONID']);
  const r = recon.fingerprintDiff(dir, ['server_header=nginx/1.18.0', 'build_sha=9f2c1ab', 'x_frame=DENY']);
  assert.equal(r.same, false);
  assert.deepEqual(r.drift, [], 'unchanged shared markers are not drift');
  assert.deepEqual(r.added, ['x_frame'], 'a marker only the live set has is added');
  assert.deepEqual(r.removed, ['cookie_session'], 'a marker only the baseline has is removed');
});

test('22-01 diff: accepts the same marker shapes as fingerprint (pairs, object, JSON string)', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, { server: 'nginx', build: '9f2c1ab' });
  assert.equal(recon.fingerprintDiff(dir, ['server=nginx', 'build=9f2c1ab']).same, true);
  assert.equal(recon.fingerprintDiff(dir, { server: 'nginx', build: '9f2c1ab' }).same, true);
  assert.equal(recon.fingerprintDiff(dir, ['{"server":"nginx","build":"9f2c1ab"}']).same, true);
});

test('22-01 diff is fail-closed: no stored fingerprint refuses (re-fingerprint first), naming the file', () => {
  const dir = makeEngagement();
  assert.throws(() => recon.fingerprintDiff(dir, ['server=nginx']), /FINGERPRINT|fingerprint/i,
    'diffing against nothing would rubber-stamp same:true — refused');
});

test('22-01 diff is fail-closed: an empty live marker set is refused, not silently "removed everything"', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server=nginx']);
  assert.throws(() => recon.fingerprintDiff(dir, []), /marker/i);
});

test('22-01 diff: after a re-fingerprint the diff compares against the NEW baseline (history is never diffed)', () => {
  const dir = makeEngagement();
  recon.fingerprint(dir, ['server=nginx/1.17.0']);
  recon.fingerprint(dir, ['server=nginx/1.18.0']);
  const r = recon.fingerprintDiff(dir, ['server=nginx/1.18.0']);
  assert.equal(r.same, true, 'the diff reads the current Markers block, not the History block');
});

// ---------- Phase 22 (plan 22-01, task 4): CLI verbs + strict-args ----------
//
//   pensieve-sdk recon.fingerprint    --engagement <dir> key=value [key=value ...] [--json '<object>']
//   pensieve-sdk recon.fingerprint-diff --engagement <dir> key=value [...] [--live '<object|pair>']
//
// Positional key=value pairs are the repeatable form; --json / --live accept a
// single JSON object (values with spaces/commas round-trip cleanly). Both
// verbs join the strict-args whitelist: a typo'd flag refuses, named.

const { execFileSync } = require('node:child_process');
const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

function cliEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-fp-cli-'));
  fs.writeFileSync(path.join(dir, 'STATE.md'),
    '---\nstatus: recon\n---\n\n# STATE\n');
  return dir;
}

function runCli(args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-fp-home-'));
  try {
    return JSON.parse(execFileSync('node', [BIN, ...args],
      { encoding: 'utf8', env: { ...process.env, PENSIEVE_HOME: home } }));
  } catch (e) {
    return JSON.parse(e.stdout);
  }
}

test('22-01 CLI: recon.fingerprint writes the baseline; recon.fingerprint-diff --live returns same:true against it', () => {
  const dir = cliEngagement();
  const put = runCli(['recon.fingerprint', '--engagement', dir,
    'server_header=nginx/1.18.0', 'build_sha=9f2c1ab']);
  assert.equal(put.ok, true, JSON.stringify(put));
  assert.ok(fs.existsSync(FINGERPRINT_FILE(dir)), 'CLI fingerprint wrote recon/FINGERPRINT.md');
  assert.deepEqual(put.data.markers, { build_sha: '9f2c1ab', server_header: 'nginx/1.18.0' });
  // repeatable positional pairs + the --live JSON form of the diff verb
  const same = runCli(['recon.fingerprint-diff', '--engagement', dir,
    '--live', '{"server_header":"nginx/1.18.0","build_sha":"9f2c1ab"}']);
  assert.equal(same.ok, true, JSON.stringify(same));
  assert.equal(same.data.same, true, 'identical live markers via --live JSON: same');
  assert.deepEqual(same.data.drift, []);
});

test('22-01 CLI: recon.fingerprint-diff reports drift by key with stored + live values', () => {
  const dir = cliEngagement();
  runCli(['recon.fingerprint', '--engagement', dir, 'server_header=nginx/1.18.0', 'build_sha=9f2c1ab']);
  const r = runCli(['recon.fingerprint-diff', '--engagement', dir,
    'server_header=nginx/1.19.1', 'build_sha=9f2c1ab']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.same, false);
  assert.deepEqual(r.data.drift, [{ key: 'server_header', stored: 'nginx/1.18.0', live: 'nginx/1.19.1' }]);
  // fail-closed without a stored baseline surfaces as ok:false, not a crash
  const dir2 = cliEngagement();
  const none = runCli(['recon.fingerprint-diff', '--engagement', dir2, 'server=x']);
  assert.equal(none.ok, false);
  assert.match(none.error, /fingerprint/i);
});

test('22-01 CLI: recon.fingerprint refuses an empty marker set with ok:false', () => {
  const dir = cliEngagement();
  const r = runCli(['recon.fingerprint', '--engagement', dir]);
  assert.equal(r.ok, false, 'no markers -> refusal envelope, not ok:true');
  assert.match(r.error, /marker/i);
  assert.equal(fs.existsSync(FINGERPRINT_FILE(dir)), false, 'nothing written on refusal');
});

test('22-01 CLI: strict args — a typo\'d flag on either verb refuses, naming the flag and the accepted set', () => {
  const dir = cliEngagement();
  const badPut = runCli(['recon.fingerprint', '--engagement', dir, '--marke', 'server=x']);
  assert.equal(badPut.ok, false, 'typo\'d flag refuses the whole verb');
  assert.match(badPut.error, /--marke\b/, 'the unknown flag is named');
  assert.match(badPut.error, /--engagement/, 'the accepted set lists --engagement');
  assert.match(badPut.error, /--json/, 'the accepted set lists the JSON alternative flag');
  runCli(['recon.fingerprint', '--engagement', dir, 'server=x']);
  const badDiff = runCli(['recon.fingerprint-diff', '--engagement', dir, '--liv', 'server=x']);
  assert.equal(badDiff.ok, false);
  assert.match(badDiff.error, /--liv\b/, 'the unknown diff flag is named');
  assert.match(badDiff.error, /--live/, 'the accepted set lists --live');
});
