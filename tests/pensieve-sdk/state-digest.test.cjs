'use strict';
// Phase 28 28-01 (HERM-04): delegation receipts in the STATE digest.
//
// On every status write (lib/state.cjs setStatus), STATE.md gains a
// `receipts` frontmatter line when the engagement carries recorded
// delegation receipts under runs/delegations/:
//   "<N> recorded / <M> verified"
//     recorded — receipt files under runs/delegations/
//     verified — receipts whose agent's declared artifacts currently pass
//                subagent.verify (independent replay available)
// Engagements without receipts keep the exact digest shape they had (no key
// added) — the Phase 19 19-02 clientlist-digest precedent. The line is
// deterministic: a pure function of the receipts + artifacts on disk.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const state = require('../../src/pensieve-sdk/lib/state.cjs');
const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const sub = require('../../src/pensieve-sdk/lib/subagent.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

// Tester's declared artifacts (agents/pensieve-tester.md): runs/RUN-*.md +
// findings/F-*.md — a receipt is "verified" when these exist on disk.
const TESTER_MARKER = '## TEST RUN COMPLETE plan=PLAN-001 findings=0 tripwires=0';

function tmpRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-receipts-digest-'));
  process.env.PENSIEVE_HOME = path.join(dir, 'pensieve-home');
  return dir;
}

function approveScope(eng, by = 'tester') {
  if (!fs.existsSync(path.join(eng, 'SCOPE.md'))) {
    fs.writeFileSync(path.join(eng, 'SCOPE.md'), '---\nname: "scope"\n---\n\n# Scope\n');
  }
  const r = approvals.approve(eng, { artifact: 'scope', by });
  assert.equal(r.ok, true, r.error || 'scope approval recorded');
  return r;
}

/** scoped engagement (box black, scope approved) — scoped -> recon is legal */
function scopedEng() {
  const dir = tmpRoot();
  const eng = path.join(dir, 'eng-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: scoped\n---\n# State\n');
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'box: black\n');
  approveScope(eng);
  return eng;
}

// tester's declared artifacts on disk -> subagent.verify passes
function testerArtifacts(eng) {
  fs.mkdirSync(path.join(eng, 'runs'), { recursive: true });
  fs.mkdirSync(path.join(eng, 'findings'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'runs', 'RUN-abc123.md'), 'run log');
  fs.writeFileSync(path.join(eng, 'findings', 'F-001.md'), 'finding');
}

// Refresh the digest with an idempotent same-status write, return the
// receipts line (null when the key is absent).
function receiptsLine(eng, status) {
  state.setStatus(eng, status);
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  return fm.get(text, 'receipts');
}

/* 1. no receipts — no key, digest shape unchanged (clientlist precedent) */
test('digest: no receipts -> no receipts line, digest otherwise intact', () => {
  const eng = scopedEng();
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.doesNotMatch(text, /receipts:/, 'no receipts key when none are recorded');
  assert.match(text, /status: recon/);
  assert.match(text, /next:/, 'the rest of the digest is intact');
});

/* 2. recorded but not verified (declared artifacts missing on disk) */
test('digest: recorded-not-verified receipt -> "1 recorded / 0 verified"', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  const r = sub.record({ engagementDir: eng, agent: 'tester', unit: 'PLAN-001', marker: TESTER_MARKER });
  assert.equal(r.ok, true, 'receipt recorded under runs/delegations/');
  assert.equal(receiptsLine(eng, 'recon'), '1 recorded / 0 verified',
    'the receipt counts as recorded; tester artifacts are missing so it is not verified');
});

/* 3. recorded + verified (declared artifacts present) */
test('digest: recorded receipt with declared artifacts -> "1 recorded / 1 verified"', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  sub.record({ engagementDir: eng, agent: 'tester', unit: 'PLAN-001', marker: TESTER_MARKER });
  testerArtifacts(eng);
  assert.equal(receiptsLine(eng, 'recon'), '1 recorded / 1 verified');
});

/* 4. determinism — same receipts state -> byte-identical line */
test('digest: receipts line is deterministic (same receipts -> same line)', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  sub.record({ engagementDir: eng, agent: 'tester', unit: 'PLAN-001', marker: TESTER_MARKER });
  sub.record({
    engagementDir: eng, agent: 'tester', unit: 'PLAN-002',
    marker: '## TEST RUN COMPLETE plan=PLAN-002 findings=0 tripwires=0',
  });
  testerArtifacts(eng);
  const first = receiptsLine(eng, 'recon');
  const second = receiptsLine(eng, 'recon');
  assert.equal(first, '2 recorded / 2 verified',
    'verified counts RECEIPTS whose agent verifies (not distinct agents)');
  assert.equal(first, second, 'repeated digest writes over unchanged state are identical');
});

/* ---------------------------------------------------------------------------
 * Phase 30 30-02 (LOOP-04): pending ADAPTIVE candidates in the STATE digest.
 *
 * On every status write, STATE.md gains an `adaptive candidates awaiting
 * approval` frontmatter line — value N = plans/PLAN-*.md whose frontmatter
 * carries origin: adaptive and which have NO recorded approval (approvals
 * state is the source of truth — approvals.approvedPlans, the SWARM-02 /
 * 29-01 convention; never re-parsed). Absent (not "0") when N=0, exactly the
 * receipts/clientlist absent-when-empty convention above.
 * ------------------------------------------------------------------------- */

const ADAPTIVE_KEY = 'adaptive candidates awaiting approval';

/** an UNAPPROVED adaptive candidate plan — the 29-01 loop.candidates
 * renderPlan frontmatter shape (id, origin: adaptive, checklist, rationale). */
function writeAdaptivePlan(eng, id, rationale = 'new-host api.example.com') {
  fs.mkdirSync(paths_plans(eng), { recursive: true });
  fs.writeFileSync(
    path.join(paths_plans(eng), `PLAN-${id}.md`),
    fm.stringify(
      { id: `PLAN-${id}`, pack: 'webloop', origin: 'adaptive', checklist: ['WLP-01'], rationale },
      '\n## Objective\n\nAdaptive follow-up plan (origin: adaptive).\n'
    )
  );
}

/** an UNAPPROVED plan WITHOUT origin frontmatter — the hand-planned shape. */
function writeManualPlan(eng, id) {
  fs.mkdirSync(paths_plans(eng), { recursive: true });
  fs.writeFileSync(
    path.join(paths_plans(eng), `PLAN-${id}.md`),
    fm.stringify({ id: `PLAN-${id}`, pack: 'webloop', checklist: ['WLP-02'] }, '\n## Objective\n\n_\n')
  );
}

function paths_plans(eng) {
  return path.join(eng, 'plans');
}

// Refresh the digest with an idempotent same-status write, return the
// adaptive-candidates line value (undefined when the key is absent).
function adaptiveLine(eng, status) {
  state.setStatus(eng, status);
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  return fm.get(text, ADAPTIVE_KEY);
}

/* 5. no adaptive candidates -> no key (absent, never "0"), digest intact */
test('adaptive digest: zero candidates -> line absent, digest otherwise intact', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon'); // no plans at all
  let text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.doesNotMatch(text, /adaptive candidates awaiting approval:/,
    'no plans -> no adaptive line (absent-when-empty, never zero-printed)');
  writeManualPlan(eng, '001'); // unapproved but NOT adaptive -> still absent
  state.setStatus(eng, 'recon');
  text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.doesNotMatch(text, /adaptive candidates awaiting approval:/,
    'an unapproved NON-adaptive plan never counts — origin: adaptive is the filter');
  assert.match(text, /status: recon/, 'the rest of the digest is intact');
  assert.match(text, /next:/);
});

/* 6. the transition truth: emit N -> digest N -> approve one -> N-1 ->
 *    approve rest -> line absent (approve clears the count). */
test('adaptive digest: N -> approve one -> N-1 -> approve rest -> absent', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  writeAdaptivePlan(eng, '001');
  writeAdaptivePlan(eng, '002');
  let line = adaptiveLine(eng, 'recon');
  assert.equal(line, 2, 'two unapproved adaptive plans -> "adaptive candidates awaiting approval: 2"');
  assert.match(
    fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8'),
    /^adaptive candidates awaiting approval: 2$/m,
    'the literal digest line shape'
  );

  // artifact key is plan:<id> where id is the bare suffix (planIds strips
  // the PLAN- prefix) — the state.cjs gate error uses the same convention.
  approvals.approve(eng, { artifact: 'plan:001', by: 'owner' });
  line = adaptiveLine(eng, 'recon');
  assert.equal(line, 1, 'approving one candidate clears exactly it from the count');

  approvals.approve(eng, { artifact: 'plan:002', by: 'owner' });
  state.setStatus(eng, 'recon');
  const after = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.equal(fm.get(after, ADAPTIVE_KEY), undefined, 'all approved -> key gone');
  assert.equal(after.includes('adaptive candidates awaiting approval'), false,
    'absent (not "0") once every adaptive candidate is approved');
});

/* 7. mixed pending set: only the unapproved ADAPTIVE plans count — an
 *    unapproved manual plan alongside pending adaptive ones never inflates N. */
test('adaptive digest: counts only unapproved adaptive plans in a mixed plans/', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  writeAdaptivePlan(eng, '001');
  writeAdaptivePlan(eng, '002');
  writeAdaptivePlan(eng, '003');
  approvals.approve(eng, { artifact: 'plan:002', by: 'owner' }); // approved adaptive
  writeManualPlan(eng, '004');                                        // unapproved manual
  assert.equal(adaptiveLine(eng, 'recon'), 2,
    'approved adaptive + unapproved manual plans are both excluded from N');
});

/* 8. determinism — same plans + approvals state -> identical line */
test('adaptive digest: line is deterministic (same state -> same line)', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  writeAdaptivePlan(eng, '001', 'objective-edge AST-001->F-001 (CWE-548)');
  writeAdaptivePlan(eng, '002', 'clientlist-row CR-0-1');
  const first = adaptiveLine(eng, 'recon');
  const second = adaptiveLine(eng, 'recon');
  assert.equal(first, 2);
  assert.equal(first, second, 'repeated digest writes over unchanged state are identical');
});

/* 9. existing digest shapes unchanged — receipts and adaptive lines coexist */
test('adaptive digest: coexists with the receipts line (shapes unchanged)', () => {
  const eng = scopedEng();
  state.setStatus(eng, 'recon');
  sub.record({ engagementDir: eng, agent: 'tester', unit: 'PLAN-001', marker: TESTER_MARKER });
  writeAdaptivePlan(eng, '001');
  state.setStatus(eng, 'recon');
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /^receipts: 1 recorded \/ 0 verified$/m, 'receipts line keeps its exact shape');
  assert.match(text, /^adaptive candidates awaiting approval: 1$/m);
});
