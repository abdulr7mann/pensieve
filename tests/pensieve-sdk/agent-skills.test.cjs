'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const skills = require('../../src/pensieve-sdk/lib/skills.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

function tmpEngagement() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-skills-eng-'));
}
function tmpPacks() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-skills-packs-'));
}
function mkSkill(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '# skill\n');
}
// Write a pack runbook SKILL.md with an `agents:` frontmatter line.
// agentsLine === null => no agents key at all (fail-closed fixture).
function mkRunbook(packsRoot, slug, item, agentsLine) {
  const dir = path.join(packsRoot, slug, 'runbooks', item);
  fs.mkdirSync(dir, { recursive: true });
  const head = agentsLine === null
    ? `---\nname: ${item}\nitem: ${item}\n---\n`
    : `---\nname: ${item}\nitem: ${item}\n${agentsLine}\n---\n`;
  fs.writeFileSync(path.join(dir, 'SKILL.md'), head + '\n## Tools\ncurl\n');
}
// Reproduce the real owasp-api-v4 layout: API1-7,10 tester-only; API8,API9 both.
// All use inline-flow form, which frontmatter.cjs returns as a STRING (parser gap).
function mkOwaspApiPacks() {
  const packsRoot = tmpPacks();
  for (const n of [1, 2, 3, 4, 5, 6, 7, 10]) {
    mkRunbook(packsRoot, 'owasp-api-v4', 'API' + n, 'agents: [pensieve-tester]');
  }
  for (const n of [8, 9]) {
    mkRunbook(packsRoot, 'owasp-api-v4', 'API' + n, 'agents: [pensieve-tester, pensieve-reconner]');
  }
  return packsRoot;
}
function countRefs(data) {
  return (data.match(/- @/g) || []).length;
}

// ---- return shape / empty + no-engagement guards -------------------------

test('fresh engagement (no agent_skills, no runbooks) -> empty block, format:text', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot: tmpPacks() });
  assert.equal(r.data, '');
  assert.equal(r.format, 'text'); // WARNING 2: empty path must still carry format
});

test('empty agent arg -> empty block', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const r = skills.agentSkills('', dir, { packsRoot: tmpPacks() });
  assert.equal(r.data, '');
  assert.equal(r.format, 'text');
});

test('no-engagement (undefined/null) does NOT throw and returns empty block', () => {
  const packsRoot = tmpPacks();
  for (const eng of [undefined, null, '']) {
    const r = skills.agentSkills('pensieve-tester', eng, { packsRoot });
    assert.equal(r.data, '');
    assert.equal(r.format, 'text');
  }
});

// ---- config map (SKILL-02) ----------------------------------------------

test('FLAT config agent_skills happy path emits verbatim block', () => {
  const dir = tmpEngagement();
  // init shape: flat, no leading --- fence
  fs.writeFileSync(path.join(dir, 'config.yaml'),
    'agent_skills:\n  pensieve-tester:\n    - skills/demo\n');
  mkSkill(path.join(dir, 'skills', 'demo'));
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot: tmpPacks() });
  assert.match(r.data, /^<agent_skills>\n/);
  assert.match(r.data, /\n<\/agent_skills>$/);
  assert.ok(r.data.includes('- @skills/demo/SKILL.md'), r.data);
  assert.equal(r.format, 'text');
});

test('missing SKILL.md entry is skipped; sole missing entry -> empty block', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'),
    'agent_skills:\n  pensieve-tester:\n    - skills/nope\n');
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot: tmpPacks() });
  assert.equal(r.data, '');
});

test('path-traversal string entry (../outside) is rejected, not listed', () => {
  const dir = tmpEngagement();
  // create a real SKILL.md outside so only confinement (not existence) rejects it
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-outside-'));
  mkSkill(path.join(outside, 'outside'));
  const rel = path.relative(dir, path.join(outside, 'outside'));
  fs.writeFileSync(path.join(dir, 'config.yaml'),
    `agent_skills:\n  pensieve-tester:\n    - ${rel}\n`);
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot: tmpPacks() });
  assert.ok(!r.data.includes('outside'), r.data);
  assert.equal(r.data, '');
});

test('symlink-escape entry is rejected (SKILL.md outside engagement not listed)', () => {
  const dir = tmpEngagement();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-escape-'));
  mkSkill(path.join(outside, 'secret')); // <outside>/secret/SKILL.md exists
  fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
  // symlink <dir>/skills/evil -> <outside>/secret (escapes the engagement root)
  fs.symlinkSync(path.join(outside, 'secret'), path.join(dir, 'skills', 'evil'), 'dir');
  fs.writeFileSync(path.join(dir, 'config.yaml'),
    'agent_skills:\n  pensieve-tester:\n    - skills/evil\n');
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot: tmpPacks() });
  assert.ok(!r.data.includes('skills/evil'), r.data);
  assert.equal(r.data, '');
});

// ---- pack-driven selection (SKILL-03) -----------------------------------

test('runbooks of active packs are listed; disabling the pack removes them', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = tmpPacks();
  mkRunbook(packsRoot, 'owasp-api-v4', 'API1', 'agents: [pensieve-tester]');

  pack.enable(dir, 'owasp-api-v4');
  const withPack = skills.agentSkills('pensieve-tester', dir, { packsRoot });
  assert.ok(withPack.data.includes('API1/SKILL.md'), withPack.data);

  pack.disable(dir, 'owasp-api-v4');
  const without = skills.agentSkills('pensieve-tester', dir, { packsRoot });
  assert.ok(!without.data.includes('API1/SKILL.md'), without.data);
  assert.equal(without.data, '');
});

// ---- combined state (MANDATORY: fenced config + agent_skills map) --------

test('fenced config with enabled pack AND agent_skills map: BOTH sources compose', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = tmpPacks();
  mkRunbook(packsRoot, 'owasp-api-v4', 'API1', 'agents: [pensieve-tester]');
  mkSkill(path.join(dir, 'skills', 'demo'));

  // pack.enable now writes FLAT (SEED-002). To exercise the fenced-read path we
  // fabricate the legacy fenced shape carrying BOTH keys. (fm.set can't round-trip
  // a flat file — it reads via fm.parse, which yields {} for unfenced text — so we
  // build the fenced config.yaml explicitly with enabled_packs + agent_skills.)
  pack.enable(dir, 'owasp-api-v4');
  const cfg = path.join(dir, 'config.yaml');
  const withPacks = fm.set('', 'enabled_packs', pack.enabled(dir));
  const fenced = fm.set(withPacks, 'agent_skills', { 'pensieve-tester': ['skills/demo'] });
  fs.writeFileSync(cfg, fenced);
  // genuinely reproduce the fenced+map precondition before resolving
  assert.ok(fs.readFileSync(cfg, 'utf8').startsWith('---'), 'config must be fenced');

  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot });
  assert.ok(r.data.includes('API1/SKILL.md'), 'pack runbook present: ' + r.data);
  assert.ok(r.data.includes('skills/demo/SKILL.md'), 'config-map skill present: ' + r.data);
  assert.equal(r.format, 'text');
});

// ---- agent-aware pack filtering (Phase 10, INJECT-01) --------------------

test('agent-aware: pensieve-tester gets all 10 owasp-api-v4 runbooks', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = mkOwaspApiPacks();
  pack.enable(dir, 'owasp-api-v4');
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot });
  assert.equal(countRefs(r.data), 10, r.data);
});

test('agent-aware: pensieve-reconner gets exactly API8 + API9, NOT API1', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = mkOwaspApiPacks();
  pack.enable(dir, 'owasp-api-v4');
  const r = skills.agentSkills('pensieve-reconner', dir, { packsRoot });
  assert.equal(countRefs(r.data), 2, r.data);
  assert.ok(r.data.includes('API8/SKILL.md'), r.data);
  assert.ok(r.data.includes('API9/SKILL.md'), r.data);
  assert.ok(!r.data.includes('API1/SKILL.md'), r.data);
});

test('agent-aware: inline-flow STRING agents form resolves membership (parser-gap guard)', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = tmpPacks();
  mkRunbook(packsRoot, 'owasp-api-v4', 'API8', 'agents: [pensieve-tester, pensieve-reconner]');
  // Prove the exact parser gap this guards: frontmatter yields a STRING, not an array.
  const parsed = fm.parse(
    fs.readFileSync(path.join(packsRoot, 'owasp-api-v4', 'runbooks', 'API8', 'SKILL.md'), 'utf8')
  ).data.agents;
  assert.equal(typeof parsed, 'string', 'inline-flow agents parses to a string');
  assert.equal(Array.isArray(parsed), false);
  pack.enable(dir, 'owasp-api-v4');
  const r = skills.agentSkills('pensieve-reconner', dir, { packsRoot });
  assert.ok(r.data.includes('API8/SKILL.md'), r.data);
});

test('agent-aware: runbook with no agents key is excluded for every agent (fail-closed)', () => {
  const dir = tmpEngagement();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = tmpPacks();
  mkRunbook(packsRoot, 'owasp-api-v4', 'API1', null); // no agents key
  pack.enable(dir, 'owasp-api-v4');
  assert.equal(skills.agentSkills('pensieve-tester', dir, { packsRoot }).data, '');
  assert.equal(skills.agentSkills('pensieve-reconner', dir, { packsRoot }).data, '');
});

// ---- resolveWithinBase unit ---------------------------------------------

test('resolveWithinBase: in-base returns a path, out-of-base/symlink return null', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-base-'));
  mkSkill(path.join(base, 'ok'));
  assert.ok(skills.resolveWithinBase('ok', base)); // in-base -> non-null
  assert.equal(skills.resolveWithinBase('../outside', base), null); // traversal -> null

  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-base-out-'));
  fs.mkdirSync(path.join(outside, 't'), { recursive: true });
  fs.symlinkSync(path.join(outside, 't'), path.join(base, 'link'), 'dir');
  assert.equal(skills.resolveWithinBase('link', base), null); // symlink escape -> null
});
