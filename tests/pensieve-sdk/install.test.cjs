'use strict';
// Unified installer tests — Phase 18 (INSTALL-01..05), plan 18-01.
//
// HARNESS SAFETY CONTRACT (plan must_have):
//   Every test spawns install.sh as a child process with:
//     - HOME  = a fresh mkdtemp dir (never the real ~/.claude / ~/.hermes)
//     - PATH  = a shim dir (stub claude/hermes/docker executables) FIRST,
//               then the real PATH for node/python3/coreutils only
//     - a deliberately minimal env (no ambient HERMES_HOME or similar leaks)
//   The docker stub records every argv line to $DOCKER_SHIM_STATE/docker.argv.log
//   and simulates image-inspect success/failure via marker files, so no test
//   ever invokes the real docker, claude, or hermes binaries.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..');
const INSTALL_SH = path.join(REPO, 'install.sh');

// --- PATH shims -------------------------------------------------------------
// docker stub: logs argv, inspects via marker files, build/pull create markers.
const DOCKER_SHIM = [
  '#!/usr/bin/env bash',
  'set -u',
  'S="${DOCKER_SHIM_STATE:?DOCKER_SHIM_STATE not set}"',
  'echo "$*" >> "$S/docker.argv.log"',
  'imgref() { printf \'%s\' "$1" | tr \'/\' \'_\'; }',
  'mark() { mkdir -p "$S/images"; : > "$S/images/$(imgref "$1")"; }',
  'if [[ "${1:-}" == "image" && "${2:-}" == "inspect" ]]; then',
  '  img="${3:-}"',
  '  if [[ -e "$S/images/$(imgref "$img")" ]]; then exit 0; fi',
  '  echo "Error: No such image: $img" >&2',
  '  exit 1',
  'fi',
  'if [[ "${1:-}" == "build" ]]; then',
  '  if [[ -e "$S/base-absent" ]]; then',
  '    echo "Error: failed to resolve base image pentest-toolbox:full — not found" >&2',
  '    exit 1',
  '  fi',
  '  tag=""; prev=""',
  '  for a in "$@"; do case "$prev" in -t) tag="$a" ;; esac; prev="$a"; done',
  '  [[ -n "$tag" ]] && mark "$tag"',
  '  exit 0',
  'fi',
  'if [[ "${1:-}" == "pull" ]]; then mark "${2:-}"; exit 0; fi',
  'exit 0',
].join('\n');
const HERMES_SHIM = '#!/usr/bin/env bash\necho "hooks:"; echo "  - scope-guard.py (pre_tool_call, terminal)"\n';
const CLAUDE_SHIM = '#!/usr/bin/env bash\nexit 0\n';

// --- harness ----------------------------------------------------------------
function setup(opts = {}) {
  const {
    claude = true,
    hermes = true,
    toolboxPresent = true,
    baseAbsent = false,
  } = opts;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-install-'));
  const home = path.join(root, 'home');
  const proj = path.join(root, 'proj');
  const shims = path.join(root, 'shims');
  const state = path.join(root, 'docker-state');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  fs.mkdirSync(shims);
  fs.mkdirSync(path.join(state, 'images'), { recursive: true });
  fs.writeFileSync(path.join(shims, 'docker'), DOCKER_SHIM + '\n', { mode: 0o755 });
  if (hermes) fs.writeFileSync(path.join(shims, 'hermes'), HERMES_SHIM, { mode: 0o755 });
  if (claude) fs.writeFileSync(path.join(shims, 'claude'), CLAUDE_SHIM, { mode: 0o755 });
  if (toolboxPresent) fs.writeFileSync(path.join(state, 'images', 'pensieve-toolbox:local'), '');
  fs.writeFileSync(path.join(state, 'images', 'ubuntu_squid:latest'), '');
  if (baseAbsent) fs.writeFileSync(path.join(state, 'base-absent'), '');
  return { root, home, proj, shims, state };
}

// Spawn install.sh with a scrubbed env: HOME=temp, shims first on PATH, and
// NOTHING else carried over (ambient HERMES_HOME & co. must never leak in).
// The PATH tail is deliberately restricted to node/python3/coreutils dirs —
// the real claude/hermes CLIs (e.g. in ~/.local/bin) stay invisible to
// detection, so per-test stub presence is the ONLY source of truth.
const NODE_BIN_DIR = path.dirname(process.execPath);
let PYTHON_BIN_DIR = '/usr/bin';
{
  const py = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' });
  if (py.status === 0 && py.stdout && py.stdout.trim()) PYTHON_BIN_DIR = path.dirname(py.stdout.trim());
}
const BASE_PATH = [NODE_BIN_DIR, PYTHON_BIN_DIR, '/usr/local/bin', '/usr/bin', '/bin'].join(':');

function runScript(script, s, args = []) {
  return spawnSync('bash', [script, ...args], {
    cwd: s.proj,
    encoding: 'utf8',
    timeout: 120000,
    env: {
      PATH: `${s.shims}:${BASE_PATH}`,
      HOME: s.home,
      DOCKER_SHIM_STATE: s.state,
    },
  });
}

function runInstaller(s, args = []) {
  return runScript(INSTALL_SH, s, args);
}

// Minimal viable hermes home/config so the engine can wire hooks into it.
function prepareHermesHome(dir) {
  fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'model: test-model\n');
}

function combined(res) { return `${res.stdout || ''}\n${res.stderr || ''}`; }
function dockerLog(s) {
  const f = path.join(s.state, 'docker.argv.log');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
}

// ===========================================================================
// SC1 — runtime auto-detection (INSTALL-01)
// ===========================================================================
test('SC1 auto-detect: hermes-only PATH installs into the hermes home', () => {
  const s = setup({ claude: false, hermes: true });
  prepareHermesHome(path.join(s.home, '.hermes'));
  const res = runInstaller(s);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  assert.ok(fs.existsSync(path.join(s.home, '.hermes', 'hooks', 'scope-guard.py')),
    'hermes engine ran: scope-guard hook installed under temp HOME');
  assert.match(combined(res), /hermes/, 'output names the hermes runtime');
});

test('SC1 auto-detect: claude-only PATH installs into the claude home', () => {
  const s = setup({ claude: true, hermes: false });
  const res = runInstaller(s);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  const settings = JSON.parse(fs.readFileSync(path.join(s.home, '.claude', 'settings.json'), 'utf8'));
  const cmds = JSON.stringify(settings.hooks || {});
  assert.match(cmds, /scope-guard\.py/, 'scope-guard hook registered in settings.json');
  assert.match(combined(res), /claude/i, 'output names the claude-code runtime');
});

test('SC1 both CLIs on PATH without a forcing flag fails closed as ambiguous', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s);
  assert.notEqual(res.status, 0, 'ambiguous detection must fail closed');
  const out = combined(res);
  assert.match(out, /ambiguous/i, 'message says the situation is ambiguous');
  assert.match(out, /--claude/, 'message names the --claude forcing flag');
  assert.match(out, /--hermes/, 'message names the --hermes forcing flag');
  assert.ok(!fs.existsSync(path.join(s.home, '.claude')), 'nothing written to ~/.claude');
  assert.ok(!fs.existsSync(path.join(s.home, '.hermes')), 'nothing written to ~/.hermes');
});

test('SC1 no runtime CLI on PATH fails with a clear message', () => {
  const s = setup({ claude: false, hermes: false });
  const res = runInstaller(s);
  assert.notEqual(res.status, 0, 'undetectable runtime must fail');
  const out = combined(res);
  assert.match(out, /--claude/, 'message names --claude');
  assert.match(out, /--hermes/, 'message names --hermes');
});

test('SC1 --hermes forces hermes even when both CLIs are present', () => {
  const s = setup({ claude: true, hermes: true });
  prepareHermesHome(path.join(s.home, '.hermes'));
  const res = runInstaller(s, ['--hermes']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  assert.ok(fs.existsSync(path.join(s.home, '.hermes', 'hooks', 'scope-guard.py')),
    'forcing flag wins: hermes engine ran');
});

// ===========================================================================
// Argument surface — usage, unknown flags, flag conflicts (SC4 surface)
// ===========================================================================
test('--help prints usage and exits 0 without touching anything', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s, ['--help']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  const out = combined(res);
  assert.match(out, /--claude/, 'usage lists --claude');
  assert.match(out, /--hermes/, 'usage lists --hermes');
  assert.match(out, /--local/, 'usage lists --local');
  assert.match(out, /--global/, 'usage lists --global');
  assert.match(out, /--profile <name>/, 'usage lists --profile <name>');
  assert.ok(!fs.existsSync(path.join(s.home, '.claude')), 'help writes nothing');
  assert.ok(!fs.existsSync(path.join(s.home, '.hermes')), 'help writes nothing');
});

test('unknown option exits non-zero with a clear message', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s, ['--bogus']);
  assert.notEqual(res.status, 0, 'unknown option must fail');
  assert.match(combined(res), /unknown option/, 'message names the problem');
});

test('--claude and --hermes together fail closed', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s, ['--claude', '--hermes']);
  assert.notEqual(res.status, 0, 'conflicting runtime flags must fail');
  assert.match(combined(res), /--claude/, 'message names --claude');
  assert.match(combined(res), /--hermes/, 'message names --hermes');
  assert.ok(!fs.existsSync(path.join(s.home, '.claude')), 'nothing written');
  assert.ok(!fs.existsSync(path.join(s.home, '.hermes')), 'nothing written');
});

test('--global and --local together fail closed', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s, ['--claude', '--global', '--local']);
  assert.notEqual(res.status, 0, 'conflicting scope flags must fail');
  assert.match(combined(res), /--global/, 'message names --global');
  assert.match(combined(res), /--local/, 'message names --local');
});

test('--profile without a value fails closed', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s, ['--hermes', '--profile']);
  assert.notEqual(res.status, 0, 'missing --profile value must fail');
  assert.match(combined(res), /--profile/, 'message names --profile');
});

// ===========================================================================
// SC2 — scope: --local writes the project-local home only (INSTALL-02)
// ===========================================================================
test('SC2 --local --hermes writes ./.hermes and nothing to ~/.hermes', () => {
  const s = setup({ claude: false, hermes: true });
  // A fresh local hermes home: config only (no skills/ dir yet — the engine
  // must cope with a bare target home).
  fs.mkdirSync(path.join(s.proj, '.hermes'), { recursive: true });
  fs.writeFileSync(path.join(s.proj, '.hermes', 'config.yaml'), 'model: local-test\n');
  const res = runInstaller(s, ['--hermes', '--local']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  assert.ok(fs.existsSync(path.join(s.proj, '.hermes', 'hooks', 'scope-guard.py')),
    './.hermes/hooks/scope-guard.py installed');
  assert.ok(fs.existsSync(path.join(s.proj, '.hermes', 'skills', 'pensieve')),
    './.hermes/skills/pensieve wired');
  const cfg = fs.readFileSync(path.join(s.proj, '.hermes', 'config.yaml'), 'utf8');
  assert.match(cfg, /scope-guard\.py/, 'hooks registered in the local config.yaml');
  assert.ok(!fs.existsSync(path.join(s.home, '.hermes')),
    'NOTHING written to the real (temp) ~/.hermes');
});

test('SC2 --local --claude writes ./.claude (agents+commands+hooks), nothing to ~/.claude', () => {
  const s = setup({ claude: true, hermes: false });
  const res = runInstaller(s, ['--claude', '--local']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  const local = path.join(s.proj, '.claude');
  const agents = fs.existsSync(path.join(local, 'agents'))
    ? fs.readdirSync(path.join(local, 'agents')).filter((f) => f.startsWith('pensieve-') && f.endsWith('.md'))
    : [];
  assert.equal(agents.length, 7, `exactly 7 translated agents in ./.claude/agents, got ${agents}`);
  const commands = fs.existsSync(path.join(local, 'commands'))
    ? fs.readdirSync(path.join(local, 'commands')).filter((f) => f.startsWith('pensieve-'))
    : [];
  assert.equal(commands.length, 15, `15 pensieve-* commands in ./.claude/commands, got ${commands.length}`);
  const settings = JSON.parse(fs.readFileSync(path.join(local, 'settings.json'), 'utf8'));
  assert.match(JSON.stringify(settings.hooks || {}), /scope-guard\.py/, 'hooks wired in local settings.json');
  assert.ok(!fs.existsSync(path.join(s.home, '.claude')),
    'NOTHING written to the real (temp) ~/.claude');
});

test('SC2 explicit --global --claude targets the user home, not the project dir', () => {
  const s = setup({ claude: true, hermes: false });
  const res = runInstaller(s, ['--claude', '--global']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  assert.ok(fs.existsSync(path.join(s.home, '.claude', 'settings.json')),
    'settings.json under the (temp) user home');
  assert.ok(!fs.existsSync(path.join(s.proj, '.claude')), 'nothing written to the cwd');
});

// ===========================================================================
// SC3 — toolbox image: reuse when present, build once when missing (INSTALL-03)
// ===========================================================================
test('SC3 toolbox image present → reused, docker build never invoked', () => {
  const s = setup({ claude: true, hermes: false, toolboxPresent: true });
  const res = runInstaller(s, ['--claude']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  const builds = dockerLog(s).filter((l) => l.startsWith('build '));
  assert.equal(builds.length, 0, `image present must be reused, not rebuilt — docker log:\n${dockerLog(s).join('\n')}`);
});

test('SC3 toolbox image absent → built exactly once from docker/Dockerfile.pensieve-toolbox', () => {
  const s = setup({ claude: true, hermes: false, toolboxPresent: false });
  const res = runInstaller(s, ['--claude']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  const builds = dockerLog(s).filter((l) => l.startsWith('build '));
  assert.equal(builds.length, 1, `exactly one build expected — docker log:\n${dockerLog(s).join('\n')}`);
  assert.match(builds[0], /-f \S*docker\/Dockerfile\.pensieve-toolbox/,
    `build uses docker/Dockerfile.pensieve-toolbox: ${builds[0]}`);
  assert.match(builds[0], /-t pensieve-toolbox:local/, `build tags pensieve-toolbox:local: ${builds[0]}`);
});

test('SC3 base image absent → clear prerequisite failure naming the base image', () => {
  const s = setup({ claude: true, hermes: false, toolboxPresent: false, baseAbsent: true });
  const res = runInstaller(s, ['--claude']);
  assert.notEqual(res.status, 0, 'missing base image must fail the install');
  const out = combined(res);
  assert.match(out, /pentest-toolbox:full/, 'message names the missing base image');
  assert.match(out, /base image/i, 'message says the base image is the problem');
  assert.ok(!fs.existsSync(path.join(s.home, '.claude')),
    'nothing wired when the prerequisite is missing');
});

// ===========================================================================
// SC4 — profile discipline: no pentest default, Hermes-only passthrough (INSTALL-04)
// ===========================================================================
test('SC4 no installer script carries a pentest profile default', () => {
  const scripts = [
    path.join(REPO, 'install.sh'),
    path.join(REPO, 'runtimes', 'hermes', 'install.sh'),
    path.join(REPO, 'runtimes', 'claude-code', 'install.sh'),
  ];
  const profileDefault = /(profile[^A-Za-z0-9_-]*[=:]\s*["']?pentest\b)/i;
  for (const f of scripts) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, profileDefault, `${f} must not default --profile to pentest`);
    assert.doesNotMatch(src, /profiles\/pentest/, `${f} must not reference a pentest profile path`);
  }
});

test('SC4 hermes global without --profile wires the default home, creates no profiles/ tree', () => {
  const s = setup({ claude: false, hermes: true });
  prepareHermesHome(path.join(s.home, '.hermes'));
  const res = runInstaller(s, ['--hermes']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  assert.ok(fs.existsSync(path.join(s.home, '.hermes', 'hooks', 'scope-guard.py')),
    'default profile home wired directly');
  assert.ok(!fs.existsSync(path.join(s.home, '.hermes', 'profiles')),
    'no profiles/ tree is created when --profile is omitted');
});

test('SC4 --profile <name> is honoured as a Hermes passthrough into profiles/<name>', () => {
  const s = setup({ claude: false, hermes: true });
  prepareHermesHome(path.join(s.home, '.hermes', 'profiles', 'qa'));
  const res = runInstaller(s, ['--hermes', '--profile', 'qa']);
  assert.equal(res.status, 0, `expected rc=0, got:\n${combined(res)}`);
  const qa = path.join(s.home, '.hermes', 'profiles', 'qa');
  assert.ok(fs.existsSync(path.join(qa, 'hooks', 'scope-guard.py')),
    'hooks wired inside profiles/qa');
  assert.match(fs.readFileSync(path.join(qa, 'config.yaml'), 'utf8'), /scope-guard\.py/,
    'profile config.yaml wired');
  assert.ok(!fs.existsSync(path.join(s.home, '.hermes', 'config.yaml')),
    'the default home config is not touched by a profile install');
});

test('SC4 --profile with --claude fails: the passthrough is Hermes-only', () => {
  const s = setup({ claude: true, hermes: true });
  const res = runInstaller(s, ['--claude', '--profile', 'qa']);
  assert.notEqual(res.status, 0, '--profile under --claude must fail');
  const out = combined(res);
  assert.match(out, /--profile/, 'message names --profile');
  assert.match(out, /hermes/i, 'message says it is Hermes-only');
  assert.ok(!fs.existsSync(path.join(s.home, '.claude')), 'nothing installed');
});

// ===========================================================================
// SC5 — idempotency, backups, PATH wiring, next step (INSTALL-05)
// ===========================================================================
function listNames(dir, prefix) {
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).sort()
    : [];
}

// Backup-dir fingerprint: relpath + dev/inode + mtime. Any re-created or
// overwritten backup shows up as a new/changed entry even when a timestamped
// NAME collides (same second) — this is exactly the duplicate-backup
// regression SC5 guards against.
function snapshotBackups(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d).sort()) {
      const p = path.join(d, e);
      const r = rel ? `${rel}/${e}` : e;
      const st = fs.lstatSync(p);
      if (st.isDirectory()) walk(p, r);
      else out.push(`${r}:${st.dev}:${st.ino}:${Math.floor(st.mtimeMs)}`);
    }
  };
  walk(dir, '');
  return out;
}

const sdkSymlink = (s) => path.join(s.home, '.pensieve', 'bin', 'pensieve-sdk');

test('SC5 claude: re-run into the same HOME is a no-op (rc=0, same artifacts, no duplicate backup)', () => {
  const s = setup({ claude: true, hermes: false });
  const r1 = runInstaller(s, ['--claude']);
  assert.equal(r1.status, 0, `first run must succeed, got:\n${combined(r1)}`);
  assert.match(r1.stdout, /Next:/, 'first run prints a Next: line');
  const home = path.join(s.home, '.claude');
  const artifacts1 = {
    agents: listNames(path.join(home, 'agents'), 'pensieve-'),
    commands: listNames(path.join(home, 'commands'), 'pensieve-'),
    hooks: listNames(path.join(home, 'hooks'), ''),
  };
  const backups1 = snapshotBackups(path.join(home, 'backups'));
  assert.equal(backups1.length, 1, `first run backs up the pre-change settings.json once, got ${backups1}`);
  const settings1 = fs.readFileSync(path.join(home, 'settings.json'), 'utf8');

  const r2 = runInstaller(s, ['--claude']);
  assert.equal(r2.status, 0, `second run must succeed, got:\n${combined(r2)}`);
  assert.match(r2.stdout, /Next:/, 'second run still prints the next step');
  assert.deepEqual({
    agents: listNames(path.join(home, 'agents'), 'pensieve-'),
    commands: listNames(path.join(home, 'commands'), 'pensieve-'),
    hooks: listNames(path.join(home, 'hooks'), ''),
  }, artifacts1, 'identical artifact set after the re-run');
  assert.deepEqual(snapshotBackups(path.join(home, 'backups')), backups1,
    'an unchanged settings.json must not gain a second backup');
  assert.equal(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'), settings1,
    'settings.json is byte-identical after the re-run');

  assert.ok(fs.lstatSync(sdkSymlink(s)).isSymbolicLink(),
    '~/.pensieve/bin/pensieve-sdk is a symlink under the temp HOME');
  const hooksJson = JSON.stringify(JSON.parse(settings1).hooks || {});
  assert.equal((hooksJson.match(/scope-guard\.py/g) || []).length, 1,
    'scope-guard registered exactly once');
  assert.equal((hooksJson.match(/injection-scan\.py/g) || []).length, 1,
    'injection-scan registered exactly once');
});

test('SC5 hermes: re-run succeeds, config byte-identical, no duplicate config backup', () => {
  const s = setup({ claude: false, hermes: true });
  prepareHermesHome(path.join(s.home, '.hermes'));
  const r1 = runInstaller(s, ['--hermes']);
  assert.equal(r1.status, 0, `first run must succeed, got:\n${combined(r1)}`);
  assert.match(r1.stdout, /Next:/, 'first run prints a Next: line');
  const hh = path.join(s.home, '.hermes');
  const cfg1 = fs.readFileSync(path.join(hh, 'config.yaml'), 'utf8');
  const skills1 = listNames(path.join(hh, 'skills', 'software-development'), 'pensieve-');
  const backups1 = snapshotBackups(path.join(hh, 'backups'));
  assert.equal(backups1.length, 1, `first run backs up the pre-change config.yaml once, got ${backups1}`);

  const r2 = runInstaller(s, ['--hermes']);
  assert.equal(r2.status, 0, `second run must succeed, got:\n${combined(r2)}`);
  assert.match(r2.stdout, /Next:/, 'second run still prints the next step');
  assert.equal(fs.readFileSync(path.join(hh, 'config.yaml'), 'utf8'), cfg1,
    'config.yaml is byte-identical after the re-run');
  assert.deepEqual(listNames(path.join(hh, 'skills', 'software-development'), 'pensieve-'), skills1,
    'same command-skill symlinks after the re-run');
  assert.deepEqual(snapshotBackups(path.join(hh, 'backups')), backups1,
    'an unchanged config.yaml must not gain a second backup');
  assert.ok(fs.lstatSync(sdkSymlink(s)).isSymbolicLink(),
    '~/.pensieve/bin/pensieve-sdk is a symlink under the temp HOME');
});

// ===========================================================================
// 18-02 — thin delegates: legacy runtime-script invocations ≡ install.sh
// ===========================================================================
// The legacy entrypoints runtimes/<r>/install.sh must produce EXACTLY the
// install that ./install.sh produces for that runtime and target — one
// installer code path, old flags as aliases. Equivalence is proven by
// fingerprinting the entire temp HOME after each run (paths normalized).

// pensieve-sdk stub: the legacy engines call `pensieve-sdk help` as a smoke test
// BEFORE install.sh has exported ~/.pensieve/bin, so a bare exit-0 shim keeps
// pre-delegation and post-delegation runs comparable.
function addSdkShim(s) {
  fs.writeFileSync(path.join(s.shims, 'pensieve-sdk'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
}

// Fingerprint a tree: sorted relpaths -> normalized content / symlink target.
// Normalized away: the tree root (so two different temp HOMEs compare equal),
// backup-name timestamps (YYYYMMDD-HHMMSS) and marker ISO timestamps.
function fingerprintTree(root) {
  const out = {};
  const norm = (t) => String(t).split(root).join('<ROOT>')
    .replace(/\d{8}-\d{6}/g, '<TS>')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<ISO>');
  const walk = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d).sort()) {
      const p = path.join(d, e);
      const r = rel ? `${rel}/${e}` : e;
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out[norm(r)] = `symlink:${norm(fs.readlinkSync(p))}`;
      else if (st.isDirectory()) walk(p, r);
      else out[norm(r)] = norm(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(root, '');
  return out;
}

test('18-02 delegate contract: runtimes/claude-code/install.sh --home <dir> ≡ install.sh --claude --home <dir>', () => {
  // A — the legacy runtime script with its legacy flag
  const a = setup({ claude: true, hermes: false });
  addSdkShim(a);
  const aTarget = path.join(a.home, 'eng', '.claude');
  const ra = runScript(path.join(REPO, 'runtimes', 'claude-code', 'install.sh'), a, ['--home', aTarget]);
  assert.equal(ra.status, 0, `legacy runtime script must keep working, got:\n${combined(ra)}`);

  // B — the one installer, same runtime, same explicit target
  const b = setup({ claude: true, hermes: false });
  addSdkShim(b);
  const bTarget = path.join(b.home, 'eng', '.claude');
  const rb = runInstaller(b, ['--claude', '--home', bTarget]);
  assert.equal(rb.status, 0, `install.sh must accept an explicit target (--home), got:\n${combined(rb)}`);

  assert.deepEqual(fingerprintTree(a.home), fingerprintTree(b.home),
    'legacy invocation and direct install.sh must produce the identical install');
});

test('18-02 delegate contract: runtimes/hermes/install.sh --home <dir> --profile <name> ≡ install.sh --hermes --home <dir> --profile <name>', () => {
  const a = setup({ claude: false, hermes: true });
  addSdkShim(a);
  const aBase = path.join(a.home, 'eng', '.hermes');
  prepareHermesHome(path.join(aBase, 'profiles', 'qa'));
  const ra = runScript(path.join(REPO, 'runtimes', 'hermes', 'install.sh'), a, ['--home', aBase, '--profile', 'qa']);
  assert.equal(ra.status, 0, `legacy runtime script must keep working, got:\n${combined(ra)}`);

  const b = setup({ claude: false, hermes: true });
  addSdkShim(b);
  const bBase = path.join(b.home, 'eng', '.hermes');
  prepareHermesHome(path.join(bBase, 'profiles', 'qa'));
  const rb = runInstaller(b, ['--hermes', '--home', bBase, '--profile', 'qa']);
  assert.equal(rb.status, 0, `install.sh must accept --home + --profile passthrough, got:\n${combined(rb)}`);

  assert.deepEqual(fingerprintTree(a.home), fingerprintTree(b.home),
    'legacy invocation and direct install.sh must produce the identical install');
});

test('18-02 delegate contract: legacy entrypoints still die on unknown args', () => {
  const s = setup({ claude: true, hermes: true });
  const rc = runScript(path.join(REPO, 'runtimes', 'claude-code', 'install.sh'), s, ['--bogus']);
  assert.notEqual(rc.status, 0, 'claude-code delegate must die on unknown args');
  const rh = runScript(path.join(REPO, 'runtimes', 'hermes', 'install.sh'), s, ['--bogus']);
  assert.notEqual(rh.status, 0, 'hermes delegate must die on unknown args');
});

// ===========================================================================
// 18-02 — docs: one documented install entry (./install.sh)
// ===========================================================================
test('18-02 docs: README documents ./install.sh as the one entry; no per-runtime install instructions', () => {
  const readme = fs.readFileSync(path.join(REPO, 'README.md'), 'utf8');
  assert.match(readme, /\.\/install\.sh/, 'README documents ./install.sh');
  assert.doesNotMatch(readme, /runtimes\/(claude-code|hermes)\/install\.sh/,
    'no bespoke per-runtime install instructions remain as the documented entry');
  // the flags table lists the unified installer's surface
  for (const f of ['--claude', '--hermes', '--global', '--local', '--profile']) {
    assert.ok(readme.includes(f), `README flags table lists ${f}`);
  }
  // prerequisites line: docker + node + python3
  assert.match(readme, /docker/i, 'README names docker as a prerequisite');
  assert.match(readme, /python3/, 'README names python3 as a prerequisite');
  assert.match(readme, /[Nn]ode/, 'README names node as a prerequisite');

  const lab = fs.readFileSync(path.join(REPO, 'lab', 'README.md'), 'utf8');
  assert.doesNotMatch(lab, /runtimes\/(claude-code|hermes)\/install\.sh/,
    'lab README installs via the unified installer, not the legacy runtime scripts');

  const arch = fs.readFileSync(path.join(REPO, 'docs', 'ARCHITECTURE.md'), 'utf8');
  assert.match(arch, /thin delegates?/i, 'ARCHITECTURE records the thin-delegate installer model');
  assert.match(arch, /bin\/pensieve/, 'ARCHITECTURE keeps bin/pensieve translation in the installer story');
});

// ===========================================================================
// 18-02 — both-runtime end-to-end: claude-code AND hermes via the one installer
// ===========================================================================
test('18-02 e2e: both runtimes install side by side via install.sh (agents/commands/hooks AND skills/hooks land in each target)', () => {
  const s = setup({ claude: true, hermes: true, toolboxPresent: false });
  prepareHermesHome(path.join(s.home, '.hermes'));

  // claude-code first, hermes second — same HOME, same docker shim state
  const r1 = runInstaller(s, ['--claude']);
  assert.equal(r1.status, 0, `claude-code install must succeed, got:\n${combined(r1)}`);
  assert.match(r1.stdout, /Next:/, 'claude install prints the next step');
  const r2 = runInstaller(s, ['--hermes']);
  assert.equal(r2.status, 0, `hermes install must succeed, got:\n${combined(r2)}`);
  assert.match(r2.stdout, /Next:/, 'hermes install prints the next step');

  // claude-code target: 7 translated agents + 15 commands + hooks in settings.json
  const ch = path.join(s.home, '.claude');
  assert.equal(listNames(path.join(ch, 'agents'), 'pensieve-').length, 7,
    'exactly 7 translated agents in ~/.claude/agents');
  assert.equal(listNames(path.join(ch, 'commands'), 'pensieve-').length, 15,
    '15 pensieve-* commands in ~/.claude/commands');
  const hooksJson = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ch, 'settings.json'), 'utf8')).hooks || {});
  assert.match(hooksJson, /scope-guard\.py/, 'scope-guard registered in ~/.claude/settings.json');
  assert.match(hooksJson, /injection-scan\.py/, 'injection-scan registered in ~/.claude/settings.json');
  assert.ok(fs.existsSync(path.join(ch, 'pensieve')), '~/.claude/pensieve reference tree wired');

  // hermes target: hooks + skill + command skills, config wired
  const hh = path.join(s.home, '.hermes');
  assert.ok(fs.existsSync(path.join(hh, 'hooks', 'scope-guard.py')), '~/.hermes/hooks/scope-guard.py installed');
  assert.ok(fs.existsSync(path.join(hh, 'skills', 'pensieve')), '~/.hermes/skills/pensieve wired');
  assert.match(fs.readFileSync(path.join(hh, 'config.yaml'), 'utf8'), /scope-guard\.py/,
    'hooks registered in ~/.hermes/config.yaml');
  const repoCmdSkills = fs.readdirSync(path.join(REPO, 'skills')).filter((d) => d.startsWith('pensieve-')).length;
  assert.equal(listNames(path.join(hh, 'skills', 'software-development'), 'pensieve-').length, repoCmdSkills,
    `all ${repoCmdSkills} command skills symlinked into the hermes home`);

  // the second runtime reuses the toolbox the first one built
  assert.equal(dockerLog(s).filter((l) => l.startsWith('build ')).length, 1,
    `toolbox built exactly once for both installs — docker log:\n${dockerLog(s).join('\n')}`);
  // one shared pensieve-sdk on PATH
  assert.ok(fs.lstatSync(sdkSymlink(s)).isSymbolicLink(), '~/.pensieve/bin/pensieve-sdk symlink present');
});
