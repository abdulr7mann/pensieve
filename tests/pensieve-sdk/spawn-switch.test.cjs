'use strict';
// RED-first spec for Phase 15 Plan 02 (ISO-02/ISO-03): the six single-agent
// command roles must SPAWN isolated Claude Code subagents via a
// `subagent_type: pensieve-<role>` directive (Task-tool proxy), while the scoper
// STAYS inline. We read the real workflow files from disk and assert the
// required post-switch shape. These fail against today's inline workflows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// tests/ is at <repo>/tests/pensieve-sdk/ ; repo root is two levels up.
const WORKFLOWS = path.join(__dirname, '..', '..', 'workflows');
const read = (file) => fs.readFileSync(path.join(WORKFLOWS, file), 'utf8');

// Converted role -> workflow file (plan.md carries two roles).
const CONVERTED = {
  'recon.md': ['reconner'],
  'map.md': ['mapper'],
  'plan.md': ['planner', 'roe-checker'],
  'validate.md': ['validator'],
  'report.md': ['reporter'],
};

// 1. Each converted workflow spawns its role(s) via `subagent_type: pensieve-<role>`.
for (const [file, roles] of Object.entries(CONVERTED)) {
  for (const role of roles) {
    test(`${file} spawns pensieve-${role} via subagent_type directive`, () => {
      assert.ok(
        read(file).includes(`subagent_type: pensieve-${role}`),
        `${file} must spawn an isolated subagent with "subagent_type: pensieve-${role}" (Task-tool directive), not role-play inline`
      );
    });
  }
}

// 2. plan.md spawns BOTH planner and roe-checker (explicit, covered above but pinned together).
test('plan.md spawns BOTH pensieve-planner and pensieve-roe-checker subagents', () => {
  const src = read('plan.md');
  assert.ok(src.includes('subagent_type: pensieve-planner'), 'plan.md missing subagent_type: pensieve-planner');
  assert.ok(src.includes('subagent_type: pensieve-roe-checker'), 'plan.md missing subagent_type: pensieve-roe-checker');
});

// 3. NEGATIVE — the old inline dispatch lines must be GONE after the switch.
const OLD_INLINE = {
  'recon.md': 'Agent: pensieve-reconner (agents/pensieve-reconner.md)',
  'map.md': 'Agent: pensieve-mapper (agents/pensieve-mapper.md)',
  'validate.md': 'Agent: pensieve-validator (agents/pensieve-validator.md)',
  'report.md': 'Agent: pensieve-reporter (agents/pensieve-reporter.md)',
  'plan.md': 'Agents: pensieve-planner, then pensieve-roe-checker.',
};
for (const [file, phrase] of Object.entries(OLD_INLINE)) {
  test(`${file} no longer carries the inline dispatch line "${phrase}"`, () => {
    assert.ok(
      !read(file).includes(phrase),
      `${file} still contains the pre-switch inline dispatch line "${phrase}"; the switch to a spawned subagent must remove it`
    );
  });
}

// 4. scope.md STAYS inline: keeps pensieve-scoper + agents/pensieve-scoper.md, and
//    must NOT be converted to a spawned subagent.
test('scope.md keeps pensieve-scoper inline and is NOT switched to a subagent', () => {
  const src = read('scope.md');
  assert.ok(src.includes('pensieve-scoper'), 'scope.md must still run pensieve-scoper inline');
  assert.ok(src.includes('agents/pensieve-scoper.md'), 'scope.md must still reference agents/pensieve-scoper.md inline');
  assert.ok(
    !src.includes('subagent_type: pensieve-scoper'),
    'scope.md must stay inline — it must NOT contain "subagent_type: pensieve-scoper"'
  );
});

// 5. Each converted workflow retains the subagent.brief delegation brief (record/verify hand-back).
for (const file of Object.keys(CONVERTED)) {
  test(`${file} still references the subagent.brief delegation brief`, () => {
    assert.ok(
      read(file).includes('subagent.brief'),
      `${file} must still reference "subagent.brief" so the spawned subagent gets its composed brief`
    );
  });
}
