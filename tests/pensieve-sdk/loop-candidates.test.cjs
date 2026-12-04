'use strict';
/**
 * loop-candidates.test.cjs — Phase 29 Plan 01 (LOOP-01), RED-first spec.
 *
 * `loop.candidates --engagement <dir> [--emit] [--json]` is the deterministic
 * ADAPTIVE half of the wave loop: it diffs the CURRENT engagement state
 * (enabled packs + scope + recon surface + attack graph + clientlist + every
 * existing plan, approved or not) against existing plan coverage and derives
 * follow-up plan candidates from exactly three deterministic sources:
 *
 *   (a) new-host       — checklist items of enabled, scope-applicable packs
 *                        (pack.yaml applies_to ∋ config methodology) that are
 *                        uncovered by ANY existing plan and newly enabled by
 *                        in-scope hosts recorded in recon state
 *                        (recon.readSurface ∩ scope.check — the GRAPH-06 gate);
 *   (b) objective-edge — unpursued edges on the graph.shortest
 *                        foothold→objective path (no existing plan's cited
 *                        item covers the edge's CWE), mapped to their covering
 *                        checklist items (items whose id/title/tests cite that
 *                        CWE);
 *   (c) clientlist-row — clientlist rows not covered by any existing plan and
 *                        now derivable as testable (no verdict yet, no open
 *                        blocker note).
 *
 * GATE INVARIANT (the core structure test): --emit writes candidates as
 * plans/PLAN-<next>.md with frontmatter origin: adaptive and NO approval —
 * unapproved by construction. subagent.wave only ever takes approved plans,
 * so EMITTING CANDIDATES DOES NOT CHANGE THE WAVE until the approve verb
 * runs. Test: emit → wave unchanged → approve one → wave now includes it.
 *
 * Deterministic: same engagement state → same candidates, same order, no
 * timestamps. Fail-closed: ok:false on missing/invalid engagement. Read-only
 * without --emit.
 *
 * RED today: src/pensieve-sdk/lib/loop.cjs does not exist.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SDK_BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
const loop = require('../../src/pensieve-sdk/lib/loop.cjs');
const init = require('../../src/pensieve-sdk/lib/init.cjs');

// Test isolation (2026-12-03): in-process initEngagement registers the
// engagement in $PENSIEVE_HOME/engagements.json (default ~/.pensieve) — isolate
// so the suite never writes to the real user home.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loopc-home-'));
const recon = require('../../src/pensieve-sdk/lib/recon.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const subagent = require('../../src/pensieve-sdk/lib/subagent.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const clientlistLib = require('../../src/pensieve-sdk/lib/clientlist.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

/* ---------------------------------------------------------------------------
 * Fixtures (scratch engagements + a scratch packs root, existing patterns).
 * ------------------------------------------------------------------------- */

/**
 * A scratch packs root with ONE scope-applicable pack (`webloop`, applies_to
 * web) and one NOT-applicable pack (`mobileonly`, applies_to mobile — the
 * scope-applicability filter must drop it). WLP-DISC-548 carries a CWE in its
 * title so it is the covering item for a CWE-548 objective-path edge.
 */
function buildPacks() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loop-packs-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content, 'utf8');
  };
  write(
    'webloop/pack.yaml',
    [
      'name: "Loop fixture web pack"',
      'slug: webloop',
      'version: "1.0"',
      'tier: DEFAULT',
      'applies_to:',
      '  - web',
      'checklist: checklist.md',
    ].join('\n')
  );
  write(
    'webloop/checklist.md',
    [
      '| ID | title | status |',
      '|----|-------|--------|',
      '| WLP-01 | Newly recorded host recon sweep | - |',
      '| WLP-02 | Second uncovered web check | - |',
      '| WLP-DISC-548 | Directory listing exposure check (CWE-548) | - |',
    ].join('\n') + '\n'
  );
  write(
    'mobileonly/pack.yaml',
    [
      'name: "Loop fixture mobile pack"',
      'slug: mobileonly',
      'version: "1.0"',
      'applies_to:',
      '  - mobile',
      'checklist: checklist.md',
    ].join('\n')
  );
  write(
    'mobileonly/checklist.md',
    ['| ID | title | status |', '|----|-------|--------|', '| MOB-01 | Mobile-only check | - |'].join('\n') + '\n'
  );
  return root;
}

/** scratch engagement (init skeleton) with both fixture packs enabled. */
function mkEng(packsRoot) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loop-eng-'));
  const { path: dir } = init.initEngagement({
    client: 'example', target: 'api.example.com', methodology: 'web', cwd: tmp,
  });
  pack.enable(dir, 'webloop');
  pack.enable(dir, 'mobileonly');
  return dir;
}

function writePlan(dir, id, checklistIds, packRef) {
  fs.writeFileSync(
    path.join(paths.plansDir(dir), `PLAN-${id}.md`),
    fm.stringify(
      { id: `PLAN-${id}`, pack: packRef === undefined ? 'webloop' : packRef, checklist: checklistIds },
      '\n## Objective\n\n_per-item plan_\n'
    )
  );
}

/** import a synthetic 3-row client csv (slug 'tracker') — the gate-fixture pattern. */
function importClientlist(dir) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loop-cl-'));
  const file = path.join(src, 'Tracker.csv');
  fs.writeFileSync(
    file,
    [
      'Item,Scenario,Result,Evidence,Notes',
      '12,"Verify logout invalidates the session, everywhere",,,',
      '12,"Confirm search input validation",,,',
      '14,"Check account lockout threshold",,,',
    ].join('\r\n') + '\r\n',
    'utf8'
  );
  const r = clientlistLib.importWorkbook(dir, { file });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return r;
}

/**
 * The objective-path fixture (graph.test.cjs Juice-Shop shape, but created
 * through init so config.yaml exists): scope asset juice-shop, objective
 * credentials, crown incident-support.kdbx, one VALIDATED CWE-548 finding
 * whose summary references the crown — the path AST-001 -> H-1 -> objective.
 */
function mkObjectiveEng(packsRoot) {
  const dir = mkEng(packsRoot);
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 juice-shop (juice-shop lab target, ports 3000)\n\n## Out of Scope\n\n- _none_\n'
  );
  fs.writeFileSync(
    path.join(dir, 'PROJECT.md'),
    '---\nclient: juice-shop-lab\nobjective: credentials\ncrown_artifact: incident-support.kdbx\n---\n\n# juice-shop lab\n'
  );
  const evSrc = path.join(dir, 'pre.txt');
  fs.writeFileSync(evSrc, '=== GET /ftp/ ===\nincident-support.kdbx\n=== GET /ftp/incident-support.kdbx ===\n200 OK\n');
  const e1 = evidence.store(dir, evSrc, { note: 'pre-fix: /ftp/ directory listing' });
  const f = findings.add(dir, {
    title: 'Sensitive data exposure via /ftp/ directory listing',
    cwe: 'CWE-548',
    cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    assets: ['juice-shop'],
    summary: 'GET /ftp/ exposes incident-support.kdbx (password vault) unauthenticated.',
    evidence: [e1.id],
    // REP-02: the standard sections must be present (and the PoC must cite a
    // ledger entry) or the draft -> validated staging below is refused.
    description:
      'GET /ftp/ lists the incident-support.kdbx password vault to unauthenticated clients.',
    poc: ['GET /ftp/ served the vault file [' + e1.id + ']'],
    impact: {
      demonstrated: ['The vault file was served at 200 OK without authentication.'],
    },
    remediation: ['Auth-protect or remove the /ftp/ directory listing.'],
  });
  findings.setStatus(dir, f.id, 'validated');
  return dir;
}

function sdkRun(packsRoot, argv) {
  const res = spawnSync(process.execPath, [SDK_BIN, ...argv], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_PACKS_DIR: packsRoot },
  });
  return JSON.parse(res.stdout);
}

/* ---------------------------------------------------------------------------
 * Source (a): new-host candidates.
 * ------------------------------------------------------------------------- */

test('new-host: a recorded in-scope host makes uncovered applicable-pack items candidates with that rationale', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);

  // nothing recorded yet -> zero candidates (the surface enables nothing)
  const before = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.deepEqual(before.data.candidates, [], 'no recorded host -> zero candidates');

  // record the in-scope primary target (the recon.add-host path)
  recon.recordHost(dir, { host: 'api.example.com', services: [{ port: 443 }] });

  const r = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  const got = r.data.candidates.map((c) => ({ source: c.source, item: c.items[0], host: c.rationale.host }));
  assert.deepEqual(
    got,
    [
      { source: 'new-host', item: 'WLP-01', host: 'api.example.com' },
      { source: 'new-host', item: 'WLP-02', host: 'api.example.com' },
      { source: 'new-host', item: 'WLP-DISC-548', host: 'api.example.com' },
    ],
    'one new-host candidate per uncovered scope-applicable item, sorted by item id, rationale names the enabling host'
  );
  // scope-applicability: the mobile-only pack's item is NEVER a candidate
  assert.ok(!r.data.candidates.some((c) => c.items.includes('MOB-01')), 'applies_to != methodology -> never a candidate');
  // each candidate carries its next plan id + pack
  assert.deepEqual(r.data.candidates.map((c) => c.plan), ['PLAN-001', 'PLAN-002', 'PLAN-003'], 'sequential next plan ids');
  assert.ok(r.data.candidates.every((c) => c.pack === 'webloop'), 'pack cited on every candidate');
  assert.equal(r.data.counts['new-host'], 3);
});

test('new-host: an OUT-OF-SCOPE recorded host enables nothing (scope gate, GRAPH-06 pattern)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'evil.example.net' }); // recon.add-host records it; derivation must gate it
  const r = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.candidates, [], 'out-of-scope host -> zero new-host candidates');
});

test('new-host: nothing new -> zero candidates (all items already covered by an UNapproved plan)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });
  writePlan(dir, '001', ['WLP-01', 'WLP-02', 'WLP-DISC-548']); // covers every item, approved or NOT
  const r = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.candidates, [], 'coverage by ANY existing plan (even unapproved) suppresses candidates');
});

/* ---------------------------------------------------------------------------
 * Source (b): objective-edge candidates.
 * ------------------------------------------------------------------------- */

test('objective-edge: an unpursued CWE edge on the shortest foothold->objective path becomes a candidate', () => {
  const packsRoot = buildPacks();
  const dir = mkObjectiveEng(packsRoot);

  const r = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  const edge = r.data.candidates.filter((c) => c.source === 'objective-edge');
  assert.equal(edge.length, 1, 'exactly one objective-edge candidate (item deduped across the path edges)');
  assert.deepEqual(edge[0].items, ['WLP-DISC-548'], 'mapped to the item whose text cites the edge CWE');
  assert.equal(edge[0].rationale.source, 'objective-edge');
  assert.equal(edge[0].rationale.cwe, 'CWE-548', 'rationale names the edge CWE');
  assert.match(edge[0].rationale.edge, /^AST-001->H-1$|^H-1->objective$/, 'rationale names the path edge');
  assert.equal(r.data.counts['objective-edge'], 1);
});

test('objective-edge: a plan citing the covering item pursues the edge -> no candidate', () => {
  const packsRoot = buildPacks();
  const dir = mkObjectiveEng(packsRoot);
  writePlan(dir, '001', ['WLP-DISC-548']);
  const r = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.data.candidates.filter((c) => c.source === 'objective-edge'),
    [],
    'edge covered by an existing plan item -> no candidate'
  );
});

/* ---------------------------------------------------------------------------
 * Source (c): clientlist-row candidates.
 * ------------------------------------------------------------------------- */

test('clientlist-row: uncovered, untouched rows become candidates; blocked and covered rows never do', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  importClientlist(dir);

  // CR-0-2 gets an open blocker note -> NOT testable
  clientlistLib.write(dir, { slug: 'tracker', id: 'CR-0-2', tier: '', blocker_note: 'waiting on test credentials' });
  // CR-0-3 is covered by an existing (unapproved) plan cite
  writePlan(dir, '001', ['CR-0-3'], null);

  const r = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  const rows = r.data.candidates.filter((c) => c.source === 'clientlist-row');
  assert.deepEqual(
    rows.map((c) => ({ item: c.items[0], row: c.rationale.row })),
    [{ item: 'CR-0-1', row: 'CR-0-1' }],
    'only the untouched+uncovered row is a candidate; blocked (CR-0-2) and covered (CR-0-3) are not'
  );
  assert.equal(rows[0].rationale.slug, 'tracker', 'rationale names the snapshot slug');
});

/* ---------------------------------------------------------------------------
 * --emit: unapproved by construction.
 * ------------------------------------------------------------------------- */

test('emit: writes plans/PLAN-<next>.md with origin: adaptive and NO approval', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });

  const r = loop.candidates({ engagementDir: dir, packsRoot, emit: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.emitted, ['001', '002', '003'], 'emit names the plan ids it wrote');

  for (const id of ['001', '002', '003']) {
    const file = path.join(paths.plansDir(dir), `PLAN-${id}.md`);
    assert.ok(fs.existsSync(file), `PLAN-${id}.md written`);
    const parsed = fm.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(parsed.data.origin, 'adaptive', `PLAN-${id} carries origin: adaptive`);
    assert.equal(parsed.data.approved, undefined, `PLAN-${id} carries NO approved field (unapproved by construction)`);
    assert.equal(parsed.data.approved_by, undefined, `PLAN-${id} carries NO approved_by`);
    assert.ok(Array.isArray(parsed.data.checklist) && parsed.data.checklist.length === 1, 'cites exactly one item');
  }
  // the emitted plans are UNAPPROVED in the checkpoint state the wave reads
  assert.deepEqual(approvals.approvedPlans(dir).approved, [], 'nothing became approved by emitting');
  assert.deepEqual(approvals.approvedPlans(dir).unapproved, ['001', '002', '003']);

  // emit is naturally idempotent: the emitted cites now COVER the items
  const again = loop.candidates({ engagementDir: dir, packsRoot, emit: true });
  assert.equal(again.ok, true);
  assert.deepEqual(again.data.candidates, [], 're-derive after emit -> zero candidates (items now covered)');
  assert.deepEqual(again.data.emitted, [], 'nothing written twice');
});

test('emit: clientlist-row candidates emit plans citing the CR rows (no pack needed)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  importClientlist(dir);
  const r = loop.candidates({ engagementDir: dir, packsRoot, emit: true });
  assert.equal(r.ok, true);
  // all three rows are uncovered + untouched -> one candidate each, item-sorted
  assert.deepEqual(r.data.emitted, ['001', '002', '003'], 'a plan per CR row');
  const parsed = fm.parse(fs.readFileSync(path.join(paths.plansDir(dir), 'PLAN-001.md'), 'utf8'));
  assert.deepEqual(parsed.data.checklist, ['CR-0-1']);
  assert.equal(parsed.data.origin, 'adaptive');
  assert.equal(parsed.data.pack, undefined, 'client-row plans need no pack (CR cites resolve on their own)');
});

/* ---------------------------------------------------------------------------
 * GATE INVARIANT (structure test): unapproved candidates NEVER enter a wave.
 * ------------------------------------------------------------------------- */

test('GATE: emit -> wave UNCHANGED -> approve one -> wave now includes it', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });
  // an approved, unrun plan already in the wave
  writePlan(dir, '001', ['WLP-01']);
  assert.ok(approvals.approve(dir, { artifact: 'plan:001', by: 'owner' }).ok);

  const waveBefore = subagent.wave({ engagementDir: dir });
  assert.deepEqual(waveBefore.data.wave.map((w) => w.plan), ['001'], 'wave is PLAN-001 before any emit');

  // derive + emit: WLP-02 / WLP-DISC-548 become PLAN-002 / PLAN-003 (adaptive, unapproved)
  const r = loop.candidates({ engagementDir: dir, packsRoot, emit: true });
  assert.deepEqual(r.data.emitted, ['002', '003']);

  const waveAfterEmit = subagent.wave({ engagementDir: dir });
  assert.deepEqual(
    waveAfterEmit.data.wave,
    waveBefore.data.wave,
    'GATE INVARIANT: emitting candidates does NOT change the wave — unapproved plans never run'
  );

  // the human gate is the ONLY path in: approve one candidate
  assert.ok(approvals.approve(dir, { artifact: 'plan:002', by: 'owner' }).ok);
  const waveAfterApprove = subagent.wave({ engagementDir: dir });
  assert.deepEqual(
    waveAfterApprove.data.wave.map((w) => w.plan),
    ['001', '002'],
    'after approve, PLAN-002 joins the wave — and still-unapproved PLAN-003 never does'
  );
});

/* ---------------------------------------------------------------------------
 * Determinism + read-only.
 * ------------------------------------------------------------------------- */

test('deterministic + read-only: identical envelopes on repeated calls, no files written without --emit', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });
  importClientlist(dir);

  const snap = () => fs.readdirSync(paths.plansDir(dir)).sort();
  const before = snap();

  const r1 = loop.candidates({ engagementDir: dir, packsRoot });
  const r2 = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(JSON.stringify(r1), JSON.stringify(r2), 'same state -> byte-identical envelope (no timestamps, sorted)');
  assert.deepEqual(snap(), before, 'read-only without --emit: plans/ untouched');
  assert.ok(!fs.existsSync(path.join(dir, 'surface')), 'read-only: no graph build side-effects');
});

/* ---------------------------------------------------------------------------
 * Fail-closed + CLI wiring (verb + strict-args, the 19-02 pattern).
 * ------------------------------------------------------------------------- */

test('fail-closed: missing/invalid engagement is ok:false, never a guess', () => {
  const missing = loop.candidates({});
  assert.equal(missing.ok, false, 'no engagementDir -> ok:false');
  assert.ok(typeof missing.error === 'string' && missing.error.length > 0);
  assert.equal(missing.data, null);

  const notEng = loop.candidates({ engagementDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loop-noeng-')) });
  assert.equal(notEng.ok, false, 'a plain dir without STATE.md -> ok:false');
  assert.match(notEng.error, /engagement not found/i);
});

test('CLI: loop.candidates --engagement <dir> returns the same derivation (JSON envelope, --json accepted)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });

  const r = sdkRun(packsRoot, ['loop.candidates', '--engagement', dir, '--json']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(
    r.data.candidates.map((c) => [c.source, c.items[0]]),
    [['new-host', 'WLP-01'], ['new-host', 'WLP-02'], ['new-host', 'WLP-DISC-548']],
    'CLI output matches the lib derivation'
  );
});

test('CLI: --emit writes the unapproved adaptive plans', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });

  const r = sdkRun(packsRoot, ['loop.candidates', '--engagement', dir, '--emit']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.emitted, ['001', '002', '003']);
  for (const id of ['001', '002', '003']) {
    const file = path.join(paths.plansDir(dir), `PLAN-${id}.md`);
    assert.ok(fs.existsSync(file), `PLAN-${id}.md written by the CLI emit`);
    assert.equal(fm.get(fs.readFileSync(file, 'utf8'), 'origin'), 'adaptive');
    assert.equal(fm.get(fs.readFileSync(file, 'utf8'), 'approved'), undefined);
  }
});

test('CLI: strict-args — a typo\'d flag is refused BEFORE any state is touched', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  recon.recordHost(dir, { host: 'api.example.com' });
  const plansBefore = fs.readdirSync(paths.plansDir(dir)).sort();

  const r = sdkRun(packsRoot, ['loop.candidates', '--engagement', dir, '--emitt']);
  assert.equal(r.ok, false, 'a typo\'d flag must be refused, not silently dropped');
  assert.match(r.error, /unknown option --emitt/, 'the refusal names the flag');
  assert.match(r.error, /--engagement/, 'the refusal lists the accepted flags');
  assert.match(r.error, /--emit/, 'the accepted set includes --emit');
  assert.deepEqual(fs.readdirSync(paths.plansDir(dir)).sort(), plansBefore, 'fail-closed BEFORE any state touched');
});

test('CLI: fails closed on a non-engagement dir and on a missing --engagement', () => {
  const packsRoot = buildPacks();
  const notEng = sdkRun(packsRoot, ['loop.candidates', '--engagement', fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loop-nope-'))]);
  assert.equal(notEng.ok, false);
  assert.match(notEng.error, /engagement not found/i);

  const none = sdkRun(packsRoot, ['loop.candidates']);
  assert.equal(none.ok, false);
  assert.match(none.error, /engagement/i);
});
