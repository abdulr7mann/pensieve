'use strict';
/**
 * vault.test.cjs — Phase 23 (VAULT-01, plan 23-01): the credential vault.
 *
 * The vault is a gitignored, 0600 JSON-slot <engagement>/.env. The ONLY read
 * surface is MASKED (key, length, sha256 prefix) — there is deliberately no
 * flag that prints a value. Every test here greps the FULL JSON envelope (and
 * the raw stdout bytes) for the secret: if a value ever reaches an output
 * surface, the suite fails.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const vault = require('../../src/pensieve-sdk/lib/vault.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// a distinctive sentinel — if this string shows up in ANY envelope/stdout/stderr
// surface below, the vault leaked
const SECRET = 'vault-sentinel-7f3a9c1d';

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-vault-'));
  // minimal flat-layout engagement marker (v0.6): STATE.md with status frontmatter
  fs.writeFileSync(path.join(dir, 'STATE.md'), '---\nstatus: initialized\nengagement: vault-test\n---\n\n## Phase Notes\n');
  return dir;
}

// run the CLI; returns { raw, envelope, stderr }. input -> stdin (vault.set).
function runCli(args, opts = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], {
      encoding: 'utf8',
      input: opts.input,
      env: { ...process.env, ...(opts.env || {}) },
    });
    return { raw: out, envelope: JSON.parse(out), stderr: '' };
  } catch (e) {
    if (e.stdout) return { raw: e.stdout, envelope: JSON.parse(e.stdout), stderr: e.stderr || '' };
    throw e;
  }
}

const sha8 = (v) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 8);
const fileMode = (f) => fs.statSync(f).mode & 0o777;
const envFile = (dir) => path.join(dir, '.env');
const noTempLeftovers = (dir) =>
  fs.readdirSync(dir).filter((n) => n.startsWith('.env.tmp')).length === 0;

// ---------- Task 1: set / masked get / list / verify ----------

test('VAULT-01 lib: set writes a JSON slot file at <engagement>/.env with mode 0600, atomically (no temp leftovers)', () => {
  const dir = tmpEng();
  const r = vault.set(dir, 'api_token', SECRET);
  assert.equal(r.key, 'api_token');
  assert.equal(r.rotated, false, 'first write does not rotate');
  const onDisk = JSON.parse(fs.readFileSync(envFile(dir), 'utf8'));
  assert.equal(onDisk.api_token, SECRET, 'the vault FILE holds the value (that is its purpose)');
  assert.equal(fileMode(envFile(dir)), 0o600, 'vault file must be owner-only');
  assert.ok(noTempLeftovers(dir), 'atomic write leaves no .env.tmp* behind');
});

test('VAULT-01 lib: getMasked returns key/length/sha8 — never the value; unknown key throws naming the key only', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', SECRET);
  const m = vault.getMasked(dir, 'api_token');
  assert.deepEqual(m, { key: 'api_token', length: SECRET.length, sha8: sha8(SECRET) });
  assert.throws(() => vault.getMasked(dir, 'nope'), /unknown vault key: nope/);
});

test('VAULT-01 lib: list returns every key with a masked fingerprint, sorted, no values', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', SECRET);
  vault.set(dir, 'db_password', 'another-vault-sentinel-11');
  const l = vault.list(dir);
  assert.deepEqual(l.map((e) => e.key), ['api_token', 'db_password']);
  for (const e of l) {
    assert.match(e.sha8, /^[0-9a-f]{8}$/);
    assert.equal(typeof e.length, 'number');
  }
  const json = JSON.stringify(l);
  assert.ok(!json.includes(SECRET), 'list output must never contain a value');
});

test('VAULT-01 lib: verify reports existence (masked) without revealing the value', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', SECRET);
  assert.deepEqual(vault.verify(dir, 'api_token'),
    { key: 'api_token', exists: true, length: SECRET.length, sha8: sha8(SECRET) });
  assert.deepEqual(vault.verify(dir, 'ghost'), { key: 'ghost', exists: false });
});

test('VAULT-01 lib: a corrupt .env refuses fail-closed (no silent wipe) and the error carries no file content', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', SECRET);
  fs.writeFileSync(envFile(dir), 'this-is-not-json ' + SECRET);
  assert.throws(() => vault.set(dir, 'api_token', 'new-value'), /not valid JSON|refusing/i);
  // error message must not embed the corrupt file's contents (which contain the secret)
  try { vault.set(dir, 'api_token', 'x'); } catch (e) {
    assert.ok(!String(e.message).includes(SECRET), 'corrupt-file error must not echo file contents');
  }
});

test('VAULT-01 CLI: vault.set reads the VALUE FROM STDIN (never argv); envelope is masked; file is 0600', () => {
  const dir = tmpEng();
  const r = runCli(['vault.set', 'api_token', '--engagement', dir], { input: SECRET + '\n' });
  assert.equal(r.envelope.ok, true, r.raw);
  assert.deepEqual(r.envelope.data,
    { key: 'api_token', length: SECRET.length, sha8: sha8(SECRET), rotated: false, previous_slot: null });
  assert.ok(!r.raw.includes(SECRET), 'vault.set response must never contain the value');
  assert.ok(!r.stderr.includes(SECRET), 'vault.set stderr must never contain the value');
  assert.equal(fileMode(envFile(dir)), 0o600);
  const onDisk = JSON.parse(fs.readFileSync(envFile(dir), 'utf8'));
  assert.equal(onDisk.api_token, SECRET, 'stdin value landed in the slot (trailing newline stripped)');
});

test('VAULT-01 CLI: empty stdin refuses (a slot with an empty value is a footgun)', () => {
  const dir = tmpEng();
  const r = runCli(['vault.set', 'api_token', '--engagement', dir], { input: '\n' });
  assert.equal(r.envelope.ok, false, r.raw);
  assert.match(r.envelope.error, /stdin|value/i);
  assert.ok(!fs.existsSync(envFile(dir)), 'refusal writes nothing');
});

test('VAULT-01 CLI: invalid key names refuse without touching the vault', () => {
  const dir = tmpEng();
  const r = runCli(['vault.set', 'bad key!', '--engagement', dir], { input: SECRET });
  assert.equal(r.envelope.ok, false, r.raw);
  assert.match(r.envelope.error, /key/i);
  assert.ok(!r.raw.includes(SECRET), 'error surface must not carry the piped value');
  assert.ok(!fs.existsSync(envFile(dir)));
});

test('VAULT-01 CLI: vault.get --key returns masked read-back only', () => {
  const dir = tmpEng();
  runCli(['vault.set', 'api_token', '--engagement', dir], { input: SECRET });
  const r = runCli(['vault.get', '--key', 'api_token', '--engagement', dir]);
  assert.equal(r.envelope.ok, true, r.raw);
  assert.deepEqual(r.envelope.data, { key: 'api_token', length: SECRET.length, sha8: sha8(SECRET) });
  assert.ok(!r.raw.includes(SECRET), 'vault.get envelope must never contain the value');
});

test('VAULT-01 CLI: vault.get on an unknown key fails clean (never a value)', () => {
  const dir = tmpEng();
  runCli(['vault.set', 'api_token', '--engagement', dir], { input: SECRET });
  const r = runCli(['vault.get', '--key', 'ghost', '--engagement', dir]);
  assert.equal(r.envelope.ok, false, r.raw);
  // The global security.sanitizeError may over-redact "key: <name>"-shaped text
  // ("unknown vault [redacted]") — acceptable: the error still identifies the
  // failure, and over-redaction can never leak. Either the key name or the
  // redaction marker must appear; the stored value must appear in NEITHER.
  assert.match(r.envelope.error, /ghost|\[redacted\]/, r.raw);
  assert.ok(!r.raw.includes(SECRET), 'error envelope must not contain any stored value');
});

test('VAULT-01 CLI: vault.list returns keys + masked fingerprints, value-free', () => {
  const dir = tmpEng();
  runCli(['vault.set', 'api_token', '--engagement', dir], { input: SECRET });
  runCli(['vault.set', 'db_password', '--engagement', dir], { input: 'sentinel-two-4b4b' });
  const r = runCli(['vault.list', '--engagement', dir]);
  assert.equal(r.envelope.ok, true, r.raw);
  assert.deepEqual(r.envelope.data.keys.map((e) => e.key), ['api_token', 'db_password']);
  assert.ok(!r.raw.includes(SECRET) && !r.raw.includes('sentinel-two-4b4b'));
});

test('VAULT-01 CLI: vault.verify checks existence without revealing the value', () => {
  const dir = tmpEng();
  runCli(['vault.set', 'api_token', '--engagement', dir], { input: SECRET });
  const hit = runCli(['vault.verify', '--key', 'api_token', '--engagement', dir]);
  assert.equal(hit.envelope.ok, true, hit.raw);
  assert.equal(hit.envelope.data.exists, true);
  assert.ok(!hit.raw.includes(SECRET));
  const miss = runCli(['vault.verify', '--key', 'ghost', '--engagement', dir]);
  assert.equal(miss.envelope.ok, true, miss.raw);
  assert.equal(miss.envelope.data.exists, false);
});

test('VAULT-01 CLI: strict args — unknown flags refuse with the flag named (no silent drop)', () => {
  const dir = tmpEng();
  for (const [verb, extra] of [
    ['vault.set', ['api_token', '--bogus', 'x']],
    ['vault.get', ['--key', 'api_token', '--bogus', 'x']],
    ['vault.list', ['--bogus', 'x']],
    ['vault.verify', ['--key', 'api_token', '--bogus', 'x']],
  ]) {
    const r = runCli([verb, ...extra, '--engagement', dir], { input: SECRET });
    assert.equal(r.envelope.ok, false, `${verb} must refuse unknown flags: ${r.raw}`);
    assert.match(r.envelope.error, /--bogus/, `${verb} names the unknown flag`);
  }
  assert.ok(!fs.existsSync(envFile(dir)), 'refused vault.set never wrote a slot');
});

test('VAULT-01 CLI: vault verbs require a real engagement dir', () => {
  const nowhere = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-vault-none-'));
  const r = runCli(['vault.list', '--engagement', nowhere]);
  assert.equal(r.envelope.ok, false, r.raw);
  assert.match(r.envelope.error, /engagement not found/i);
});

// ---------- Task 2: rotation preserves old values as <key>.old.<n> ----------

test('VAULT-01 rotation: second set on the same key preserves the old value under <key>.old.1', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', 'first-secret-111');
  const r = vault.set(dir, 'api_token', 'second-secret-222');
  assert.equal(r.rotated, true);
  assert.equal(r.previous_slot, 'api_token.old.1');
  const onDisk = JSON.parse(fs.readFileSync(envFile(dir), 'utf8'));
  assert.equal(onDisk.api_token, 'second-secret-222', 'slot holds the NEW value');
  assert.equal(onDisk['api_token.old.1'], 'first-secret-111', 'old value preserved — never lost');
});

test('VAULT-01 rotation: masked read-back of the preserved old key works (and reveals nothing)', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', 'first-secret-111');
  vault.set(dir, 'api_token', 'second-secret-222');
  const m = vault.getMasked(dir, 'api_token.old.1');
  assert.deepEqual(m, { key: 'api_token.old.1', length: 'first-secret-111'.length, sha8: sha8('first-secret-111') });
  assert.ok(!JSON.stringify(m).includes('first-secret-111'));
  const l = vault.list(dir);
  assert.deepEqual(l.map((e) => e.key), ['api_token', 'api_token.old.1']);
  assert.ok(!JSON.stringify(l).includes('first-secret-111'));
});

test('VAULT-01 rotation: successive sets chain .old.1, .old.2 — the ORIGINAL value stays recoverable from the file', () => {
  const dir = tmpEng();
  vault.set(dir, 'api_token', 'first-secret-111');
  vault.set(dir, 'api_token', 'second-secret-222');
  const r3 = vault.set(dir, 'api_token', 'third-secret-333');
  assert.equal(r3.previous_slot, 'api_token.old.2');
  const onDisk = JSON.parse(fs.readFileSync(envFile(dir), 'utf8'));
  assert.equal(onDisk['api_token.old.1'], 'first-secret-111', 'original value still recoverable');
  assert.equal(onDisk['api_token.old.2'], 'second-secret-222');
  assert.equal(onDisk.api_token, 'third-secret-333');
  assert.equal(fileMode(envFile(dir)), 0o600, 'mode holds after every rotation write');
  assert.ok(noTempLeftovers(dir));
});

test('VAULT-01 rotation (CLI): rotate via stdin; the envelope reports the preserved slot and carries NO value', () => {
  const dir = tmpEng();
  runCli(['vault.set', 'api_token', '--engagement', dir], { input: 'first-secret-111\n' });
  const r = runCli(['vault.set', 'api_token', '--engagement', dir], { input: 'second-secret-222\n' });
  assert.equal(r.envelope.ok, true, r.raw);
  assert.equal(r.envelope.data.rotated, true);
  assert.equal(r.envelope.data.previous_slot, 'api_token.old.1');
  assert.ok(!r.raw.includes('first-secret-111') && !r.raw.includes('second-secret-222'),
    'rotation envelope must never contain old or new values');
  // masked read-back of both the live slot and the preserved one
  const g = runCli(['vault.get', '--key', 'api_token.old.1', '--engagement', dir]);
  assert.deepEqual(g.envelope.data,
    { key: 'api_token.old.1', length: 'first-secret-111'.length, sha8: sha8('first-secret-111') });
  assert.ok(!g.raw.includes('first-secret-111'));
  const v = runCli(['vault.verify', '--key', 'api_token.old.1', '--engagement', dir]);
  assert.equal(v.envelope.data.exists, true, 'the preserved slot verifies');
  assert.ok(!v.raw.includes('first-secret-111'));
});

// ---------- Task 3: the scaffold keeps the vault out of git ----------

test('VAULT-01 scaffold: init writes a .gitignore at the engagement root that ignores .env', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-vault-init-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const r = runCli(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home], { env });
  assert.equal(r.envelope.ok, true, r.raw);
  const engPath = r.envelope.data.path;
  const gi = path.join(engPath, '.gitignore');
  assert.ok(fs.existsSync(gi), 'init scaffold writes <engagement>/.gitignore');
  const lines = fs.readFileSync(gi, 'utf8').split('\n').map((s) => s.trim());
  assert.ok(lines.includes('.env'), `.gitignore must carry a bare .env entry: ${JSON.stringify(lines)}`);
});

test('VAULT-01 scaffold: a vault file inside an init\'d engagement NEVER lands in git (check-ignore proof)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-vault-git-'));
  const env = { PENSIEVE_HOME: path.join(home, 'pensieve-home') };
  const engPath = runCli(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', home], { env }).envelope.data.path;
  runCli(['vault.set', 'api_token', '--engagement', engPath], { input: SECRET + '\n', env });
  assert.ok(fs.existsSync(path.join(engPath, '.env')), 'vault slot file exists');
  // make the engagement a real git repo and prove .env is ignored
  execFileSync('git', ['init', '-q'], { cwd: engPath });
  execFileSync('git', ['config', 'user.email', 't@t'], { cwd: engPath });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: engPath });
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: engPath, encoding: 'utf8' });
  assert.ok(!/^\s*\??\s*\.env\b/m.test(status), `git status must not list the vault file: ${JSON.stringify(status)}`);
  execFileSync('git', ['check-ignore', '-q', '.env'], { cwd: engPath }); // exit 0 == ignored
});
