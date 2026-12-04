'use strict';
/**
 * subagent-wave.test.cjs — Phase 27 Plan 01 (HERM-01), RED-first spec.
 *
 * `subagent.wave --engagement <dir> [--json]` is the deterministic NEXT-WAVE
 * derivation the orchestrator lacks today:
 *
 *   wave = approvedPlans(dir).approved          (the same checkpoint state the
 *              MINUS plans with a receipt in                  planned->testing gate reads)
 *              runs/delegations/ (receipt `unit:` == plan id)
 *          sliced to config.maxParallelItems(cfg)             (CFG-01 ROE clamp —
 *                                                              never the raw config value)
 *
 * Every entry carries the plan id + the EXACT `subagent.brief` command for it.
 * Deterministic: sorted plan ids, no timestamps — same inputs, same output.
 * Fail-closed: a missing/invalid engagement is ok:false, never a guess.
 *
 * RED today: subagent.wave does not exist (calling it throws TypeError).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SDK_BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
const sub = require('../../src/pensieve-sdk/lib/subagent.cjs');
const init = require('../../src/pensieve-sdk/lib/init.cjs');
const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

// Test isolation (2026-12-03): mkEng() calls init.initEngagement IN-PROCESS
// and sdkRun() spawns CLI children with no env — both resolve the engagement
// registry ($PENSIEVE_HOME/engagements.json, default ~/.pensieve) into the REAL
// user home without this. Children inherit process.env, so one assignment
// covers both paths. Same pattern as aiapprove/checkpoint/clientlist tests.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-wave-home-'));

// Real engagement fixture (STATE.md + config.yaml via init — the same pattern
// plans-approved.test.cjs uses), then optional flat config.yaml overrides.
function mkEng(configLines) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-wave-'));
  const { path: dir } = init.initEngagement({
    client: 'example', target: 'api.example.com', methodology: 'web', cwd: tmp,
  });
  if (configLines) fs.writeFileSync(path.join(dir, 'config.yaml'), configLines.join('\n') + '\n');
  return dir;
}

function writePlan(dir, id) {
  fs.writeFileSync(
    path.join(paths.plansDir(dir), `PLAN-${id}.md`),
    fm.stringify({ id: `PLAN-${id}`, pack: 'web/owasp-testing-checklist', checklist: ['WSTG-ATHZ-01'] }, '\n## Objective\n\n_per-item plan_\n')
  );
}

function approve(dir, id) {
  assert.ok(approvals.approve(dir, { artifact: `plan:${id}`, by: 'tester' }).ok, `plan ${id} approved`);
}

// A recorded delegation receipt for one plan unit — the exact accessor the
// workflow uses after a spawned worker returns (self-reported marker).
function recordReceipt(dir, unit) {
  const r = sub.record({
    engagementDir: dir,
    agent: 'tester',
    unit,
    marker: `## TEST RUN COMPLETE plan=PLAN-${unit} findings=0 tripwires=0`,
  });
  assert.equal(r.ok, true, `receipt recorded for unit ${unit}`);
}

function sdkRun(argv) {
  const res = spawnSync(process.execPath, [SDK_BIN, ...argv], { encoding: 'utf8' });
  return JSON.parse(res.stdout);
}

/* ---------------------------------------------------------------------------
 * Truth 1: empty when nothing is approved-and-unrun.
 * ---------------------------------------------------------------------------
 */
test('wave: empty when nothing is approved-unrun (no plans / none approved / all have receipts)', () => {
  // (a) fresh engagement, no plans at all
  const fresh = mkEng();
  const a = sub.wave({ engagementDir: fresh });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(a.data.wave, [], 'no plans -> empty wave');

  // (b) plans exist but NONE is approved (ROE: only approved plans run)
  const none = mkEng();
  writePlan(none, '001');
  writePlan(none, '002');
  const b = sub.wave({ engagementDir: none });
  assert.equal(b.ok, true);
  assert.deepEqual(b.data.wave, [], 'unapproved plans are never in a wave');

  // (c) every approved plan already has a recorded receipt
  const done = mkEng();
  writePlan(done, '001');
  approve(done, '001');
  recordReceipt(done, '001');
  const c = sub.wave({ engagementDir: done });
  assert.equal(c.ok, true);
  assert.deepEqual(c.data.wave, [], 'approved + recorded receipt -> nothing pending');
  assert.equal(c.data.pending, 0);
});

/* ---------------------------------------------------------------------------
 * Truth 2: recorded receipts are excluded; entries carry id + brief command.
 * ---------------------------------------------------------------------------
 */
test('wave: excludes plans with recorded receipts and carries plan id + exact brief command', () => {
  const dir = mkEng();
  for (const id of ['001', '002', '003']) writePlan(dir, id);
  approve(dir, '001');
  approve(dir, '002');
  approve(dir, '003');
  recordReceipt(dir, '002'); // 002 already ran — the next wave is 001 + 003

  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001', '003'], 'receipt for 002 excludes it');
  assert.equal(r.data.pending, 2);
  const abs = path.resolve(dir);
  for (const entry of r.data.wave) {
    assert.equal(
      entry.brief,
      `pensieve-sdk subagent.brief pensieve-tester --engagement ${abs} --unit ${entry.plan}`,
      `exact subagent.brief command for plan ${entry.plan}`
    );
  }
});

/* ---------------------------------------------------------------------------
 * Truth 3: the wave is clamped to config.maxParallelItems (tier ceiling too).
 * ---------------------------------------------------------------------------
 */
test('wave: clamped to the engagement maxParallelItems cap (and the intensity tier ceiling)', () => {
  // desired cap 2 below the normal-tier ceiling 3
  const dir = mkEng(['max_parallel_items: 2']);
  for (const id of ['001', '002', '003', '004', '005']) writePlan(dir, id);
  for (const id of ['001', '002', '003', '004', '005']) approve(dir, id);

  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true);
  assert.equal(r.data.cap, 2, 'cap is the clamped maxParallelItems value');
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001', '002'], 'only the first 2 pending plans');
  assert.equal(r.data.remaining, 3, 'the rest is deferred to later waves');

  // a hand-edited 99 on a low-intensity engagement still clamps to 1
  const low = mkEng(['max_parallel_items: 99', 'test_intensity: "low"']);
  for (const id of ['001', '002']) writePlan(low, id);
  for (const id of ['001', '002']) approve(low, id);
  const l = sub.wave({ engagementDir: low });
  assert.equal(l.ok, true);
  assert.equal(l.data.cap, 1, 'low tier ceiling 1 clamps the hand-edited 99');
  assert.deepEqual(l.data.wave.map((w) => w.plan), ['001']);
});

/* ---------------------------------------------------------------------------
 * Truth 4: deterministic — same inputs, same output (no timestamps, sorted).
 * ---------------------------------------------------------------------------
 */
test('wave: deterministic — same engagement, repeated calls, identical envelopes', () => {
  const dir = mkEng(['max_parallel_items: 1']);
  for (const id of ['001', '002', '003', '004']) writePlan(dir, id);
  approve(dir, '001');
  approve(dir, '003');
  approve(dir, '004');
  recordReceipt(dir, '004'); // pending is 001 + 003, capped to 1

  const r1 = sub.wave({ engagementDir: dir });
  const r2 = sub.wave({ engagementDir: dir });
  assert.deepEqual(r1, r2, 'identical output on repeated calls (nothing mutated, no timestamps)');
  assert.deepEqual(r1.data.wave.map((w) => w.plan), ['001'], 'sorted plan order, capped at 1');
  assert.equal(r1.data.remaining, 1, '003 is deferred to the next wave');
});

/* ---------------------------------------------------------------------------
 * Truth 5: fail-closed — missing/invalid engagement is ok:false, never a guess.
 * ---------------------------------------------------------------------------
 */
test('wave: fail-closed on missing engagementDir and on a dir that is not an engagement', () => {
  const missing = sub.wave({});
  assert.equal(missing.ok, false, 'no engagementDir -> ok:false');
  assert.ok(typeof missing.error === 'string' && missing.error.length > 0, 'error names the problem');
  assert.equal(missing.data, null);

  const notEng = sub.wave({ engagementDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sub-wave-noeng-')) });
  assert.equal(notEng.ok, false, 'a plain dir without STATE.md -> ok:false');
  assert.match(notEng.error, /engagement not found/i);

  const nowhere = sub.wave({ engagementDir: path.join(os.tmpdir(), 'definitely-not-here-xyz') });
  assert.equal(nowhere.ok, false, 'a nonexistent path -> ok:false');
});

/* ---------------------------------------------------------------------------
 * CLI wiring: verb + strict-args whitelist (the 19-02 pattern).
 * ---------------------------------------------------------------------------
 */
test('CLI: subagent.wave --engagement <dir> returns the capped next wave (JSON envelope)', () => {
  const dir = mkEng(['max_parallel_items: 1']);
  for (const id of ['001', '002']) writePlan(dir, id);
  approve(dir, '001');
  approve(dir, '002');
  recordReceipt(dir, '002');

  const r = sdkRun(['subagent.wave', '--engagement', dir]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001'], 'receipt excludes 002, cap 1 holds');
  assert.equal(
    r.data.wave[0].brief,
    `pensieve-sdk subagent.brief pensieve-tester --engagement ${path.resolve(dir)} --unit 001`
  );
  assert.equal(r.data.cap, 1);
});

test('CLI: subagent.wave refuses unknown flags BEFORE any state is touched (19-02 pattern)', () => {
  const dir = mkEng();
  writePlan(dir, '001');
  approve(dir, '001');
  const r = sdkRun(['subagent.wave', '--engagement', dir, '--wavee', '5']);
  assert.equal(r.ok, false, 'a typo\'d flag must be refused, not silently dropped');
  assert.match(r.error, /unknown option --wavee/, 'the refusal names the flag');
  assert.match(r.error, /--engagement/, 'the refusal lists the accepted flags');
  // fail-closed BEFORE any state is touched: the read-only verb left no trace
  // and no receipt/plan state changed.
  assert.ok(!fs.existsSync(path.join(dir, 'runs', 'delegations')), 'no delegation state written');
});

test('CLI: subagent.wave fails closed on a non-engagement dir', () => {
  const r = sdkRun(['subagent.wave', '--engagement', fs.mkdtempSync(path.join(os.tmpdir(), 'sub-wave-nope-'))]);
  assert.equal(r.ok, false);
  assert.match(r.error, /engagement not found/i);
});

test('CLI: subagent.wave --json is accepted (explicit JSON-envelope form)', () => {
  const dir = mkEng();
  writePlan(dir, '001');
  approve(dir, '001');
  const r = sdkRun(['subagent.wave', '--engagement', dir, '--json']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001']);
});

/* ---------------------------------------------------------------------------
 * TD-09 (36-03): PATH-aware wave ordering.
 * ---------------------------------------------------------------------------
 *
 * The planner records its execution order in plans/PATH.md (waves table —
 * the "Plans (run in listed order)" column; ids cited as 'PLAN-001' or bare
 * '001'). The wave follows that order when PATH.md covers pending plans;
 * plans absent from PATH (adaptive candidates) keep the approval order
 * AFTER the covered ones; no PATH.md (or covers nothing pending) is
 * byte-identical to today's approval-order behavior. Read-only, deterministic.
 */

// A planner-shaped PATH.md: prose (mentioning plan ids OUTSIDE the table —
// must never reorder anything) + a waves table whose rows are waves in
// execution order. Each entry of `waves` is one row's plan-id citations
// (mixed 'PLAN-00x' / bare '00x' forms exercise the normalization).
function writePathMd(dir, waves) {
  const rows = waves.map((w, i) => `| ${i} — wave ${i} | ${w.join(', ')} | WSTG-CONF-0${i} | gate ${i} |`);
  fs.writeFileSync(
    path.join(paths.plansDir(dir), 'PATH.md'),
    [
      '# PATH.md — execution order (test fixture)',
      '',
      'Prose note mentioning 009 and PLAN-002 outside the table: ignored.',
      '',
      '## Waves (execution order)',
      '',
      '| Wave | Plans (run in listed order) | Checklist items | Gate / rationale |',
      '|---|---|---|---|',
      ...rows,
      '',
      'Waves serialize; within a wave, plans run in the listed order.',
      '',
    ].join('\n')
  );
}

test('TD-09: PATH.md execution order overrides the approval order (wave follows the planner)', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002', '003', '004']) writePlan(dir, id);
  for (const id of ['001', '002', '003', '004']) approve(dir, id);
  // planner order 003, 001 then 002, 004 — deliberately NOT the sorted
  // approval order; mixed 'PLAN-00x' and bare '00x' citation forms
  writePathMd(dir, [['PLAN-003', '001'], ['002', 'PLAN-004']]);

  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['003', '001', '002', '004'],
    'the wave is ordered by PATH.md execution order, not approval order');
  assert.equal(r.data.cap, 5);
  assert.equal(r.data.pending, 4);
  assert.equal(r.data.remaining, 0);
  const abs = path.resolve(dir);
  for (const entry of r.data.wave) {
    assert.equal(
      entry.brief,
      `pensieve-sdk subagent.brief pensieve-tester --engagement ${abs} --unit ${entry.plan}`,
      `exact subagent.brief command for plan ${entry.plan}`
    );
  }
});

test('TD-09: the cap slices the PATH-ordered list (ordering applies before the cap)', () => {
  const dir = mkEng(['max_parallel_items: 2']); // normal tier ceiling 3, wanted 2
  for (const id of ['001', '002', '003', '004']) writePlan(dir, id);
  for (const id of ['001', '002', '003', '004']) approve(dir, id);
  writePathMd(dir, [['PLAN-004', '002'], ['003', '001']]);
  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['004', '002'],
    'the first cap plans in PATH order — not the sorted approval order');
  assert.equal(r.data.remaining, 2, 'the rest defers to later waves, in PATH order');
});

test('TD-09: plans absent from PATH.md (adaptive candidates) append after the covered ones', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002', '003', '004']) writePlan(dir, id);
  for (const id of ['001', '002', '003', '004']) approve(dir, id);
  writePathMd(dir, [['PLAN-004', '002']]); // 001 + 003 are adaptive: absent from PATH
  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['004', '002', '001', '003'],
    'covered plans in PATH order, then the adaptive ones in approval order');
});

test('TD-09: receipts still exclude plans — PATH order applies to what is left', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002', '003']) writePlan(dir, id);
  for (const id of ['001', '002', '003']) approve(dir, id);
  writePathMd(dir, [['PLAN-001', '002', '003']]);
  recordReceipt(dir, '002'); // already ran — PATH order restricted to pending
  const r = sub.wave({ engagementDir: dir });
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001', '003']);
  assert.equal(r.data.pending, 2);
});

test('TD-09: no PATH.md -> today\'s approval-order behavior (byte-identical envelope)', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002', '003']) writePlan(dir, id);
  for (const id of ['001', '002', '003']) approve(dir, id);
  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001', '002', '003'],
    'no PATH.md -> sorted approval order');
  assert.deepEqual(Object.keys(r.data).sort(),
    ['approved', 'cap', 'engagement', 'pending', 'remaining', 'wave'],
    'the envelope gains no new keys (byte-identical shape)');
});

test('TD-09: a PATH.md that covers nothing pending changes nothing (fallback is byte-identical)', () => {
  const mk = (withPath) => {
    const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
    for (const id of ['001', '002']) writePlan(dir, id);
    for (const id of ['001', '002']) approve(dir, id);
    if (withPath) writePathMd(dir, [['009', 'PLAN-010']]); // cites plans that do not exist
    // normalize the engagement's own absolute path out of the envelope so
    // the two fixtures (different temp dirs) compare byte-for-byte
    const r = sub.wave({ engagementDir: dir });
    return JSON.parse(JSON.stringify(r).split(path.resolve(dir)).join('<eng>'));
  };
  const without = mk(false);
  const covering = mk(true);
  assert.equal(without.ok, true, JSON.stringify(without));
  assert.equal(covering.ok, true, JSON.stringify(covering));
  assert.deepEqual(covering, without,
    'a PATH.md covering nothing pending is a no-op — the envelope is byte-identical');
  assert.deepEqual(without.data.wave.map((w) => w.plan), ['001', '002']);
});

test('TD-09: a PATH.md without a waves table falls back (prose mentions never reorder)', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002']) writePlan(dir, id);
  for (const id of ['001', '002']) approve(dir, id);
  fs.writeFileSync(
    path.join(paths.plansDir(dir), 'PATH.md'),
    '# PATH.md\n\nNo waves table — only prose that mentions PLAN-002 and 001.\n'
  );
  const r = sub.wave({ engagementDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['001', '002'],
    'prose plan-id mentions outside the waves table never reorder the wave');
});

test('TD-09: read-only and deterministic — repeated calls identical, PATH.md untouched', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002', '003']) writePlan(dir, id);
  for (const id of ['001', '002', '003']) approve(dir, id);
  writePathMd(dir, [['003', '001']]);
  const pathFile = path.join(paths.plansDir(dir), 'PATH.md');
  const before = fs.readFileSync(pathFile, 'utf8');
  const mtimeBefore = fs.statSync(pathFile).mtimeMs;
  const r1 = sub.wave({ engagementDir: dir });
  const r2 = sub.wave({ engagementDir: dir });
  assert.deepEqual(r1, r2, 'identical envelopes on repeated calls (no timestamps)');
  assert.deepEqual(r1.data.wave.map((w) => w.plan), ['003', '001', '002']);
  assert.equal(fs.readFileSync(pathFile, 'utf8'), before, 'PATH.md is never modified');
  assert.equal(fs.statSync(pathFile).mtimeMs, mtimeBefore, 'PATH.md is not even re-written');
  assert.ok(!fs.existsSync(path.join(dir, 'runs', 'delegations')), 'no delegation state written');
});

test('CLI: subagent.wave returns the PATH-ordered wave over the real binary', () => {
  const dir = mkEng(['max_parallel_items: 5', 'test_intensity: "high"']);
  for (const id of ['001', '002', '003']) writePlan(dir, id);
  for (const id of ['001', '002', '003']) approve(dir, id);
  writePathMd(dir, [['PLAN-002', '003', '001']]);
  const r = sdkRun(['subagent.wave', '--engagement', dir]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.wave.map((w) => w.plan), ['002', '003', '001'],
    'the CLI wave follows the planner PATH.md order');
  assert.equal(
    r.data.wave[0].brief,
    `pensieve-sdk subagent.brief pensieve-tester --engagement ${path.resolve(dir)} --unit 002`
  );
});
