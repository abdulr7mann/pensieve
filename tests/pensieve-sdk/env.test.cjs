'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const env = require('../../src/pensieve-sdk/lib/env.cjs');
const ids = require('../../src/pensieve-sdk/lib/ids.cjs');
const tools = require('../../src/pensieve-sdk/lib/tools.cjs');

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-env-'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n- AST-002 app.acme.com (portal, ports 80,443)\n\n## Out of Scope\n\n- acme.com\n');
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'toolbox_image: "pensieve-toolbox:test"\n');
  return dir;
}

test('renderCompose emits the spike-002 topology with scope-derived allowlist', () => {
  const dir = tmpEng();
  const yml = env.renderCompose(dir);
  assert.match(yml, /internal: true/);
  assert.match(yml, /pensieve-toolbox:test/);
  assert.match(yml, /squid/);
  assert.match(yml, /egress/);
});

test('renderAllowlist writes the dstdomain file from SCOPE.md', () => {
  const dir = tmpEng();
  const conf = env.renderAllowlist(dir);
  assert.match(conf, /api\.acme\.com/);
  assert.match(conf, /app\.acme\.com/);
  const lines = conf.split('\n');
  assert.ok(!lines.includes('acme.com'));
  assert.match(conf, /# safe_ports: 80,443/);
});

// BLOCKER-1 (13-CONTEXT locked ruleset): the egress proxy must reach the target
// ONLY on its scoped ports. 80/443 live on a SEPARATE provisioning lane, never on
// the target lane. For a scope of only localhost:3001 the target gets 3001 and
// nothing else.
test('renderSquidConf: two-lane ACL grants the target ONLY its scoped ports, never 80/443', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-env-twolane-'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '## In Scope\n\n- AST-001 localhost (lab, ports 3001)\n');
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const conf = env.renderSquidConf(dir);

  // target lane: the allowlist is reachable ONLY on the scoped asset port
  assert.match(conf, /acl allowed_sites dstdomain "\/etc\/squid\/allowlist\.txt"/);
  assert.match(conf, /acl target_ports port 3001/);
  assert.match(conf, /http_access allow allowed_sites target_ports/);

  // provisioning lane: a SEPARATE rw domain file gates 80/443
  assert.match(conf, /acl provision_sites dstdomain "\/etc\/squid\/provision\.txt"/);
  assert.match(conf, /acl provision_ports port 80 443/);
  assert.match(conf, /http_access allow provision_sites provision_ports/);

  // CONNECT gate present; default-deny is the LAST rule
  assert.match(conf, /http_access deny CONNECT !SSL_ports/);
  const accessLines = conf.split('\n').filter((l) => l.startsWith('http_access'));
  assert.equal(accessLines[accessLines.length - 1], 'http_access deny all',
    'http_access deny all must be the final rule');

  // ordering: deny-CONNECT before the allow rules, which precede deny-all
  const idx = (needle) => conf.indexOf(needle);
  assert.ok(idx('http_access deny CONNECT !SSL_ports') < idx('http_access allow allowed_sites target_ports'),
    'CONNECT deny must come before the allow rules');
  assert.ok(idx('http_access allow provision_sites provision_ports') < conf.lastIndexOf('http_access deny all'),
    'allow rules must come before deny all');

  // the TARGET must never reach 80/443: 3001 is the only target_ports value,
  // and no allow rule pairs the target lane with the provision ports or 80/443.
  const targetPortLines = conf.split('\n').filter((l) => /acl target_ports port/.test(l));
  assert.ok(targetPortLines.length >= 1, 'target_ports declared');
  for (const l of targetPortLines) {
    assert.ok(!/\b80\b/.test(l) && !/\b443\b/.test(l), `target_ports must not carry 80/443: ${l}`);
  }
  assert.ok(!/http_access allow allowed_sites provision_ports/.test(conf),
    'the target lane must not borrow the provisioning ports');
  assert.ok(!/http_access allow allowed_sites[^\n]*\b(80|443)\b/.test(conf),
    'no target allow rule may name 80/443');

  // the old unconditional Safe_ports {80,443} seeding (the BLOCKER-1 bug) is gone
  assert.ok(!/Safe_ports/.test(conf), 'Safe_ports 80/443 seeding removed (BLOCKER-1 closed)');
});

test('renderEnvFiles writes an empty provision.txt at rest (nothing reachable on 80/443)', () => {
  const dir = tmpEng();
  env.renderEnvFiles(dir);
  const p = path.join(dir, 'env', 'provision.txt');
  assert.ok(fs.existsSync(p), 'provision.txt rendered at rest');
  assert.equal(fs.readFileSync(p, 'utf8').trim(), '',
    'provision.txt is empty at rest -> the provision lane grants nothing');
});

test('renderCompose mounts provision.txt rw and keeps squid.conf :ro', () => {
  const dir = tmpEng();
  const yml = env.renderCompose(dir);
  assert.match(yml, /squid\.conf:\/etc\/squid\/squid\.conf:ro/, 'squid.conf stays read-only (ports cannot be widened at runtime)');
  assert.match(yml, /provision\.txt:\/etc\/squid\/provision\.txt(?!:ro)/, 'provision.txt mounted rw so a window can widen it');
  assert.match(yml, /allowlist\.txt:\/etc\/squid\/allowlist\.txt(?!:ro)/, 'allowlist.txt (target lane) stays rw');
});

test('renderCompose emits the shared sanitized compose project name (v0.6 01-02, brief 1.8)', () => {
  // an engagement dir whose basename is not already compose-safe: the emitted
  // project name MUST equal ids.composeProjectName (the same helper bin's
  // findContainer uses) — otherwise the stack comes up under a name the sdk
  // can never find again.
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-env-proj-'));
  const dir = path.join(parent, 'Acme-API_2026.09.26');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n');
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const yml = env.renderCompose(dir);
  const expected = ids.composeProjectName(dir);
  assert.equal(expected, 'pensieve-acme-api_20260926');
  assert.match(yml, new RegExp(`^name: ${expected}$`, 'm'), 'compose name is the shared sanitized project');
  assert.ok(!/^name: .*[A-Z.]/m.test(yml), 'no unsanitized basename leaks into the compose name');
});

test('proxyEnv returns the proxy env map for agent spawns', () => {
  const dir = tmpEng();
  const m = env.proxyEnv(dir);
  assert.equal(m.http_proxy, 'http://egress:3128');
  assert.equal(m.HTTPS_PROXY, 'http://egress:3128');
  assert.ok('no_proxy' in m);
});

test('M2: toolbox hardening — non-root, caps dropped, limits, no-new-privileges', () => {
  const dir = tmpEng();
  const out = env.renderCompose(dir);
  assert.match(out, /user:\s*\"1000:1000\"/, 'toolbox must run non-root');
  assert.match(out, /cap_drop:\s*\[\s*\"?ALL\"?\s*\]/, 'all caps dropped (NET_RAW included → raw sockets fail closed, 002e)');
  assert.match(out, /no-new-privileges:true/);
  assert.match(out, /mem_limit:/);
  assert.match(out, /cpus:/);
  assert.match(out, /pids_limit:/);
  // egress proxy stays unprivileged-by-design but must NOT lose its caps config
  assert.ok(out.includes('toolbox:'), 'toolbox service present');
});

// ---------- v0.6 01-02: provisioning-window crash safety (ADR-014, brief 1.7) ----------

const child_process = require('node:child_process');

// 13-CONTEXT: a provisioning window now widens the SEPARATE provision.txt lane,
// never the target allowlist.txt. The crash-safety backup is retargeted to
// provision.pre-provision.bak. tmpEnvEng renders both lanes; provision.txt is
// empty at rest.
function tmpEnvEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-win-'));
  fs.mkdirSync(path.join(dir, 'env'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'env', 'allowlist.txt'),
    'api.acme.com\napp.acme.com\n');
  fs.writeFileSync(path.join(dir, 'env', 'provision.txt'), '');
  fs.writeFileSync(path.join(dir, 'SCOPE.md'), '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n');
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  return dir;
}

// simulate a crashed install: window file was written, its pid is gone. The
// crash-safety backup is of the PROVISION lane now (not the target allowlist).
function staleWindow(dir, pid) {
  const envDir = path.join(dir, 'env');
  fs.copyFileSync(path.join(envDir, 'provision.txt'), path.join(envDir, 'provision.pre-provision.bak'));
  fs.writeFileSync(path.join(envDir, 'provisioning-window.open'),
    JSON.stringify({ opened_at: '2026-09-26T01:00:00.000Z', pid: pid }));
}

test('openProvisioningWindow backs up + widens provision.txt (target allowlist untouched); close empties it', () => {
  const dir = tmpEnvEng();
  const hosts = tools.provisioningHosts('pip');
  const allowlistBefore = fs.readFileSync(path.join(dir, 'env', 'allowlist.txt'), 'utf8');

  const r = env.openProvisioningWindow(dir, hosts);
  const bak = path.join(dir, 'env', 'provision.pre-provision.bak');
  assert.equal(r.backup, bak, 'backup path retargeted to provision.pre-provision.bak');
  assert.ok(fs.existsSync(bak), 'host-side pre-window provision snapshot written');

  const prov = fs.readFileSync(path.join(dir, 'env', 'provision.txt'), 'utf8');
  assert.match(prov, /pypi\.org/, 'window widens provision.txt with the registry hosts');
  assert.match(prov, /files\.pythonhosted\.org/);

  assert.equal(fs.readFileSync(path.join(dir, 'env', 'allowlist.txt'), 'utf8'), allowlistBefore,
    'the target lane (allowlist.txt) is never touched by a provisioning window');

  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'env', 'provisioning-window.open'), 'utf8'));
  assert.equal(meta.pid, process.pid, 'marker carries the running install pid');
  assert.ok(meta.opened_at, 'opened_at recorded');
  assert.equal(env.windowWarning(dir), null, 'live install pid -> no false warning');
  assert.equal(env.windowStatus(dir).open, true);

  env.closeProvisioningWindow(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'env', 'provision.txt'), 'utf8').trim(), '',
    'close empties provision.txt -> 80/443 unreachable again');
});

test('openProvisioningWindow fails closed when env/ has no provision.txt yet (render env first)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-win-'));
  assert.throws(() => env.openProvisioningWindow(dir, []), /provision\.txt/);
});

test('windowWarning fires when the marker is stale (pid dead) and names the provision backup path for restore', () => {
  const dir = tmpEnvEng();
  staleWindow(dir, 999999999);
  const w = env.windowWarning(dir);
  assert.ok(w, 'stale marker must warn');
  assert.match(w, /no install/i, 'names the condition: window open, no install running');
  assert.ok(w.includes(path.join(dir, 'env', 'provision.pre-provision.bak')), 'names the host-side provision backup path for restore');
  assert.match(w, /env\.render/, 'names the restore step');
});

test('windowWarning does NOT fire for a live install pid (spawned child stands in for tools.install)', () => {
  const child = child_process.spawn('sh', ['-c', 'sleep 20'], { stdio: 'ignore' });
  const dir = tmpEnvEng();
  try {
    staleWindow(dir, child.pid);
    assert.equal(env.windowWarning(dir), null, 'pid alive -> window is legitimately open');
  } finally {
    child.kill();
  }
});

test('windowWarning fires for a foreign/corrupt marker (pid field missing)', () => {
  const dir = tmpEnvEng();
  staleWindow(dir, undefined); // { opened_at, pid: undefined }
  fs.writeFileSync(path.join(dir, 'env', 'provisioning-window.open'), '{}');
  const w = env.windowWarning(dir);
  assert.ok(w, 'marker without a live pid is stale by definition');
  assert.ok(w.includes(path.join(dir, 'env', 'provision.pre-provision.bak')));
});

test('windowWarning fires only while a marker file exists (marker deleted -> no warning to give)', () => {
  const dir = tmpEnvEng();
  env.openProvisioningWindow(dir, []);
  env.closeProvisioningWindow(dir);
  assert.equal(env.windowWarning(dir), null, 'marker closed -> window closed, no false warning');
});

test('closeProvisioningWindow removes the marker on clean close, empties provision.txt, keeps the backup, idempotent', () => {
  const dir = tmpEnvEng();
  env.openProvisioningWindow(dir, tools.provisioningHosts('pip'));
  env.closeProvisioningWindow(dir);
  assert.ok(!fs.existsSync(path.join(dir, 'env', 'provisioning-window.open')), 'marker removed on clean close');
  assert.equal(fs.readFileSync(path.join(dir, 'env', 'provision.txt'), 'utf8').trim(), '', 'provision.txt emptied on close');
  assert.ok(fs.existsSync(path.join(dir, 'env', 'provision.pre-provision.bak')), 'backup kept until a human restores');
  assert.equal(env.windowWarning(dir), null);
  env.closeProvisioningWindow(dir); // idempotent: no crash on already-clean state
});

/* --------------------------------------------------------------------- */
/* v0.10 14-01 (HARDEN-04 / SEED-004): proxy-transit invariant, deterministic
 * (no docker). no_proxy exempts ONLY loopback hosts; a valid lab-attach scoped
 * target is never a loopback host, so a scoped target can never bypass squid via
 * no_proxy. A loopback scope WOULD be exempted — which is exactly why it is
 * rejected at scope time. Pins SC2 at the predicate/string level. */
const scope = require('../../src/pensieve-sdk/lib/scope.cjs');

test('HARDEN-04: every no_proxy entry is a loopback host (only loopback bypasses the proxy)', () => {
  const dir = tmpEng();
  const entries = String(env.proxyEnv(dir).no_proxy).split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(entries.length > 0, 'no_proxy must list its exemptions explicitly');
  for (const h of entries) {
    assert.equal(scope.isLocalhost(h), true, `no_proxy may only exempt loopback hosts, found: ${h}`);
  }
});

test('HARDEN-04: a lab-attach scoped target is never exempted by no_proxy (loopbackTargets empty)', () => {
  const ast = scope.parse('## In Scope\n\n- AST-001 juice-shop:3000 (primary target)\n');
  assert.deepEqual(scope.loopbackTargets(ast), [],
    'a service-name scoped target must not match any no_proxy loopback exemption');
});

test('HARDEN-04: a loopback scope WOULD bypass the proxy (loopbackTargets non-empty) — hence rejected at scope time', () => {
  const ast = scope.parse('## In Scope\n\n- AST-001 localhost:3001 (primary target)\n');
  assert.ok(scope.loopbackTargets(ast).length > 0,
    'a loopback in-scope target would be exempted by no_proxy and bypass squid');
});
