'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const scope = require('../../src/pensieve-sdk/lib/scope.cjs');

const SAMPLE = `# Scope

## In Scope

- AST-001 api.acme.com (production API, ports 443)
- AST-002 app.acme.com (portal, ports 80,443)
- AST-003 10.20.0.0/24 (DMZ)

## Out of Scope

- acme.com
`;

test('egressConf emits dstdomain lines for host assets only', () => {
  const conf = scope.egressConf(scope.parse(SAMPLE));
  const lines = conf.split('\n');
  assert.ok(lines.includes('api.acme.com'));
  assert.ok(lines.includes('app.acme.com'));
  assert.ok(!conf.includes('10.20.0.0'), 'CIDR assets belong to network membership, not dstdomain ACL');
  assert.ok(!lines.includes('acme.com'), 'out-of-scope apex must not be an allow line');
});

// BLOCKER-1 / 13-CONTEXT: the `# safe_ports` comment must be TRUTHFUL — it reflects
// the target ports squid actually enforces (the asset ports), with NO fabricated
// 80/443. SAMPLE's assets genuinely declare 80 and 443, so that union is the truth.
test('egressConf safe ports are exactly the declared asset ports (no fabrication)', () => {
  const conf = scope.egressConf(scope.parse(SAMPLE));
  const ports = conf.match(/^# safe_ports:(.*)$/m);
  assert.ok(ports, 'safe_ports comment present');
  assert.deepEqual(ports[1].trim().split(',').map(Number).sort((a, b) => a - b), [80, 443],
    'SAMPLE assets declare 80 and 443, so those are the enforced ports');
});

// For a scope whose only asset declares 3001, safe_ports must list 3001 and MUST
// NOT inject the 80/443 default the old code added — that drift is what the
// ROE-checker caught (comment said 3001, squid enforced 80/443/3001).
test('egressConf safe ports lists the scoped target port 3001, never a fabricated 80/443', () => {
  const conf = scope.egressConf(scope.parse('## In Scope\n\n- AST-001 localhost (lab, ports 3001)\n'));
  const ports = conf.match(/^# safe_ports:(.*)$/m)[1].trim();
  assert.deepEqual(ports.split(',').map(Number).sort((a, b) => a - b), [3001],
    'only the scoped target port 3001 is enforced');
});

// An asset with NO declared port must NOT cause egressConf to fabricate 80/443:
// the enforced target ports come from the AST, and 80/443 are the provision lane.
test('egressConf does not fabricate 80/443 for an asset that declares no port', () => {
  const conf = scope.egressConf(scope.parse('## In Scope\n\n- AST-001 api.acme.com (api)\n'));
  const ports = conf.match(/^# safe_ports:(.*)$/m)[1].trim();
  assert.ok(!/\b80\b/.test(ports), `safe_ports must not fabricate 80: "${ports}"`);
  assert.ok(!/\b443\b/.test(ports), `safe_ports must not fabricate 443: "${ports}"`);
});

test('egressConf of empty scope yields empty allowlist and claims no 80/443 default', () => {
  const conf = scope.egressConf(scope.parse('## In Scope\n'));
  const ports = conf.match(/^# safe_ports:(.*)$/m)[1].trim();
  assert.ok(!/\b80\b/.test(ports) && !/\b443\b/.test(ports),
    `empty scope enforces no target ports, so safe_ports must not claim 80/443: "${ports}"`);
  const lines = conf.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(lines, [], 'empty scope -> empty allowlist (default-deny egress)');
});

test('REGRESSION (live M2): wildcard scope assets become squid leading-dot dstdomain', () => {
  const conf = scope.egressConf(scope.parse('## In Scope\n\n- AST-001 *.example-spa.test (app, ports 443)\n- AST-002 example-corp.test (site, ports 80,443)\n'));
  const lines = conf.split('\n');
  assert.ok(lines.includes('.example-spa.test'), 'squid dstdomain subdomain form is a leading dot, not *.');
  assert.ok(!lines.includes('*.example-spa.test'), 'squid has no * wildcard — it matched NOTHING live');
  assert.ok(lines.includes('example-corp.test'), 'exact hosts pass through unchanged');
});
