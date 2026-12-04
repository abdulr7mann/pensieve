'use strict';
/**
 * checklist.test.cjs — pack checklist selection + coverage (v0.6).
 *
 * Contract under test (green-phase lib/checklist.cjs):
 *  - checklist.list(root, { slug, select? })
 *      no  select -> { slug, name, total, items: [{id,title,tests}] }
 *      with select (id | "a,b" | ["a","b"]) -> + selected + unknown
 *        selected = ids that exist in the pack (in pack order)
 *        unknown  = ids that do not (typo detection, not a hard fail)
 *        throws  only when select is given but selects NOTHING valid.
 *  - checklist.coverage(dir, { packsRoot, planFile?, pack? })
 *      Plans declare frontmatter `pack:` (slug) + `checklist:` (id array).
 *        covered  = declared ids present in the pack       (in pack order)
 *        missing  = pack items NOT declared                (in pack order)
 *        invalid  = declared ids NOT in the pack           (declaration order)
 *      --pack overrides the reference pack; --plan-file scopes to one plan.
 *      Plans missing pack:/checklist: are warned, never crash (fail-closed).
 *
 * Fixtures live under the OS temp dir (fs.mkdtempSync + os.tmpdir), per the
 * approvals/state test convention — never inside the repo, never a real
 * engagement dir.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');

const checklist = require('../../src/pensieve-sdk/lib/checklist.cjs');

// ---------- fixture builders ----------
function buildPacks() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-checklist-packs-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content, 'utf8');
  };
  // A tiny pack that exercises BOTH parse paths: a SAMA-style table row
  // (A1) and heading+test sections (A2, A3). em dash \u2014 matches the
  // real checklist.md heading style.
  write(
    'api-poc/pack.yaml',
    [
      'name: "Poc pack (test fixture)"',
      'slug: api-poc',
      'version: "1.0"',
      'checklist: checklist.md',
    ].join('\n')
  );
  write(
    'api-poc/checklist.md',
    [
      '| ID | title | status |',
      '| A1 | First check | open |',
      '',
      `## A2 \u2014 Second check`,
      '- test: run the second check',
      '- test: and verify the output',
      '',
      `## A3 \u2014 Third check`,
      '- test: run the third check',
    ].join('\n') + '\n'
  );
  return root;
}

function buildEngagement(packsRoot, { plans = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-checklist-eng-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content, 'utf8');
  };
  write(
    'STATE.md',
    '---\nstatus: planned\nengagement: scratch-coverage\ncreated: "2026-10-01T00:00:00Z"\n---\n\n# Engagement\n'
  );
  write('config.yaml', 'autonomy: interactive\n');
  for (const p of plans) write(`plans/${p.file}`, p.content);
  return dir;
}

function planFrontmatter(planId, objective, { pack = null, checklistIds = null, status = 'pending' } = {}) {
  const lines = [`id: ${planId}`, `objective: ${objective}`, `status: ${status}`];
  if (pack) lines.push(`pack: ${pack}`);
  if (checklistIds && checklistIds.length) {
    lines.push('checklist:');
    for (const id of checklistIds) lines.push(`  - ${id}`);
  }
  return '---\n' + lines.join('\n') + '\n---\n\n# Plan\n';
}

// ---------- checklist.list ----------
test('checklist.list: reads a real pack (full packs dir)', () => {
  // __dirname = tests/pensieve-sdk  =>  packs dir = ../../packs
  const packsDir = process.env.PENSIEVE_PACKS_DIR || path.join(__dirname, '..', '..', 'packs');
  const p = checklist.list(packsDir, { slug: 'owasp-api-v4' });
  assert.strictEqual(p.slug, 'owasp-api-v4');
  assert.ok(typeof p.name === 'string' && p.name.length > 0);
  assert.strictEqual(p.total, p.items.length);
  assert.ok(p.total > 0);
  const first = p.items[0];
  assert.ok(typeof first.id === 'string');
  assert.ok(typeof first.title === 'string');
  assert.ok(Array.isArray(first.tests));
});

test('checklist.list: no select returns { slug, name, total, items } only', () => {
  const root = buildPacks();
  const p = checklist.list(root, { slug: 'api-poc' });
  assert.strictEqual(p.slug, 'api-poc');
  assert.strictEqual(p.total, 3);
  assert.ok('selected' in p === false);
  assert.ok('unknown' in p === false);
  assert.deepStrictEqual(
    p.items.map((i) => [i.id, i.title]),
    [
      ['A1', 'First check'],
      ['A2', 'Second check'],
      ['A3', 'Third check'],
    ]
  );
  assert.deepStrictEqual(p.items[1].tests, ['run the second check', 'and verify the output']);
});

test('checklist.list: select of valid ids returns selected (in pack order) and empty unknown', () => {
  const root = buildPacks();
  const p = checklist.list(root, { slug: 'api-poc', select: 'A2,A1' });
  assert.deepStrictEqual(p.selected.map((i) => i.id), ['A1', 'A2']); // pack order, not pick order
  assert.deepStrictEqual(p.unknown, []);
  assert.strictEqual(p.total, 3);
});

test('checklist.list: select accepts an array of ids', () => {
  const root = buildPacks();
  const p = checklist.list(root, { slug: 'api-poc', select: ['A3'] });
  assert.deepStrictEqual(p.selected.map((i) => i.id), ['A3']);
  assert.deepStrictEqual(p.unknown, []);
});

test('checklist.list: select with a mix flags unknown without failing', () => {
  const root = buildPacks();
  const p = checklist.list(root, { slug: 'api-poc', select: 'A1,BAD-ID,A2' });
  assert.deepStrictEqual(p.selected.map((i) => i.id), ['A1', 'A2']);
  assert.deepStrictEqual(p.unknown, ['BAD-ID']);
});

test('checklist.list: select with ONLY unknown ids throws', () => {
  const root = buildPacks();
  assert.throws(() => checklist.list(root, { slug: 'api-poc', select: 'NOPE,ALSO-BAD' }), /unknown in pack api-poc/);
});

test('checklist.list: empty select throws', () => {
  const root = buildPacks();
  assert.throws(() => checklist.list(root, { slug: 'api-poc', select: '' }), /requires at least one/);
});

test('checklist.list: unknown pack slug throws', () => {
  const root = buildPacks();
  assert.throws(() => checklist.list(root, { slug: 'does-not-exist' }), /pack not found/);
});

test('checklist.list: missing slug throws', () => {
  const root = buildPacks();
  assert.throws(() => checklist.list(root, {}), /requires --pack/);
});

// ---------- checklist.coverage ----------
function summary(r) {
  return r.summary;
}

test('coverage: engagement with no plans returns empty rows + zero summary', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  const r = checklist.coverage(dir, { packsRoot: root });
  assert.deepStrictEqual(r.plans, []);
  assert.deepStrictEqual(summary(r), { totalPlans: 0, totalDeclared: 0, covered: 0, missing: 0, invalid: 0 });
});

test('coverage: a plan covering a subset reports covered/missing correctly', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      {
        file: 'PLAN-001.md',
        content: planFrontmatter('PLAN-001', 'obj-a', { pack: 'api-poc', checklistIds: ['A1', 'A2'] }),
      },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root });
  assert.strictEqual(r.plans.length, 1);
  const row = r.plans[0];
  assert.strictEqual(row.planId, 'PLAN-001');
  assert.strictEqual(row.plan, 'plans/PLAN-001.md');
  assert.strictEqual(row.pack, 'api-poc');
  assert.deepStrictEqual(row.covered.map((i) => i.id), ['A1', 'A2']);
  assert.deepStrictEqual(row.missing.map((i) => i.id), ['A3']);
  assert.deepStrictEqual(row.invalid, []);
  assert.deepStrictEqual(row.warnings, []);
  assert.deepStrictEqual(summary(r), { totalPlans: 1, totalDeclared: 2, covered: 2, missing: 1, invalid: 0 });
});

test('coverage: an invalid declared id lands in invalid and does NOT reduce missing', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      {
        file: 'PLAN-002.md',
        content: planFrontmatter('PLAN-002', 'obj-b', { pack: 'api-poc', checklistIds: ['A2', 'A9'] }),
      },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root });
  const row = r.plans[0];
  assert.deepStrictEqual(row.covered.map((i) => i.id), ['A2']);
  assert.deepStrictEqual(row.invalid, ['A9']);
  // A9 is not a real item, so it is counted as invalid, not as a pick of A1/A3.
  assert.deepStrictEqual(row.missing.map((i) => i.id), ['A1', 'A3']);
  assert.deepStrictEqual(summary(r), { totalPlans: 1, totalDeclared: 2, covered: 1, missing: 2, invalid: 1 });
});

test('coverage: a plan with no pack declared fails closed (declared ids -> invalid, warned)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      {
        file: 'PLAN-003.md',
        content: planFrontmatter('PLAN-003', 'obj-c', { pack: null, checklistIds: ['A1'] }),
      },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root });
  const row = r.plans[0];
  assert.strictEqual(row.pack, null);
  assert.deepStrictEqual(row.covered, []);
  assert.deepStrictEqual(row.invalid, ['A1']);
  assert.ok(row.warnings.some((w) => w.toLowerCase().includes('no pack declared')));
  assert.deepStrictEqual(summary(r), { totalPlans: 1, totalDeclared: 1, covered: 0, missing: 0, invalid: 1 });
});

test('coverage: a plan with no checklist declared reports the whole pack as missing', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      {
        file: 'PLAN-004.md',
        content: planFrontmatter('PLAN-004', 'obj-d', { pack: 'api-poc', checklistIds: null }),
      },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root });
  const row = r.plans[0];
  assert.deepStrictEqual(row.covered, []);
  assert.deepStrictEqual(row.invalid, []);
  assert.deepStrictEqual(row.missing.map((i) => i.id), ['A1', 'A2', 'A3']);
  assert.ok(row.warnings.some((w) => w.toLowerCase().includes('no checklist declared')));
  assert.deepStrictEqual(summary(r), { totalPlans: 1, totalDeclared: 0, covered: 0, missing: 3, invalid: 0 });
});

test('coverage: multiple plans aggregate correctly', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A1', 'A2'] }) },
      { file: 'PLAN-002.md', content: planFrontmatter('PLAN-002', 'b', { pack: 'api-poc', checklistIds: ['A2', 'A9'] }) },
      { file: 'PLAN-003.md', content: planFrontmatter('PLAN-003', 'c', { pack: null, checklistIds: ['A1'] }) },
      { file: 'PLAN-004.md', content: planFrontmatter('PLAN-004', 'd', { pack: 'api-poc', checklistIds: null }) },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root });
  assert.strictEqual(r.plans.length, 4);
  // 4 plans: P1 [A1,A2], P2 [A2,A9], P3 [A1], P4 [ ] (no pack).
  // declared: 2+2+1+0 = 5. covered: A1+A2 (P1) + A2 (P2) + invalid A1(P3,no pack)
  //   counted as invalid not covered. So covered = 2+1 = 3.
  // missing: P1 [A3]=1, P2 [A1,A3]=2, P4 [A1,A2,A3]=3 -> 6.
  // invalid: P2 [A9]=1, P3 [A1]=1 (no pack -> all declared invalid) -> 2.
  assert.deepStrictEqual(summary(r), { totalPlans: 4, totalDeclared: 5, covered: 3, missing: 6, invalid: 2 });
});

test('coverage: --plan-file restricts to a single plan', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A1'] }) },
      { file: 'PLAN-002.md', content: planFrontmatter('PLAN-002', 'b', { pack: 'api-poc', checklistIds: ['A3'] }) },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root, planFile: path.join(dir, 'plans', 'PLAN-002.md') });
  assert.strictEqual(r.plans.length, 1);
  assert.strictEqual(r.plans[0].planId, 'PLAN-002');
});

test('coverage: --pack overrides the reference pack (used when a plan omits pack:)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: null, checklistIds: ['A1'] }) },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root, pack: 'api-poc' });
  const row = r.plans[0];
  // With an explicit --pack, the no-pack warning is suppressed and A1 validates.
  assert.strictEqual(row.pack, 'api-poc');
  assert.deepStrictEqual(row.covered.map((i) => i.id), ['A1']);
  assert.deepStrictEqual(row.missing.map((i) => i.id), ['A2', 'A3']);
  assert.deepStrictEqual(row.invalid, []);
  assert.deepStrictEqual(summary(r), { totalPlans: 1, totalDeclared: 1, covered: 1, missing: 2, invalid: 0 });
});

test('coverage: unknown plan file throws', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  assert.throws(() => checklist.coverage(dir, { packsRoot: root, planFile: path.join(dir, 'plans', 'PLAN-999.md') }), /plan file not found/);
});

// ---------- Phase 19 19-02 (SC4): coverage sees clientlist rows ----------
// checklist.coverage gains a clientlist section: every imported client row
// (CR-*) listed covered/missing by whether any scanned plan cites it, plus
// the pack summary unchanged. Client cites never land in invalid unless the
// id resolves to nothing (fail-closed, same rule as the gate).

test('coverage: an engagement without a clientlist reports an empty clientlist section', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A1'] }) },
    ],
  });
  const r = checklist.coverage(dir, { packsRoot: root });
  assert.deepStrictEqual(r.clientlist, { imported: [], rows: [], summary: { total: 0, covered: 0, missing: 0 } });
});

test('coverage: lists every client row covered/missing; the pack summary stays the pack summary', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: null, checklistIds: ['CR-0-1'] })
  );
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-002.md'),
    planFrontmatter('PLAN-002', 'b', { pack: 'api-poc', checklistIds: ['A1'] })
  );
  const r = checklist.coverage(dir, { packsRoot: root });
  assert.deepStrictEqual(r.clientlist.imported, ['tracker']);
  assert.deepStrictEqual(
    r.clientlist.rows.map((x) => [x.id, x.covered]),
    [['CR-0-1', true], ['CR-0-2', false], ['CR-0-3', false]]
  );
  assert.deepStrictEqual(r.clientlist.summary, { total: 3, covered: 1, missing: 2 });
  // pack summary untouched by client rows
  assert.deepStrictEqual(r.summary, { totalPlans: 2, totalDeclared: 2, covered: 1, missing: 2, invalid: 0 });
});

test('coverage: a client cite on a plan with no pack is covered, not invalid, and warns nothing', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: null, checklistIds: ['CR-0-2'] })
  );
  const r = checklist.coverage(dir, { packsRoot: root });
  const row = r.plans[0];
  assert.deepStrictEqual(row.invalid, [], 'a real client cite is not invalid without a pack');
  assert.deepStrictEqual(row.warnings, [], 'its cites resolve against the clientlist — no pack warning');
  assert.strictEqual(r.clientlist.summary.covered, 1);
  assert.deepStrictEqual(r.summary, { totalPlans: 1, totalDeclared: 1, covered: 0, missing: 0, invalid: 0 });
});

test('coverage: a CR id that resolves to nothing stays invalid (fail-closed)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['CR-9-9'] })
  );
  const r = checklist.coverage(dir, { packsRoot: root });
  assert.deepStrictEqual(r.plans[0].invalid, ['CR-9-9'], 'the unknown client id is named as invalid');
  assert.deepStrictEqual(r.clientlist.summary, { total: 3, covered: 0, missing: 3 });
});

// ---------- CLI wiring ----------
function cli(args, cwd = process.cwd(), env = {}) {
  const sdk = path.join(__dirname, '../../src/pensieve-sdk/bin/pensieve-sdk.cjs');
  try {
    const out = execFileSync('node', [sdk, ...args], { encoding: 'utf8', cwd, env: { ...process.env, ...env } });
    return JSON.parse(out);
  } catch (e) {
    // non-zero exit still carries the JSON envelope on stdout
    if (e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

test('CLI checklist.list: lists a real pack', () => {
  const packsDir = process.env.PENSIEVE_PACKS_DIR || path.join(__dirname, '../../../../packs');
  const r = cli(['checklist.list', '--pack', 'owasp-api-v4']);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.slug, 'owasp-api-v4');
  assert.strictEqual(r.data.total, r.data.items.length);
  assert.strictEqual(r.data.total, 10);
});

test('CLI checklist.list: --select returns selected + unknown', () => {
  const packsDir = process.env.PENSIEVE_PACKS_DIR || path.join(__dirname, '../../../../packs');
  const r = cli(['checklist.list', '--pack', 'owasp-api-v4', '--select', 'API1,API2,BAD']);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.data.selected.map((i) => i.id), ['API1', 'API2']);
  assert.deepStrictEqual(r.data.unknown, ['BAD']);
});

test('CLI checklist.list: --pack missing fails with a clear error', () => {
  const r = cli(['checklist.list']);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /--pack/);
});

test('CLI checklist.coverage: aggregates a multi-plan engagement', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A1', 'A2'] }) },
      { file: 'PLAN-002.md', content: planFrontmatter('PLAN-002', 'b', { pack: 'api-poc', checklistIds: ['A2', 'A9'] }) },
    ],
  });
  const r = cli(['checklist.coverage', '--engagement', dir], undefined, { PENSIEVE_PACKS_DIR: root });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.data.plans.length, 2);
  // 2 plans: P1 [A1,A2], P2 [A2,A9]. declared 2+2 = 4. covered A1+A2(A2)=3.
  // invalid [A9]=1. missing P1[A3]=1 + P2[A1,A3]=2 -> 3.
  assert.deepStrictEqual(r.data.summary, { totalPlans: 2, totalDeclared: 4, covered: 3, missing: 3, invalid: 1 });
});

test('CLI checklist.coverage: missing --engagement fails (requireEngagement)', () => {
  const r = cli(['checklist.coverage']);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /--engagement/);
});

// ---------- checklist.gate (planner auto-cite gate, ADR-023) ----------
// The gate blocks the mapped -> planned transition. Fail-closed: a plan's
// cited checklist ids must resolve to real items in the pack it declares.
// Returns { ok, errors } — one error per offending plan, named for the operator.
// state.set-status refuses mapped -> planned when ok is false.

test('gate: engagement with no plans -> ok true, no errors', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  const r = checklist.gate(dir, { packsRoot: root });
  assert.deepStrictEqual(r, { ok: true, errors: [] });
});

test('gate: plans citing only real ids (and a plan citing nothing) -> ok true', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A1', 'A2'] }) },
      { file: 'PLAN-002.md', content: planFrontmatter('PLAN-002', 'b', { pack: 'api-poc', checklistIds: ['A3'] }) },
      { file: 'PLAN-003.md', content: planFrontmatter('PLAN-003', 'c') }, // no pack, no checklist -> cites nothing, fine
    ],
  });
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.errors, []);
});

test('gate: a plan citing an unknown id -> ok false, one error naming the id and the plan', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A2', 'A9'] }) },
    ],
  });
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.length, 1, 'one error per offending plan');
  assert.match(r.errors[0], /A9/, 'names the unknown id');
  assert.match(r.errors[0], /PLAN-001/, 'names the plan');
});

test('gate: multiple bad plans -> one error per plan', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A2', 'A9'] }) },
      { file: 'PLAN-002.md', content: planFrontmatter('PLAN-002', 'b', { pack: 'api-poc', checklistIds: ['A5', 'A6'] }) },
    ],
  });
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.length, 2);
  assert.match(r.errors[0], /PLAN-001/);
  assert.match(r.errors[1], /PLAN-002/);
});

test('gate: a plan cites ids but declares no pack -> ok false (unresolvable)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: null, checklistIds: ['A2'] }) },
    ],
  });
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors[0], /no pack/i, 'points at the missing pack reference');
});

test('gate: a plan references a missing pack -> ok false', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'does-not-exist', checklistIds: ['A2'] }) },
    ],
  });
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors[0], /does-not-exist/, 'names the missing pack slug');
});

// ---------- Phase 19 19-02 (SC4): client row cites through the gate ----------
// The engagement's imported clientlist rows (CR-*) are an ADDITIONAL valid
// cite set: plans may cite client rows through the same auto-cite gate that
// guards pack cites. Refusal stays fail-closed — a CR id that is not in the
// imported clientlist is refused with the id named, exactly like a pack typo.

const clientlistLib = require('../../src/pensieve-sdk/lib/clientlist.cjs');

/** import a synthetic 3-row client csv into the engagement (slug 'tracker') */
function importClientlist(dir) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-gate-cl-'));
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
  assert.deepStrictEqual(r.ids, ['CR-0-1', 'CR-0-2', 'CR-0-3']);
  return r;
}

test('gate: a plan citing real client row ids (no pack) passes when the clientlist is imported', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: null, checklistIds: ['CR-0-1', 'CR-0-2'] })
  );
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.errors, []);
});

test('gate: a plan citing an ABSENT client row id (CR-9-9) is refused with the id named', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: null, checklistIds: ['CR-0-1', 'CR-9-9'] })
  );
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors[0], /CR-9-9/, 'names the unknown client row id');
  assert.match(r.errors[0], /PLAN-001/, 'names the plan');
});

test('gate: pack cites and client cites validate side by side (both real -> ok)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['A1', 'CR-0-3'] })
  );
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});

test('gate: a bad pack cite is still refused next to real client cites (semantics unchanged)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {});
  importClientlist(dir);
  fs.mkdirSync(path.join(dir, 'plans'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'plans', 'PLAN-001.md'),
    planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['CR-0-3', 'A9'] })
  );
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors[0], /A9/, 'the pack typo is named');
  assert.doesNotMatch(r.errors[0], /CR-0-3/, 'the real client cite is not flagged');
});

test('gate: a CR id with NO clientlist imported is refused with the id named (fail-closed)', () => {
  const root = buildPacks();
  const dir = buildEngagement(root, {
    plans: [
      { file: 'PLAN-001.md', content: planFrontmatter('PLAN-001', 'a', { pack: 'api-poc', checklistIds: ['CR-0-1'] }) },
    ],
  });
  const r = checklist.gate(dir, { packsRoot: root });
  assert.strictEqual(r.ok, false);
  assert.match(r.errors[0], /CR-0-1/, 'names the unresolvable client row id');
});
