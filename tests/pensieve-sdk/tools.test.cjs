'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const tools = require('../../src/pensieve-sdk/lib/tools.cjs');

const MANIFEST_TOOLS = [
  'httpx|A|builtin|httpx',
  'nbtscan|A|apt|nbtscan',
  'jwt_tool|A|pip|jwt_tool',
  'joern|B|host-manual|see https://joern.io — host-bound CPG setup',
];

test('parseTools parses pipe-delimited manifest entries', () => {
  const rows = tools.parseTools(MANIFEST_TOOLS);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], { name: 'httpx', lane: 'A', kind: 'builtin', spec: 'httpx' });
  assert.equal(rows[2].kind, 'pip');
  assert.equal(rows[3].lane, 'B');
});

test('parseTools tolerates blank/garbled lines', () => {
  const rows = tools.parseTools(['', '  ', 'noDelimiters', 'a|B|apt|pkg|extra']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'noDelimiters');
  assert.equal(rows[0].kind, 'builtin');       // defaults
  assert.equal(rows[1].spec, 'pkg|extra');     // spec keeps the tail
});

test('planActions: present tools skipped; missing builtin/apt/pip -> install; lane B/manual -> manual', () => {
  const rows = tools.parseTools(MANIFEST_TOOLS);
  const present = new Set(['httpx']);
  const plan = tools.planActions(rows, present);
  assert.deepEqual(plan.find((p) => p.name === 'httpx'), { name: 'httpx', action: 'present' });
  assert.deepEqual(plan.find((p) => p.name === 'nbtscan'), { name: 'nbtscan', action: 'install', how: 'apt', spec: 'nbtscan' });
  assert.deepEqual(plan.find((p) => p.name === 'jwt_tool'), { name: 'jwt_tool', action: 'install', how: 'pip', spec: 'jwt_tool' });
  const j = plan.find((p) => p.name === 'joern');
  assert.equal(j.action, 'manual');
  assert.match(j.instructions, /joern\.io/);
});

test('lane B tools are NEVER auto-installed even if kind is apt', () => {
  const rows = tools.parseTools(['weirdtool|B|apt|weirdtool']);
  const plan = tools.planActions(rows, new Set());
  assert.equal(plan[0].action, 'manual');
});

test('installCommands: apt routes via egress proxy (Acquire), pip inherits proxy env', () => {
  const rows = tools.parseTools(['nbtscan|A|apt|nbtscan', 'jwt_tool|A|pip|jwt_tool==1.0']);
  const cmds = tools.installCommands(tools.planActions(rows, new Set()));
  const apt = cmds.find((c) => c.includes('apt-get'));
  assert.ok(apt.includes('Acquire::http::Proxy=http://egress:3128'), 'apt must proxy via egress (toolbox has no route)');
  assert.ok(apt.includes('nbtscan'));
  assert.ok(cmds.some((c) => c.includes('pip install') && c.includes('jwt_tool==1.0')));
});

test('provisioningHosts: apt gets distro mirrors, pip gets pypi, builtin gets none', () => {
  assert.ok(tools.provisioningHosts('apt').includes('security.ubuntu.com'));
  assert.deepEqual(tools.provisioningHosts('pip'), ['pypi.org', 'files.pythonhosted.org']);
  assert.deepEqual(tools.provisioningHosts('builtin'), []);
});
