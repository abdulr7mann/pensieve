'use strict';
/**
 * pack-scaffold.test.cjs — 31-02 / SCOP-02: pack.scaffold contract.
 *
 * Truths pinned here (RED first — written before scaffold() existed):
 *   - `pack.scaffold <slug>` generates a COMPLETE skeleton at the USER root
 *     ($PENSIEVE_HOME/packs/<area>/<name>/) by default; `--repo` targets the
 *     repo tree (an EXISTING top-level area, or custom/ for contributors).
 *   - HARD ACCEPTANCE: the UNTOUCHED skeleton loads through the 31-01
 *     resolver, appears in pack.list, lints under runbook-lint, and
 *     checklist.list enumerates its example items. Users fill content,
 *     never fight format.
 *   - pack.yaml matches PACK-FORMAT v1.0 EXACTLY (frozen) — no new fields;
 *     slug field equals the pack's path; TODO markers live in PROSE
 *     (comments / markdown text), never in machine-parsed fields.
 *   - Fail-closed: existing slug in EITHER root refused (both paths named
 *     when both); malformed slug (area/name shape + safe charset) refused;
 *     --repo never invents a new top-level repo area.
 *   - PENSIEVE_HOME isolation: everything runs against a temp PENSIEVE_HOME;
 *     the REAL ~/.pensieve is never read or written.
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
const runbook = require('../../src/pensieve-sdk/lib/runbook.cjs');

const REPO = path.join(__dirname, '..', '..');
const REPO_PACKS = path.join(REPO, 'packs');
const BIN = path.join(REPO, 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// A built-in slug used for existing/collision fixtures (shipped methodology).
const BUILT_IN = 'web/unauth-perimeter';

// ---- PENSIEVE_HOME isolation: one temp home for the whole file ----------------

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-scaffold-home-'));
process.env.PENSIEVE_HOME = HOME;
const USER_PACKS = path.join(HOME, 'packs');

// ---- fixture builders -------------------------------------------------------

/** write a minimal valid pack (PACK-FORMAT v1.0 subset) into a pack root */
function writePack(root, slug, { name } = {}) {
  const dir = path.join(root, ...slug.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.yaml'),
    `name: ${name || 'fixture'}\nversion: "1.0"\ntier: DEFAULT\nchecklist: checklist.md\n`);
  fs.writeFileSync(path.join(dir, 'checklist.md'),
    '| ID | title | status |\n|----|------|--------|\n| X-01 | fixture | open |\n');
  return dir;
}

/** a temp REPO root (primary) with pre-existing top-level areas */
function tempRepoRoot(areas = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-scaffold-repo-'));
  for (const a of areas) fs.mkdirSync(path.join(root, a), { recursive: true });
  return root;
}

// ---- file set + PACK-FORMAT v1.0 exactness (default: USER root) -------------

const EXAMPLE_IDS = ['ITEM-01', 'ITEM-02', 'ITEM-03'];

test('scaffold creates the full file set at the USER root by default', () => {
  const r = pack.scaffold(REPO_PACKS, 'custom/my-first');
  const dir = path.join(USER_PACKS, 'custom', 'my-first');
  assert.equal(r.slug, 'custom/my-first');
  assert.equal(r.path, dir);
  assert.equal(r.root, 'user');
  // the complete skeleton: manifest + checklist + one runbook stub + learnings
  for (const f of ['pack.yaml', 'checklist.md', 'runbooks/ITEM-01/SKILL.md', 'learnings.md']) {
    assert.ok(fs.existsSync(path.join(dir, ...f.split('/'))), `missing ${f}`);
  }
  assert.ok(r.files.includes('pack.yaml') && r.files.includes('runbooks/ITEM-01/SKILL.md'));
});

test('pack.yaml matches PACK-FORMAT v1.0 EXACTLY — slug equals the path, no new fields', () => {
  pack.scaffold(REPO_PACKS, 'custom/fmt-check');
  const meta = pack.load(REPO_PACKS, 'custom/fmt-check').meta;
  // frozen v1.0 field set, nothing more
  assert.deepEqual(Object.keys(meta).sort(),
    ['applies_to', 'checklist', 'license', 'name', 'notes', 'slug', 'source', 'tier', 'tools', 'version']);
  // the path IS the slug — the field must equal the pack's path under packs/
  assert.equal(meta.slug, 'custom/fmt-check');
  assert.equal(meta.version, '1.0');
  assert.equal(meta.tier, 'DEFAULT');
  assert.ok(Array.isArray(meta.applies_to) && meta.applies_to.length > 0, 'applies_to example signals');
  assert.ok(Array.isArray(meta.tools) && meta.tools.length > 0, 'example tool rows');
  for (const row of meta.tools) assert.match(row, /^[a-z0-9_]+\|[AB]\|\w+\|.+$/, `valid tool row: ${row}`);
  assert.equal(meta.checklist, 'checklist.md');
});

// ---- HARD ACCEPTANCE: the UNTOUCHED skeleton is valid everywhere ------------

test('UNTOUCHED skeleton loads via the resolver and pack.list shows it (root: user)', () => {
  pack.scaffold(REPO_PACKS, 'custom/load-check');
  const p = pack.load(REPO_PACKS, 'custom/load-check');
  assert.ok(p.meta.name, 'loads with a displayable name');
  assert.deepEqual(p.checklist.map((i) => i.id), EXAMPLE_IDS);
  const row = pack.list(REPO_PACKS).find((x) => x.slug === 'custom/load-check');
  assert.ok(row, 'listed');
  assert.equal(row.root, 'user');
  assert.equal(row.path, path.join(USER_PACKS, 'custom', 'load-check'));
});

test('UNTOUCHED skeleton lints clean (runbook-lint contract) with every required part', () => {
  pack.scaffold(REPO_PACKS, 'custom/lint-check');
  const { ok, results } = runbook.collect('custom/lint-check', { packsRoot: REPO_PACKS });
  assert.equal(ok, true, JSON.stringify(results.filter((x) => x.missing.length)));
  assert.equal(results.length, 1, 'one runbook stub');
  assert.equal(results[0].path, path.join(USER_PACKS, 'custom', 'lint-check', 'runbooks', 'ITEM-01', 'SKILL.md'));
  // the stub carries every required frontmatter key non-empty (RUNBOOK-FORMAT.md)
  const raw = fs.readFileSync(results[0].path, 'utf8');
  assert.deepEqual(runbook.lint(raw), []);
});

test('checklist.list enumerates the example items of the UNTOUCHED skeleton', () => {
  pack.scaffold(REPO_PACKS, 'custom/enum-check');
  const r = checklist.list(REPO_PACKS, { slug: 'custom/enum-check' });
  assert.equal(r.slug, 'custom/enum-check');
  assert.equal(r.total, 3);
  assert.deepEqual(r.items.map((i) => i.id), EXAMPLE_IDS);
  // the exact table syntax consumers parse: every example row has a section
  for (const item of r.items) assert.ok(item.tests.length >= 1, `${item.id} carries - test: rows`);
});

test('TODO markers live in PROSE only — never in a machine-parsed field', () => {
  const dir = pack.scaffold(REPO_PACKS, 'custom/todo-check').path;
  // prose DOES carry clear TODO markers (a human knows what to fill)
  const yaml = fs.readFileSync(path.join(dir, 'pack.yaml'), 'utf8');
  const cl = fs.readFileSync(path.join(dir, 'checklist.md'), 'utf8');
  const rb = fs.readFileSync(path.join(dir, 'runbooks', 'ITEM-01', 'SKILL.md'), 'utf8');
  assert.match(yaml, /TODO/, 'pack.yaml prose guidance');
  assert.match(cl, /TODO/, 'checklist prose guidance');
  assert.match(rb, /TODO/, 'runbook prose guidance');
  // parsed fields stay clean values (no TODO tokens)
  const meta = pack.load(REPO_PACKS, 'custom/todo-check').meta;
  for (const k of ['name', 'source', 'license', 'notes', 'slug']) {
    assert.ok(!String(meta[k]).includes('TODO'), `${k} must not carry a TODO marker`);
  }
  const data = require('../../src/pensieve-sdk/lib/frontmatter.cjs').parse(rb).data;
  for (const k of runbook.REQUIRED_KEYS) {
    assert.ok(!String(data[k]).includes('TODO'), `runbook frontmatter ${k} must not carry a TODO marker`);
  }
});

// ---- --repo: contributor path into the repo tree -----------------------------

test('--repo targets the repo root when the area EXISTS; skeleton equally valid there', () => {
  const primary = tempRepoRoot(['web']);
  const r = pack.scaffold(primary, 'web/contrib-pack', { repo: true });
  assert.equal(r.root, 'repo');
  assert.equal(r.path, path.join(primary, 'web', 'contrib-pack'));
  // identical acceptance at the repo root: load + list + lint + enumerate
  const p = pack.load(primary, 'web/contrib-pack');
  assert.deepEqual(p.checklist.map((i) => i.id), EXAMPLE_IDS);
  const row = pack.list(primary).find((x) => x.slug === 'web/contrib-pack');
  assert.equal(row.root, 'repo');
  assert.equal(runbook.collect('web/contrib-pack', { packsRoot: primary }).ok, true);
  assert.equal(checklist.list(primary, { slug: 'web/contrib-pack' }).total, 3);
});

test('--repo allows custom/ (the sanctioned contributor area) even when packs/custom/ does not exist yet', () => {
  const primary = tempRepoRoot([]);   // NO areas at all — custom/ still mints
  const r = pack.scaffold(primary, 'custom/fresh', { repo: true });
  assert.equal(r.path, path.join(primary, 'custom', 'fresh'));
  assert.deepEqual(pack.load(primary, 'custom/fresh').checklist.map((i) => i.id), EXAMPLE_IDS);
});

test('--repo REFUSES to invent a new top-level repo area (fail-closed, nothing written)', () => {
  const primary = tempRepoRoot(['web']);
  assert.throws(
    () => pack.scaffold(primary, 'brand-new-area/pack', { repo: true }),
    (e) => /brand-new-area/.test(e.message) && /custom/.test(e.message),
  );
  assert.equal(fs.existsSync(path.join(primary, 'brand-new-area')), false, 'refusal wrote nothing');
});

// ---- fail-closed: existing slug in EITHER root -------------------------------

test('refuses an existing slug in the USER root — path named, nothing written', () => {
  const dir = writePack(USER_PACKS, 'custom/dupe', { name: 'Already here' });
  assert.throws(
    () => pack.scaffold(REPO_PACKS, 'custom/dupe'),
    (e) => e.message.includes('custom/dupe') && e.message.includes(dir) && e.existing && e.existing.path === dir,
  );
});

test('refuses an existing slug in the REPO root — path named', () => {
  const builtInDir = path.join(REPO_PACKS, ...BUILT_IN.split('/'));
  assert.throws(
    () => pack.scaffold(REPO_PACKS, BUILT_IN),
    (e) => e.message.includes(BUILT_IN) && e.message.includes(builtInDir) && e.existing && e.existing.path === builtInDir,
  );
});

test('refuses a slug existing in BOTH roots with 31-01 collision semantics (BOTH paths named)', () => {
  const userDir = writePack(USER_PACKS, BUILT_IN, { name: 'Shadow attempt' });
  const repoDir = path.join(REPO_PACKS, ...BUILT_IN.split('/'));
  assert.throws(
    () => pack.scaffold(REPO_PACKS, BUILT_IN),
    (e) => e.collision && e.collision.slug === BUILT_IN
      && e.collision.paths.length === 2
      && e.message.includes(repoDir) && e.message.includes(userDir),
  );
});

// ---- fail-closed: slug shape + unsafe path chars -----------------------------

test('refuses malformed slugs (must be area/name with safe segments)', () => {
  const bad = [
    'justaleaf',        // no area/name split
    'a/b/c',            // too deep
    'Bad/name',         // uppercase area
    'web/Bad',          // uppercase leaf
    'web/under_score',  // underscore not in the safe charset
    'web/../escape',    // traversal + dot segment
    '/abs',             // absolute-ish
    'web/',             // empty leaf
    '',                 // empty
    'web/.hidden',      // dotfile leaf
    'web/x y',          // whitespace
    'web/x;y',          // shell metacharacter
    'web/x$(id)',       // command substitution
  ];
  const before = pack.list(REPO_PACKS).map((r) => r.slug).sort();
  for (const slug of bad) {
    assert.throws(() => pack.scaffold(REPO_PACKS, slug), /invalid pack slug/, `must refuse: ${JSON.stringify(slug)}`);
  }
  // fail-closed: every refusal was pre-write — NEITHER root gained a pack
  assert.deepEqual(pack.list(REPO_PACKS).map((r) => r.slug).sort(), before);
});

test('the user root accepts ANY area (no repo taxonomy imposed on the user)', () => {
  const r = pack.scaffold(REPO_PACKS, 'personal/my-checks');
  assert.equal(r.path, path.join(USER_PACKS, 'personal', 'my-checks'));
  assert.deepEqual(pack.load(REPO_PACKS, 'personal/my-checks').checklist.map((i) => i.id), EXAMPLE_IDS);
});

// ---- PENSIEVE_HOME isolation ----------------------------------------------------

test('everything resolves under the temp PENSIEVE_HOME — the real ~/.pensieve is never touched', () => {
  assert.equal(paths.pensieveHome(), HOME);
  assert.equal(pack.userRoot(), USER_PACKS);
  const real = path.join(os.homedir(), '.pensieve', 'packs');
  assert.equal(fs.existsSync(real), false, 'the real ~/.pensieve/packs must not exist after these tests');
});

// ---- CLI surface ---------------------------------------------------------------

function cli(args) {
  return spawnSync('node', [BIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_HOME: HOME, PENSIEVE_PACKS_DIR: REPO_PACKS },
  });
}

test('CLI: scaffold -> list -> runbook-lint -> checklist.list on the UNTOUCHED skeleton', () => {
  const sc = cli(['pack.scaffold', 'custom/cli-demo']);
  assert.equal(sc.status, 0, sc.stdout + sc.stderr);
  const j = JSON.parse(sc.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.data.slug, 'custom/cli-demo');
  assert.equal(j.data.root, 'user');
  assert.equal(j.data.path, path.join(USER_PACKS, 'custom', 'cli-demo'));

  const listed = cli(['pack.list']);
  const rows = JSON.parse(listed.stdout).data;
  const row = rows.find((x) => x.slug === 'custom/cli-demo');
  assert.ok(row && row.root === 'user', 'pack.list shows the scaffolded pack');

  const lint = cli(['runbook-lint', 'custom/cli-demo']);
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  assert.equal(JSON.parse(lint.stdout).data.linted, 1);

  const items = cli(['checklist.list', '--pack', 'custom/cli-demo']);
  assert.equal(items.status, 0, items.stdout + items.stderr);
  const cl = JSON.parse(items.stdout).data;
  assert.equal(cl.total, 3);
  assert.deepEqual(cl.items.map((i) => i.id), EXAMPLE_IDS);
});

test('CLI: --repo scaffolds into the repo tree (temp root) and refuses a new top-level area', () => {
  const primary = tempRepoRoot(['web']);
  const env = { ...process.env, PENSIEVE_HOME: HOME, PENSIEVE_PACKS_DIR: primary };
  const ok = spawnSync('node', [BIN, 'pack.scaffold', 'web/repo-demo', '--repo'], { encoding: 'utf8', env });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.data.root, 'repo');
  assert.equal(j.data.path, path.join(primary, 'web', 'repo-demo'));
  assert.ok(fs.existsSync(path.join(primary, 'web', 'repo-demo', 'pack.yaml')));

  const refused = spawnSync('node', [BIN, 'pack.scaffold', 'nope/thing', '--repo'], { encoding: 'utf8', env });
  assert.notEqual(refused.status, 0);
  const rj = JSON.parse(refused.stdout);
  assert.equal(rj.ok, false);
  assert.match(rj.error, /nope/);
  assert.equal(fs.existsSync(path.join(primary, 'nope')), false);
});

test('CLI: existing-slug refusal is ok:false naming the existing path; collision names BOTH', () => {
  // exists in the USER root only -> refusal names that path
  const userOnly = writePack(USER_PACKS, 'custom/only-here', { name: 'User side' });
  const one = cli(['pack.scaffold', 'custom/only-here']);
  assert.notEqual(one.status, 0);
  const oj = JSON.parse(one.stdout);
  assert.equal(oj.ok, false);
  assert.equal(oj.gate, 'pack-exists');
  assert.equal(oj.path, userOnly);

  // exists in BOTH roots -> collision gate, BOTH paths verbatim (31-01 semantics)
  writePack(USER_PACKS, BUILT_IN, { name: 'Shadow attempt' });
  const both = cli(['pack.scaffold', BUILT_IN]);
  assert.notEqual(both.status, 0);
  const bj = JSON.parse(both.stdout);
  assert.equal(bj.ok, false);
  assert.equal(bj.gate, 'pack-collision');
  assert.deepEqual(bj.paths,
    [path.join(REPO_PACKS, ...BUILT_IN.split('/')), path.join(USER_PACKS, ...BUILT_IN.split('/'))]);
});

test('CLI: strict per-verb flag whitelist — typo\'d flag refuses; --json accepted', () => {
  const typo = cli(['pack.scaffold', 'custom/x', '--bogus']);
  assert.notEqual(typo.status, 0);
  assert.match(typo.stdout, /unknown option --bogus for pack\.scaffold/);

  const fine = cli(['pack.scaffold', 'custom/json-ok', '--json']);
  assert.equal(fine.status, 0, fine.stdout + fine.stderr);
  assert.equal(JSON.parse(fine.stdout).ok, true);
});
