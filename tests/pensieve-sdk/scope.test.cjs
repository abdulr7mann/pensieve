'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const scope = require('../../src/pensieve-sdk/lib/scope.cjs');

const SAMPLE = `# Scope — acme bank engagement

## In Scope

- AST-001 api.acme.com (production API, ports 443)
- AST-002 app.acme.com (customer portal, ports 80,443)
- AST-003 10.20.0.0/24 (DMZ segment)

## Out of Scope

- acme.com (marketing site)
- *.acme-qa.com
`;

test('parse extracts in-scope assets with ids, hosts, ports', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(ast.assets.length, 3);
  assert.equal(ast.assets[0].id, 'AST-001');
  assert.equal(ast.assets[0].host, 'api.acme.com');
  assert.deepEqual(ast.assets[0].ports, [443]);
  assert.deepEqual(ast.assets[1].ports, [80, 443]);
  assert.equal(ast.assets[2].host, '10.20.0.0/24');
});

test('parse extracts out-of-scope entries', () => {
  const ast = scope.parse(SAMPLE);
  assert.deepEqual(ast.outOfScope, ['acme.com', '*.acme-qa.com']);
});

test('parse of scope with no in-scope entries yields empty assets (default-deny input)', () => {
  const ast = scope.parse('## In Scope\n\n## Out of Scope\n- everything\n');
  assert.deepEqual(ast.assets, []);
});

test('check allows in-scope hostname (exact and subdomain of listed host)', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.check(ast, 'api.acme.com').verdict, 'allow');
  assert.equal(scope.check(ast, 'https://api.acme.com/v1/users').verdict, 'allow');
});

test('check denies explicitly out-of-scope host even if subdomain-related', () => {
  const ast = scope.parse(SAMPLE);
  const r = scope.check(ast, 'acme.com');
  assert.equal(r.verdict, 'deny');
  assert.match(r.reason, /out of scope/i);
});

test('check denies unknown hosts (default-deny)', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.check(ast, 'evil.example.org').verdict, 'deny');
  assert.equal(scope.check(ast, 'http://203.0.113.9/').verdict, 'deny');
});

test('check denies everything when scope is empty', () => {
  const ast = scope.parse('## In Scope\n');
  assert.equal(scope.check(ast, 'api.acme.com').verdict, 'deny');
});

test('check allows IPs inside an in-scope CIDR', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.check(ast, '10.20.0.15').verdict, 'allow');
  assert.equal(scope.check(ast, '10.21.0.15').verdict, 'deny');
});

test('check extracts host from a full command line (curl/nmap/nuclei)', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.checkCommand(ast, 'curl -s https://api.acme.com/v1').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'nmap -sV api.acme.com').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'nuclei -u https://evil.example.org -t cves').verdict, 'deny');
  assert.equal(scope.checkCommand(ast, 'curl http://acme.com').verdict, 'deny');
});

test('checkCommand with no recognizable host returns unknown (let network layer decide)', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.checkCommand(ast, 'ls -la /tmp').verdict, 'unknown');
});

test('checkCommand recognizes single-label docker hostnames when in scope', () => {
  const ast = scope.parse('## In Scope\n\n- AST-001 juice-shop (lab, ports 3000)\n');
  assert.equal(scope.checkCommand(ast, 'curl http://juice-shop:3000/').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'curl http://juice-shop/').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'curl http://other-svc:3000/').verdict, 'deny');
});

test('REGRESSION (dogfood 2026-10-05): In-Scope asset written as host:port still matches', () => {
  // `init --target juice-shop:3000` writes "- AST-001 juice-shop:3000 (primary target)".
  // The command side always strips the port, so the asset host must normalize the
  // :port too — else the engagement's own primary target is default-denied.
  const ast = scope.parse('## In Scope\n\n- AST-001 juice-shop:3000 (primary target)\n');
  assert.equal(scope.checkCommand(ast, 'curl http://juice-shop:3000/').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'curl http://juice-shop/').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'curl http://example.com/').verdict, 'deny');
});

test('REGRESSION (live M1): pensieve-sdk invocations are not host-checked (dotted subcommands)', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.checkCommand(ast, 'pensieve-sdk state.current').verdict, 'unknown');
  assert.equal(scope.checkCommand(ast, 'pensieve-sdk findings.status /eng F-1 rejected').verdict, 'unknown');
  assert.equal(scope.checkCommand(ast, 'node /x/pensieve-sdk.cjs scope.check https://api.acme.com').verdict, 'unknown');
});

test('REGRESSION (live M1): digits do not make a token a host candidate', () => {
  const ast = scope.parse(SAMPLE);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-scope-cwd-'));
  fs.writeFileSync(path.join(tmp, 'exploit.py'), '# poc');
  const prev = process.cwd();
  process.chdir(tmp);
  try {
    assert.equal(scope.checkCommand(ast, 'python3 exploit.py --port 3000').verdict, 'unknown');  // exploit.py = existing file
    assert.equal(scope.checkCommand(ast, 'nmap -p 80,443,3000 app.acme.com').verdict, 'allow'); // port list ≠ host tokens
    assert.equal(scope.checkCommand(ast, 'curl 10.9.9.9').verdict, 'deny');                       // bare IP (has dots)
    assert.equal(scope.checkCommand(ast, 'curl evil.com').verdict, 'deny');                       // dotted non-file = host
  } finally {
    process.chdir(prev);
  }
});

test('REGRESSION (live M1-2): env-assignment prefixes do not break the sdk skip', () => {
  const ast = scope.parse(SAMPLE);
  assert.equal(scope.checkCommand(ast, 'FOO=bar pensieve-sdk findings.status /e F-1 rejected').verdict, 'unknown');
  assert.equal(scope.checkCommand(ast, 'A=1 B=2 pensieve-sdk state.current').verdict, 'unknown');
  // ...and env prefixes do not SMUGGLE a host past the check
  assert.equal(scope.checkCommand(ast, 'FOO=bar curl http://evil.com').verdict, 'deny');
});

// --- BOX-01: box level + waivers persistence (phase 05-01) ---
const config = require('../../src/pensieve-sdk/lib/config.cjs');

function tmpBoxEngagement(initialYaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-box-'));
  fs.writeFileSync(path.join(dir, 'config.yaml'), initialYaml);
  return dir;
}

test('recordBox persists white and round-trips via config.load', () => {
  const dir = tmpBoxEngagement('methodology: "web"\n');
  scope.recordBox(dir, { box: 'white' });
  assert.equal(config.load(dir).cfg.box, 'white');
});

test('recordBox persists black', () => {
  const dir = tmpBoxEngagement('methodology: "web"\n');
  scope.recordBox(dir, { box: 'black' });
  assert.equal(config.load(dir).cfg.box, 'black');
});

test('recordBox rejects an invalid box value (fail-closed) and does not write', () => {
  const dir = tmpBoxEngagement('methodology: "web"\n');
  assert.throws(() => scope.recordBox(dir, { box: 'purple' }), /invalid box level/);
  // nothing written -> box stays un-scoped (null) so the plan-02 gate blocks
  assert.equal(config.load(dir).cfg.box, null);
});

test('recordBox persists the source waiver field', () => {
  const dir = tmpBoxEngagement('methodology: "web"\n');
  scope.recordBox(dir, { box: 'white', sourceWaiver: true });
  assert.equal(config.load(dir).cfg.box_source_waiver, true);
});

test('recordBox persists a credentials waiver and rejects an invalid one', () => {
  const dir = tmpBoxEngagement('methodology: "web"\n');
  scope.recordBox(dir, { box: 'gray', credentialsWaiver: 'self-provision' });
  assert.equal(config.load(dir).cfg.box_credentials_waiver, 'self-provision');
  const dir2 = tmpBoxEngagement('methodology: "web"\n');
  assert.throws(() => scope.recordBox(dir2, { box: 'gray', credentialsWaiver: 'maybe' }), /invalid credentials waiver/);
});

test('recordBox preserves pre-existing config keys (round-trip)', () => {
  const dir = tmpBoxEngagement('methodology: "api"\n');
  scope.recordBox(dir, { box: 'white' });
  const { cfg } = config.load(dir);
  assert.equal(cfg.methodology, 'api');
  assert.equal(cfg.box, 'white');
});

// ---------- v0.10 14-01 (HARDEN-04 / SEED-004): loopback-target detection ----------
// A loopback in-scope target can never run under containment: inside the net it
// resolves to the toolbox itself, not the real target. The scoper must treat the
// WHOLE 127.0.0.0/8 range (plus localhost and ::1) as loopback, and must NOT flag
// a service-name lab-attach target (juice-shop). These pin SC1 (detection half).

test('HARDEN-04: isLocalhost covers the whole 127.0.0.0/8 range plus localhost and ::1', () => {
  for (const h of ['localhost', '127.0.0.1', '127.5.9.9', '127.255.255.254', '::1']) {
    assert.equal(scope.isLocalhost(h), true, `${h} must be treated as a loopback address`);
  }
  assert.equal(scope.isLocalhost('api.acme.com'), false, 'a normal domain is not loopback');
  assert.equal(scope.isLocalhost('juice-shop'), false, 'a service-name lab target is not loopback');
});

test('HARDEN-04: loopbackTargets flags a loopback in-scope target (localhost / 127.0.0.1 / ::1)', () => {
  for (const target of ['localhost:3001', '127.0.0.1', '::1']) {
    const ast = scope.parse('## In Scope\n\n- AST-001 ' + target + ' (primary target)\n');
    const offenders = scope.loopbackTargets(ast);
    assert.ok(Array.isArray(offenders) && offenders.length > 0,
      `loopbackTargets must report an offender for in-scope target ${target}, got ${JSON.stringify(offenders)}`);
  }
});

test('HARDEN-04: loopbackTargets clears a service-name lab-attach target (juice-shop:3000)', () => {
  const ast = scope.parse('## In Scope\n\n- AST-001 juice-shop:3000 (primary target)\n');
  assert.deepEqual(scope.loopbackTargets(ast), [],
    'a lab-attach service-name target must never be flagged as loopback');
});
