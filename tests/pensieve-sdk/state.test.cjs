'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const state = require('../../src/pensieve-sdk/lib/state.cjs');

function tmpRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-state-'));
  process.env.PENSIEVE_HOME = path.join(dir, 'pensieve-home');
  return dir;
}

test('register + list round-trips engagements', () => {
  const dir = tmpRoot();
  state.register('/eng/acme-api-20260920', 'acme-api-20260920');
  state.register('/eng/meta-app-20260920', 'meta-app-20260920');
  const all = state.list();
  assert.equal(all.length, 2);
  assert.equal(all.find((e) => e.id === 'acme-api-20260920').path, '/eng/acme-api-20260920');
});

test('current finds engagement by walking up from a nested cwd (STATE.md status marker)', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'acme-api-20260920');
  fs.mkdirSync(path.join(eng, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: testing\n---\n# State\n');
  const nested = path.join(eng, 'evidence');
  assert.equal(state.current(nested), eng);
  assert.equal(state.current(dir), null);
});

test('current requires STATE.md WITH a status frontmatter field (file alone is not the marker)', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'no-status');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '# just notes, no frontmatter\n');
  assert.equal(state.current(eng), null, 'STATE.md without frontmatter is not an engagement marker');
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nengagement: no-status\n---\n# State\n');
  assert.equal(state.current(eng), null, 'frontmatter without a status field is not an engagement marker');
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: scoped\n---\n# State\n');
  assert.equal(state.current(eng), eng, 'status field present -> engagement');
});

test('setStatus updates STATE.md frontmatter with valid transitions', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'e1');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
    '---\nstatus: scoped\n---\n# State\n');
  // v0.6 05-02 (BOX-02/03): scoped -> recon now also requires a box level;
  // black passes with no source/creds (the common case).
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'box: black\n');
  // ADR-023: scoped -> recon requires the recorded scope checkpoint.
  approveScope(eng);
  state.setStatus(eng, 'recon');
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /status: recon/);
  assert.match(text, /# State/);
});

test('setStatus rejects invalid transition', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'e2');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
    '---\nstatus: scoped\n---\n# State\n');
  assert.throws(() => state.setStatus(eng, 'delivered'), /transition/i);
});

test('setStatus rewrites STATE.md digest with status + next-action hint', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'e3');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
    '---\nstatus: scoped\n---\n# State\n');
  // v0.6 05-02 (BOX-02/03): box level required at scoped -> recon; black passes.
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'box: black\n');
  // ADR-023: scoped -> recon requires the recorded scope checkpoint.
  approveScope(eng);
  state.setStatus(eng, 'recon');
  const md = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(md, /status: recon/);
  assert.match(md, /next:/);
  assert.match(md, /updated:/);
});

test('digest hints cover the whole status ladder', () => {
  for (const s of ['scoped','recon','mapped','planned','testing','validating','reporting','delivered']) {
    assert.ok(state.NEXT_HINTS[s], `hint for ${s}`);
  }
});

test('pause writes continue-here.md at the engagement root; resume surfaces it with the digest', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'e4');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
    '---\nstatus: initialized\n---\n# State\n');
  state.setStatus(eng, 'scoped');
  const file = state.pause(eng, 'waiting on client VPN creds; recon next');
  assert.equal(file, path.join(eng, 'continue-here.md'));
  assert.ok(fs.existsSync(file));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /scoped/);
  assert.match(text, /VPN creds/);
  const info = state.resumeInfo(eng);
  assert.equal(info.status, 'scoped');
  assert.match(info.next, /pensieve-recon/);
  assert.match(info.continue_here, /VPN creds/);
});

test('resumeInfo works with no continue-here.md (null, not crash)', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'e5');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
    '---\nstatus: scoped\n---\n# State\n');
  const info = state.resumeInfo(eng);
  assert.equal(info.continue_here, null);
  assert.equal(info.status, 'scoped');
});

// ---------- v0.6 01-02: fail-closed STATE.md + state.sync ----------

test('readStatus THROWS when frontmatter or its status field is missing (fail-closed, no silent initialized)', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'broken');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '# human notes, no frontmatter\n');
  assert.throws(() => state.readStatus(eng), /status frontmatter/);
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nengagement: broken\n---\n# State\n');
  assert.throws(() => state.readStatus(eng), /status frontmatter/, 'frontmatter without status field also fails closed');
});

test('state.sync reattaches frontmatter to a stripped STATE.md, preserving the human body byte-for-byte', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'acme-api-20260920');
  fs.mkdirSync(eng, { recursive: true });
  const body = '# State\n\nHuman notes: scoped the api on tuesday.\n- bullets (not yaml)\n';
  fs.writeFileSync(path.join(eng, 'STATE.md'), body);
  state.register(eng, 'acme-api-20260920');
  const r = state.sync(eng);
  assert.equal(r.status, 'initialized', 'registry entry has no status/closed_at -> initialized');
  assert.equal(r.repaired, true);
  const out = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(out, /^---\n/, 'frontmatter reattached at the top');
  assert.match(out, /status: initialized/);
  assert.match(out, /updated:/);
  assert.match(out, /next:/);
  assert.ok(out.endsWith(body), 'human-written body preserved byte-for-byte below the frontmatter');
  assert.equal(state.readStatus(eng), 'initialized', 'readStatus stops throwing after sync');
});

test('state.sync repairs frontmatter that has no status field, keeping existing keys', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'nostatus-20260920');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
    '---\nengagement: nostatus-20260920\n---\n# body stays\n');
  const r = state.sync(eng);
  assert.equal(r.status, 'initialized');
  const out = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(out, /engagement: nostatus-20260920/, 'other frontmatter keys survive the repair');
  assert.match(out, /status: initialized/);
  assert.ok(out.endsWith('# body stays\n'));
});

test('state.sync keeps a valid existing status (repair never resets the ladder)', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'keep-20260920');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: testing\n---\n# body\n');
  const r = state.sync(eng);
  assert.equal(r.status, 'testing');
  assert.equal(r.repaired, false, 'valid frontmatter -> refresh only, not a repair');
  assert.match(fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8'), /status: testing/);
});

test('state.sync derives closed status from the registry closed_at stamp', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'gone-closed-20260920');
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '# stripped after close\n');
  state.register(eng, 'gone-closed-20260920');
  const regFile = path.join(process.env.PENSIEVE_HOME, 'engagements.json');
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  reg['gone-closed-20260920'].closed_at = '2026-09-25T10:00:00.000Z';
  fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n');
  const r = state.sync(eng);
  assert.equal(r.status, 'closed');
  assert.equal(r.source, 'registry');
});

test('state.sync repairs corrupted (unparseable) frontmatter and still preserves the body', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'corrupt-20260920');
  fs.mkdirSync(eng, { recursive: true });
  const body = '# State\nhuman body survives\n';
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: [broken\n  - weird\n---\n' + body);
  const r = state.sync(eng);
  assert.equal(r.repaired, true);
  assert.equal(r.status, 'initialized');
  const out = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.ok(out.endsWith(body), 'body byte-for-byte even when yaml was garbage');
  assert.equal(state.readStatus(eng), 'initialized');
});

test('state.sync refuses when there is no STATE.md at all', () => {
  const dir = tmpRoot();
  const eng = path.join(dir, 'empty-20260920');
  fs.mkdirSync(eng, { recursive: true });
  assert.throws(() => state.sync(eng), /STATE\.md/);
});

// ---------- v0.6 01-02: registry hygiene (state.prune) ----------

function stampClosed(id, when) {
  const regFile = path.join(process.env.PENSIEVE_HOME, 'engagements.json');
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  reg[id].closed_at = when;
  fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n');
}

test('state.prune drops entries whose dir is gone, keeps live dirs and closed records', () => {
  const dir = tmpRoot();
  const live = path.join(dir, 'live-20260920');
  fs.mkdirSync(live, { recursive: true });
  state.register(live, 'live-20260920');
  state.register(path.join(dir, 'gone-open-20260920'), 'gone-open-20260920');
  state.register(path.join(dir, 'gone-closed-20260920'), 'gone-closed-20260920');
  stampClosed('gone-closed-20260920', '2026-09-25T10:00:00.000Z');

  const r = state.prune();
  assert.deepEqual(r.dropped, ['gone-open-20260920'], 'open record with missing dir is dropped');
  assert.deepEqual(r.kept_closed, ['gone-closed-20260920'], 'closed record survives as an archive entry');
  assert.equal(r.remaining, 2);

  const regFile = path.join(process.env.PENSIEVE_HOME, 'engagements.json');
  const after = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  assert.ok(after['live-20260920'], 'live dir untouched');
  assert.ok(after['gone-closed-20260920'], 'closed record kept in the registry');
  assert.ok(!('gone-open-20260920' in after), 'dropped entry actually written out');
});

test('state.prune on a healthy registry is a no-op report', () => {
  const dir = tmpRoot();
  const live = path.join(dir, 'live-20260920');
  fs.mkdirSync(live, { recursive: true });
  state.register(live, 'live-20260920');
  const r = state.prune();
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(r.kept_closed, []);
  assert.equal(r.remaining, 1);
});

// ---------- v0.6 01-03 item 3: white-box lane (validated-static, brief 1.5 / ADR-012) ----------

function engAt(status) {
  const dir = tmpRoot();
  const eng = path.join(dir, 'wb-20260920-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), `---\nstatus: ${status}\n---\n# State\n`);
  return eng;
}

test('white-box: engagement ladder admits validated-static — testing or validating -> validated-static -> reporting', () => {
  const fromTesting = engAt('testing');
  assert.equal(state.setStatus(fromTesting, 'validated-static'), 'validated-static');
  assert.match(fs.readFileSync(path.join(fromTesting, 'STATE.md'), 'utf8'), /status: validated-static/);
  assert.equal(state.setStatus(fromTesting, 'reporting'), 'reporting', 'white-box lane exits to reporting');

  const fromValidating = engAt('validating');
  assert.equal(state.setStatus(fromValidating, 'validated-static'), 'validated-static');
});

test('white-box: the normal dynamic lane (validating -> reporting) survives the white-box insertion', () => {
  const eng = engAt('validating');
  assert.equal(state.setStatus(eng, 'reporting'), 'reporting', 'validating still reaches reporting (one step forward)');
});

test('white-box: validated-static is only reachable from testing/validating, not from an earlier phase', () => {
  const eng = engAt('mapped');
  assert.throws(() => state.setStatus(eng, 'validated-static'), /invalid transition/i);
});

test('white-box: validated-static appears in STATUSES and has a next-action hint', () => {
  assert.ok(state.STATUSES.includes('validated-static'), 'validated-static is a first-class status');
  assert.ok(state.NEXT_HINTS['validated-static'], 'hint defined for the white-box lane');
});

// ---------- v0.6 01-03 item 5: checkpoints-as-state gates (ADR-023 / brief 1.10) ----------
// Boundary transitions refuse without the approval frontmatter recorded on the
// artifact being left behind. Refusals name the missing approval; fixtures
// that legitimately cross a boundary record the checkpoint first (that is the
// intended behavior change of this item).

const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const reportLib = require('../../src/pensieve-sdk/lib/report.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

/** write SCOPE.md (if absent) and record the scope checkpoint */
function approveScope(eng, by = 'tester') {
  if (!fs.existsSync(path.join(eng, 'SCOPE.md'))) {
    fs.writeFileSync(path.join(eng, 'SCOPE.md'), '---\nname: "scope"\n---\n\n# Scope\n');
  }
  const r = approvals.approve(eng, { artifact: 'scope', by });
  assert.equal(r.ok, true, r.error || 'scope approval recorded');
  return r;
}

function gateEng(status) {
  const dir = tmpRoot();
  const eng = path.join(dir, 'gate-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), `---\nstatus: ${status}\n---\n# State\n`);
  fs.writeFileSync(path.join(eng, 'SCOPE.md'),
    '---\nname: "scope"\n---\n\n# Scope\n\n## In Scope\n\n- AST-001 target.example.com (primary target, fixture, ports 443)\n');
  // NPX-05 (v1.2): autonomous-mode auto-record runs the guardrails, so the
  // boundary fixtures carry a clean ROE.md (real engagements always do at
  // scope time — the scoper writes it).
  fs.writeFileSync(path.join(eng, 'ROE.md'), '---\nname: "roe"\n---\n\n# ROE\n\nAuthorization: fixture authorization.\n');
  // v0.6 05-02: box: black satisfies the BOX-02/03 gate so these scope-gate
  // fixtures still reach / pass the scoped -> recon boundary.
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'autonomy: supervised\nbox: black\n');
  return eng;
}

test('ADR-023: scoped -> recon REFUSES without an approved SCOPE.md (fail closed)', () => {
  const eng = gateEng('scoped');
  assert.throws(() => state.setStatus(eng, 'recon'), (e) => {
    assert.match(e.message, /checkpoint gate/);
    assert.match(e.message, /SCOPE\.md/, 'refusal names the missing approval');
    return true;
  });
  assert.equal(state.readStatus(eng), 'scoped', 'a refused transition leaves the status untouched');
});

test('ADR-023: scoped -> recon passes once the scope checkpoint is recorded', () => {
  const eng = gateEng('scoped');
  approveScope(eng, 'alice');
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
});

test('ADR-023/NPX-05: autonomous RECORDS the scope pre-authorization instead of skipping the checkpoint', () => {
  const eng = gateEng('scoped');
  // NPX-05: this override replaces gateEng's config.yaml, so re-add box: black.
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'autonomy: autonomous\nbox: black\n');
  assert.equal(state.setStatus(eng, 'recon'), 'recon', 'autonomous passes the scope gate by recording, not skipping');
  const data = fm.parse(fs.readFileSync(path.join(eng, 'SCOPE.md'), 'utf8')).data;
  assert.equal(data.approved, true, 'the checkpoint exists as frontmatter');
  assert.equal(data.approved_by, 'autonomous-mode', 'NPX-05 provenance: approved_by autonomous-mode');
});

test('NPX-05: autonomous records plan checkpoints at the planned -> testing boundary', () => {
  const eng = gateEng('planned');
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'autonomy: autonomous\n');
  fs.mkdirSync(path.join(eng, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'plans', 'PLAN-001.md'), '---\nname: "Plan 001"\n---\n\n# Plan 001\n');
  assert.equal(state.setStatus(eng, 'testing'), 'testing', 'plans auto-approved at the boundary, not skipped');
  const data = fm.parse(fs.readFileSync(path.join(eng, 'plans', 'PLAN-001.md'), 'utf8')).data;
  assert.equal(data.approved, true, 'the plan checkpoint exists as frontmatter');
  assert.equal(data.approved_by, 'autonomous-mode', 'NPX-05 provenance');
});

test('NPX-05: semi-autonomous does NOT auto-record plans at the boundary (they go through ai-approve)', () => {
  const eng = gateEng('planned');
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'autonomy: semi-autonomous\n');
  fs.mkdirSync(path.join(eng, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'plans', 'PLAN-001.md'), '---\nname: "Plan 001"\n---\n\n# Plan 001\n');
  assert.throws(() => state.setStatus(eng, 'testing'), /plan:001/, 'semi-autonomous keeps the explicit plan checkpoint');
  const data = fm.parse(fs.readFileSync(path.join(eng, 'plans', 'PLAN-001.md'), 'utf8')).data;
  assert.equal(data.approved, undefined, 'nothing was recorded');
});

test('ADR-023: planned -> testing REFUSES while any plan is unapproved, naming the ids', () => {
  const eng = gateEng('planned');
  const plansDir = path.join(eng, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  for (const id of ['001', '002']) {
    fs.writeFileSync(path.join(plansDir, `PLAN-${id}.md`), `---\nname: "Plan ${id}"\n---\n\n# Plan ${id}\n`);
  }
  assert.throws(() => state.setStatus(eng, 'testing'), /plan:001/);
  approvals.approve(eng, { artifact: 'plan:001', by: 'alice' });
  assert.throws(() => state.setStatus(eng, 'testing'), (e) => {
    assert.match(e.message, /plan:002/, 'refusal names the still-unapproved id');
    assert.doesNotMatch(e.message, /unapproved: plan:001(,|$)/, 'the approved id is not named');
    return true;
  });
  approvals.approve(eng, { artifact: 'plan:002', by: 'alice' });
  assert.equal(state.setStatus(eng, 'testing'), 'testing');
});

test('ADR-023: planned -> testing with zero plans passes (vacuous — nothing to approve)', () => {
  const eng = gateEng('planned');
  assert.equal(state.setStatus(eng, 'testing'), 'testing');
});

const GATE_HIGH = {
  title: 'SQL injection in login', cwe: 'CWE-89',
  cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
  assets: ['AST-001'], summary: 'UNION-based extraction.',
};

/** settle findings + compile + fill the report so every gate but approval passes */
function deliveredReady(eng) {
  const title = GATE_HIGH.title;
  const src0 = path.join(eng, 'replay-complete.txt');
  fs.writeFileSync(src0, 'independent replay: ' + title + '\n');
  const ev = evidence.store(eng, src0);
  // REP-02: the stored record must carry the mandatory standard sections and a
  // PoC step citing its independent replay, or the draft -> validated
  // transition is refused.
  const rec = findings.add(eng, {
    ...GATE_HIGH,
    evidence: [ev.id],
    description:
      'Independent replay of ' + title + ' confirmed the root cause.',
    poc: ['replay confirmed the condition [' + ev.id + ']'],
    impact: { demonstrated: ['Independent replay reproduced the condition.'] },
    remediation: ['Apply the control named in the finding title.'],
  });
  findings.setStatus(eng, rec.id, 'validated');
  const src = path.join(eng, 'replay.txt');
  fs.writeFileSync(src, 'replay capture');
  evidence.store(eng, src);   // report.compile requires an intact evidence chain
  const r = reportLib.compile(eng);
  const t = fs.readFileSync(r.written, 'utf8')
    .replace(/_TODO:[\s\S]*?_(?=\n)/g, 'FILLED: reporter prose.');
  fs.writeFileSync(r.written, t);
}

test('ADR-023: reporting -> delivered REFUSES when nothing is settled, naming every missing gate', () => {
  const eng = gateEng('reporting');
  assert.throws(() => state.setStatus(eng, 'delivered'), (e) => {
    assert.match(e.message, /checkpoint gate/);
    assert.match(e.message, /findings gate/, 'names the findings gate');
    assert.match(e.message, /report\.verify/, 'names report.verify');
    assert.match(e.message, /REPORT\.md is not approved/, 'names the report approval');
    return true;
  });
  assert.equal(state.readStatus(eng), 'reporting', 'a refused transition leaves the status untouched');
});

test('ADR-023: reporting -> delivered REFUSES without the report approval even when findings+verify pass', () => {
  const eng = gateEng('reporting');
  deliveredReady(eng);
  assert.throws(() => state.setStatus(eng, 'delivered'), /REPORT\.md is not approved/);
  approvals.approve(eng, { artifact: 'report', by: 'alice' });
  assert.equal(state.setStatus(eng, 'delivered'), 'delivered');
  });

  // ---------- v0.6 01-05: planner auto-cite gate at mapped -> planned ----------
  // The planner writes plans/PLAN-*.md (citing pack checklist ids) and then
  // `set-status ... planned`. The mapped -> planned boundary now refuses when a
  // plan cites a checklist id that does not resolve to a real item in the pack it
  // declares. These are integration tests: they run through state.setStatus (the
  // real transition) against the real repo OWASP pack, and use ids verified in
  // packs/web/owasp-testing-checklist/checklist.md.
  const OWASP_PACK = 'web/owasp-testing-checklist';
  const OWASP_REAL_IDS = ['WSTG-ATHZ-02', 'WSTG-INPV-05', 'WSTG-ATHN-06'];
  const OWASP_FAKE_ID = 'WSTG-FAKE-99'; // not in the real OWASP pack

  function planCite(id, pack, checklist) {
  const lines = [`id: PLAN-${id}`, `objective: example objective`, `status: pending`];
  if (pack != null) lines.push(`pack: ${pack}`);
  if (checklist && checklist.length) {
  lines.push('checklist:');
  checklist.forEach((x) => lines.push(`  - ${x}`));
  }
  return '---\n' + lines.join('\n') + '\n---\n\n# Plan\n';
  }

  function plannedGateEng({ plans = [] } = {}) {
  const root = tmpRoot();
  const eng = path.join(root, 'acme-auto-cite-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'),
  '---\nstatus: mapped\nengagement: acme-auto-cite\n---\n# State\n');
  if (plans.length) {
  const plansDir = path.join(eng, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  for (const p of plans) {
    fs.writeFileSync(path.join(plansDir, p.file), p.content, 'utf8');
  }
  }
  return eng;
  }

  test('auto-cite: mapped -> planned passes when the plan cites real OWASP ids from a real pack', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', OWASP_PACK, ['WSTG-ATHZ-02', 'WSTG-INPV-05']) },
  ],
  });
  assert.equal(state.setStatus(eng, 'planned'), 'planned');
  assert.match(fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8'), /status: planned/);
  });

  test('auto-cite: mapped -> planned REFUSES a plan citing a fake checklist id, naming it (fail closed)', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', OWASP_PACK, ['WSTG-ATHZ-02', OWASP_FAKE_ID]) },
  ],
  });
  assert.throws(() => state.setStatus(eng, 'planned'), (e) => {
  assert.match(e.message, /checkpoint gate \(planner auto-cite\)/, 'is a named checkpoint refusal');
  assert.match(e.message, /WSTG-FAKE-99/, 'names the fake checklist id');
  assert.match(e.message, /PLAN-001/, 'names the offending plan');
  return true;
  });
  assert.equal(state.readStatus(eng), 'mapped', 'a refused transition leaves the status untouched');
  });

  test('auto-cite: mapped -> planned REFUSES a plan that cites ids but declares no pack (unresolvable)', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', null, ['WSTG-ATHZ-02']) },
  ],
  });
  assert.throws(() => state.setStatus(eng, 'planned'), (e) => {
  assert.match(e.message, /checkpoint gate \(planner auto-cite\)/);
  assert.match(e.message, /no pack/i, 'points at the missing pack reference');
  return true;
  });
  assert.equal(state.readStatus(eng), 'mapped');
  });

  test('auto-cite: mapped -> planned REFUSES a plan referencing a missing pack slug', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', 'does-not-exist', ['WSTG-ATHZ-02']) },
  ],
  });
  assert.throws(() => state.setStatus(eng, 'planned'), (e) => {
  assert.match(e.message, /checkpoint gate \(planner auto-cite\)/);
  assert.match(e.message, /does-not-exist/, 'names the missing pack slug');
  return true;
  });
  assert.equal(state.readStatus(eng), 'mapped');
  });

  test('auto-cite: multiple bad plans -> the refusal names every offending plan', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', OWASP_PACK, ['WSTG-ATHZ-02', 'WSTG-FAKE-99']) },
    { file: 'PLAN-002.md', content: planCite('002', null, ['WSTG-INPV-05']) },
  ],
  });
  assert.throws(() => state.setStatus(eng, 'planned'), (e) => {
  assert.match(e.message, /PLAN-001/, 'names the first offending plan');
  assert.match(e.message, /PLAN-002/, 'names the second offending plan');
  return true;
  });
  assert.equal(state.readStatus(eng), 'mapped');
  });

  test('auto-cite: mapped -> planned with no plans is vacuously allowed (no cites to verify)', () => {
  const eng = plannedGateEng({ plans: [] });
  assert.equal(state.setStatus(eng, 'planned'), 'planned');
  });

  test('auto-cite: mapped -> planned with plans that cite nothing is allowed (vacuous)', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', null, null) },
    { file: 'PLAN-002.md', content: planCite('002', null, null) },
  ],
  });
  assert.equal(state.setStatus(eng, 'planned'), 'planned');
  });

  test('auto-cite: mapped -> planned passes when every plan cites only real ids from its declared pack (multi-plan)', () => {
  const eng = plannedGateEng({
  plans: [
    { file: 'PLAN-001.md', content: planCite('001', OWASP_PACK, ['WSTG-ATHZ-02']) },
    { file: 'PLAN-002.md', content: planCite('002', OWASP_PACK, OWASP_REAL_IDS) },
  ],
  });
  assert.equal(state.setStatus(eng, 'planned'), 'planned');
  });

// ---- v0.6 05-02 (BOX-02 / BOX-03): box prerequisite gate on scoped -> recon ----
// White requires a source/ dir AND >=1 credential row; gray requires >=1
// credential row; black requires neither; an unset box is refused (default-deny).
// A recorded waiver overrides its specific prerequisite. These are RED until the
// gate lands in state.cjs (Task 2).

const ACCOUNTS_HEADER =
  '| Account | Role | Source | Created by | Status |\n' +
  '|---------|------|--------|------------|--------|\n';
const ACCOUNTS_ONE_ROW = ACCOUNTS_HEADER + '| admin | admin | client | tester | active |\n';

/** scoped engagement with an approved scope, config.yaml = cfgLines, ready for the box gate */
function boxEng(cfgLines) {
  const dir = tmpRoot();
  const eng = path.join(dir, 'box-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: scoped\n---\n# State\n');
  fs.writeFileSync(path.join(eng, 'config.yaml'), cfgLines.join('\n') + '\n');
  approveScope(eng);
  return eng;
}

test('box gate: white-box without a source/ dir is refused (names the source prerequisite)', () => {
  const eng = boxEng(['box: white']);
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_ONE_ROW); // creds satisfied
  assert.throws(() => state.setStatus(eng, 'recon'), /box gate.*source/is);
  assert.equal(state.readStatus(eng), 'scoped', 'refused transition leaves status');
});

test('box gate: white-box with source/ and a credential row passes', () => {
  const eng = boxEng(['box: white']);
  fs.mkdirSync(path.join(eng, 'source'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_ONE_ROW);
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
});

test('box gate: white-box without source/ passes when box_source_waiver is recorded', () => {
  const eng = boxEng(['box: white', 'box_source_waiver: true']);
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_ONE_ROW); // creds satisfied
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
});

test('box gate: white-box with source/ but no credential row is refused (names credentials)', () => {
  const eng = boxEng(['box: white']);
  fs.mkdirSync(path.join(eng, 'source'), { recursive: true });
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_HEADER); // template only, no rows
  assert.throws(() => state.setStatus(eng, 'recon'), /box gate.*credential/is);
});

test('box gate: gray-box with no credential row is refused (names credentials + waiver)', () => {
  const eng = boxEng(['box: gray']);
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_HEADER);
  assert.throws(() => state.setStatus(eng, 'recon'), (e) => {
    assert.match(e.message, /box gate.*credential/is);
    assert.match(e.message, /self-provision|unauthenticated-only/i, 'names the waiver escape');
    return true;
  });
});

test('box gate: gray-box with >=1 credential row passes', () => {
  const eng = boxEng(['box: gray']);
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_ONE_ROW);
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
});

test('box gate: gray-box with no creds passes when box_credentials_waiver is self-provision', () => {
  const eng = boxEng(['box: gray', 'box_credentials_waiver: self-provision']);
  fs.writeFileSync(path.join(eng, 'ACCOUNTS.md'), ACCOUNTS_HEADER);
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
});

test('box gate: black-box passes with no source/ and no credential rows', () => {
  const eng = boxEng(['box: black']);
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
});

test('box gate: an unset box level is refused (default-deny, un-scoped)', () => {
  const eng = boxEng(['autonomy: interactive']); // no box key -> config default null
  assert.throws(() => state.setStatus(eng, 'recon'), /box gate.*box level not set/is);
  assert.equal(state.readStatus(eng), 'scoped');
});

// ---------- v0.10 14-01 (HARDEN-04 / SEED-004): loopback-target scope gate ----------
// Reaching `scoped` with a loopback in-scope target must be impossible: the
// scoper fails closed and names the lab-attach remedy (join the target container
// to pensieve-net, scope its service name + internal port). A service-name target
// still reaches scoped. Pins SC1 (enforcement half).

/** engagement at `initialized` with the given In-Scope asset line in SCOPE.md */
function loopbackEng(assetLine) {
  const dir = tmpRoot();
  const eng = path.join(dir, 'loopback-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), '---\nstatus: initialized\n---\n# State\n');
  fs.writeFileSync(path.join(eng, 'SCOPE.md'),
    '---\nname: "scope"\n---\n\n# Scope\n\n## In Scope\n\n- AST-001 ' + assetLine + ' (primary target)\n');
  // box: black so no unrelated box gate interferes (mirrors gateEng's fixture).
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'autonomy: interactive\nbox: black\n');
  return eng;
}

test('HARDEN-04: initialized -> scoped REFUSES a loopback in-scope target, naming the lab-attach remedy', () => {
  const eng = loopbackEng('localhost:3001');
  assert.throws(() => state.setStatus(eng, 'scoped'), (e) => {
    assert.match(e.message, /pensieve-net/, 'remedy names joining pensieve-net');
    assert.match(e.message, /service name/i, 'remedy names scoping the service name');
    return true;
  });
  assert.equal(state.readStatus(eng), 'initialized',
    'refused transition leaves status untouched (engagement never reaches scoped)');
});

test('HARDEN-04: initialized -> scoped SUCCEEDS for a service-name lab-attach target', () => {
  const eng = loopbackEng('juice-shop:3000');
  assert.equal(state.setStatus(eng, 'scoped'), 'scoped');
  assert.equal(state.readStatus(eng), 'scoped');
});

// ---------- Phase 19 19-02 (SC4): clientlist progress in the STATE digest ----------
// On a status transition, STATE.md gains a `clientlist` frontmatter line with
// answered counts per tier (no_done / no_na / yes / blocked / untouched) when
// the engagement carries an imported client checklist. Engagements without
// one are unaffected — no key, digest shape unchanged.

const clientlistLib = require('../../src/pensieve-sdk/lib/clientlist.cjs');

/** scoped engagement (box black, scope approved) with a 3-row clientlist imported */
function clientlistEng() {
  const eng = boxEng(['box: black']);
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-digest-cl-'));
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
  const r = clientlistLib.importWorkbook(eng, { file });
  assert.equal(r.ok, true, JSON.stringify(r));
  return eng;
}

test('digest: a transition on an engagement with a clientlist shows answered counts per tier', () => {
  const eng = clientlistEng();
  clientlistLib.write(eng, { slug: 'tracker', id: 'CR-0-1', tier: 'no_done', done: 'replayed logout' });
  clientlistLib.write(eng, { slug: 'tracker', id: 'CR-0-2', tier: 'no_na', reason: 'module decommissioned' });
  clientlistLib.write(eng, { slug: 'tracker', id: 'CR-0-3', tier: '', blocker_note: 'waiting on credentials' });
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /clientlist:/, 'the digest carries a clientlist line');
  const digest = fm.get(text, 'clientlist');
  assert.match(digest, /tracker/, 'names the imported slug');
  assert.match(digest, /2\/3 answered/, 'answered = no_done+no_na+yes of total');
  assert.match(digest, /no_done 1/);
  assert.match(digest, /no_na 1/);
  assert.match(digest, /yes 0/);
  assert.match(digest, /blocked 1/);
  assert.match(digest, /untouched 0/);
});

test('digest: a transition on an engagement WITHOUT a clientlist leaves the digest unchanged', () => {
  const eng = boxEng(['box: black']);
  assert.equal(state.setStatus(eng, 'recon'), 'recon');
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.doesNotMatch(text, /clientlist:/, 'no clientlist key when none is imported');
  assert.match(text, /status: recon/);
  assert.match(text, /next:/, 'the rest of the digest is intact');
});
