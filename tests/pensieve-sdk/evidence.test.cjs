'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');

const { execFileSync } = require('node:child_process');
const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

function runCli(args, env = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    return JSON.parse(out);
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ev-'));
  fs.mkdirSync(path.join(dir, 'evidence', 'raw'), { recursive: true });
  return dir;
}

test('store copies file into evidence/raw, returns id and sha256, indexes it', () => {
  const dir = tmpEng();
  const src = path.join(dir, 'poc.txt');
  fs.writeFileSync(src, 'HTTP/1.1 200 OK\nproof of BOLA\n');
  const rec = evidence.store(dir, src, { finding_id: 'F-001' });
  assert.match(rec.id, /^E-[0-9a-f]{8}$/);
  const expectSha = crypto.createHash('sha256').update('HTTP/1.1 200 OK\nproof of BOLA\n').digest('hex');
  assert.equal(rec.sha256, expectSha);
  assert.ok(fs.existsSync(path.join(dir, rec.path)));
  const index = fs.readFileSync(path.join(dir, 'evidence', 'INDEX.md'), 'utf8');
  const line = index.trim().split('\n').find((l) => l.startsWith('{'));
  const parsed = JSON.parse(line);
  assert.equal(parsed.id, rec.id);
  assert.equal(parsed.finding_id, 'F-001');
});

test('store sanitizes weird filenames', () => {
  const dir = tmpEng();
  const src = path.join(dir, 'my poc (final) v2?.txt');
  fs.writeFileSync(src, 'x');
  const rec = evidence.store(dir, src);
  assert.ok(!/[\s()?]/.test(path.basename(rec.path)), rec.path);
});

test('verify passes for untampered evidence', () => {
  const dir = tmpEng();
  const src = path.join(dir, 'a.txt');
  fs.writeFileSync(src, 'untampered');
  const rec = evidence.store(dir, src);
  assert.equal(evidence.verify(dir, rec.id).ok, true);
});

test('verify detects tampering', () => {
  const dir = tmpEng();
  const src = path.join(dir, 'b.txt');
  fs.writeFileSync(src, 'original');
  const rec = evidence.store(dir, src);
  fs.appendFileSync(path.join(dir, rec.path), 'tampered!');
  const v = evidence.verify(dir, rec.id);
  assert.equal(v.ok, false);
  assert.match(v.reason, /hash mismatch/i);
});

test('verify on unknown id fails cleanly', () => {
  const dir = tmpEng();
  assert.equal(evidence.verify(dir, 'E-deadbeef').ok, false);
});

test('M2: index records are hash-chained (seq, prev_hash, entry_hash recompute)', () => {
  const eng = tmpEng();
  const f1 = path.join(eng, 'a.txt'); fs.writeFileSync(f1, 'alpha');
  const f2 = path.join(eng, 'b.txt'); fs.writeFileSync(f2, 'bravo');
  const r1 = evidence.store(eng, f1);
  const r2 = evidence.store(eng, f2);
  assert.equal(r1.seq, 1);
  assert.equal(r2.seq, 2);
  assert.equal(r2.prev_hash, r1.entry_hash);
  assert.match(r1.entry_hash, /^[0-9a-f]{64}$/);
  const chain = evidence.verifyChain(eng);
  assert.equal(chain.ok, true, JSON.stringify(chain));
  assert.equal(chain.records, 2);
  assert.equal(chain.chained, 2);
});

test('M2: verifyChain detects ledger tampering (edited historical sha)', () => {
  const eng = tmpEng();
  const f1 = path.join(eng, 'a.txt'); fs.writeFileSync(f1, 'alpha');
  const f2 = path.join(eng, 'b.txt'); fs.writeFileSync(f2, 'bravo');
  evidence.store(eng, f1);
  const r2 = evidence.store(eng, f2);
  const idxFile = path.join(eng, 'evidence', 'INDEX.md');
  const tampered = fs.readFileSync(idxFile, 'utf8').replace(r2.sha256, '0'.repeat(64));
  fs.writeFileSync(idxFile, tampered);
  const chain = evidence.verifyChain(eng);
  assert.equal(chain.ok, false);
  assert.equal(chain.broken_at, 2, 'second record is where the chain stops verifying');
});

// ---------- Phase 20 (EVID-01, plan 20-01): figure records on the chain ----------
// The hash chain must COVER the new figure fields: a record stored with
// --screenshot/--caption joins the chain like any other (seq/prev_hash), and
// editing the caption or figure path after append must break verifyChain —
// exactly like editing a historical sha. Extension rule: the new fields are
// APPENDED to the hashed payload so pre-20 records hash identically (the M2
// tests above are the no-regression pin for that).

test('EVID-01: figure-bearing records join the hash chain (seq, prev_hash extend naturally)', () => {
  const eng = tmpEng();
  const f1 = path.join(eng, 'a.txt'); fs.writeFileSync(f1, 'alpha');
  const f2 = path.join(eng, 'b.txt'); fs.writeFileSync(f2, 'bravo');
  const f3 = path.join(eng, 'c.txt'); fs.writeFileSync(f3, 'charlie');
  const fig = path.join(eng, 'term.png'); fs.writeFileSync(fig, TINY_PNG);
  const r1 = evidence.store(eng, f1);
  const r2 = evidence.store(eng, f2);
  const r3 = evidence.store(eng, f3, { screenshot: fig, caption: 'response body in the terminal' });
  assert.equal(r3.seq, 3);
  assert.equal(r3.prev_hash, r2.entry_hash);
  assert.equal(r2.prev_hash, r1.entry_hash);
  const chain = evidence.verifyChain(eng);
  assert.equal(chain.ok, true, JSON.stringify(chain));
  assert.equal(chain.records, 3);
  assert.equal(chain.chained, 3);
});

test('EVID-01: the hashed payload covers the figure fields — a post-append caption edit breaks the chain', () => {
  const eng = tmpEng();
  const f1 = path.join(eng, 'a.txt'); fs.writeFileSync(f1, 'alpha');
  const f2 = path.join(eng, 'b.txt'); fs.writeFileSync(f2, 'bravo');
  const fig = path.join(eng, 'term.png'); fs.writeFileSync(fig, TINY_PNG);
  evidence.store(eng, f1);
  evidence.store(eng, f2, { screenshot: fig, caption: 'response body in the terminal' });
  const idxFile = path.join(eng, 'evidence', 'INDEX.md');
  const original = fs.readFileSync(idxFile, 'utf8');
  // rewrite the caption of the historical figure record — content, not linkage
  const tampered = original.replace('"caption":"response body in the terminal"', '"caption":"nothing to see here"');
  assert.notEqual(tampered, original, 'tamper actually applied');
  fs.writeFileSync(idxFile, tampered);
  const chain = evidence.verifyChain(eng);
  assert.equal(chain.ok, false, 'editing a recorded caption after append must be detectable');
  assert.equal(chain.broken_at, 2, 'the tampered figure record is where the chain stops verifying');
});

test('EVID-01: a post-append screenshot-path swap breaks the chain (dangling figure references are tamper-evident)', () => {
  const eng = tmpEng();
  const f1 = path.join(eng, 'a.txt'); fs.writeFileSync(f1, 'alpha');
  const fig = path.join(eng, 'term.png'); fs.writeFileSync(fig, TINY_PNG);
  const r1 = evidence.store(eng, f1, { screenshot: fig, caption: 'x' });
  const idxFile = path.join(eng, 'evidence', 'INDEX.md');
  const original = fs.readFileSync(idxFile, 'utf8');
  const tampered = original.replace(JSON.stringify(r1.screenshot), JSON.stringify('evidence/figures/other.png'));
  assert.notEqual(tampered, original, 'tamper actually applied');
  fs.writeFileSync(idxFile, tampered);
  const chain = evidence.verifyChain(eng);
  assert.equal(chain.ok, false, 'swapping the recorded figure path must be detectable');
  assert.equal(chain.broken_at, 1);
});

test('M2: re-storing identical content is idempotent (no ledger growth); tampered store target refuses', () => {
  const eng = tmpEng();
  const f1 = path.join(eng, 'a.txt'); fs.writeFileSync(f1, 'alpha');
  const r1 = evidence.store(eng, f1);
  const again = evidence.store(eng, f1);
  assert.equal(again.id, r1.id);
  assert.equal(evidence.readIndex(eng).length, 1, 'no duplicate ledger entry');
  // corrupt the stored file, then attempt to store the original again -> loud refusal
  fs.writeFileSync(path.join(eng, r1.path), 'CORRUPTED');
  assert.throws(() => evidence.store(eng, f1), /tamper|mismatch|integrity/i);
});

// ---------- Phase 20 (EVID-01, plan 20-01): figure linkage ----------
// evidence.put gains --screenshot <path> + --caption <text>: the ledger record
// carries the figure path (copied into the engagement's evidence tree) and the
// caption, so the report renderers can emit the Step N + figure + what-to-look-
// at interleave. The figure must EXIST at put time — fail-closed.

// minimal 1x1 PNG (valid header + IEND) so "image file" is real on disk
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
  + '0000000d4944415478da6360000002000155a2b6ee0000000049454e44ae426082',
  'hex'
);

test('EVID-01: store with --screenshot/--caption copies the figure into evidence/figures and records both fields', () => {
  const eng = tmpEng();
  const src = path.join(eng, 'capture.txt');
  fs.writeFileSync(src, '=== curl /admin ===\n403 -> 200\n');
  const fig = path.join(eng, 'admin-bypass.png');
  fs.writeFileSync(fig, TINY_PNG);
  const rec = evidence.store(eng, src, { finding_id: 'F-001', screenshot: fig, caption: 'the 200 response after the header swap' });
  assert.equal(rec.caption, 'the 200 response after the header swap');
  assert.equal(typeof rec.screenshot, 'string', 'record carries the figure path');
  assert.ok(rec.screenshot.startsWith(path.join('evidence', 'figures') + path.sep),
    `figure lives under the engagement evidence tree: ${rec.screenshot}`);
  const stored = path.join(eng, rec.screenshot);
  assert.ok(fs.existsSync(stored), 'stored figure exists');
  assert.deepEqual(fs.readFileSync(stored), TINY_PNG, 'stored figure is byte-identical to the source');
  // the ledger line carries both fields
  const line = fs.readFileSync(path.join(eng, 'evidence', 'INDEX.md'), 'utf8')
    .trim().split('\n').find((l) => l.startsWith('{'));
  assert.equal(JSON.parse(line).screenshot, rec.screenshot);
  assert.equal(JSON.parse(line).caption, rec.caption);
});

test('EVID-01: a missing figure file refuses fail-closed (no ledger write)', () => {
  const eng = tmpEng();
  const src = path.join(eng, 'capture.txt');
  fs.writeFileSync(src, 'probe output\n');
  assert.throws(
    () => evidence.store(eng, src, { screenshot: path.join(eng, 'no-such-figure.png'), caption: 'x' }),
    /screenshot.*not found|figure.*not found|not found/i,
    'a screenshot path that does not exist must refuse, not record a dangling reference'
  );
  assert.equal(evidence.readIndex(eng).length, 0, 'nothing was appended to the ledger');
});

test('EVID-01: caption without screenshot is allowed (screenshot without caption gets a generic caption at render time)', () => {
  const eng = tmpEng();
  const src = path.join(eng, 'capture.txt');
  fs.writeFileSync(src, 'probe output\n');
  const rec = evidence.store(eng, src, { caption: 'context only, no figure' });
  assert.equal(rec.caption, 'context only, no figure');
  assert.equal(rec.screenshot, null, 'no figure recorded — record shape matches the null-default convention');
  // screenshot without caption is also storable (renderer supplies the generic caption)
  const src2 = path.join(eng, 'capture2.txt');
  fs.writeFileSync(src2, 'probe output 2\n');
  const fig = path.join(eng, 'fig.png');
  fs.writeFileSync(fig, TINY_PNG);
  const rec2 = evidence.store(eng, src2, { screenshot: fig });
  assert.equal(rec2.caption, null);
  assert.ok(rec2.screenshot, 'figure recorded without a caption');
});

test('EVID-01 CLI: evidence.put --screenshot/--caption flow end-to-end (record fields surface in the JSON envelope)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ev-cli-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const dir = runCli(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home], env).data.path;
  const src = path.join(home, 'capture.txt');
  fs.writeFileSync(src, 'replay capture\n');
  const fig = path.join(home, 'fig-term.png');
  fs.writeFileSync(fig, TINY_PNG);
  const r = runCli(['evidence.put', '--engagement', dir, src,
    '--screenshot', fig, '--caption', 'admin panel rendered as the tester'], env);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.caption, 'admin panel rendered as the tester');
  assert.ok(r.data.screenshot, 'CLI envelope carries the stored figure path');
  assert.ok(fs.existsSync(path.join(dir, r.data.screenshot)), 'figure landed inside the engagement');
});

test('EVID-01 CLI strict flags: an unknown flag on evidence.put refuses with the flag named and the accepted set listed', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ev-cli-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const dir = runCli(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home], env).data.path;
  const src = path.join(home, 'capture.txt');
  fs.writeFileSync(src, 'replay capture\n');
  // typo'd flag (--screensht instead of --screenshot) must refuse, not drop silently
  const r = runCli(['evidence.put', '--engagement', dir, src, '--screensht', 'x.png'], env);
  assert.equal(r.ok, false, 'the unknown flag refuses the whole verb');
  assert.match(r.error, /--screensht\b/, 'the unknown flag is named');
  assert.match(r.error, /--screenshot/, 'the accepted set is listed (shows the right flag)');
  assert.match(r.error, /--caption/, 'the accepted set lists the new caption flag');
  assert.match(r.error, /--finding_id/, 'the accepted set keeps the pre-existing flags');
});

// ---------- Phase 23 (VAULT-01, plan 23-01): vault key-name leak warning ----------
// evidence.put scans the note text (and the raw-file basename) for vault KEY
// NAMES; on match it WARNS — non-fatal, operator judgment — naming the key and
// never the value. The warning rides the existing data.warnings array (like
// the finding_id warning) and echoes to stderr. The VALUE must never appear
// on any surface.

const { spawnSync } = require('node:child_process');
const EV_SECRET = 'evidence-vault-sentinel-9d2e';

function runCliRaw(args, opts = {}) {
  const r = spawnSync('node', [BIN, ...args], {
    encoding: 'utf8',
    input: opts.input,
    env: { ...process.env, ...(opts.env || {}) },
  });
  return { raw: r.stdout || '', envelope: JSON.parse(r.stdout), stderr: r.stderr || '' };
}

function vaultEng() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ev-vault-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const dir = runCli(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home], env).data.path;
  const set = runCliRaw(['vault.set', 'svc_api_token', '--engagement', dir], { input: EV_SECRET + '\n', env });
  assert.equal(set.envelope.ok, true, set.raw);
  return { dir, env };
}

test('VAULT-01 evidence: a note containing a vault KEY NAME warns (names the key, never the value)', () => {
  const { dir, env } = vaultEng();
  const src = path.join(dir, 'probe.txt'); fs.writeFileSync(src, 'replay probe output\n');
  const r = runCliRaw(['evidence.put', '--engagement', dir, src,
    '--finding_id', 'F-001', '--note', 'replayed with svc_api_token from the vault'], env);
  assert.equal(r.envelope.ok, true, r.raw);
  assert.equal(r.envelope.data.warnings.length, 1, JSON.stringify(r.envelope.data.warnings));
  assert.match(r.envelope.data.warnings[0], /svc_api_token/, 'the warning names the vault key');
  assert.match(r.envelope.data.warnings[0], /vault/i, 'the warning says what it is about');
  assert.ok(!r.raw.includes(EV_SECRET) && !r.stderr.includes(EV_SECRET),
    'neither envelope nor stderr may carry the vault VALUE');
  assert.match(r.stderr, /svc_api_token/, 'the warning also surfaces on stderr');
});

test('VAULT-01 evidence: a note with NO vault key match produces no vault warning (store still succeeds)', () => {
  const { dir, env } = vaultEng();
  const src = path.join(dir, 'probe2.txt'); fs.writeFileSync(src, 'clean probe output\n');
  const r = runCliRaw(['evidence.put', '--engagement', dir, src,
    '--finding_id', 'F-001', '--note', 'plain note with no secret references'], env);
  assert.equal(r.envelope.ok, true, r.raw);
  assert.deepEqual(r.envelope.data.warnings, [], 'no finding_id warning, no vault warning');
});

test('VAULT-01 evidence: a raw-file BASENAME containing a vault key name warns too', () => {
  const { dir, env } = vaultEng();
  const src = path.join(dir, 'svc_api_token-recovered.txt'); fs.writeFileSync(src, 'credential artifact\n');
  const r = runCliRaw(['evidence.put', '--engagement', dir, src,
    '--finding_id', 'F-001', '--note', 'recovered credential material'], env);
  assert.equal(r.envelope.ok, true, r.raw);
  assert.equal(r.envelope.data.warnings.length, 1, JSON.stringify(r.envelope.data.warnings));
  assert.match(r.envelope.data.warnings[0], /svc_api_token/);
  assert.ok(!r.raw.includes(EV_SECRET));
});

test('VAULT-01 evidence: no vault file at all — the leak check stays silent (no crash, no warning)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ev-novault-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const dir = runCli(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home], env).data.path;
  const src = path.join(home, 'probe.txt'); fs.writeFileSync(src, 'probe output\n');
  const r = runCli(['evidence.put', '--engagement', dir, src,
    '--finding_id', 'F-001', '--note', 'mentions api_token generically'], env);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.warnings, [], 'no vault -> no key names to match -> no warning');
});

test('VAULT-01 evidence: the vault warning coexists with the unlinked-evidence warning (both non-fatal)', () => {
  const { dir, env } = vaultEng();
  // REACH-06 (v1.1): the unlinked half of the coexistence only fires from
  // testing onward — put this fixture in a warning-bearing phase.
  const stateFile = path.join(dir, 'STATE.md');
  fs.writeFileSync(stateFile, fs.readFileSync(stateFile, 'utf8').replace(/^status: initialized$/m, 'status: testing'));
  const src = path.join(dir, 'probe3.txt'); fs.writeFileSync(src, 'unlinked probe\n');
  const r = runCliRaw(['evidence.put', '--engagement', dir, src,
    '--note', 'note mentioning svc_api_token again'], env);
  assert.equal(r.envelope.ok, true, 'the warning NEVER refuses the store');
  assert.equal(r.envelope.data.warnings.length, 2, JSON.stringify(r.envelope.data.warnings));
  const vaultWarn = r.envelope.data.warnings.find((w) => /vault key/i.test(w));
  assert.ok(vaultWarn && /svc_api_token/.test(vaultWarn), 'vault warning present alongside the unlinked one');
  assert.ok(!r.raw.includes(EV_SECRET) && !r.stderr.includes(EV_SECRET));
});
