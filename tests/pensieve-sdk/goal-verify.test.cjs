'use strict';
/**
 * goal-verify.test.cjs — Phase 30 Plan 01 (LOOP-03), RED-first spec.
 *
 * `goal.verify --engagement <dir> [--json]` is the deterministic (zero-LLM)
 * goal-coverage verdict: it computes the shortest foothold→objective path via
 * graph.shortest and judges every path edge against the LIVE findings
 * register — an edge is COVERED when a finding in the PASSING set
 * (findings.cjs PASSING_STATUSES, read through findings.gate().validated —
 * validated and beyond) confirms it (the hop's `sources` cite
 * `finding/<id>`). VERDICT:
 *
 *   clean — the objective is unreachable (per the owner-approved brief an
 *           unreachable objective is NOT a gap) OR the shortest path is
 *           fully covered by passing findings;
 *   gap   — the objective is reachable while NO fully-covered path exists:
 *           every uncovered path edge is a NAMED gap (from/to/cwe via
 *           shortest's `hops` — the `.edges` projection strips cwe) with the
 *           covering plan candidates (the 29-01 objective-edge mapping:
 *           items whose id/title/tests cite the edge's CWE).
 *
 * Deterministic: same engagement state → byte-identical envelope, sorted
 * gaps/candidates, no timestamps. Fail-closed: ok:false on missing/invalid
 * engagement, missing objective (graph.shortest's refusal reused verbatim),
 * and a broken persisted graph. Read-only: the verifier never writes.
 *
 * RED today: loop.cjs exports no verifyGoal and the CLI has no goal.verify.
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
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-goalv-home-'));
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const graph = require('../../src/pensieve-sdk/lib/graph.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

/* ---------------------------------------------------------------------------
 * Fixtures (loop-candidates.test.cjs patterns: scratch packs root + scratch
 * engagement; the objective fixture is the graph.test.cjs Juice-Shop shape).
 * ------------------------------------------------------------------------- */

/** one scope-applicable web pack; GLV-548 is the covering item for CWE-548. */
function buildPacks() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-goal-packs-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content, 'utf-8');
  };
  write(
    'webgoal/pack.yaml',
    [
      'name: "Goal fixture web pack"',
      'slug: webgoal',
      'version: "1.0"',
      'tier: DEFAULT',
      'applies_to:',
      '  - web',
      'checklist: checklist.md',
    ].join('\n')
  );
  write(
    'webgoal/checklist.md',
    [
      '| ID | title | status |',
      '|----|-------|--------|',
      '| GLV-548 | Directory listing exposure check (CWE-548) | - |',
      '| GLV-XX | Item citing no CWE at all | - |',
    ].join('\n') + '\n'
  );
  return root;
}

/** scratch engagement (init skeleton) with the fixture pack enabled. */
function mkEng(packsRoot) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-goal-eng-'));
  const { path: dir } = init.initEngagement({
    client: 'example', target: 'api.example.com', methodology: 'web', cwd: tmp,
  });
  pack.enable(dir, 'webgoal');
  return dir;
}

/**
 * The two-state goal fixture: objective `credentials` / crown
 * `incident-support.kdbx`, scope asset juice-shop, one DRAFT CWE-548 finding
 * whose summary references the crown — and a persisted surface/graph.json
 * carrying the finding's legs (asset→H-1→objective), i.e. the claimed but
 * UNTESTED route. Staged through the real verbs: the finding is validated,
 * the graph is built (that is the only way the real code emits finding
 * edges), then the register is reset to draft — the engagement state at the
 * boundary: a claimed route whose confirming finding is not yet validated.
 */
function mkGoalEng(packsRoot) {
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
    // ledger entry) or the draft -> validated staging step below is refused.
    description:
      'GET /ftp/ lists the incident-support.kdbx password vault to unauthenticated clients.',
    poc: ['GET /ftp/ served the vault file [' + e1.id + ']'],
    impact: {
      demonstrated: ['The vault file was served at 200 OK without authentication.'],
    },
    remediation: ['Auth-protect or remove the /ftp/ directory listing.'],
  });
  // stage the claimed route: validate -> build the graph -> register back to draft
  findings.setStatus(dir, f.id, 'validated');
  graph.build(dir);
  const findingFile = path.join(dir, f.path);
  fs.writeFileSync(findingFile, fm.set(fs.readFileSync(findingFile, 'utf8'), 'status', 'draft'));
  return { dir, f, e1 };
}

function sdkRun(packsRoot, argv) {
  const res = spawnSync(process.execPath, [SDK_BIN, ...argv], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_PACKS_DIR: packsRoot },
  });
  return JSON.parse(res.stdout);
}

/* ---------------------------------------------------------------------------
 * The gap verdict: reachable objective, only-DRAFT confirming findings.
 * ------------------------------------------------------------------------- */

test('gap: reachable objective with only-DRAFT confirming findings -> every path edge a named gap + candidates', () => {
  const packsRoot = buildPacks();
  const { dir } = mkGoalEng(packsRoot);

  const r = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.verdict, 'gap', 'reachable + no passing confirmation -> gap');
  assert.equal(r.data.reason, 'uncovered-edges');
  assert.equal(r.data.objective, 'credentials', 'objective kind surfaced');
  assert.deepEqual(r.data.path, ['AST-001', 'H-1', 'objective'], 'the shortest path nodes');

  // both legs are named gaps with from/to/cwe (hops carry cwe; .edges strips it)
  assert.deepEqual(
    r.data.gaps.map((g) => ({ from: g.from, to: g.to, cwe: g.cwe })),
    [
      { from: 'AST-001', to: 'H-1', cwe: 'CWE-548' },
      { from: 'H-1', to: 'objective', cwe: 'CWE-548' },
    ],
    'gaps name the exact uncovered edges in path order'
  );
  for (const g of r.data.gaps) {
    assert.deepEqual(g.findings, ['H-1'], 'the gap names the cited confirming finding');
    assert.deepEqual(
      g.candidates,
      [{ item: 'GLV-548', pack: 'webgoal' }],
      'the gap carries the covering plan candidates (29-01 objective-edge mapping)'
    );
  }
  // the same mapping 29-01 uses: the gap candidates are loop.candidates' items
  const cand = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(cand.ok, true);
  const edgeItems = cand.data.candidates.filter((c) => c.source === 'objective-edge').map((c) => c.items[0]);
  assert.ok(edgeItems.includes('GLV-548'), 'the 29-01 derivation maps the same edge to the same item');
});

test('clean: validating the finding (draft -> validated) flips the SAME engagement to clean', () => {
  const packsRoot = buildPacks();
  const { dir, f } = mkGoalEng(packsRoot);

  findings.setStatus(dir, f.id, 'validated');
  const r = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.verdict, 'clean', 'fully covered shortest path -> clean');
  assert.equal(r.data.reason, 'path-covered');
  assert.deepEqual(r.data.gaps, [], 'no gaps once the confirming finding passes');
  assert.deepEqual(r.data.path, ['AST-001', 'H-1', 'objective']);
  assert.ok(r.data.edges.every((e) => e.covered === true), 'every path edge covered');
  assert.ok(r.data.edges.every((e) => Array.isArray(e.candidates) && e.candidates.length === 0),
    'covered edges carry no candidates');
});

test('gap: a leg suspended for retest (retest_pending) is uncovered — real state machine, no staging', () => {
  const packsRoot = buildPacks();
  const { dir, f, e1 } = mkGoalEng(packsRoot);

  findings.setStatus(dir, f.id, 'validated');        // covered -> clean
  const covered = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(covered.data.verdict, 'clean');

  findings.retestRequest(dir, f.id);                 // validated -> retest_pending (NOT passing)
  const gap = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(gap.ok, true, JSON.stringify(gap));
  assert.equal(gap.data.verdict, 'gap', 'a confirming finding out of the passing set re-opens the gap');

  findings.retestRecord(dir, f.id, { verdict: 'fail', evidence: [e1.id] }); // still reproducible
  const again = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(again.data.verdict, 'clean', 'retested_fail is passing (the route stays open, now evidenced)');
});

/* ---------------------------------------------------------------------------
 * Unreachable + determinism.
 * ------------------------------------------------------------------------- */

test('clean: unreachable objective is CLEAN, not a gap (owner-approved brief)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.example.com (primary, ports 443)\n\n## Out of Scope\n\n- _none_\n'
  );
  fs.writeFileSync(
    path.join(dir, 'PROJECT.md'),
    '---\nclient: example\nobjective: credentials\ncrown_artifact: vault.kdbx\n---\n\n# P\n'
  );
  // no findings, no edges — fresh computed graph (no persisted graph.json)
  const r = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.verdict, 'clean');
  assert.equal(r.data.reason, 'objective-unreachable');
  assert.equal(r.data.path, null, 'no path is asserted when unreachable');
  assert.deepEqual(r.data.edges, []);
  assert.deepEqual(r.data.gaps, []);
});

test('deterministic: same engagement state -> byte-identical envelope, read-only', () => {
  const packsRoot = buildPacks();
  const { dir } = mkGoalEng(packsRoot);
  const before = fs.readFileSync(paths.graphFile(dir), 'utf8');

  const r1 = loop.verifyGoal({ engagementDir: dir, packsRoot });
  const r2 = loop.verifyGoal({ engagementDir: dir, packsRoot });
  assert.equal(JSON.stringify(r1), JSON.stringify(r2), 'no timestamps, sorted gaps/candidates');
  assert.equal(fs.readFileSync(paths.graphFile(dir), 'utf8'), before, 'the verifier never rewrites the graph');
});

/* ---------------------------------------------------------------------------
 * Fail-closed.
 * ------------------------------------------------------------------------- */

test('fail-closed: missing engagement dir, non-engagement dir, broken graph, missing objective', () => {
  const packsRoot = buildPacks();

  const none = loop.verifyGoal({});
  assert.equal(none.ok, false, 'no engagementDir -> ok:false');
  assert.ok(typeof none.error === 'string' && none.error.length > 0);
  assert.equal(none.data, null);

  const notEng = loop.verifyGoal({ engagementDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-goal-noeng-')) });
  assert.equal(notEng.ok, false, 'a plain dir without STATE.md -> ok:false');
  assert.match(notEng.error, /engagement not found/i);

  // broken persisted graph: graph.shortest would throw — the verifier answers ok:false
  const broken = mkGoalEng(packsRoot);
  fs.writeFileSync(paths.graphFile(broken.dir), '{ not json');
  const br = loop.verifyGoal({ engagementDir: broken.dir, packsRoot });
  assert.equal(br.ok, false, 'unparsable surface/graph.json -> ok:false, never a guess');
  assert.match(br.error, /graph/i);

  // missing objective: graph.shortest's refusal reused verbatim
  const noObj = mkEng(packsRoot);
  fs.writeFileSync(path.join(noObj, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.example.com (primary, ports 443)\n\n## Out of Scope\n\n- _none_\n');
  const nr = loop.verifyGoal({ engagementDir: noObj, packsRoot });
  assert.equal(nr.ok, false, 'no objective set -> ok:false (reuses graph.shortest refusal)');
  assert.match(nr.error, /no objective/i);
});

/* ---------------------------------------------------------------------------
 * CLI wiring (verb + strict-args, the 19-02 pattern).
 * ------------------------------------------------------------------------- */

test('CLI: goal.verify --engagement <dir> --json returns the same verdict as the lib', () => {
  const packsRoot = buildPacks();
  const { dir } = mkGoalEng(packsRoot);

  const gap = sdkRun(packsRoot, ['goal.verify', '--engagement', dir, '--json']);
  assert.equal(gap.ok, true, JSON.stringify(gap));
  assert.equal(gap.data.verdict, 'gap');
  assert.deepEqual(gap.data.gaps.map((g) => [g.from, g.to]), [['AST-001', 'H-1'], ['H-1', 'objective']]);
});

test('CLI: strict-args — a typo\'d flag is refused with the accepted set listed', () => {
  const packsRoot = buildPacks();
  const { dir } = mkGoalEng(packsRoot);

  const r = sdkRun(packsRoot, ['goal.verify', '--engagement', dir, '--jsonn']);
  assert.equal(r.ok, false, 'a typo\'d flag must refuse, not silently drop');
  assert.match(r.error, /unknown option --jsonn/);
  assert.match(r.error, /--engagement/);
  assert.match(r.error, /--json/);
});

test('CLI: fails closed on a non-engagement dir', () => {
  const packsRoot = buildPacks();
  const r = sdkRun(packsRoot, ['goal.verify', '--engagement', fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-goal-nope-'))]);
  assert.equal(r.ok, false);
  assert.match(r.error, /engagement not found/i);
});

/* ---------------------------------------------------------------------------
 * Boundary wiring (structure test): /pensieve-validate surfaces the verdict
 * at the testing→validated boundary, non-blocking — the state gates are
 * unchanged and the workflow still advances to `validating`.
 * ------------------------------------------------------------------------- */

test('boundary wiring: /pensieve-validate runs goal.verify at the boundary, non-blocking', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', 'validate.md'), 'utf8');
  assert.match(doc, /goal\.verify/, 'the validating workflow runs the verifier at the boundary');
  assert.match(doc, /non-blocking/i, 'the wiring states it is non-blocking');
  assert.match(doc, /loop\.candidates/, 'named gaps feed the adaptive candidates (LOOP-01)');
  // the workflow still advances — the verifier informs, it never gates
  assert.match(doc, /state\.set-status --engagement <dir> validating/, 'set-status validating is still the last step');
  assert.doesNotMatch(doc, /goal\.verify[^\n]*\n(?:(?!\n\d\.).)*refuse/i,
    'the goal.verify step must not introduce a refusal/blocking condition');
});
