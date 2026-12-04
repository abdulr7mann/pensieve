'use strict';
// RED-first integration tests: `pensieve install --runtime claude-code` must emit the
// 7 translated autonomous agents into <HOME>/.claude/agents/pensieve-*.md.
// Spec: 15-01-PLAN.md (7-agent allowlist + reference tables), 15-CONTEXT.md.
// bin/pensieve reads HOME at module load, so each test spawns it as a child process
// with env.HOME set to a fresh temp dir (never the real profile).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..', '..');
const PENSIEVE_BIN = path.join(REPO, 'bin', 'pensieve');

// The 7 agents that MUST be installed (explicit allowlist).
const EXPECTED_7 = [
  'pensieve-reconner.md',
  'pensieve-mapper.md',
  'pensieve-planner.md',
  'pensieve-tester.md',
  'pensieve-validator.md',
  'pensieve-reporter.md',
  'pensieve-roe-checker.md',
].sort();

// Agents that MUST NOT be installed (scoper stays inline; code-auditor isn't one of the 7).
const FORBIDDEN = ['pensieve-scoper.md', 'pensieve-code-auditor.md'];

function freshHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-home-'));
}

function run(home, command) {
  return spawnSync(process.execPath, [PENSIEVE_BIN, command, '--runtime', 'claude-code'], {
    cwd: REPO,
    env: { ...process.env, HOME: home },
    encoding: 'utf8',
  });
}

function agentsDir(home) {
  return path.join(home, '.claude', 'agents');
}

// Installed pensieve-*.md files under a given HOME (empty list if the dir is absent).
function listAgents(home) {
  const d = agentsDir(home);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.startsWith('pensieve-') && f.endsWith('.md')).sort();
}

test('install writes exactly the 7 autonomous agents under <HOME>/.claude/agents/', () => {
  const home = freshHome();
  const res = run(home, 'install');
  assert.equal(res.status, 0, `install should exit 0: ${res.stderr || res.stdout}`);
  assert.deepEqual(listAgents(home), EXPECTED_7, 'exactly the 7 allowlisted agents are installed');
});

test('installed pensieve-reconner.md has CC tool names and a valid model line', () => {
  const home = freshHome();
  run(home, 'install');
  const file = path.join(agentsDir(home), 'pensieve-reconner.md');
  assert.ok(fs.existsSync(file), 'pensieve-reconner.md was installed');
  const content = fs.readFileSync(file, 'utf8');
  assert.match(content, /^tools: \[Read, Write, Bash\]$/m, 'neutral tools translated to CC names');
  assert.match(content, /^model: sonnet$/m, 'DEFAULT tier translated to model: sonnet');
  assert.doesNotMatch(content, /^model_tier:/m, 'neutral model_tier line is gone');
  assert.doesNotMatch(content, /read_file|write_file|terminal/m, 'no neutral tokens survive in the installed file');
});

test('pensieve-scoper and pensieve-code-auditor are NOT installed', () => {
  const home = freshHome();
  run(home, 'install');
  for (const name of FORBIDDEN) {
    assert.ok(!fs.existsSync(path.join(agentsDir(home), name)), `${name} must stay out of ~/.claude/agents`);
  }
});

test('re-running install is byte-idempotent for the 7 agent files', () => {
  const home = freshHome();
  run(home, 'install');
  const first = EXPECTED_7.map((f) => fs.readFileSync(path.join(agentsDir(home), f), 'utf8'));
  run(home, 'install');
  const second = EXPECTED_7.map((f) => fs.readFileSync(path.join(agentsDir(home), f), 'utf8'));
  assert.deepEqual(second, first, 'a second install leaves the agent files byte-identical');
});

test('uninstall removes the 7 agent files', () => {
  const home = freshHome();
  run(home, 'install');
  assert.deepEqual(listAgents(home), EXPECTED_7, 'precondition: 7 agents present after install');
  const res = run(home, 'uninstall');
  assert.equal(res.status, 0, `uninstall should exit 0: ${res.stderr || res.stdout}`);
  assert.deepEqual(listAgents(home), [], 'all 7 agent files removed after uninstall');
});

test('install writes only under the temp HOME, never the real ~/.claude', () => {
  // Snapshot the real profile's installed pensieve agents immediately around the spawn.
  const realDir = path.join(os.homedir(), '.claude', 'agents');
  const snap = () => {
    if (!fs.existsSync(realDir)) return {};
    const out = {};
    for (const f of fs.readdirSync(realDir).filter((n) => n.startsWith('pensieve-') && n.endsWith('.md'))) {
      const s = fs.statSync(path.join(realDir, f));
      out[f] = `${s.mtimeMs}:${s.size}`;
    }
    return out;
  };
  const before = snap();
  const home = freshHome();
  run(home, 'install');
  assert.deepEqual(snap(), before, 'the real ~/.claude/agents must be untouched by the install');
  assert.deepEqual(listAgents(home), EXPECTED_7, 'the temp HOME received the 7 agents (install target was the temp dir)');
});
