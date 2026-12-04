'use strict';
/**
 * pack-roots.test.cjs — 31-01 / SCOP-03: MULTI-ROOT pack resolution contract.
 *
 * Truths pinned here (RED first — written against the single-root code):
 *   - repo packs/ MERGED with $PENSIEVE_HOME/packs/ (PENSIEVE_HOME env override
 *     respected exactly as the rest of the SDK resolves it; default ~/.pensieve);
 *   - identical behavior from either root: load / list / enable / lint /
 *     checklist.coverage / checklist gate / subagent brief;
 *   - fail-closed collision: a user-root slug colliding with a BUILT-IN repo
 *     slug is REFUSED by pack.enable naming BOTH filesystem paths — never
 *     silently shadowed; pack.list marks the collision visibly;
 *   - PENSIEVE_HOME isolation: the whole file runs against a temp PENSIEVE_HOME;
 *     the REAL ~/.pensieve is never read or written.
 *
 * Fixtures live under the OS temp dir (mkdtemp), per the approvals/state test
 * convention — never inside the repo, never a real engagement dir.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');
const checklist = require('../../src/pensieve-sdk/lib/checklist.cjs');
const skills = require('../../src/pensieve-sdk/lib/skills.cjs');
const subagent = require('../../src/pensieve-sdk/lib/subagent.cjs');
const runbook = require('../../src/pensieve-sdk/lib/runbook.cjs');

const REPO = path.join(__dirname, '..', '..');
const REPO_PACKS = path.join(REPO, 'packs');
const BIN = path.join(REPO, 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// A built-in slug used for collision fixtures (shipped methodology).
const BUILT_IN = 'web/unauth-perimeter';

// ---- PENSIEVE_HOME isolation: one temp home for the whole file ----------------
// Set BEFORE any pack call that resolves roots (pensieveHome() reads env at call
// time, so ordering only matters for calls, not requires).
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-roots-home-'));
process.env.PENSIEVE_HOME = HOME;
const USER_PACKS = path.join(HOME, 'packs');

// ---- fixture builders -------------------------------------------------------

/** write a minimal valid pack (PACK-FORMAT v1.0 subset) into a pack root */
function writePack(root, slug, { name, items = [], runbooks = {} } = {}) {
  const dir = path.join(root, ...slug.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.yaml'),
    `name: ${name}\nversion: "1.0"\ntier: DEFAULT\nchecklist: checklist.md\n`);
  fs.writeFileSync(path.join(dir, 'checklist.md'), [
    `# ${name} — Checklist`, '',
    '| ID | title | status |', '|----|------|--------|',
    ...items.map(([id, title]) => `| ${id} | ${title} | open |`),
    '',
  ].join('\n'));
  // runbooks/<ITEM>/SKILL.md per RUNBOOK-FORMAT.md (lint-complete)
  for (const [item, agent] of Object.entries(runbooks)) {
    const rb = path.join(dir, 'runbooks', item);
    fs.mkdirSync(rb, { recursive: true });
    fs.writeFileSync(path.join(rb, 'SKILL.md'), [
      '---',
      `name: ${item} runbook`,
      `item: ${item}`,
      'description: demo runbook for the user pack root',
      `agents: [${agent}]`,
      `pack: ${slug}`,
      '---',
      '',
      '## Tools',
      '',
      'curl',
      '',
      '## Steps',
      '',
      '# 1. probe the item',
      '',
      '## Expected Evidence',
      '',
      '- raw capture',
      '',
      '## Pass/Fail',
      '',
      'pass when the probe answers',
      '',
    ].join('\n'));
  }
  return dir;
}

/** a scratch engagement dir (flat-layout marker so engagement-gated CLI verbs
 *  accept it; coverage/gate only need the dir to exist) */
function buildEngagement({ enabled = [], plans = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-roots-eng-'));
  fs.writeFileSync(path.join(dir, 'STATE.md'),
    '---\nstatus: recon\nengagement: scratch-pack-roots\n---\n\n# Engagement\n');
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  for (const slug of enabled) pack.enable(dir, slug, { packsRoot: REPO_PACKS });
  for (const p of plans) {
    fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'plans', p.file), p.content);
  }
  return dir;
}

function planMd(planId, { packSlug, ids }) {
  const lines = [`id: ${planId}`, 'objective: demo user-root coverage', 'status: pending'];
  lines.push(`pack: ${packSlug}`);
  lines.push('checklist:');
  for (const id of ids) lines.push(`  - ${id}`);
  return '---\n' + lines.join('\n') + '\n---\n\n# Plan\n';
}

// ---- resolver: user-root packs load identically -----------------------------

test('user-root pack loads through the single resolver; built-ins still load', () => {
  writePack(USER_PACKS, 'custom/demo', {
    name: 'Demo user pack',
    items: [['DEMO-01', 'Probe the login flow'], ['DEMO-02', 'Check rate limits'], ['DEMO-03', 'Verify session handling']],
  });
  const p = pack.load(REPO_PACKS, 'custom/demo');
  assert.equal(p.meta.name, 'Demo user pack');
  assert.deepEqual(p.checklist.map((i) => i.id), ['DEMO-01', 'DEMO-02', 'DEMO-03']);
  // both roots live simultaneously: a built-in still resolves
  const builtIn = pack.load(REPO_PACKS, 'owasp-api-v4');
  assert.ok(builtIn.checklist.length >= 10);
});

test('user-root packs also live at top-level slugs (any relative slug shape)', () => {
  writePack(USER_PACKS, 'web/local-extra', { name: 'Local extra', items: [['LEX-01', 'Extra sweep']] });
  const p = pack.load(REPO_PACKS, 'web/local-extra');
  assert.equal(p.meta.name, 'Local extra');
});

// ---- list: merged roots, marked origin --------------------------------------

test('pack.list merges both roots: repo rows marked repo, user-only rows marked user', () => {
  writePack(USER_PACKS, 'custom/demo2', { name: 'Demo two', items: [['D2-01', 'thing']] });
  const rows = pack.list(REPO_PACKS);
  const demo = rows.find((r) => r.slug === 'custom/demo2');
  assert.ok(demo, 'user-root pack listed');
  assert.equal(demo.root, 'user');
  assert.equal(demo.path, path.join(USER_PACKS, 'custom', 'demo2'));
  const builtIn = rows.find((r) => r.slug === BUILT_IN);
  assert.ok(builtIn, 'built-in listed');
  assert.equal(builtIn.root, 'repo');
  assert.equal(builtIn.collision, undefined);
  // determinism: repo slugs first, user-only additions appended after
  const repoSlugs = rows.filter((r) => r.root === 'repo').map((r) => r.slug);
  const lastRepo = rows.map((r) => r.slug).lastIndexOf(repoSlugs[repoSlugs.length - 1]);
  assert.ok(rows.findIndex((r) => r.slug === 'custom/demo2') > lastRepo, 'user-only rows append after repo rows');
});

// ---- fail-closed collision ---------------------------------------------------

test('collision: pack.list marks it visibly with BOTH paths', () => {
  const userDir = writePack(USER_PACKS, BUILT_IN, { name: 'Shadow attempt', items: [['X-01', 'x']] });
  const row = pack.list(REPO_PACKS).find((r) => r.slug === BUILT_IN);
  assert.ok(row, 'colliding slug still listed (one row)');
  assert.equal(row.collision, true);
  assert.deepEqual(row.paths, [path.join(REPO_PACKS, ...BUILT_IN.split('/')), userDir]);
});

test('collision: pack.load REFUSES naming BOTH paths (never silent shadowing)', () => {
  writePack(USER_PACKS, BUILT_IN, { name: 'Shadow attempt', items: [['X-01', 'x']] });
  assert.throws(
    () => pack.load(REPO_PACKS, BUILT_IN),
    (e) => e.message.includes(path.join(REPO_PACKS, ...BUILT_IN.split('/')))
      && e.message.includes(path.join(USER_PACKS, ...BUILT_IN.split('/'))),
  );
});

test('collision: pack.enable REFUSES naming BOTH paths and leaves config untouched', () => {
  writePack(USER_PACKS, BUILT_IN, { name: 'Shadow attempt', items: [['X-01', 'x']] });
  const dir = buildEngagement();
  assert.throws(
    () => pack.enable(dir, BUILT_IN, { packsRoot: REPO_PACKS }),
    (e) => e.message.includes(path.join(REPO_PACKS, ...BUILT_IN.split('/')))
      && e.message.includes(path.join(USER_PACKS, ...BUILT_IN.split('/')))
      && e.collision && e.collision.slug === BUILT_IN
      && e.collision.paths.length === 2,
  );
  // fail-closed: the refusal is not a write — enabled_packs unchanged
  assert.deepEqual(pack.enabled(dir), []);
});

// ---- end-to-end: non-colliding user-root pack -------------------------------

test('integration: enable -> checklist.coverage lists its items (covered/missing)', () => {
  writePack(USER_PACKS, 'custom/e2e', {
    name: 'E2E user pack',
    items: [['E2E-01', 'First probe'], ['E2E-02', 'Second probe'], ['E2E-03', 'Third probe']],
  });
  const dir = buildEngagement({
    enabled: ['custom/e2e'],
    plans: [{ file: 'PLAN-001.md', content: planMd('PLAN-001', { packSlug: 'custom/e2e', ids: ['E2E-01', 'E2E-02'] }) }],
  });
  assert.deepEqual(pack.enabled(dir), ['custom/e2e']);
  const r = checklist.coverage(dir, { packsRoot: REPO_PACKS });
  assert.equal(r.plans.length, 1);
  const row = r.plans[0];
  assert.equal(row.pack, 'custom/e2e');
  assert.deepEqual(row.covered.map((i) => i.id), ['E2E-01', 'E2E-02']);
  assert.deepEqual(row.missing.map((i) => i.id), ['E2E-03']);
  assert.deepEqual(row.invalid, []);
  assert.deepEqual(r.summary, { totalPlans: 1, totalDeclared: 2, covered: 2, missing: 1, invalid: 0 });
});

test('integration: a plan citing its items passes the checklist gate (explicit + default root)', () => {
  writePack(USER_PACKS, 'custom/e2e', {
    name: 'E2E user pack',
    items: [['E2E-01', 'First probe'], ['E2E-02', 'Second probe']],
  });
  const dir = buildEngagement({
    enabled: ['custom/e2e'],
    plans: [{ file: 'PLAN-001.md', content: planMd('PLAN-001', { packSlug: 'custom/e2e', ids: ['E2E-01', 'E2E-02'] }) }],
  });
  // explicit root
  assert.deepEqual(checklist.gate(dir, { packsRoot: REPO_PACKS }), { ok: true, errors: [] });
  // default-root path — the exact resolution state.set-status (mapped->planned)
  // uses: defaultPacksRoot() = PENSIEVE_PACKS_DIR || <repo>/packs, user root merged
  const saved = process.env.PENSIEVE_PACKS_DIR;
  process.env.PENSIEVE_PACKS_DIR = REPO_PACKS;
  try {
    assert.deepEqual(checklist.gate(dir), { ok: true, errors: [] });
  } finally {
    if (saved === undefined) delete process.env.PENSIEVE_PACKS_DIR;
    else process.env.PENSIEVE_PACKS_DIR = saved;
  }
  // fail-closed still holds against the user pack as reference set: an id not
  // in it is refused by name
  const dir2 = buildEngagement({
    plans: [{ file: 'PLAN-002.md', content: planMd('PLAN-002', { packSlug: 'custom/e2e', ids: ['E2E-01', 'BOGUS-99'] }) }],
  });
  const g2 = checklist.gate(dir2, { packsRoot: REPO_PACKS });
  assert.equal(g2.ok, false);
  assert.match(g2.errors.join('; '), /BOGUS-99/);
});

test('integration: subagent brief carries the user-root runbook', () => {
  writePack(USER_PACKS, 'custom/e2e', {
    name: 'E2E user pack',
    items: [['E2E-01', 'First probe']],
    runbooks: { 'E2E-01': 'pensieve-tester' },
  });
  const dir = buildEngagement({ enabled: ['custom/e2e'] });
  const ref = '@custom/e2e/runbooks/E2E-01/SKILL.md';
  // skills layer directly
  const s = skills.agentSkills('pensieve-tester', dir, { packsRoot: REPO_PACKS });
  assert.ok(s.data.includes(ref), s.data);
  // through subagent.brief (the orchestrator surface)
  const b = subagent.brief({ agent: 'tester', engagementDir: dir, packsRoot: REPO_PACKS });
  assert.ok(b.prompt.includes(ref), 'brief prompt carries the user-root runbook');
  assert.ok(b.prompt.includes('### Agent skills'));
  // and the referenced file really is the user-root one
  assert.ok(fs.existsSync(path.join(USER_PACKS, 'custom', 'e2e', 'runbooks', 'E2E-01', 'SKILL.md')));
});

test('integration: user-root runbooks lint and resolve (runbook.collect + find)', () => {
  writePack(USER_PACKS, 'custom/e2e', {
    name: 'E2E user pack',
    items: [['E2E-01', 'First probe']],
    runbooks: { 'E2E-01': 'pensieve-tester' },
  });
  const linted = runbook.collect('custom/e2e', { packsRoot: REPO_PACKS });
  assert.equal(linted.ok, true, JSON.stringify(linted.results.filter((r) => r.missing.length)));
  assert.ok(linted.results.some((r) => r.path === path.join(USER_PACKS, 'custom', 'e2e', 'runbooks', 'E2E-01', 'SKILL.md')));
  const dir = buildEngagement({ enabled: ['custom/e2e'] });
  const hit = runbook.find('E2E-01', { engagementDir: dir, packsRoot: REPO_PACKS });
  assert.ok(hit, 'item resolves from the user-root pack');
  assert.equal(hit.pack, 'custom/e2e');
  assert.equal(hit.path, path.join(USER_PACKS, 'custom', 'e2e', 'runbooks', 'E2E-01', 'SKILL.md'));
});

// ---- ingest: refuses to MINT a cross-root collision --------------------------

test('ingest refuses a slug that would collide across roots (names both paths)', () => {
  writePack(USER_PACKS, 'custom/dupe', { name: 'Already here', items: [['D-01', 'x']] });
  const primary = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-roots-primary-'));
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-roots-src-'));
  fs.writeFileSync(path.join(src, 'pack.yaml'), 'name: x\nversion: "1.0"\nchecklist: checklist.md\n');
  fs.writeFileSync(path.join(src, 'checklist.md'), '| ID | title | status |\n|----|------|--------|\n| D-01 | x | open |\n');
  assert.throws(
    () => pack.ingest(primary, src, 'dupe'),
    (e) => e.message.includes(path.join(primary, 'custom', 'dupe'))
      && e.message.includes(path.join(USER_PACKS, 'custom', 'dupe')),
  );
  // nothing written on refusal
  assert.equal(fs.existsSync(path.join(primary, 'custom')), false);
});

// ---- PENSIEVE_HOME resolution + isolation --------------------------------------

test('resolver confinement: a slug escaping its root resolves to nothing', () => {
  // a planted pack OUTSIDE the primary root, reached by a relative ../ slug —
  // must resolve to NOTHING (multi-root widened the attack surface; the ONE
  // resolver owns traversal safety now, not each consumer).
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-roots-outside-'));
  writePack(outside, 'evil', { name: 'Outside', items: [['O-01', 'x']] });
  const primary = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-roots-primary-'));
  const escape = path.relative(primary, path.join(outside, 'evil'));
  assert.deepEqual(pack.resolveDirs(primary, escape), []);
  assert.throws(() => runbook.collect(escape, { packsRoot: primary }), /no runbooks found/);
  assert.throws(() => pack.load(primary, escape), /pack not found/);
});

test('pensieveHome/user root resolve under PENSIEVE_HOME (the temp home), never the real one', () => {
  assert.equal(paths.pensieveHome(), HOME);
  assert.equal(pack.userRoot(), USER_PACKS);
  const real = path.join(os.homedir(), '.pensieve', 'packs');
  assert.equal(fs.existsSync(real), false, 'the real ~/.pensieve/packs must not exist after these tests');
});

// ---- CLI surface ---------------------------------------------------------------

function cli(args, { engagement } = {}) {
  return spawnSync('node', [BIN, ...args, ...(engagement ? ['--engagement', engagement] : [])], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_HOME: HOME, PENSIEVE_PACKS_DIR: REPO_PACKS },
  });
}

test('CLI: enable a user-root pack -> coverage shows its items; strict args unchanged', () => {
  writePack(USER_PACKS, 'custom/e2e', {
    name: 'E2E user pack',
    items: [['E2E-01', 'First probe'], ['E2E-02', 'Second probe']],
  });
  const dir = buildEngagement({
    plans: [{ file: 'PLAN-001.md', content: planMd('PLAN-001', { packSlug: 'custom/e2e', ids: ['E2E-01', 'E2E-02'] }) }],
  });

  const en = cli(['pack.enable', 'custom/e2e'], { engagement: dir });
  assert.equal(en.status, 0, en.stdout + en.stderr);
  const enJson = JSON.parse(en.stdout);
  assert.equal(enJson.ok, true);
  assert.deepEqual(enJson.data, ['custom/e2e']);

  const cov = cli(['checklist.coverage', '--plan-file', 'plans/PLAN-001.md'], { engagement: dir });
  assert.equal(cov.status, 0, cov.stdout + cov.stderr);
  const covJson = JSON.parse(cov.stdout);
  assert.equal(covJson.ok, true);
  assert.deepEqual(covJson.data.plans[0].covered.map((i) => i.id), ['E2E-01', 'E2E-02']);
  assert.deepEqual(covJson.data.plans[0].missing, []);

  // strict per-verb flag whitelist unchanged: a typo'd flag still refuses
  const typo = cli(['subagent.wave', '--engagment', dir]);
  assert.notEqual(typo.status, 0);
  assert.match(typo.stdout, /unknown option --engagment/);
});

test('CLI: collision refusal is ok:false naming BOTH filesystem paths verbatim', () => {
  const userDir = writePack(USER_PACKS, BUILT_IN, { name: 'Shadow attempt', items: [['X-01', 'x']] });
  const dir = buildEngagement();
  const r = cli(['pack.enable', BUILT_IN], { engagement: dir });
  assert.notEqual(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, false);
  assert.equal(j.gate, 'pack-collision');
  assert.equal(j.error.includes(path.join(REPO_PACKS, ...BUILT_IN.split('/'))), true, `repo path named: ${j.error}`);
  assert.equal(j.error.includes(userDir), true, `user path named: ${j.error}`);
  assert.deepEqual(j.paths, [path.join(REPO_PACKS, ...BUILT_IN.split('/')), userDir]);
  // the refusal wrote nothing
  const cfg = fs.readFileSync(path.join(dir, 'config.yaml'), 'utf8');
  assert.ok(!cfg.includes(BUILT_IN), 'refused enable must not write enabled_packs');
});
