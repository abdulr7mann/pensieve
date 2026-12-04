'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { spawnSync } = require('node:child_process');

const runbook = require('../../src/pensieve-sdk/lib/runbook.cjs');

// ---- fixtures -------------------------------------------------------------

const ALL_KEYS = ['name', 'item', 'description', 'agents', 'pack'];
const ALL_SECTIONS = ['## Tools', '## Steps', '## Expected Evidence', '## Pass/Fail'];

// Build a SKILL.md string. opts.dropKeys drops frontmatter keys; opts.dropSections
// drops body sections; opts.fm overrides specific key values.
function skillText(opts = {}) {
  const fm = {
    name: 'API1 — Broken Object Level Authorization',
    item: 'API1',
    description: 'Cross-account object access via IDOR.',
    agents: ['pensieve-tester'],
    pack: 'owasp-api-v4',
    ...(opts.fm || {}),
  };
  for (const k of (opts.dropKeys || [])) delete fm[k];
  const fmLines = [];
  for (const [k, v] of Object.entries(fm)) {
    if (Array.isArray(v)) {
      if (v.length === 0) fmLines.push(`${k}: []`);
      else { fmLines.push(`${k}:`); for (const it of v) fmLines.push(`  - ${it}`); }
    } else {
      fmLines.push(`${k}: ${v}`);
    }
  }
  const bodyLines = [];
  for (const s of ALL_SECTIONS) {
    if ((opts.dropSections || []).includes(s)) continue;
    bodyLines.push(s, '', `content for ${s}`, '');
  }
  return `---\n${fmLines.join('\n')}\n---\n\n${bodyLines.join('\n')}\n`;
}

function tmpPacks() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-runbook-packs-'));
}
function writeRunbook(packsRoot, slug, item, text) {
  const dir = path.join(packsRoot, slug, 'runbooks', item);
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, 'SKILL.md');
  fs.writeFileSync(p, text);
  return p;
}

// ---- lint: valid ----------------------------------------------------------

test('exports the required keys and sections', () => {
  assert.deepEqual(runbook.REQUIRED_KEYS, ALL_KEYS);
  assert.deepEqual(runbook.REQUIRED_SECTIONS, ALL_SECTIONS);
});

test('a complete runbook -> lint returns [] (valid)', () => {
  assert.deepEqual(runbook.lint(skillText()), []);
});

// ---- lint: each missing frontmatter key flagged individually --------------

for (const key of ALL_KEYS) {
  test(`missing frontmatter key "${key}" -> flagged by name`, () => {
    const missing = runbook.lint(skillText({ dropKeys: [key] }));
    assert.ok(missing.includes(`frontmatter:${key}`), `expected frontmatter:${key} in ${JSON.stringify(missing)}`);
    // only that one part missing
    assert.equal(missing.length, 1, JSON.stringify(missing));
  });
}

// ---- lint: empty-string / empty-array count as missing (T-09-03) ----------

test('empty-string key -> flagged missing (not present)', () => {
  const missing = runbook.lint(skillText({ fm: { description: '' } }));
  assert.ok(missing.includes('frontmatter:description'), JSON.stringify(missing));
});

test('empty-array agents -> flagged missing (not present)', () => {
  const missing = runbook.lint(skillText({ fm: { agents: [] } }));
  assert.ok(missing.includes('frontmatter:agents'), JSON.stringify(missing));
});

// ---- lint: each missing body section flagged individually -----------------

for (const section of ALL_SECTIONS) {
  test(`missing section "${section}" -> flagged by name`, () => {
    const missing = runbook.lint(skillText({ dropSections: [section] }));
    assert.ok(missing.includes(`section:${section}`), `expected section:${section} in ${JSON.stringify(missing)}`);
    assert.equal(missing.length, 1, JSON.stringify(missing));
  });
}

// ---- lint: empty / frontmatter-less file -> all 9 flagged -----------------

test('empty file -> all 9 required parts flagged', () => {
  const missing = runbook.lint('');
  for (const key of ALL_KEYS) assert.ok(missing.includes(`frontmatter:${key}`), `missing frontmatter:${key}`);
  for (const s of ALL_SECTIONS) assert.ok(missing.includes(`section:${s}`), `missing section:${s}`);
  assert.equal(missing.length, 9, JSON.stringify(missing));
});

test('frontmatter-less markdown -> all frontmatter keys flagged', () => {
  const missing = runbook.lint('# just a heading\n\nsome prose\n');
  for (const key of ALL_KEYS) assert.ok(missing.includes(`frontmatter:${key}`), `missing frontmatter:${key}`);
});

// ---- lintFile -------------------------------------------------------------

test('lintFile reads a file and returns { path, missing }', () => {
  const packsRoot = tmpPacks();
  const p = writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const r = runbook.lintFile(p);
  assert.equal(r.path, p);
  assert.deepEqual(r.missing, []);
});

// ---- collect: single file target ------------------------------------------

test('collect on a complete SKILL.md path -> ok:true', () => {
  const packsRoot = tmpPacks();
  const p = writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const { ok, results } = runbook.collect(p, { packsRoot });
  assert.equal(ok, true);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].missing, []);
});

test('collect on an incomplete SKILL.md path -> ok:false naming missing', () => {
  const packsRoot = tmpPacks();
  const p = writeRunbook(packsRoot, 'owasp-api-v4', 'API2', skillText({ dropSections: ['## Pass/Fail'] }));
  const { ok, results } = runbook.collect(p, { packsRoot });
  assert.equal(ok, false);
  assert.ok(results[0].missing.includes('section:## Pass/Fail'), JSON.stringify(results[0].missing));
});

// ---- collect: pack slug (one complete + one incomplete) -------------------

test('collect on a pack slug -> ok:false, results name the incomplete file', () => {
  const packsRoot = tmpPacks();
  const slug = 'owasp-api-v4';
  writeRunbook(packsRoot, slug, 'API1', skillText());
  const bad = writeRunbook(packsRoot, slug, 'API2', skillText({ dropKeys: ['item'] }));

  const { ok, results } = runbook.collect(slug, { packsRoot });
  assert.equal(ok, false);
  assert.equal(results.length, 2);
  const badResult = results.find(r => r.path === bad);
  assert.ok(badResult, 'incomplete runbook present in results');
  assert.ok(badResult.missing.includes('frontmatter:item'), JSON.stringify(badResult.missing));
  const goodResult = results.find(r => r.path !== bad);
  assert.deepEqual(goodResult.missing, []);
});

test('collect on a pack slug where all complete -> ok:true', () => {
  const packsRoot = tmpPacks();
  const slug = 'owasp-api-v4';
  writeRunbook(packsRoot, slug, 'API1', skillText());
  writeRunbook(packsRoot, slug, 'API2', skillText({ fm: { item: 'API2' } }));
  const { ok, results } = runbook.collect(slug, { packsRoot });
  assert.equal(ok, true);
  assert.equal(results.length, 2);
});

// ---- collect: traversal confinement (T-09-01) -----------------------------

test('collect refuses a slug that escapes packsRoot (traversal)', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  // a sibling tree outside packsRoot with a planted runbook
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-runbook-outside-'));
  writeRunbook(outside, 'evil', 'API1', skillText({ dropKeys: ['item'] }));
  const escape = path.relative(packsRoot, path.join(outside, 'evil'));
  assert.throws(() => runbook.collect(escape, { packsRoot }), /runbook|resolve|found|escape/i);
});

// ---- integration: all 10 real runbooks + resolver round-trip (09-03) ------

const skills = require('../../src/pensieve-sdk/lib/skills.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');

const REPO_PACKS = path.join(__dirname, '..', '..', 'packs');
const API_ITEMS = Array.from({ length: 10 }, (_, i) => `API${i + 1}`);

test('all 10 real owasp-api-v4 runbooks pass lint', () => {
  const { ok, results } = runbook.collect('owasp-api-v4', { packsRoot: REPO_PACKS });
  assert.equal(results.length, 10, `expected 10 runbooks, got ${results.length}`);
  assert.equal(ok, true, JSON.stringify(results.filter((r) => r.missing.length)));
});

test('resolver returns all 10 runbooks for an owasp-api-v4 engagement', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-runbook-eng-'));
  pack.enable(dir, 'owasp-api-v4');
  const r = skills.agentSkills('pensieve-tester', dir, { packsRoot: REPO_PACKS });
  assert.equal(r.format, 'text');
  for (const item of API_ITEMS) {
    assert.ok(r.data.includes(`${item}/SKILL.md`), `${item} missing from resolver output: ${r.data}`);
  }
});

// ---- find(): read-only, enabled-scoped, confined, lint-gated (11-01) --------

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// Build a tmp engagement dir with the given packs enabled.
function tmpEngagement(slugs = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-runbook-eng-'));
  for (const s of slugs) pack.enable(dir, s);
  return dir;
}

// Recursive {path -> mtimeMs:size} snapshot — read-only / SC4 proxy.
function snapshot(root) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else { const st = fs.statSync(fp); out[fp] = `${st.mtimeMs}:${st.size}`; }
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}

test('find: enabled-pack hit returns {path,pack,item}', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement(['owasp-api-v4']);
  const r = runbook.find('API1', { engagementDir, packsRoot });
  assert.equal(r.pack, 'owasp-api-v4');
  assert.equal(r.item, 'API1');
  assert.ok(r.path.endsWith(path.join('owasp-api-v4', 'runbooks', 'API1', 'SKILL.md')), r.path);
  assert.ok(fs.existsSync(r.path));
});

test('find: unknown ID returns null (no match, no throw)', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement(['owasp-api-v4']);
  assert.equal(runbook.find('API99', { engagementDir, packsRoot }), null);
});

test('find: enabled-only scoping — file on disk but pack disabled returns null', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement([]); // nothing enabled
  assert.equal(runbook.find('API1', { engagementDir, packsRoot }), null);
});

test('find: first enabled-pack match wins', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'pack-a', 'API1', skillText({ fm: { pack: 'pack-a' } }));
  writeRunbook(packsRoot, 'pack-b', 'API1', skillText({ fm: { pack: 'pack-b' } }));
  const engagementDir = tmpEngagement(['pack-a', 'pack-b']);
  const r = runbook.find('API1', { engagementDir, packsRoot });
  assert.equal(r.pack, 'pack-a');
});

test('find: traversal ID rejected -> null, nothing outside packsRoot read', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement(['owasp-api-v4']);
  assert.equal(runbook.find('../../../etc/passwd', { engagementDir, packsRoot }), null);
});

test('find: item-frontmatter mismatch is not returned (defensive)', () => {
  const packsRoot = tmpPacks();
  // dir named API1 but SKILL.md declares item: API2
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText({ fm: { item: 'API2' } }));
  const engagementDir = tmpEngagement(['owasp-api-v4']);
  assert.equal(runbook.find('API1', { engagementDir, packsRoot }), null);
});

test('find: a resolved runbook failing lint throws (never half-run)', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText({ dropSections: ['## Steps'] }));
  const engagementDir = tmpEngagement(['owasp-api-v4']);
  assert.throws(() => runbook.find('API1', { engagementDir, packsRoot }), /API1|Steps|missing/i);
});

test('find: read-only — hit and miss change nothing on disk (SC4)', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement(['owasp-api-v4']);

  const beforeP = snapshot(packsRoot), beforeE = snapshot(engagementDir);
  runbook.find('API1', { engagementDir, packsRoot });   // hit
  runbook.find('API99', { engagementDir, packsRoot });  // miss
  assert.deepEqual(snapshot(packsRoot), beforeP);
  assert.deepEqual(snapshot(engagementDir), beforeE);
});

// ---- runbook-item CLI verb (11-01 Task 2) ----------------------------------

function cliRaw(args, env = {}) {
  return spawnSync('node', [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

test('CLI runbook-item: hit prints raw path, exit 0', () => {
  const packsRoot = tmpPacks();
  const p = writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement(['owasp-api-v4']);
  const r = cliRaw(['runbook-item', 'API1', '--engagement', engagementDir], { PENSIEVE_PACKS_DIR: packsRoot });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), fs.realpathSync(p));
});

test('CLI runbook-item: miss exits non-zero, names ID + searched packs, writes nothing', () => {
  const packsRoot = tmpPacks();
  writeRunbook(packsRoot, 'owasp-api-v4', 'API1', skillText());
  const engagementDir = tmpEngagement(['owasp-api-v4']);

  const beforeP = snapshot(packsRoot), beforeE = snapshot(engagementDir);
  const r = cliRaw(['runbook-item', 'API99', '--engagement', engagementDir], { PENSIEVE_PACKS_DIR: packsRoot });
  assert.notEqual(r.status, 0);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, false);
  assert.match(env.error, /API99/);
  assert.match(env.error, /owasp-api-v4/);
  // SC4: changes nothing on disk
  assert.deepEqual(snapshot(packsRoot), beforeP);
  assert.deepEqual(snapshot(engagementDir), beforeE);
});
