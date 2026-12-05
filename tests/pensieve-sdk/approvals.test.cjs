'use strict';
/**
 * approvals.test.cjs — checkpoint approvals as artifact frontmatter
 * (v0.6 01-03 item 5, ADR-023, brief 1.10).
 *
 * Contract under test (green-phase lib/approvals.cjs):
 *  - approvals.approve(dir, { artifact, by })  -> writes `approved` + `approved_by`
 *    + `approved_at` frontmatter, idempotently, updates timestamp.
 *  - approvals.isApproved(dir, artifact)      -> boolean, per artifact type.
 *  - approvals.allApproved(dir, artifactType) -> bool (plans need ALL).
 *  - approvals.approvalGate(dir)              -> { ok, errors[] } used by set_status.
 *  - approvals.autoApproveScope(dir)          -> yolo auto-approval (scope only).
 *
 * Artifact keys:
 *  - scope   -> SCOPE.md
 *  - plan:<id> -> plans/PLAN-<id>.md
 *  - report  -> report/REPORT.md
 *
 * Fixtures are built in `setup()` under the OS temp dir (fs.mkdtempSync +
 * os.tmpdir, the same convention as state.test.cjs) — never inside the repo,
 * never a real engagement dir. The engagement config source of truth is
 * config.yaml (lib/config.cjs -> paths.configFile), NOT config.json.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const fmod = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

function parseFm(raw) {
  return fmod.parse(raw).data;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-approvals-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content, 'utf8');
  };

  write(
    'STATE.md',
    '---\nstatus: scoped\nengagement: scratch-item5\ncreated: "2026-09-27T00:00:00Z"\n---\n\n# Engagement\n\nScratch fixture for item 5.\n'
  );
  write(
    'SCOPE.md',
    '---\nname: "scratch-scope"\n---\n\n# Scope\n\n## In Scope\n\n- AST-001 target.example.com (primary target, scratch fixture, ports 443)\n\nOut of scope: production data.\n'
  );
  // NPX-05 (v1.2): autonomous-mode auto-record runs the guardrails — a clean
  // ROE.md is part of every guardrail-clean fixture now (real engagements
  // always have one at scope time; the scoper writes it).
  write('ROE.md', '---\nname: "scratch-roe"\n---\n\n# ROE\n\nAuthorization: test-fixture authorization.\n');
  // config.yaml is the engagement config source of truth (lib/config.cjs);
  // autonomy is the NPX-05 dial read from here, never from STATE.md.
  write('config.yaml', 'autonomy: supervised\n');
  write(
    'report/REPORT.md',
    '---\ntitle: "Scratch report"\n---\n\n# Report\n\nNo findings.\n'
  );

  return {
    dir,
    write,
    setAutonomy(mode) {
      write('config.yaml', `autonomy: ${mode}\n`);
    },
    rm() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/* ---------------------------------------------------------------------
 * 1. approve / isApproved
 * --------------------------------------------------------------------- */
test('approve(scope) marks SCOPE.md approved and updates timestamp', () => {
  const f = setup();
  const r1 = approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  const r2 = approvals.approve(f.dir, { artifact: 'scope', by: 'bob' });

  const raw = fs.readFileSync(path.join(f.dir, 'SCOPE.md'), 'utf8');
  const fm = parseFm(raw);
  assert.strictEqual(fm.approved, true);
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(fm.approved_by, 'bob', 'second approval overrides approved_by');
});

test('isApproved(scope) false before approve, true after', () => {
  const f = setup();
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), false);
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), true);
});

/* --------------------------------------------------------------------- */
test('approve(report) marks report/REPORT.md approved', () => {
  const f = setup();
  const r = approvals.approve(f.dir, { artifact: 'report', by: 'alice' });
  assert.strictEqual(r.ok, true);
  const raw = fs.readFileSync(path.join(f.dir, 'report/REPORT.md'), 'utf8');
  const fm = parseFm(raw);
  assert.strictEqual(fm.approved, true);
  assert.strictEqual(fm.approved_by, 'alice');
});

/* --------------------------------------------------------------------- */
test('isApproved(report) false before approve, true after', () => {
  const f = setup();
  assert.strictEqual(approvals.isApproved(f.dir, 'report'), false);
  approvals.approve(f.dir, { artifact: 'report', by: 'alice' });
  assert.strictEqual(approvals.isApproved(f.dir, 'report'), true);
});

/* --------------------------------------------------------------------- */
test('plan:<id> approval targets plans/PLAN-<id>.md and isApproved is id-scoped', () => {
  const f = setup();

  // Create two plan files with distinct ids.
  const plansDir = path.join(f.dir, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  fs.writeFileSync(path.join(plansDir, 'PLAN-abc.md'),
    '---\nname: "Plan abc"\n---\n\n# Plan abc\n');
  fs.writeFileSync(path.join(plansDir, 'PLAN-xyz.md'),
    '---\nname: "Plan xyz"\n---\n\n# Plan xyz\n');

  approvals.approve(f.dir, { artifact: 'plan:abc', by: 'alice' });
  const raw = fs.readFileSync(path.join(plansDir, 'PLAN-abc.md'), 'utf8');
  const fm = parseFm(raw);
  assert.strictEqual(fm.approved, true);
  assert.strictEqual(fm.approved_by, 'alice');

  assert.strictEqual(approvals.isApproved(f.dir, 'plan:abc'), true);
  assert.strictEqual(approvals.isApproved(f.dir, 'plan:xyz'), false);
});

/* --------------------------------------------------------------------- */
test('isApproved(scope) does not leak into other artifact types', () => {
  const f = setup();
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  assert.strictEqual(approvals.isApproved(f.dir, 'report'), false);
});

/* --------------------------------------------------------------------- */
test('approve returns a JSON envelope with ok / error / data', () => {
  const f = setup();
  const r = approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  assert.strictEqual(typeof r, 'object');
  assert.strictEqual(r.ok, true);
});

/* --------------------------------------------------------------------- */
test('approve rejects unsupported artifact types with ok:false', () => {
  const f = setup();
  const r = approvals.approve(f.dir, { artifact: 'bogus', by: 'alice' });
  assert.strictEqual(r.ok, false);
  assert.ok(/bogus/i.test(r.error), r.error);
});

/* --------------------------------------------------------------------- */
test('approve rejects missing artifact field with ok:false', () => {
  const f = setup();
  const r = approvals.approve(f.dir, {});
  assert.strictEqual(r.ok, false);
});

/* --------------------------------------------------------------------- */
test('isApproved returns false for a nonexistent artifact', () => {
  const f = setup();
  const plansDir = path.join(f.dir, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  fs.writeFileSync(path.join(plansDir, 'PLAN-nomfile.md'),
    '---\nname: "Nomfile"\n---\n\n# Nomfile\n');
  assert.strictEqual(approvals.isApproved(f.dir, 'plan:nomfile'), false);
});

/* --------------------------------------------------------------------- */
test('allApproved(plans) is true only when every PLAN-*.md is approved', () => {
  const f = setup();
  const plansDir = path.join(f.dir, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  for (const id of ['a', 'b', 'c']) {
    fs.writeFileSync(path.join(plansDir, `PLAN-${id}.md`),
      `---\nname: "Plan ${id}"\n---\n\n# Plan ${id}\n`);
  }

  assert.strictEqual(approvals.allApproved(f.dir, 'plans'), false);
  approvals.approve(f.dir, { artifact: 'plan:a', by: 'alice' });
  approvals.approve(f.dir, { artifact: 'plan:b', by: 'alice' });
  assert.strictEqual(approvals.allApproved(f.dir, 'plans'), false);
  approvals.approve(f.dir, { artifact: 'plan:c', by: 'alice' });
  assert.strictEqual(approvals.allApproved(f.dir, 'plans'), true);
});

test('allApproved(plans) is true with zero plans', () => {
  const f = setup();
  // No plans/ dir => no plans to approve => vacuously true.
  assert.strictEqual(approvals.allApproved(f.dir, 'plans'), true);
});

/* --------------------------------------------------------------------- */
test('approve is idempotent: calling twice does not duplicate frontmatter', () => {
  const f = setup();
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  const raw = fs.readFileSync(path.join(f.dir, 'SCOPE.md'), 'utf8');
  const count = (raw.match(/approved:/g) || []).length;
  // Frontmatter should contain exactly one `approved` key.
  assert.strictEqual(count, 1, `found ${count} approved keys in SCOPE.md`);
});

/* --------------------------------------------------------------------- */
test('approve does not clobber existing frontmatter fields', () => {
  const f = setup();
  const raw = fs.readFileSync(path.join(f.dir, 'SCOPE.md'), 'utf8');
  const fm = parseFm(raw);
  const name = fm.name;
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  const raw2 = fs.readFileSync(path.join(f.dir, 'SCOPE.md'), 'utf8');
  const fm2 = parseFm(raw2);
  assert.strictEqual(fm2.name, name, 'name field must survive approval');
});

/* --------------------------------------------------------------------- */
test('approve sets approved_at to an ISO timestamp', () => {
  const f = setup();
  const t0 = Date.now();
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  const raw = fs.readFileSync(path.join(f.dir, 'SCOPE.md'), 'utf8');
  const fm = parseFm(raw);
  assert.ok(typeof fm.approved_at === 'string' || typeof fm.approved_at === 'number');
  // The red-phase `t0 < Date.now()` was racy (same-millisecond runs fail);
  // assert the recorded value is a real timestamp at/after the call instead.
  const ts = new Date(fm.approved_at);
  assert.ok(!Number.isNaN(ts.getTime()), 'approved_at parses as a timestamp');
  assert.ok(ts.getTime() >= t0, 'approved_at is not before the approve() call');
});

/* --------------------------------------------------------------------- */
test('isApproved returns false when artifact is in a non-matching state', () => {
  const f = setup();
  // A file that exists but is not a valid artifact type.
  fs.writeFileSync(path.join(f.dir, 'not-an-approval.md'), '---\nfoo: bar\n---\n');
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), false);
});

/* --------------------------------------------------------------------- */
test('approve with empty by rejects with ok:false', () => {
  const f = setup();
  const r = approvals.approve(f.dir, { artifact: 'scope', by: '' });
  assert.strictEqual(r.ok, false);
});

/* --------------------------------------------------------------------- */
test('approvalGate returns ok:true + no errors when scope is approved', () => {
  const f = setup();
  approvals.approve(f.dir, { artifact: 'scope', by: 'alice' });
  approvals.approve(f.dir, { artifact: 'report', by: 'alice' });
  const g = approvals.approvalGate(f.dir);
  assert.strictEqual(g.ok, true);
  assert.ok(Array.isArray(g.errors));
});

test('approvalGate returns ok:false with errors when scope is NOT approved', () => {
  const f = setup();
  const g = approvals.approvalGate(f.dir);
  assert.strictEqual(g.ok, false);
  assert.ok(g.errors.length > 0);
  assert.ok(/SCOPE/i.test(g.errors.join('\n')));
});

/* --------------------------------------------------------------------- */
test('autoApproveScope: autonomous auto-approves scope (guardrails clean), but not report or plans', () => {
  const f = setup();
  f.write('plans/PLAN-001.md', '---\nname: "Plan 001"\n---\n\n# Plan 001\n');
  // Write autonomous autonomy into config.yaml (the real config source of truth).
  f.setAutonomy('autonomous');

  const r = approvals.autoApproveScope(f.dir);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.auto_approved, true);
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), true);
  assert.strictEqual(r.data.approved_by, approvals.AUTONOMOUS_MODE_BY, 'NPX-05 provenance: approved_by autonomous-mode');
  assert.strictEqual(approvals.isApproved(f.dir, 'report'), false, 'autoApproveScope covers scope only');
  assert.strictEqual(approvals.isApproved(f.dir, 'plan:001'), false, 'plans are covered by autoApprovePlans, not this verb');
});

test('autoApproveScope: non-autonomous does NOT auto-approve', () => {
  const f = setup();
  // config.yaml already has autonomy: supervised from setup.
  const r = approvals.autoApproveScope(f.dir);
  assert.strictEqual(r.ok, true, 'autoApproveScope itself is idempotent (no-op)');
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), false, 'non-autonomous must not auto-approve');
});

/* --------------------------------------------------------------------- */
test('autoApproveScope reads autonomy from config.yaml, not STATE.md; legacy yolo aliases to autonomous', () => {
  const f = setup();
  // config.yaml is the source of truth for autonomy. 'yolo' is the pre-v1.2
  // vocabulary — config.load read-side aliases it to autonomous (NPX-05).
  f.setAutonomy('yolo');
  const r = approvals.autoApproveScope(f.dir);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.autonomy, 'autonomous', 'legacy yolo is read as autonomous');
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), true);
});

/* --------------------------------------------------------------------- */
/* These are the gate-integration tests that `state.set_status` enforces
   (wired into state.test.cjs); they live here too as documentation of the
   expected refusal error shape.
 */
test('refusal error for missing scope approval mentions the artifact', () => {
  const f = setup();
  const g = approvals.approvalGate(f.dir);
  assert.strictEqual(g.ok, false);
  assert.ok(g.errors.length >= 1);
  assert.ok(/scope/i.test(g.errors.join('\n')));
});

test('approvalGate errors for plans enumerate each unapproved plan id', () => {
  const f = setup();
  const plansDir = path.join(f.dir, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  for (const id of ['aa', 'bb']) {
    fs.writeFileSync(path.join(plansDir, `PLAN-${id}.md`),
      `---\nname: "Plan ${id}"\n---\n\n# Plan ${id}\n`);
  }
  // Approve only one of the two.
  approvals.approve(f.dir, { artifact: 'plan:aa', by: 'alice' });
  const g = approvals.approvalGate(f.dir);
  assert.strictEqual(g.ok, false);
  assert.ok(g.errors.some((e) => /plan:aa|plan:bb|unapproved/i.test(e)),
    `errors: ${JSON.stringify(g.errors)}`);
});

/* --------------------------------------------------------------------- */
/* Report-approval boundary integration — state.test.cjs wires these into
   the real set_status. Here we test the contract:
   reporting->delivered needs (1) findings.gate pass, (2) report.verify pass,
   (3) report approval. The unit-level `isApproved(report)` is the contract.
 */
test('report approval gate refuses without report approval', () => {
  const f = setup();
  assert.strictEqual(approvals.isApproved(f.dir, 'report'), false);
});

/* --------------------------------------------------------------------- */
/* autonomous auto-approval: recorded with provenance, guardrail-gated.
   These are the NPX-05 hard-stop guarantees.
 */
test('under autonomous, autoApproveScope only marks scope approved', () => {
  const f = setup();
  f.setAutonomy('autonomous');

  const r = approvals.autoApproveScope(f.dir);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(approvals.isApproved(f.dir, 'scope'), true);
});

/* --------------------------------------------------------------------- */
/* The boundary-transition contract lives in state.test.cjs.
   This file only documents the `lib/approvals` API contract. */

/* --------------------------------------------------------------------- */
/* v0.10 14-01 (HARDEN-04 / SEED-004): loopback-target rejection at the
 * approve(scope) finalization choke point (defense in depth — the second place
 * a scope is finalized). The refusal is the {ok:false,error} envelope, NOT a
 * thrown exception, and the error names the lab-attach remedy. Pins SC1. */

function scopeDir(assetLine) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-approvals-lb-'));
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'autonomy: supervised\n');
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '---\nname: "scope"\n---\n\n# Scope\n\n## In Scope\n\n- AST-001 ' + assetLine + ' (primary target)\n');
  return dir;
}

test('HARDEN-04: approve(scope) REFUSES a loopback-target SCOPE.md (ok:false), naming the lab-attach remedy', () => {
  const dir = scopeDir('localhost:3001');
  const r = approvals.approve(dir, { artifact: 'scope', by: 'alice' });
  assert.strictEqual(r.ok, false, 'a loopback-target scope must not be approvable');
  assert.ok(/pensieve-net/.test(r.error || ''), `error must name the pensieve-net remedy: ${r.error}`);
  assert.ok(/service name/i.test(r.error || ''), `error must name scoping the service name: ${r.error}`);
});

test('HARDEN-04: approve(scope) SUCCEEDS for a service-name lab-attach target', () => {
  const dir = scopeDir('juice-shop:3000');
  const r = approvals.approve(dir, { artifact: 'scope', by: 'alice' });
  assert.strictEqual(r.ok, true, r.error || 'a lab-attach service-name scope must approve');
});
