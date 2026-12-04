'use strict';
// RED-first spec for Phase 16 Plan 02 (SWARM-02 + SWARM-03): workflows/test.md
// must be converted from the serial "one run PER PLAN" loop into a capped
// parallel SWARM. It must spawn an isolated `pensieve-tester` subagent, fan out
// over `plans.approved` in waves capped by the clamp helper
// `config.maxParallelItems` (NEVER the raw snake_case config key — Pitfall-2
// lock), serial-merge evidence with `evidence.verify-chain` after each wave,
// and still keep the WAF throttle + draft-findings close (SWARM-04). We read
// the real workflow file from disk and assert the intent. These fail against
// today's serial /pensieve-test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// tests/ is at <repo>/tests/pensieve-sdk/ ; repo root is two levels up.
const WORKFLOWS = path.join(__dirname, '..', '..', 'workflows');
const workflow = () => fs.readFileSync(path.join(WORKFLOWS, 'test.md'), 'utf8');

// (a) Spawns the isolated pensieve-tester subagent (Phase-15 Task-tool directive).
test('test.md spawns pensieve-tester via subagent_type directive', () => {
  assert.ok(
    workflow().includes('subagent_type: pensieve-tester'),
    'test.md must spawn an isolated worker with "subagent_type: pensieve-tester" (Task-tool directive), ' +
      'not role-play the tester inline'
  );
});

// (b) References plans.approved as the swarm work list.
test('test.md fans out over the plans.approved work list', () => {
  assert.ok(
    workflow().includes('plans.approved'),
    'test.md must reference the `plans.approved` query as the work list (only approved plans run)'
  );
});

// (c) Uses the clamp HELPER config.maxParallelItems, and NEVER the raw snake_case key.
test('test.md caps waves via config.maxParallelItems and never the raw snake_case key', () => {
  const src = workflow();
  assert.ok(
    src.includes('config.maxParallelItems'),
    'test.md must reference the clamp helper `config.maxParallelItems` (camelCase) as the wave cap'
  );
  // The exact snake_case string must be absent. `maxParallelItems` (camelCase)
  // must NOT count as a match, so we test the literal snake string only.
  assert.ok(
    !src.includes('max_parallel_items'),
    'test.md must NOT contain the raw snake_case `max_parallel_items` anywhere — the workflow must ' +
      'speak only of the SDK clamp helper so a hand-edited config value can never be read raw (Pitfall-2)'
  );
});

// (d) Describes capped WAVES.
test('test.md describes capped waves of workers', () => {
  assert.ok(
    /wave/i.test(workflow()),
    'test.md must describe batching workers into capped WAVES (match /wave/i)'
  );
});

// (e) Serial evidence merge by the orchestrator + verify-chain after each wave.
test('test.md serial-merges evidence and runs evidence.verify-chain after each wave', () => {
  const src = workflow();
  assert.ok(
    /serial/i.test(src),
    'test.md must describe a SERIAL evidence merge by the orchestrator (workers propose, ' +
      'orchestrator commits one at a time — the hash-chain race crux)'
  );
  assert.ok(
    src.includes('evidence.verify-chain'),
    'test.md must run `evidence.verify-chain` after each wave as the chain-integrity tripwire'
  );
});

// (f) The old serial phrasing is GONE.
const OLD_SERIAL = ['one run PER PLAN', 'For each approved plan, in plan order'];
for (const phrase of OLD_SERIAL) {
  test(`test.md no longer carries the serial phrase "${phrase}"`, () => {
    assert.ok(
      !workflow().includes(phrase),
      `test.md still contains the pre-swarm serial phrase "${phrase}"; the swarm conversion must remove it`
    );
  });
}

// (g) SWARM-04 preserved: WAF monitor.scan throttle + final draft findings list.
test('test.md keeps the WAF monitor.scan throttle and the final draft findings list', () => {
  const src = workflow();
  assert.ok(
    src.includes('monitor.scan'),
    'test.md must keep the WAF `monitor.scan` throttle (ADR-017) in the swarm'
  );
  assert.ok(
    src.includes('--status draft'),
    'test.md must keep the final `findings.list --status draft` close (SWARM-04: swarm output stays draft)'
  );
}
);

// ---- Phase 27 (HERM-02): the Hermes-side spawn contract -------------------
// runtimes/hermes/SPAWN-PROTOCOL.md is the exact procedure a Hermes host
// agent follows to execute a wave spawned from subagent.wave output. These
// assert the doc exists and carries the binding invariants.

const PROTOCOL = path.join(__dirname, '..', '..', 'runtimes', 'hermes', 'SPAWN-PROTOCOL.md');
const protocol = () => fs.readFileSync(PROTOCOL, 'utf8');

test('SPAWN-PROTOCOL.md exists under runtimes/hermes/', () => {
  assert.ok(
    fs.existsSync(PROTOCOL),
    'runtimes/hermes/SPAWN-PROTOCOL.md must exist — the Hermes-side wave/spawn contract'
  );
});

test('SPAWN-PROTOCOL.md derives waves from subagent.wave and is approved-only', () => {
  const src = protocol();
  assert.ok(
    src.includes('subagent.wave'),
    'SPAWN-PROTOCOL.md must read the next wave from `subagent.wave` (the deterministic derivation), not hand-roll a work list'
  );
  assert.ok(
    src.includes('Only approved plans run — no exceptions.'),
    'SPAWN-PROTOCOL.md must state the approved-only invariant verbatim'
  );
});

test('SPAWN-PROTOCOL.md binds each spawned worker to its own scratch and never the shared ledger', () => {
  const src = protocol();
  assert.ok(
    src.includes('runs/scratch/<plan-id>/'),
    'SPAWN-PROTOCOL.md must give every worker its own scratch dir (runs/scratch/<plan-id>/)'
  );
  assert.ok(
    src.includes('NEVER write the shared ledger'),
    'SPAWN-PROTOCOL.md must state that a worker NEVER writes the shared ledger'
  );
});

test('SPAWN-PROTOCOL.md mandates SERIAL merge one at a time with the verify-chain tripwire', () => {
  const src = protocol();
  assert.ok(
    /serial/i.test(src),
    'SPAWN-PROTOCOL.md must describe a SERIAL merge by the orchestrator (one unit at a time)'
  );
  assert.ok(
    src.includes('evidence.verify-chain'),
    'SPAWN-PROTOCOL.md must run `evidence.verify-chain` as the chain-integrity tripwire'
  );
  assert.ok(
    /stops? the wave/i.test(src),
    'SPAWN-PROTOCOL.md must state the tripwire STOPS the wave on ok:false'
  );
});

test('SPAWN-PROTOCOL.md carries containment, marker-return, and HUMAN NEEDED escalation invariants', () => {
  const src = protocol();
  assert.ok(
    src.includes('--proxy'),
    'SPAWN-PROTOCOL.md must bind workers to containment (toolbox --proxy egress)'
  );
  assert.ok(
    /completion marker|## TEST RUN COMPLETE/.test(src),
    'SPAWN-PROTOCOL.md must require workers to RETURN evidence files + a completion marker'
  );
  assert.ok(
    src.includes('HUMAN NEEDED'),
    'SPAWN-PROTOCOL.md must define the HUMAN NEEDED escalation path'
  );
});

test('workflows/test.md references SPAWN-PROTOCOL.md at the fan-out step', () => {
  const src = workflow();
  assert.ok(
    src.includes('SPAWN-PROTOCOL.md'),
    'test.md must point the Hermes host at runtimes/hermes/SPAWN-PROTOCOL.md for the wave procedure'
  );
  assert.ok(
    src.indexOf('SPAWN-PROTOCOL.md') < src.indexOf('After each wave'),
    'the reference must sit at the fan-out step, before the merge step'
  );
});

// ---- Phase 29 (LOOP-01): the wave-boundary adaptive-candidate step --------
// After a wave's serial merge + record/verify + verify-chain tripwire, the
// orchestrator runs the deterministic adaptive derivation. Candidates are
// surfaced to the owner and NEVER run unapproved — the approve gate is the
// only path into a wave (subagent.wave takes approved-only, unchanged).

test('SPAWN-PROTOCOL.md gains the wave-boundary step AFTER the chain tripwire', () => {
  const src = protocol();
  const boundary = src.indexOf('## 5. Wave boundary');
  assert.ok(boundary > -1, 'SPAWN-PROTOCOL.md must carry a "## 5. Wave boundary" step (v0.16 LOOP-01)');
  assert.ok(
    boundary > src.indexOf('## 4. Tripwire'),
    'the boundary step sits AFTER the merge/tripwire steps of a wave'
  );
  assert.ok(
    src.indexOf('## 6. Escalation') > boundary,
    'the escalation section renumbers to 6 behind the boundary step'
  );
});

test('SPAWN-PROTOCOL.md wave-boundary step runs loop.candidates and never runs candidates unapproved', () => {
  const src = protocol();
  const boundary = src.slice(src.indexOf('## 5. Wave boundary'), src.indexOf('## 6. Escalation'));
  assert.ok(
    boundary.includes('loop.candidates'),
    'the boundary step derives adaptive candidates via loop.candidates (never hand-rolled)'
  );
  assert.ok(
    /never run unapproved/i.test(boundary),
    'the boundary step states adaptive candidates NEVER run unapproved'
  );
  assert.ok(
    boundary.includes('approve'),
    'the approve gate is named as the only path into a wave'
  );
});

test('workflows/test.md references the wave-boundary step at loop.candidates', () => {
  const src = workflow();
  assert.ok(
    src.includes('loop.candidates'),
    'test.md must run loop.candidates at the wave boundary (the adaptive half of the loop)'
  );
  const at = src.indexOf('loop.candidates');
  assert.ok(
    /never run unapproved/i.test(src.slice(at, at + 700)),
    'the boundary note must state candidates never run unapproved (approved-only waves continue)'
  );
});

// ---- Phase 29 (LOOP-02): worker discovery writeback ------------------------
// Workers record discoveries in their scratch and return the path; the
// orchestrator — only — ingests them scope-validated at the wave boundary,
// BEFORE loop.candidates derives the adaptive candidates. Out-of-scope
// discoveries are refused at the door: per-entry, host named, recorded
// nowhere; a malformed file refuses atomically.

test('SPAWN-PROTOCOL.md rule 6: workers record discoveries to scratch and NEVER call recon.add-host', () => {
  const src = protocol();
  const rules = src.slice(src.indexOf('Append these binding rules'), src.indexOf('## 3. Merge'));
  assert.ok(rules.includes('6.'), 'the worker binding rules gain a rule 6');
  assert.ok(
    /runs\/scratch\/<plan-id>\/discoveries\.json/.test(rules),
    'rule 6 names the worker discovery file runs/scratch/<plan-id>/discoveries.json'
  );
  assert.ok(
    rules.includes('{host, port, source}'),
    'the discovery contract is the {host, port, source} array shape'
  );
  assert.ok(
    /never call\s+`pensieve-sdk recon\.add-host`/i.test(rules),
    'rule 6 forbids workers from calling recon.add-host themselves'
  );
  assert.ok(
    /return[\s\S]*?file path/i.test(rules),
    'rule 6 requires returning the discovery file path in the final message'
  );
});

test('SPAWN-PROTOCOL.md wave-boundary step ingests discoveries BEFORE loop.candidates', () => {
  const src = protocol();
  const boundary = src.slice(src.indexOf('## 5. Wave boundary'), src.indexOf('## 6. Escalation'));
  assert.ok(
    boundary.includes('loop.ingest-discoveries'),
    'the boundary step ingests worker discovery files via loop.ingest-discoveries (never hand-rolled)'
  );
  assert.ok(
    boundary.indexOf('loop.ingest-discoveries') < boundary.indexOf('loop.candidates'),
    'ingest runs BEFORE loop.candidates so newly recorded in-scope hosts feed the derivation'
  );
  assert.ok(
    /refus/i.test(boundary),
    'the boundary step states out-of-scope discoveries are refused'
  );
  assert.ok(
    /recorded nowhere/i.test(boundary),
    'refused entries are recorded nowhere'
  );
  assert.ok(
    /atomic/i.test(boundary),
    'a malformed discovery file refuses atomically'
  );
});

test('workflows/test.md worker-return section carries the discoveries contract and the door-level ingest', () => {
  const src = workflow();
  assert.ok(
    src.includes('discoveries.json'),
    'test.md workers record discoveries to runs/scratch/<plan-id>/discoveries.json'
  );
  assert.ok(
    src.includes('{host, port, source}'),
    'the {host, port, source} array shape is the worker contract in test.md'
  );
  assert.ok(
    src.includes('recon.add-host'),
    'test.md states a worker NEVER records hosts itself (recon.add-host is orchestrator-side only)'
  );
  assert.ok(
    src.includes('loop.ingest-discoveries'),
    'the orchestrator ingests worker discoveries via loop.ingest-discoveries'
  );
  const at = src.indexOf('loop.ingest-discoveries');
  assert.ok(
    src.indexOf('loop.candidates', at) > at,
    'ingest precedes loop.candidates at the wave-boundary note'
  );
});

/* ---------------------------------------------------------------------------
 * Phase 30 30-02 (LOOP-04): /pensieve-progress surfaces pending adaptive
 * candidates. No command doc was pinned before — this follows the same
 * read-from-disk structure-assert pattern as the workflow pins above,
 * applied to commands/pensieve-progress.md (the file the /pensieve-progress
 * skill loads). RED against today's three-line pointer doc.
 * ------------------------------------------------------------------------- */
const PROGRESS_CMD = path.join(__dirname, '..', '..', 'commands', 'pensieve-progress.md');
const progressCmd = () => fs.readFileSync(PROGRESS_CMD, 'utf8');

test('pensieve-progress.md surfaces pending adaptive candidates (count + plan ids + rationale sources)', () => {
  const src = progressCmd();
  assert.ok(
    src.includes('adaptive candidates awaiting approval'),
    'the doc names the STATE.md digest line so the count is found without reading raw dirs'
  );
  assert.ok(
    src.includes('origin: adaptive'),
    'the doc defines a pending candidate: plans/PLAN-*.md with frontmatter origin: adaptive and no approval'
  );
  assert.ok(
    src.includes('loop.candidates'),
    'the doc names loop.candidates as the derivation that emitted the candidates'
  );
  assert.ok(
    /rationale/i.test(src),
    'the doc says to report each candidate\'s rationale source (new-host / objective-edge / clientlist-row)'
  );
  assert.ok(
    src.includes('plan:'),
    'the doc shows the record-approval command (approve --artifact plan:<id>)'
  );
});

test('pensieve-progress.md states waves CONTINUE approved-only while candidates pend (no hard-stop)', () => {
  const src = progressCmd();
  assert.ok(
    /approved-only/i.test(src),
    'the doc states the swarm keeps running approved-only waves while candidates pend'
  );
  assert.ok(
    src.includes('no hard-stop'),
    'the doc states there is NO hard-stop on pending candidates'
  );
  assert.ok(
    src.includes('2026-11-20'),
    'the doc cites the owner decision (2026-11-20) behind continue-approved-only'
  );
});

/* ---------------------------------------------------------------------------
 * Phase 32 32-01 (SCOP-01): the MANDATORY checklist-selection interview step.
 * commands/pensieve-scope.md (the scope command doc) and
 * workflows/new-engagement.md (the interview entry) must BOTH present the
 * four selection options and name the recording verb — same read-from-disk
 * structure-assert pattern as the pins above. RED against today's docs
 * (a pointer stub + a 4-step interview with no checklist question).
 * ------------------------------------------------------------------------- */
const SCOPE_CMD = path.join(__dirname, '..', '..', 'commands', 'pensieve-scope.md');
const scopeCmd = () => fs.readFileSync(SCOPE_CMD, 'utf8');
const NEW_ENGAGEMENT = path.join(__dirname, '..', '..', 'workflows', 'new-engagement.md');
const newEngagement = () => fs.readFileSync(NEW_ENGAGEMENT, 'utf8');

test('pensieve-scope.md carries the MANDATORY checklist-selection interview step (all four options)', () => {
  const src = scopeCmd();
  assert.match(src, /MANDATORY/i, 'the step is marked mandatory');
  assert.match(src, /built-in/i, '(a) built-in packs presented');
  assert.match(src, /methodology/i, 'built-ins filtered by methodology where applicable');
  assert.match(src, /user-root/i, '(b) user-root/custom packs presented');
  assert.match(src, /client-workbook/i, '(c) client-workbook import presented');
  assert.match(src, /pack\.scaffold/, '(d) the author-a-new-one-now (pack.scaffold) path presented');
});

test('pensieve-scope.md records the selection via scope.set-checklists BEFORE scope approval', () => {
  const src = scopeCmd();
  assert.ok(src.includes('scope.set-checklists'), 'names the recording verb');
  const verbAt = src.lastIndexOf('scope.set-checklists');
  const orderAt = src.toUpperCase().indexOf('BEFORE SCOPE APPROVAL');
  assert.ok(verbAt > -1 && orderAt > -1 && orderAt > src.indexOf('MANDATORY'),
    'the record-BEFORE-approval requirement sits with the step');
  assert.match(src, /validate-then-write/i, 'names the validate-then-write contract');
});

test('pensieve-scope.md: the single scope approval COVERS the ## Checklists selection', () => {
  const src = scopeCmd();
  assert.ok(src.includes('## Checklists'), 'references the SCOPE.md ## Checklists section');
  assert.match(src, /covers the checklist selection/i,
    'states the scope approval covers the checklist selection (nothing new to approve)');
});

test('new-engagement.md: the scoper interview includes the checklist-selection step + verb', () => {
  const src = newEngagement();
  assert.ok(src.includes('scope.set-checklists'), 'names the recording verb');
  assert.ok(src.includes('## Checklists') || src.includes('Checklists'),
    'references the SCOPE.md section the approval covers');
  const verbAt = src.indexOf('scope.set-checklists');
  const readyAt = src.indexOf('SCOPE READY FOR APPROVAL');
  assert.ok(verbAt > -1 && readyAt > -1 && verbAt < readyAt,
    'the selection is recorded BEFORE the ## SCOPE READY FOR APPROVAL step');
});

// ---------- Phase 35 (REP-03 + REP-05, plan 35-01): doc-structure pins ----------
//
// The finding standard is BINDING and the repo ships what points at it: the
// standard file itself, the finding authoring template (the 33-01 flag
// contract), and BOTH render-side agent contracts referencing the standard.

const STANDARD_DOC = path.join(__dirname, '..', '..', 'reference', 'vulnerability-finding-standard.md');
const FINDING_TEMPLATE = path.join(__dirname, '..', '..', 'reference', 'templates', 'FINDING.md');
const REPORTER_AGENT = path.join(__dirname, '..', '..', 'agents', 'pensieve-reporter.md');
const VALIDATOR_AGENT = path.join(__dirname, '..', '..', 'agents', 'pensieve-validator.md');

test('35-01 doc pins: the binding finding standard exists and lists the 9 sections in order', () => {
  assert.ok(fs.existsSync(STANDARD_DOC), `standard file exists: ${STANDARD_DOC}`);
  const src = fs.readFileSync(STANDARD_DOC, 'utf8');
  // the mandatory 9-section list, numbered 1..9, in the standard order (scope
  // to the '## Mandatory finding structure' block — the reporting-principles
  // list is separately numbered 1..3)
  const structure = src.slice(
    src.indexOf('## Mandatory finding structure'),
    src.indexOf('## Reporting principles'));
  const numbered = [...structure.matchAll(/^(\d)\.\s+(.+?)\s*(?:—|\(|$)/gm)]
    .map((m) => [parseInt(m[1], 10), m[2].trim()]);
  assert.equal(numbered.length, 9, `exactly the 9 numbered sections: ${JSON.stringify(numbered)}`);
  assert.deepEqual(numbered.map(([n]) => n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const names = numbered.map(([, name]) => name);
  assert.equal(names[0], 'Finding Title');
  assert.equal(names[1], 'Severity & Risk Rating');
  assert.equal(names[2], 'Affected Assets');
  assert.equal(names[3], 'Description');
  assert.ok(names[4].startsWith('Technical Details / Proof of Concept'),
    'section 5 combines evidence into the PoC');
  assert.equal(names[5], 'Impact');
  assert.equal(names[6], 'Remediation Recommendations');
  assert.equal(names[7], 'References');
  assert.equal(names[8], 'Retest / Validation');
});

test('35-01 doc pins: the FINDING authoring template ships, matching the 33-01 flags', () => {
  assert.ok(fs.existsSync(FINDING_TEMPLATE), `template exists: ${FINDING_TEMPLATE}`);
  const src = fs.readFileSync(FINDING_TEMPLATE, 'utf8');
  assert.ok(src.includes('Proof of Concept'), 'covers the PoC section');
  // the 33-01 findings.add flag contract the template must teach
  for (const flag of ['--description', '--poc', '--poc-evidence', '--impact-demonstrated',
    '--impact-potential', '--impact-technical', '--impact-business', '--remediation',
    '--references-owasp', '--assets', '--summary', '--evidence']) {
    assert.ok(src.includes(flag), `template documents the ${flag} flag`);
  }
  // it points at the binding standard and the severity-letter id format
  assert.ok(src.includes('vulnerability-finding-standard.md'), 'references the binding standard');
  assert.match(src, /C-1|severity letter|severity-letter/i, 'documents the severity-letter id format');
});

test('35-01 doc pins: both render-side agent contracts reference the binding standard', () => {
  const reporter = fs.readFileSync(REPORTER_AGENT, 'utf8');
  const validator = fs.readFileSync(VALIDATOR_AGENT, 'utf8');
  assert.ok(reporter.includes('vulnerability-finding-standard.md'),
    'pensieve-reporter references the binding standard');
  assert.ok(reporter.includes('reference/templates/FINDING.md') || reporter.includes('templates/FINDING.md'),
    'pensieve-reporter references the finding template');
  assert.ok(validator.includes('vulnerability-finding-standard.md'),
    'pensieve-validator references the binding standard');
});
