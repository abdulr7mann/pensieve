'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// tests/ is at <repo>/tests/pensieve-sdk/ ; repo root is two levels up.
const AGENTS = path.join(__dirname, '..', '..', 'agents');
const SDK_BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
const sub = require('../../src/pensieve-sdk/lib/subagent.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');

// Build a packsRoot mirroring real owasp-api-v4 (API1-7,10 tester-only;
// API8,API9 both) + an engagement with that pack enabled.
function mkRunbook(packsRoot, item, agentsLine) {
  const d = path.join(packsRoot, 'owasp-api-v4', 'runbooks', item);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${item}\nitem: ${item}\n${agentsLine}\n---\n\n## Tools\ncurl\n`);
}
function mkOwaspEng() {
  const packsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-packs-'));
  for (const n of [1, 2, 3, 4, 5, 6, 7, 10]) mkRunbook(packsRoot, 'API' + n, 'agents: [pensieve-tester]');
  for (const n of [8, 9]) mkRunbook(packsRoot, 'API' + n, 'agents: [pensieve-tester, pensieve-reconner]');
  const dir = freshEng();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  pack.enable(dir, 'owasp-api-v4');
  return { dir, packsRoot };
}
// Raw (non-JSON) CLI run — the subagent.brief verb emits a raw text prompt.
function sdkRaw(argv, env) {
  // (2026-12-03) env unwrap: call sites pass { env: {...} } (wrapped) while
  // others pass a flat mapping — normalize both, or PENSIEVE_HOME never reaches
  // the child and `init` registers scratch engagements in the REAL ~/.pensieve.
  const e = env && env.env ? env.env : env;
  return spawnSync(process.execPath, [SDK_BIN, ...argv], {
    encoding: 'utf8',
    env: e ? { ...process.env, ...e } : { ...process.env },
  }).stdout;
}

// Each test makes its own throwaway engagement so the suite is parallel-safe.
function freshEng() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sub-eng-'));
}

function sdkRun(argv, env) {
  // (2026-12-03) env unwrap — see sdkRaw above.
  const e = env && env.env ? env.env : env;
  const res = spawnSync(process.execPath, [SDK_BIN, ...argv], {
    encoding: 'utf8',
    env: e ? { ...process.env, ...e } : { ...process.env },
  });
  return JSON.parse(res.stdout);
}

// A synthetic agents/ dir for tests that need a contract the real set lacks
// (e.g. an agent with NO declared marker).
function fakeAgentsDir(noMarker) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-agents-'));
  // real "tester" contract copied in so resolveAgent works for most cases
  fs.writeFileSync(
    path.join(d, 'pensieve-tester.md'),
    ['---', 'name: pensieve-tester', 'description: tester', '---', '# t', '## Output contract',
     '- Files: runs/RUN-*.md', '- Files: findings/F-*.md',
     '- Terminal marker: `## TEST RUN COMPLETE plan=<id> findings=<n> tripwires=<n>`'].join('\n'));
  if (noMarker) {
    fs.writeFileSync(path.join(d, 'pensieve-nomarker.md'),
      ['---', 'name: pensieve-nomarker', 'description: no marker', '---', '# x',
       '## Output contract', '- Files: runs/RUN-*.md'].join('\n'));
  }
  return d;
}

const REAL = {
  scoper:      { marker: '## SCOPE READY FOR APPROVAL', files: ['SCOPE.md', 'ROE.md', 'PROJECT.md', 'ACCOUNTS.md'], command: 'new-engagement' },
  reconner:    { marker: '## RECON COMPLETE assets=<n> evidence=<n>', files: ['recon/PASSIVE.md', 'recon/WEB.md', 'recon/API.md', 'recon/TECH.md', 'recon/SUMMARY.md'], command: 'recon' },
  mapper:      { marker: '## SURFACE MAPPED assets=<n> entrypoints=<n>', files: ['ATTACK-SURFACE.md'], command: 'map' },
  planner:     { marker: '## PLAN READY FOR APPROVAL plans=<n>', files: ['plans/PLAN-*.md', 'plans/PATH.md', 'ACCOUNTS.md'], command: 'plan' },
  tester:      { marker: '## TEST RUN COMPLETE plan=<id> findings=<n> tripwires=<n>', files: ['runs/RUN-*.md', 'findings/<id>-*.md'], command: 'test' },
  validator:   { marker: '## FINDING VALIDATED <id>', files: ['findings/VALIDATION-<id>.md'], command: 'validate' },
  'code-auditor': { marker: '## AUDIT COMPLETE drafts=<n>', files: ['findings/<id>-*.md', 'runs/RUN-*.md'], command: 'audit' },
  reporter:    { marker: '## REPORT READY', files: ['report/REPORT.md'], command: 'report' },
  'roe-checker': { marker: '## ROE CHECK PASSED', files: [], command: 'roe' },
};

/* ---------------------------------------------------------------------------
 * list()
 * --------------------------------------------------------------------------- */
test('list() returns exactly the nine agent contracts, names without "pensieve-" prefix', () => {
  const rows = sub.list({ agentsDir: AGENTS });
  assert.ok(Array.isArray(rows), 'list() returns an array');
  assert.equal(rows.length, 9, `expected 9 contracts, got ${rows.length}`);
  const names = new Set(rows.map((r) => r.name));
  assert.deepEqual(
    [...names].sort(),
    ['code-auditor', 'mapper', 'planner', 'reconner', 'reporter', 'roe-checker', 'scoper', 'tester', 'validator'],
    'row names are the contract slugs (no "pensieve-" prefix)'
  );
});

test('list() returns a stable set of fields per row (name, file, description, marker, markers, files, tools, command)', () => {
  const rows = sub.list({ agentsDir: AGENTS });
  for (const r of rows) {
    assert.ok(typeof r.name === 'string', 'name is a string');
    assert.ok(typeof r.file === 'string' && r.file.startsWith('pensieve-') && r.file.endsWith('.md'), `file is a pensieve-*.md path: ${r.file}`);
    assert.ok(typeof r.description === 'string', 'description is a string');
    assert.ok(typeof r.marker === 'string', 'marker is a string (primary template)');
    assert.ok(Array.isArray(r.markers), 'markers is an array (all templates)');
    assert.ok(Array.isArray(r.files), 'files is an array');
    assert.ok(Array.isArray(r.tools), 'tools is an array');
    assert.ok(r.command === null || typeof r.command === 'string');
  }
});

test('list() excludes README.md (only pensieve-*.md contracts are returned)', () => {
  const rows = sub.list({ agentsDir: AGENTS });
  assert.ok(!rows.some((r) => r.name === 'README'), 'README.md is excluded');
  assert.ok(!rows.some((r) => r.file === 'README.md'), 'no README.md file');
});

test('list() returns the delegation command per agent (agent -> engagement command)', () => {
  const by = Object.fromEntries(sub.list({ agentsDir: AGENTS }).map((r) => [r.name, r.command]));
  assert.deepEqual(by, Object.fromEntries(Object.entries(REAL).map(([k, v]) => [k, v.command])));
});

test('list() reads the real terminal marker (as a string) from each contract', () => {
  const by = Object.fromEntries(sub.list({ agentsDir: AGENTS }).map((r) => [r.name, r]));
  for (const [name, real] of Object.entries(REAL)) {
    assert.equal(by[name].marker, real.marker, `marker for ${name}`);
  }
});

test('list() reads the real Files:/File:/Updated: declarations from each contract', () => {
  const by = Object.fromEntries(sub.list({ agentsDir: AGENTS }).map((r) => [r.name, r]));
  for (const [name, real] of Object.entries(REAL)) {
    assert.deepEqual(by[name].files, real.files, `files for ${name}: got ${JSON.stringify(by[name].files)}`);
  }
});

test('list() reads the real tools: [] declarations from each contract', () => {
  const by = Object.fromEntries(sub.list({ agentsDir: AGENTS }).map((r) => [r.name, r]));
  const want = {
    scoper: ['read_file', 'write_file', 'patch', 'terminal'],
    reconner: ['read_file', 'write_file', 'terminal'],
    tester: ['read_file', 'write_file', 'patch', 'terminal'],
    validator: ['read_file', 'write_file', 'terminal'],
    reporter: ['read_file', 'write_file', 'terminal'],
    planner: ['read_file', 'write_file', 'terminal'],
    mapper: ['read_file', 'write_file', 'patch'],
    'roe-checker': ['read_file', 'terminal'],
    'code-auditor': [],
  };
  for (const [name, tools] of Object.entries(want)) {
    assert.deepEqual(by[name].tools, tools, `tools for ${name}: got ${JSON.stringify(by[name].tools)}`);
  }
});

test('list() with an unknown agentsDir returns [] (not an error)', () => {
  assert.deepEqual(sub.list({ agentsDir: path.join(os.tmpdir(), 'no-such-agents-xyz') }), []);
});

/* ---------------------------------------------------------------------------
 * brief()
 * --------------------------------------------------------------------------- */
test('brief() returns a composed brief for a known agent', () => {
  const b = sub.brief({ agent: 'scoper', unit: 'unit-1', agentsDir: AGENTS });
  assert.equal(b.agent, 'scoper');
  assert.ok(b.prompt.length > 200, 'prompt is a composed brief (contract + instructions)');
  assert.ok(b.prompt.includes(b.description), 'brief carries the description');
  assert.ok(b.contract.length > 0, 'brief carries the full contract');
});

test('brief() rejects an unknown agent', () => {
  assert.throws(() => sub.brief({ agent: 'no-such-agent', agentsDir: AGENTS }), /unknown agent/);
});

test('brief() accepts the "roes-checker" alias and resolves to the roe-checker contract', () => {
  const b = sub.brief({ agent: 'roes-checker', agentsDir: AGENTS });
  assert.equal(b.agent, 'roe-checker');
  assert.equal(b.file, 'pensieve-roe-checker.md');
});

/* ---------------------------------------------------------------------------
 * record()
 * --------------------------------------------------------------------------- */
test('record() writes a durable receipt with the right frontmatter keys', () => {
  const res = sub.record({
    engagementDir: freshEng(),
    agent: 'tester',
    unit: 'plan-unit',
    marker: '## TEST RUN COMPLETE plan=PLAN-001 findings=3 tripwires=1',
    summary: 'ran the plan',
    artifacts: ['runs/RUN-abc123.md', 'findings/F-001.md'],
    agentsDir: AGENTS,
  });
  assert.equal(res.ok, true);
  // RUN-YYYYMMDD-HHMMSS-<unitslug>-NNN  (HHMMSS has no colons)
  assert.ok(/^RUN-\d{8}-\d{6}-plan-unit-\d{3}$/.test(res.runId), `runId RUN-…: ${res.runId}`);
  assert.ok(path.basename(res.path) === res.runId, 'receipt file is named runId');
  const content = fs.readFileSync(res.path, 'utf8');
  // Plain (unquoted) YAML frontmatter — the SDK's own frontmatter parser reads it.
  assert.match(content, /^agent: tester$/m);
  assert.match(content, /^unit: plan-unit$/m);
  assert.match(content, /^marker: ## TEST RUN COMPLETE plan=PLAN-001 findings=3 tripwires=1$/m);
  assert.match(content, /^run_id: RUN-\d{8}-\d{6}-plan-unit-\d{3}$/m);
  assert.match(content, /^at: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/m);
  assert.match(content, /^artifacts: runs\/RUN-abc123\.md, findings\/F-001\.md$/m);
});

test('record() rejects a marker that does NOT satisfy the declared template (self-report gate)', () => {
  assert.throws(
    () => sub.record({ engagementDir: freshEng(), agent: 'tester', marker: '## NOT A REAL MARKER' }),
    /does not match the declared marker/
  );
});

test('record() accepts a marker with the <token> template filled in (case-insensitive)', () => {
  const res = sub.record({
    engagementDir: freshEng(),
    agent: 'tester',
    unit: 'u',
    marker: '## TEST RUN COMPLETE plan=PLAN-001 findings=0 tripwires=0',
  });
  assert.equal(res.ok, true);
  assert.ok(res.runId);
});

test('record() matches the declared template case-insensitively (lowercase run)', () => {
  const res = sub.record({
    engagementDir: freshEng(),
    agent: 'tester',
    unit: 'u',
    marker: '## test run complete plan=PLAN-001 findings=0 tripwires=0',
  });
  assert.equal(res.ok, true, 'case-variant marker must satisfy the declared template');
});

test('record() defaults to the declared template when no marker is provided', () => {
  const r = sub.record({
    engagementDir: freshEng(),
    agent: 'tester',
    unit: 'u',
    artifacts: null,
    marker: null,
  });
  assert.equal(r.ok, true);
  assert.equal(r.marker, '## TEST RUN COMPLETE plan=<id> findings=<n> tripwires=<n>');
});

test('record() rejects when the agent declares no marker and none is provided (synthetic contract)', () => {
  const fake = fakeAgentsDir(true);
  assert.throws(
    () => sub.record({ engagementDir: freshEng(), agent: 'nomarker', artifacts: ['runs/RUN-x.md'], agentsDir: fake }),
    /has no declared marker/
  );
});

test('record() stores self-reported artifacts as a comma-joined "artifacts:" frontmatter line', () => {
  const r = sub.record({
    engagementDir: freshEng(),
    agent: 'tester',
    unit: 'u',
    marker: '## TEST RUN COMPLETE plan=PLAN-001 findings=0 tripwires=0',
    artifacts: ['runs/RUN-a.md', 'findings/F-001.md'],
  });
  const lines = fs.readFileSync(r.path, 'utf8').split('\n');
  const art = lines.find((l) => l.startsWith('artifacts: '));
  assert.match(art, /^artifacts: runs\/RUN-a\.md, findings\/F-001\.md$/);
});

test('record() defaults artifacts to the declared contract files when none are given', () => {
  const r = sub.record({
    engagementDir: freshEng(),
    agent: 'tester',
    unit: 'u',
    marker: '## TEST RUN COMPLETE plan=PLAN-001 findings=0 tripwires=0',
    artifacts: null,
  });
  assert.deepEqual(r.artifacts, ['runs/RUN-*.md', 'findings/<id>-*.md']);
});

test('record() is idempotent per runId — repeated calls do not overwrite an existing receipt (new NNN each time)', () => {
  const d = freshEng();
  const r1 = sub.record({ engagementDir: d, agent: 'tester', unit: 'same', marker: '## TEST RUN COMPLETE plan=X findings=0 tripwires=0' });
  const r2 = sub.record({ engagementDir: d, agent: 'tester', unit: 'same', marker: '## TEST RUN COMPLETE plan=X findings=0 tripwires=0' });
  assert.notEqual(r1.runId, r2.runId, 'each receipt gets a unique runId (NNN increments)');
});

/* ---------------------------------------------------------------------------
 * verify()
 * --------------------------------------------------------------------------- */
test('verify() passes when all declared artifacts exist (templates matched)', () => {
  const eng = freshEng();
  fs.mkdirSync(path.join(eng, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(eng, 'findings'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'runs', 'RUN-abc123.md'), 'run log');
  fs.writeFileSync(path.join(eng, 'findings', 'F-001.md'), 'finding');
  const v = sub.verify({ engagementDir: eng, agent: 'tester', agentsDir: AGENTS });
  assert.equal(v.ok, true);
  assert.equal(v.verdict, 'pass');
  assert.equal(v.agent, 'tester');
  assert.equal(v.missing.length, 0);
  assert.equal(v.artifacts.length, 2);
  assert.ok(v.artifacts.every((c) => c.ok));
});

test('verify() fails when a declared artifact is missing', () => {
  const eng = freshEng();
  fs.mkdirSync(path.join(eng, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(eng, 'findings'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'runs', 'RUN-abc123.md'), 'run log');
  // findings/ left empty.
  const v = sub.verify({ engagementDir: eng, agent: 'tester', agentsDir: AGENTS });
  assert.equal(v.ok, true);
  assert.equal(v.verdict, 'fail');
  assert.deepEqual(v.missing, ['findings/<id>-*.md']);
});

test('verify() passes for an agent with no declared files (roe-checker)', () => {
  const eng = freshEng();
  const v = sub.verify({ engagementDir: eng, agent: 'roe-checker', agentsDir: AGENTS });
  assert.equal(v.ok, true);
  assert.equal(v.verdict, 'pass');
  assert.equal(v.artifacts.length, 0);
  assert.deepEqual(v.missing, []);
});

test('verify() rejects an unknown agent', () => {
  const eng = freshEng();
  assert.throws(() => sub.verify({ engagementDir: eng, agent: 'no-such-agent', agentsDir: AGENTS }), /unknown agent/);
});

/* ---------------------------------------------------------------------------
 * CLI wiring
 * --------------------------------------------------------------------------- */
test('CLI: subagent.list returns nine agents (JSON envelope)', () => {
  const r = sdkRun(['subagent.list']);
  assert.equal(r.ok, true);
  assert.equal(r.data.length, 9, `list returned ${r.data.length} agents`);
});

test('CLI: subagent.brief returns a raw prompt (text, not a JSON envelope)', () => {
  const out = sdkRaw(['subagent.brief', 'scoper', '--unit', 'unit-1']);
  assert.ok(out.length > 100, 'prompt composed');
  assert.ok(!out.startsWith('{'), 'raw text, not JSON envelope');
  assert.ok(out.includes('### Agent contract'), 'contains contract section');
});

test('CLI: subagent.brief rejects unknown agent', () => {
  const r = sdkRun(['subagent.brief', 'no-such-agent']);
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown agent/);
});

test('CLI: subagent.record requires --engagement (engagement command)', () => {
  const r = sdkRun(['subagent.record', 'tester']);
  assert.equal(r.ok, false, 'missing --engagement');
  assert.match(r.error, /missing --engagement|STATE\.md/);
});

test('CLI: subagent.record writes a receipt into the engagement (real env)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-cli-record-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = sdkRun(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  const r = sdkRun(['subagent.record', 'tester', '--engagement', dir, '--unit', 'unit-1', '--marker', '## TEST RUN COMPLETE plan=PLAN-001 findings=0 tripwires=0', '--summary', 'cli run'], { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(/^RUN-\d{8}-\d{6}-unit-1-\d{3}$/.test(r.data.runId));
  assert.ok(fs.existsSync(path.join(dir, 'runs', 'delegations')), 'runs/delegations dir written');
});

test('CLI: subagent.verify passes when artifacts exist, fails when missing', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-cli-verify-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = sdkRun(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'runs', 'RUN-abc123.md'), 'run');
  fs.writeFileSync(path.join(dir, 'findings', 'F-001.md'), 'finding');
  const pass = sdkRun(['subagent.verify', 'tester', '--engagement', dir], { env });
  assert.equal(pass.ok, true);
  assert.equal(pass.data.verdict, 'pass');
  fs.unlinkSync(path.join(dir, 'findings', 'F-001.md'));
  const fail = sdkRun(['subagent.verify', 'tester', '--engagement', dir], { env });
  assert.equal(fail.ok, true);
  assert.equal(fail.data.verdict, 'fail');
  assert.deepEqual(fail.data.missing, ['findings/<id>-*.md']);
});

// ---- verify(): conditional findings artifacts (v0.16 live-proof fix) --------
// The tester contract's findings/<id>-*.md is produced ONLY when a finding was
// drafted — a clean zero-finding run legitimately produces none. A findings/
// artifact is satisfied when the glob matches OR at least one receipt exists
// for the agent and EVERY receipt's marker declares findings=0. A receipt
// claiming findings>0 with no findings file still fails (self-reports are
// not evidence). No receipts at all keeps the strict legacy behavior.

test('CLI: subagent.verify passes a CLEAN receipt (findings=0) with no findings files', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-cli-verify-clean-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = sdkRun(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'runs', 'RUN-abc123.md'), 'run');
  const rec = sdkRun(['subagent.record', 'tester', '--engagement', dir, '--unit', '001',
    '--marker', '## TEST RUN COMPLETE plan=PLAN-001 findings=0 tripwires=0'], { env });
  assert.equal(rec.ok, true);
  const pass = sdkRun(['subagent.verify', 'tester', '--engagement', dir], { env });
  assert.equal(pass.ok, true);
  assert.equal(pass.data.verdict, 'pass', JSON.stringify(pass.data.missing));
  const findingsCheck = pass.data.artifacts.find((a) => a.declared === 'findings/<id>-*.md');
  assert.equal(findingsCheck.status, 'optional-clean');
});

test('CLI: subagent.verify still FAILS a receipt claiming findings=1 with no findings files', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-cli-verify-claim-'));
  const env = { PENSIEVE_HOME: path.join(cwd, 'pensieve-home') };
  const dir = sdkRun(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd], { env }).data.path;
  fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'runs', 'RUN-abc123.md'), 'run');
  const rec = sdkRun(['subagent.record', 'tester', '--engagement', dir, '--unit', '001',
    '--marker', '## TEST RUN COMPLETE plan=PLAN-001 findings=1 tripwires=0'], { env });
  assert.equal(rec.ok, true);
  const fail = sdkRun(['subagent.verify', 'tester', '--engagement', dir], { env });
  assert.equal(fail.ok, true);
  assert.equal(fail.data.verdict, 'fail');
  assert.deepEqual(fail.data.missing, ['findings/<id>-*.md']);
});

// ---- brief() agent_skills injection (Phase 10, INJECT-02) ----------------

test('brief: tester gets an <agent_skills> block referencing API1..API10', () => {
  const { dir, packsRoot } = mkOwaspEng();
  const b = sub.brief({ agent: 'tester', engagementDir: dir, packsRoot });
  assert.ok(b.prompt.includes('<agent_skills>'), b.prompt);
  for (let n = 1; n <= 10; n++) {
    assert.ok(b.prompt.includes(`API${n}/SKILL.md`), `missing API${n}`);
  }
  // Injected AFTER the contract section.
  assert.ok(b.prompt.indexOf('<agent_skills>') > b.prompt.indexOf('### Agent contract'));
});

test('brief: reconner gets API8 + API9 and NOT API1', () => {
  const { dir, packsRoot } = mkOwaspEng();
  const b = sub.brief({ agent: 'reconner', engagementDir: dir, packsRoot });
  assert.ok(b.prompt.includes('<agent_skills>'), b.prompt);
  assert.ok(b.prompt.includes('API8/SKILL.md'), b.prompt);
  assert.ok(b.prompt.includes('API9/SKILL.md'), b.prompt);
  assert.ok(!b.prompt.includes('API1/SKILL.md'), b.prompt);
});

test('brief: no engagementDir -> no block, byte-identical to plain brief (SC3)', () => {
  const plainTester = sub.brief({ agent: 'tester' });
  assert.ok(!plainTester.prompt.includes('<agent_skills>'));
  const plainReconner = sub.brief({ agent: 'reconner' });
  assert.ok(!plainReconner.prompt.includes('<agent_skills>'));
});

test('brief: engagement with no active owasp pack -> no block, does not throw (SC3)', () => {
  const dir = freshEng();
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  const packsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-empty-packs-'));
  for (const agent of ['tester', 'reconner']) {
    const b = sub.brief({ agent, engagementDir: dir, packsRoot });
    assert.ok(!b.prompt.includes('<agent_skills>'), b.prompt);
  }
});

test('SC4: subagent.list() has exactly one tester contract, no split tester', () => {
  const names = sub.list().map((r) => r.name);
  assert.equal(names.filter((n) => n === 'tester').length, 1);
  assert.ok(!names.some((n) => /^(web|api|cloud)-?tester$/.test(n) || /tester-(web|api|cloud)/.test(n)));
});

test('CLI: subagent.brief --engagement emits a raw prompt with the injected block', () => {
  const { dir, packsRoot } = mkOwaspEng();
  const out = sdkRaw(['subagent.brief', 'pensieve-tester', '--engagement', dir], { PENSIEVE_PACKS_DIR: packsRoot });
  assert.ok(!out.startsWith('{'), 'raw text, not JSON envelope');
  assert.ok(out.includes('<agent_skills>'), out);
  assert.ok(!out.includes('"prompt":'), out);
});

/* ---------------------------------------------------------------------------
 * Phase 27 (HERM-01) audit gap-fill — behaviors the 44-test baseline missed.
 * These document EXISTING behavior (green on contact); they are not RED spec.
 * ---------------------------------------------------------------------------
 */

test('gap-fill: unitSlug() normalizes, truncates to 40 chars, and falls back to "unit"', () => {
  assert.equal(sub.unitSlug('plan 001'), 'plan-001', 'whitespace/punctuation collapse to single hyphens');
  assert.equal(sub.unitSlug('Plan 001: Juice Shop!'), 'Plan-001-Juice-Shop', 'colons and bangs are separators, case preserved');
  assert.equal(sub.unitSlug('a'.repeat(60)), 'a'.repeat(40), 'slug is capped at 40 chars');
  assert.equal(sub.unitSlug('!!!'), 'unit', 'separator-only input falls back to "unit"');
  assert.equal(sub.unitSlug(''), 'unit', 'empty input falls back to "unit"');
});

test('gap-fill: verify() reports WHICH files each template artifact matched (matched contents)', () => {
  const eng = freshEng();
  fs.mkdirSync(path.join(eng, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(eng, 'findings'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'runs', 'RUN-bbb.md'), 'run b');
  fs.writeFileSync(path.join(eng, 'runs', 'RUN-aaa.md'), 'run a');
  fs.writeFileSync(path.join(eng, 'findings', 'F-001.md'), 'finding');
  const v = sub.verify({ engagementDir: eng, agent: 'tester', agentsDir: AGENTS });
  assert.equal(v.verdict, 'pass');
  const runs = v.artifacts.find((c) => c.declared === 'runs/RUN-*.md');
  assert.equal(runs.status, 'template-matched');
  assert.deepEqual(
    [...runs.matched].sort(),
    ['RUN-aaa.md', 'RUN-bbb.md'],
    'every file the glob matched is listed in matched'
  );
});

test('gap-fill: record() treats an empty-string marker as absent (defaults to the declared template)', () => {
  const r = sub.record({ engagementDir: freshEng(), agent: 'tester', unit: 'u', marker: '' });
  assert.equal(r.ok, true);
  assert.equal(r.marker, '## TEST RUN COMPLETE plan=<id> findings=<n> tripwires=<n>',
    'marker "" is "not provided", so the declared primary template is stored');
});
