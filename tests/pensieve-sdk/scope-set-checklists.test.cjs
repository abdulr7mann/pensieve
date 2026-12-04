'use strict';
/**
 * scope-set-checklists.test.cjs — 32-01 / SCOP-01: the scoping interview's
 * checklist-selection recorder.
 *
 * Contract under test (RED first — written before setChecklists existed):
 *  - scope.setChecklists(dir, { packs, clientWorkbook?, packsRoot? }) is
 *    VALIDATE-THEN-WRITE: every slug resolves across BOTH pack roots (31-01
 *    resolver) and the client workbook imports via the EXISTING
 *    clientlist.importWorkbook BEFORE any engagement state is written;
 *    enabled_packs (config.yaml, merged not clobbered via pack.enable) and
 *    the SCOPE.md `## Checklists` section change only on FULL success.
 *  - The section lists each SELECTED pack (slug, root repo|user, version
 *    from pack.yaml) plus the clientlist snapshot slug + source sha256.
 *    No timestamps: a re-run is byte-identical (idempotent — the section is
 *    REPLACED, enabled_packs re-synced without duplicates).
 *  - Fail-closed refusals carry RAW envelopes (report.pdf convention):
 *    unknown slug -> ok:false naming the searched roots (`searched` field,
 *    unsanitized); collision -> the pack-collision envelope verbatim;
 *    bad workbook -> clientlist.import's own refusal verbatim. A refusal
 *    leaves SCOPE.md, config.yaml AND clientlist/ untouched.
 *  - PENSIEVE_HOME isolation: the whole file runs against a temp PENSIEVE_HOME;
 *    the REAL ~/.pensieve is never read or written. Fixtures are SYNTHETIC.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const scope = require('../../src/pensieve-sdk/lib/scope.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');
const { parseYaml } = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const REPO = path.join(__dirname, '..', '..');
const REPO_PACKS = path.join(REPO, 'packs');
const BIN = path.join(REPO, 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

// a built-in slug (shipped methodology) used for selections + collision fixtures
const BUILT_IN = 'web/unauth-perimeter';

// ---- PENSIEVE_HOME isolation: a FRESH temp home per test (pack-roots test
// convention, hardened: tests that plant user-root fixtures must never see
// each other's packs — pensieveHome() reads env at call time). The REAL ~/.pensieve
// is never read or written.
let HOME = null;
let USER_PACKS = null;
function freshHome() {
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-setcl-home-'));
  process.env.PENSIEVE_HOME = HOME;
  USER_PACKS = path.join(HOME, 'packs');
  return USER_PACKS;
}
freshHome();

// ---- fixture builders -------------------------------------------------------

/** minimal valid pack (PACK-FORMAT v1.0 subset) at an arbitrary root */
function writePack(root, slug, { name = 'fixture', version = '1.0' } = {}) {
  const dir = path.join(root, ...slug.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.yaml'),
    `name: ${name}\nversion: "${version}"\ntier: DEFAULT\nchecklist: checklist.md\n`);
  fs.writeFileSync(path.join(dir, 'checklist.md'),
    '| ID | title | status |\n|----|------|--------|\n| X-01 | fixture | open |\n');
  return dir;
}

/** a fresh init-shaped engagement: STATE.md marker + SCOPE.md + config.yaml */
function tmpEngagement({ enabled = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-setcl-eng-'));
  fs.writeFileSync(path.join(dir, 'STATE.md'),
    '---\nstatus: initialized\nengagement: acme-bank-api.acme.example\n---\n\n# STATE\n');
  fs.writeFileSync(path.join(dir, 'SCOPE.md'), [
    '# Scope — acme-bank-api.acme.example', '',
    '## In Scope', '',
    '- AST-001 api.acme.example (production API, ports 443)', '',
    '## Out of Scope', '',
    '- acme.example (marketing site)', '',
  ].join('\n'));
  const cfg = { methodology: 'web', autonomy: 'interactive' };
  // enabled_packs in BLOCK form — the shape pack.writeEnabled emits (the YAML
  // subset does not parse flow-form arrays)
  const cfgLines = Object.entries(cfg).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  if (enabled.length) {
    cfgLines.push('enabled_packs:', ...enabled.map((s) => `  - ${s}`));
  }
  fs.writeFileSync(path.join(dir, 'config.yaml'), cfgLines.join('\n') + '\n');
  return dir;
}

/** SYNTHETIC client workbook (clientlist fixture pattern: CRLF, quoted comma) */
function workbookFixture(name = 'Acme Tracker.csv') {
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-setcl-src-'));
  const file = path.join(srcDir, name);
  fs.writeFileSync(file, [
    'Item,Scenario,Result,Evidence,Notes',
    '12,"Verify logout invalidates the session, everywhere",,,',
    '14,"Check account lockout threshold",,,',
  ].join('\r\n') + '\r\n', 'utf8');
  return file;
}

/** the `## Checklists` section body (heading up to the next ## heading / EOF) */
function checklistsSection(scopeText) {
  const lines = scopeText.split('\n');
  const start = lines.findIndex((l) => /^##\s+Checklists\s*$/.test(l));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

function runCli(args) {
  try {
    const out = execFileSync('node', [BIN, ...args], { encoding: 'utf8' });
    return JSON.parse(out);
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout); // non-zero exit still carries the envelope
    throw e;
  }
}

/** full before/after state snapshot — the no-partial-state proof */
function stateSnapshot(dir) {
  return {
    scope: fs.existsSync(paths.scopeFile(dir)) ? fs.readFileSync(paths.scopeFile(dir), 'utf8') : null,
    config: fs.existsSync(paths.configFile(dir)) ? fs.readFileSync(paths.configFile(dir), 'utf8') : null,
    clientlistExists: fs.existsSync(path.join(dir, 'clientlist')),
    enabled: pack.enabled(dir),
  };
}

// ---- 1. happy path: mixed selection + client workbook -----------------------

test('setChecklists: built-in + user-root pack + client workbook → section, enabled_packs, snapshot', () => {
  freshHome();
  writePack(USER_PACKS, 'custom/acme-internal', { version: '2.3' }); // user-root, distinct version
  const dir = tmpEngagement({ enabled: ['fintech/practice-core'] }); // pre-enabled pack must SURVIVE (merge)
  const wb = workbookFixture();

  const r = scope.setChecklists(dir, {
    packs: `${BUILT_IN},custom/acme-internal`,
    clientWorkbook: wb,
    packsRoot: REPO_PACKS,
  });

  assert.equal(r.ok, true, JSON.stringify(r));
  // enabled_packs: merged (pre-existing pack kept), selection appended in order
  assert.deepEqual(pack.enabled(dir), ['fintech/practice-core', BUILT_IN, 'custom/acme-internal']);
  // config.yaml other keys preserved (never clobbered)
  const cfg = parseYaml(fs.readFileSync(paths.configFile(dir), 'utf8'));
  assert.equal(cfg.methodology, 'web');
  assert.equal(cfg.autonomy, 'interactive');

  // SCOPE.md: real section, both packs listed with root + pack.yaml version
  const text = fs.readFileSync(paths.scopeFile(dir), 'utf8');
  const section = checklistsSection(text);
  assert.ok(section, '## Checklists section written');
  assert.match(section, new RegExp(`- pack: ${BUILT_IN.replace('/', '\\/')} \\(root: repo, version: 1\\.0\\)`));
  assert.match(section, /- pack: custom\/acme-internal \(root: user, version: 2\.3\)/);
  // clientlist snapshot: created on disk, slug + sha256 recorded in the section
  const snapFile = path.join(dir, 'clientlist', 'acme-tracker.json');
  assert.ok(fs.existsSync(snapFile), 'clientlist snapshot imported');
  assert.match(section, /- client workbook: acme-tracker /);
  assert.match(section, new RegExp(r.clientlist.sha256), 'snapshot hash recorded in the section');
  assert.equal(r.clientlist.slug, 'acme-tracker');
  assert.equal(r.clientlist.total_rows, 2);
  // pre-existing sections intact and still parseable
  assert.match(text, /^## In Scope$/m);
  assert.match(text, /^## Out of Scope$/m);
  assert.equal(scope.parse(text).assets[0].host, 'api.acme.example');
  // returned pack rows name root + version
  assert.deepEqual(r.packs.map((p) => `${p.slug}:${p.root}:${p.version}`),
    [`${BUILT_IN}:repo:1.0`, 'custom/acme-internal:user:2.3']);
});

test('setChecklists without a workbook writes the packs-only section (no clientlist dir)', () => {
  const dir = tmpEngagement();
  const r = scope.setChecklists(dir, { packs: BUILT_IN, packsRoot: REPO_PACKS });
  assert.equal(r.ok, true);
  assert.equal(r.clientlist, null);
  assert.ok(!fs.existsSync(path.join(dir, 'clientlist')));
  assert.match(checklistsSection(fs.readFileSync(paths.scopeFile(dir), 'utf8')), new RegExp(BUILT_IN.replace('/', '\\/')));
  assert.deepEqual(pack.enabled(dir), [BUILT_IN]);
});

// ---- 2. unknown slug: refusal naming searched roots, NO state change ---------

test('unknown slug → ok:false naming the searched roots; nothing written', () => {
  freshHome();
  writePack(USER_PACKS, 'custom/acme-internal');
  const dir = tmpEngagement();
  const wb = workbookFixture();
  const before = stateSnapshot(dir);

  const r = scope.setChecklists(dir, {
    packs: `${BUILT_IN},nope/ghost-pack`,
    clientWorkbook: wb, // must NOT import: validation fails first
    packsRoot: REPO_PACKS,
  });

  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.gate, 'scope-checklists');
  assert.match(r.error, /nope\/ghost-pack/);
  assert.match(r.error, /searched/);
  assert.deepEqual(r.searched, [REPO_PACKS, USER_PACKS], 'searched roots named unsanitized');
  // NO state change: SCOPE.md, config.yaml, clientlist/ all untouched
  const after = stateSnapshot(dir);
  assert.deepEqual(after, before);
});

// ---- 3. collision: the pack-collision envelope verbatim, NO state change -----

test('slug colliding in BOTH roots → the pack-collision envelope; nothing written', () => {
  freshHome();
  writePack(USER_PACKS, BUILT_IN); // same slug as the built-in, in the user root
  const dir = tmpEngagement();
  const wb = workbookFixture();
  const before = stateSnapshot(dir);

  const r = scope.setChecklists(dir, { packs: BUILT_IN, clientWorkbook: wb, packsRoot: REPO_PACKS });

  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.gate, 'pack-collision');
  assert.deepEqual(r.paths, [path.join(REPO_PACKS, BUILT_IN), path.join(USER_PACKS, BUILT_IN)],
    'both filesystem paths named (raw, unsanitized)');
  assert.match(r.error, /BOTH pack roots/);
  assert.deepEqual(stateSnapshot(dir), before, 'no partial state');
});

// ---- 4. bad workbook: clientlist.import's own refusal, NO state change -------

test('bad workbook (no scenario column) → clientlist refusal verbatim; nothing written', () => {
  freshHome();
  const dir = tmpEngagement();
  const bad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-setcl-src-')), 'Bad.csv');
  fs.writeFileSync(bad, 'Foo,Bar\r\n1,2\r\n', 'utf8');
  const before = stateSnapshot(dir);

  const r = scope.setChecklists(dir, { packs: BUILT_IN, clientWorkbook: bad, packsRoot: REPO_PACKS });

  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.gate, 'clientlist-import');
  assert.match(r.error, /no scenario column/, 'clientlist.import\'s own refusal text surfaces');
  assert.match(r.error, /sheet "Bad"/, 'verbatim: names the offending sheet');
  assert.deepEqual(stateSnapshot(dir), before, 'no partial state (enabled_packs + SCOPE.md untouched)');
});

test('missing workbook file → clientlist refusal verbatim; nothing written', () => {
  freshHome();
  const dir = tmpEngagement();
  const before = stateSnapshot(dir);
  const r = scope.setChecklists(dir, {
    packs: BUILT_IN,
    clientWorkbook: path.join(os.tmpdir(), 'pensieve-setcl-does-not-exist.csv'),
    packsRoot: REPO_PACKS,
  });
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'clientlist-import');
  assert.match(r.error, /not found/);
  assert.deepEqual(stateSnapshot(dir), before);
});

// ---- 5. idempotency: re-run replaces the section, re-syncs deterministically -

test('re-running the same selection is byte-identical (section replaced, no dupes, snapshot reused)', () => {
  freshHome();
  writePack(USER_PACKS, 'custom/acme-internal');
  const dir = tmpEngagement();
  const wb = workbookFixture();

  const first = scope.setChecklists(dir, {
    packs: `${BUILT_IN},custom/acme-internal`, clientWorkbook: wb, packsRoot: REPO_PACKS,
  });
  assert.equal(first.ok, true);
  const scopeAfter1 = fs.readFileSync(paths.scopeFile(dir), 'utf8');
  const cfgAfter1 = fs.readFileSync(paths.configFile(dir), 'utf8');

  const second = scope.setChecklists(dir, {
    packs: `${BUILT_IN},custom/acme-internal`, clientWorkbook: wb, packsRoot: REPO_PACKS,
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(fs.readFileSync(paths.scopeFile(dir), 'utf8'), scopeAfter1, 'SCOPE.md byte-identical');
  assert.equal(fs.readFileSync(paths.configFile(dir), 'utf8'), cfgAfter1, 'config.yaml byte-identical');
  assert.deepEqual(pack.enabled(dir), [BUILT_IN, 'custom/acme-internal'], 'no duplicate enabled entries');
  assert.equal((fs.readFileSync(paths.scopeFile(dir), 'utf8').match(/^## Checklists$/gm) || []).length, 1,
    'exactly one ## Checklists heading');
  assert.equal(second.clientlist.sha256, first.clientlist.sha256, 'same snapshot hash (snapshot reused)');
  assert.equal(second.clientlist.reused, true, 're-run reports the snapshot was reused');
});

test('a CHANGED workbook under the same slug keeps clientlist.import\'s refusal (no silent re-import)', () => {
  freshHome();
  const dir = tmpEngagement();
  const wb = workbookFixture();
  const first = scope.setChecklists(dir, { packs: BUILT_IN, clientWorkbook: wb, packsRoot: REPO_PACKS });
  assert.equal(first.ok, true);
  const before = stateSnapshot(dir);

  fs.writeFileSync(wb, 'Item,Scenario\r\n1,"Different content now"\r\n', 'utf8');
  const r = scope.setChecklists(dir, { packs: BUILT_IN, clientWorkbook: wb, packsRoot: REPO_PACKS });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.gate, 'clientlist-import');
  assert.match(r.error, /already imported/);
  assert.deepEqual(stateSnapshot(dir), before, 'no partial state');
});

test('a changed selection REPLACES the section (one heading, new selection listed)', () => {
  freshHome();
  writePack(USER_PACKS, 'custom/acme-internal');
  const dir = tmpEngagement();
  scope.setChecklists(dir, { packs: `${BUILT_IN},custom/acme-internal`, packsRoot: REPO_PACKS });
  scope.setChecklists(dir, { packs: BUILT_IN, packsRoot: REPO_PACKS }); // selection shrinks
  const text = fs.readFileSync(paths.scopeFile(dir), 'utf8');
  assert.equal((text.match(/^## Checklists$/gm) || []).length, 1, 'section replaced, not duplicated');
  const section = checklistsSection(text);
  assert.match(section, new RegExp(BUILT_IN.replace('/', '\\/')));
  assert.ok(!section.includes('custom/acme-internal'), 'de-selected pack leaves the section');
  // enabled_packs still merge semantics (pack.enable never disables)
  assert.ok(pack.enabled(dir).includes('custom/acme-internal'));
});

// ---- 6. fail-closed engagement + argument validation -------------------------

test('invalid engagement dir is refused (lib, fail-closed)', () => {
  const nowhere = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-setcl-nowhere-'));
  assert.throws(() => scope.setChecklists(nowhere, { packs: BUILT_IN, packsRoot: REPO_PACKS }),
    /engagement/);
  assert.throws(() => scope.setChecklists(undefined, { packs: BUILT_IN }), /engagement/);
});

test('empty --packs selection is refused (nothing written)', () => {
  const dir = tmpEngagement();
  const before = stateSnapshot(dir);
  assert.throws(() => scope.setChecklists(dir, { packs: ' , ', packsRoot: REPO_PACKS }), /--packs/);
  assert.deepEqual(stateSnapshot(dir), before);
});

// ---- 7. CLI verb: real bin, strict flags, raw refusal passthrough ------------

test('CLI: happy path through the real bin (mixed roots + workbook)', () => {
  freshHome();
  writePack(USER_PACKS, 'custom/acme-internal', { version: '2.3' });
  const dir = tmpEngagement();
  const wb = workbookFixture();
  const r = runCli(['scope.set-checklists', '--engagement', dir,
    '--packs', `${BUILT_IN},custom/acme-internal`, '--client-workbook', wb, '--json']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.packs.map((p) => `${p.slug}:${p.root}:${p.version}`),
    [`${BUILT_IN}:repo:1.0`, 'custom/acme-internal:user:2.3']);
  assert.equal(r.data.clientlist.slug, 'acme-tracker');
  assert.ok(fs.existsSync(path.join(dir, 'clientlist', 'acme-tracker.json')));
  assert.match(checklistsSection(fs.readFileSync(paths.scopeFile(dir), 'utf8')), /## Checklists/);
});

test('CLI: unknown slug envelope names the searched roots unsanitized', () => {
  freshHome();
  const dir = tmpEngagement();
  const before = stateSnapshot(dir);
  const r = runCli(['scope.set-checklists', '--engagement', dir, '--packs', 'nope/ghost-pack']);
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'scope-checklists');
  assert.deepEqual(r.searched, [REPO_PACKS, USER_PACKS], 'searched roots at envelope top level (raw passthrough)');
  assert.match(r.error, /searched/);
  assert.deepEqual(stateSnapshot(dir), before);
});

test('CLI: collision passes the pack-collision envelope through verbatim', () => {
  freshHome();
  writePack(USER_PACKS, BUILT_IN);
  const dir = tmpEngagement();
  const before = stateSnapshot(dir);
  const r = runCli(['scope.set-checklists', '--engagement', dir, '--packs', BUILT_IN]);
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'pack-collision');
  assert.equal(r.paths[0], path.join(REPO_PACKS, BUILT_IN), 'raw path survives (no [path] redaction)');
  assert.deepEqual(stateSnapshot(dir), before);
});

test('CLI: strict args — a typo\'d flag refuses listing the accepted set', () => {
  const dir = tmpEngagement();
  const r = runCli(['scope.set-checklists', '--engagement', dir, '--packs', BUILT_IN, '--bogus']);
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown option --bogus for scope\.set-checklists/);
  assert.match(r.error, /--engagement --packs --client-workbook --json/);
});

test('CLI: missing --engagement / missing --packs / bad engagement refuse', () => {
  assert.equal(runCli(['scope.set-checklists', '--packs', BUILT_IN]).ok, false);
  const dir = tmpEngagement();
  const r = runCli(['scope.set-checklists', '--engagement', dir]);
  assert.equal(r.ok, false);
  assert.match(r.error, /--packs/);
  const bad = runCli(['scope.set-checklists', '--engagement', path.join(dir, 'nope'), '--packs', BUILT_IN]);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /engagement not found/);
});
