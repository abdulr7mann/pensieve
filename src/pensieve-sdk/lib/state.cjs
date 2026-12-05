'use strict';
/**
 * state.cjs — engagement registry + current-engagement resolution + STATE.md status.
 * Registry lives at $PENSIEVE_HOME/engagements.json (default ~/.pensieve/).
 * Flat layout (v0.6 01-01): STATE.md lives at the engagement root; the
 * engagement marker is STATE.md WITH a status frontmatter field — the old
 * .pentest/ directory existence check is gone.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const approvals = require('./approvals.cjs');

function pensieveHome() {
  return paths.pensieveHome();
}

function registryFile() {
  return path.join(pensieveHome(), 'engagements.json');
}

function readRegistry() {
  try {
    return JSON.parse(fs.readFileSync(registryFile(), 'utf8'));
  } catch {
    return {};
  }
}

function writeRegistry(reg) {
  fs.mkdirSync(pensieveHome(), { recursive: true });
  fs.writeFileSync(registryFile(), JSON.stringify(reg, null, 2) + '\n');
}

function register(engagementPath, id) {
  const reg = readRegistry();
  reg[id] = { id, path: engagementPath, registered_at: new Date().toISOString() };
  writeRegistry(reg);
  return reg[id];
}

/**
 * list — registry entries + operational detail (M4 workstreams):
 *   status  — STATE.md status, or null when the engagement dir is gone
 *   running — true when any of its containers are up (docker ps, one call)
 */
function list() {
  const reg = readRegistry();
  let containers = [];
  try {
    const out = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' });
    containers = (out.stdout || '').split('\n');
  } catch { containers = []; }   // docker absent: running=false everywhere
  return Object.values(reg).map((e) => {
    let status = null;
    try { status = readStatus(e.path); } catch { /* dir moved or deleted */ }
    const running = containers.some((c) => c.startsWith(`pensieve-${e.id}-`));
    return { ...e, status, running };
  });
}

/**
 * isEngagement(dir) — the flat-layout engagement marker: STATE.md at the dir
 * root whose frontmatter carries a status field. (Legacy .pentest/ dirs are
 * NOT detected — run engagement.migrate on them first.)
 */
function isEngagement(dir) {
  try {
    const text = fs.readFileSync(paths.stateFile(dir), 'utf8');
    return fm.get(text, 'status') != null;
  } catch {
    return false;
  }
}

function current(startDir) {
  let dir = path.resolve(startDir || process.cwd());
  while (true) {
    if (isEngagement(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// lifecycle order (workflows advance it; retest/close = M3 lanes).
// v0.6 01-03 (brief 1.5 / ADR-012): the white-box lane — `validated-static`
// sits between validating and reporting. It is an optional middle stop for
// static-only (white-box) validation; the dynamic lane (validating ->
// reporting) is preserved explicitly below.
const STATUSES = ['initialized', 'scoped', 'recon', 'mapped', 'planned', 'testing', 'validating', 'validated-static', 'reporting', 'delivered', 'retesting', 'closed'];

// cold-resume support: what a fresh agent should do from each status
const NEXT_HINTS = {
  initialized: 'run /pensieve-scope (interview → SCOPE/ROE → human approval)',
  scoped: 'run /pensieve-recon (env up + containment self-check first)',
  recon: 'run /pensieve-map (consolidate recon/ into ATTACK-SURFACE.md)',
  mapped: 'run /pensieve-plan (packs → plans → tools.check → human approval)',
  planned: 'run /pensieve-test (execute approved plans, evidence every claim)',
  testing: 'run /pensieve-validate when plans are executed (independent replay)',
  validating: 'run /pensieve-report when the register is settled (findings.gate)',
  'validated-static': 'white-box lane: static validation done — run /pensieve-report (findings.gate)',
  reporting: 'human approves report → state delivered',
  delivered: 'fixes landed → /pensieve-retest; no retest needed → /pensieve-close',
  retesting: 'verdicts recorded (findings.retest-record) → /pensieve-close',
  closed: 'engagement archived; registry has the closed record',
};

// ---- checkpoint IDs (v0.6 05-01 / LangGraph-style checkpointer, file-backed) ----
// Every REAL status transition is a monotonic checkpoint. The id lives in
// STATE.md frontmatter (fast read) and the full audit record is appended to
// STATE_HISTORY.jsonl beside it (co-located with the engagement, per the
// engagements-stay-in-cwd rule). Idempotent re-sets are NOT checkpoints.
function historyFile(engagementDir) {
  return path.join(path.resolve(engagementDir), 'STATE_HISTORY.jsonl');
}

function readHistory(engagementDir) {
  const f = historyFile(engagementDir);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

// next id = last history record, floored by any checkpoint already in the
// frontmatter (survives a deleted history file), +1. Monotonic per engagement.
function nextCheckpoint(engagementDir) {
  const hist = readHistory(engagementDir);
  let last = 0;
  for (let i = hist.length - 1; i >= 0; i--) {
    if (typeof hist[i].checkpoint === 'number') { last = hist[i].checkpoint; break; }
  }
  try {
    const cur = fm.get(fs.readFileSync(stateFile(engagementDir), 'utf8'), 'checkpoint');
    const n = typeof cur === 'number' ? cur : parseInt(cur, 10);
    if (!isNaN(n) && n > last) last = n;
  } catch { /* no readable frontmatter yet */ }
  return last + 1;
}

function appendHistory(engagementDir, rec) {
  fs.appendFileSync(historyFile(engagementDir), JSON.stringify(rec) + '\n');
}

/** BOX-02: does the engagement root carry a source/ directory? */
function hasSourceDir(engagementDir) {
  const d = paths.resolve(engagementDir, 'source');
  try { return fs.statSync(d).isDirectory(); } catch { return false; }
}

/** BOX-03: does ACCOUNTS.md hold >=1 real credential row (not the template header
 * or the |---| separator, first cell non-empty)? */
function hasCredentialRow(engagementDir) {
  const f = paths.accountsFile(engagementDir);
  if (!fs.existsSync(f)) return false;
  let seenHeader = false;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t.startsWith('|')) continue;
    if (/^\|[\s|:-]+\|?$/.test(t) && t.includes('-')) continue; // |---| separator
    if (!seenHeader) { seenHeader = true; continue; }           // first table row = header
    if ((t.split('|')[1] || '').trim()) return true;            // data row, non-empty first cell
  }
  return false;
}

/**
 * Phase 28 28-01 (HERM-04): delegation-receipt counts for the STATE.md
 * digest — "<N> recorded / <M> verified", derived from runs/delegations/
 * plus subagent.verify results:
 *   recorded — every receipt file under runs/delegations/
 *   verified — receipts whose agent's declared artifacts currently pass
 *              subagent.verify (one verify per distinct receipt agent);
 *              receipts whose agent can no longer be verified stay counted
 *              but never verified — the digest never fabricates progress.
 * Deterministic: a pure function of the engagement dir contents (sorted
 * file list, no clocks). Returns null when no receipts exist (the caller
 * then leaves the digest untouched — the clientlist-digest convention).
 */
function receiptsDigest(engagementDir) {
  const abs = path.resolve(engagementDir);
  const dir = path.join(abs, 'runs', 'delegations');
  let files = [];
  try {
    files = fs.readdirSync(dir)
      .filter((f) => {
        try { return fs.statSync(path.join(dir, f)).isFile(); } catch { return false; }
      })
      .sort();
  } catch {
    return null; // no runs/delegations/ dir — no receipts
  }
  if (files.length === 0) return null;
  // Receipt head shape (record() writer): plain YAML lines up to the `---`
  // body fence — the agent is read from the raw `agent:` line.
  const perAgent = new Map(); // agent name -> receipt count
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    const fence = text.indexOf('\n---\n');
    const m = (fence === -1 ? text : text.slice(0, fence)).match(/^agent: (.*)$/m);
    if (!m) continue;
    let agent = m[1].trim();
    if (agent.startsWith('"') && agent.endsWith('"')) {
      try { agent = String(JSON.parse(agent)); } catch { /* keep the raw text */ }
    }
    perAgent.set(agent, (perAgent.get(agent) || 0) + 1);
  }
  let verified = 0;
  // Lazy require: subagent pulls THIS module at load — the cycle stays at
  // call time only (the clientlist digest hook uses the same pattern).
  let verify = null;
  try { verify = require('./subagent.cjs').verify; } catch { verify = null; }
  if (verify) {
    for (const [agent, n] of perAgent) {
      try {
        const v = verify({ engagementDir: abs, agent });
        if (v && v.ok && v.verdict === 'pass') verified += n;
      } catch { /* unknown agent now — its receipts stay unverified */ }
    }
  }
  return `${files.length} recorded / ${verified} verified`;
}

/**
 * Phase 30 30-02 (LOOP-04): pending adaptive-candidate count for the STATE.md
 * digest — N = plans/PLAN-*.md whose frontmatter carries `origin: adaptive`
 * and which have NO recorded approval. Approvals state is the source of
 * truth: the count reuses approvals.approvedPlans (the SWARM-02 work-list /
 * 29-01 coverage convention) and never re-parses approval records. Plans are
 * only read for their `origin` frontmatter. Deterministic: a pure function
 * of plans/ + approvals on disk (sorted ids, no clocks). Returns null when
 * N=0 — the caller then leaves the digest untouched (the receipts/clientlist
 * absent-when-empty convention: the line is absent, never zero-printed).
 */
function adaptiveDigest(engagementDir) {
  const pending = approvals.approvedPlans(engagementDir).unapproved.filter((id) => {
    try {
      const file = path.join(paths.plansDir(engagementDir), `PLAN-${id}.md`);
      return fm.get(fs.readFileSync(file, 'utf8'), 'origin') === 'adaptive';
    } catch {
      return false; // unreadable plan — never counted (fail-closed)
    }
  });
  if (pending.length === 0) return null;
  return pending.length;
}

// The STATE.md digest key for the 30-02 line — module-private so the hook
// and any future clear logic can never drift apart on the literal string.
const ADAPTIVE_DIGEST_KEY = 'adaptive candidates awaiting approval';

function setStatus(engagementDir, status, opts = {}) {
  if (!STATUSES.includes(status)) throw new Error(`unknown status: ${status}`);
  const file = paths.stateFile(engagementDir);
  const text = fs.readFileSync(file, 'utf-8');
  const cur = fm.get(text, 'status');
  if (cur) {
    const curIdx = STATUSES.indexOf(cur);
    const nextIdx = STATUSES.indexOf(status);
    // idempotent set, exactly one step forward, or the close edge
    // delivered -> closed (engagements that skip the retest lane, ADR-021).
    // REACH-03 (v1.1): early close — close.cjs (the only caller passing
    // closeReason) may close from ANY status with a non-completed reason;
    // the public state.set-status path never passes it, so the ladder stays
    // tight for everyone else.
    const earlyClose = status === 'closed' && opts.closeReason && opts.closeReason !== 'completed';
    const closeEdge = status === 'closed' && (cur === 'delivered' || cur === 'retesting' || earlyClose);
    // v0.6 01-03 (brief 1.5 / ADR-012): the white-box lane. validated-static
    // is reached from testing or validating (static-only verification), and exits
    // to reporting (one step forward, covered below). The dynamic lane
    // (validating -> reporting) survived the insertion by being allowed
    // explicitly — the white-box stop is optional.
    const whiteBox =
      (status === 'validated-static' && (cur === 'testing' || cur === 'validating')) ||
      (cur === 'validating' && status === 'reporting');
    if (nextIdx !== curIdx && nextIdx !== curIdx + 1 && !closeEdge && !whiteBox) {
      throw new Error(`invalid transition: ${cur} -> ${status} (one step forward only)`);
    }
  }

  // ---- v0.6 01-03 item 5 (ADR-023 / brief 1.10): checkpoints-as-state ----
  // Boundary transitions REFUSE without the recorded approval frontmatter on
  // the artifact being left behind. Documented checkpoints without recorded
  // state are advisory, and agents treat advisory as optional — these gates
  // make the hard invariant ("checkpoints are hard stops") true in code.
  // Refusals name the missing approval and the command that records it.
  if (status === 'scoped') {
    // ---- v0.10 14-01 (SEED-004 / HARDEN-04): loopback-target containment gate ----
    // Fail-closed: a loopback in-scope target (localhost / ::1 / 127.0.0.0/8) can
    // never run under containment — inside pensieve-net it resolves to the toolbox
    // itself, not the real target. Reject before the engagement reaches `scoped`.
    const scope = require('./scope.cjs');
    const scopeFile = paths.scopeFile(engagementDir);
    if (fs.existsSync(scopeFile)) {
      const bad = scope.loopbackTargets(scope.parse(fs.readFileSync(scopeFile, 'utf8')));
      if (bad.length) {
        throw new Error(
          `scope gate: loopback in-scope target rejected (SEED-004/HARDEN-04) — ${bad.join(', ')} — `
          + 'join the target container to pensieve-net and scope its service name + internal port '
          + 'instead (see lab/run.sh), e.g. juice-shop:3000'
        );
      }
    }
    // Scope is finalized here: autonomous-mode engagements RECORD their
    // pre-authorization (approved_by: autonomous-mode; pre-v1.2 'yolo'
    // read-side aliases to it). No-op for other levels and when SCOPE.md
    // does not exist yet — the recon boundary below re-checks.
    approvals.autoApproveScope(engagementDir);
  }
  if (status === 'recon' && cur === 'scoped') {
    // autonomous-mode: the pre-authorization is recorded now if it was not at
    // scope time (guardrail failures refuse — the gate below then surfaces).
    approvals.autoApproveScope(engagementDir);
    if (!approvals.isApproved(engagementDir, 'scope')) {
      throw new Error(
        'checkpoint gate (ADR-023): scoped -> recon requires an approved SCOPE.md — '
        + 'record it with: pensieve-sdk approve --engagement <dir> --artifact scope --by <name>'
      );
    }
    // ---- v0.6 05-02 (BOX-02 / BOX-03): box prerequisite gate ----
    // Default-deny: the box level the scoper recorded decides which inputs the
    // engagement must carry before recon. Lazy-require config (like the other
    // gates below) to keep it off every non-recon consumer's load path.
    const config = require('./config.cjs');
    const { cfg } = config.load(engagementDir);
    if (!['white', 'gray', 'black'].includes(cfg.box)) {
      throw new Error(
        'box gate: scoped -> recon refused — box level not set in config.yaml '
        + '(run: pensieve-sdk scope.set-box <white|gray|black> --engagement <dir>)'
      );
    }
    // BOX-02: white-box needs the source/ lane, unless the operator waived it.
    if (cfg.box === 'white' && !cfg.box_source_waiver && !hasSourceDir(engagementDir)) {
      throw new Error(
        'box gate: scoped -> recon refused — white-box requires a source/ directory '
        + 'in the engagement root (add it, or waive with: '
        + 'pensieve-sdk scope.set-box white --source-waiver --engagement <dir>)'
      );
    }
    // BOX-03: gray/white need >=1 credential row in ACCOUNTS.md, unless waived.
    if ((cfg.box === 'gray' || cfg.box === 'white')
        && !cfg.box_credentials_waiver && !hasCredentialRow(engagementDir)) {
      throw new Error(
        `box gate: scoped -> recon refused — ${cfg.box}-box requires >=1 credential row `
        + 'in ACCOUNTS.md (add one, or waive with: pensieve-sdk scope.set-box '
        + `${cfg.box} --credentials-waiver <self-provision|unauthenticated-only> --engagement <dir>)`
      );
    }
  }
  if (status === 'planned' && cur === 'mapped') {
    // auto-cite gate (v0.6 01-05 / planner contract): the planner writes
    // plans/PLAN-*.md (citing pack checklist ids) and then `set-status ...
    // planned`, so the "planned" state is only ever reached AFTER every plan's
    // cited ids have been verified. Fail-closed: a plan must cite only real
    // ids from the pack it declares. (Lazy requires: checklist/packs pull in
    // frontmatter+pack parsing — keep them out of every other consumer's load path.)
    const checklistLib = require('./checklist.cjs');
    const g = checklistLib.gate(engagementDir);
    if (!g.ok) {
      throw new Error(
        'checkpoint gate (planner auto-cite): mapped -> planned refused — plan checklist ' +
        'cites must resolve to real pack ids: ' + g.errors.join('; ')
      );
    }
  }
  if (status === 'testing' && cur === 'planned') {
    // NPX-05 (v1.2): autonomous mode records the plan checkpoints here
    // (approved_by autonomous-mode; guardrail failures refuse and the gate
    // below surfaces them). semi-autonomous is a no-op — its plans go
    // through ai-approve, scope/report stay human; supervised unchanged.
    approvals.autoApprovePlans(engagementDir);
    const pending = approvals.unapprovedPlans(engagementDir);
    if (pending.length) {
      throw new Error(
        `checkpoint gate (ADR-023): planned -> testing requires every plan approved — unapproved: `
        + `${pending.map((id) => `plan:${id}`).join(', ')} `
        + '(pensieve-sdk approve --engagement <dir> --artifact plan:<id> --by <name>)'
      );
    }
  }
  if (status === 'delivered' && cur === 'reporting') {
    // lazy requires: findings/report pull in evidence/pack/cvss — keep them
    // out of the module-load path of every other state consumer.
    const findingsLib = require('./findings.cjs');
    const reportLib = require('./report.cjs');
    // NPX-05 (v1.2): autonomous mode records the report checkpoint — but the
    // mechanical gates below still have their say: the record is refused when
    // the report file is missing or a guardrail is failing, and report.verify
    // / the findings gate are NOT bypassed by it.
    approvals.autoApproveReport(engagementDir);
    const errors = [];
    const g = findingsLib.gate(engagementDir);
    if (!g.report_ready) {
      errors.push(g.total === 0
        ? 'findings gate has not passed (register is empty — a clean engagement needs findings.attest-clean with evidence ids)'
        : `findings gate has not passed (unresolved drafts: ${g.draft.join(', ')})`);
    }
    let v;
    try {
      v = reportLib.verifyReport(engagementDir);
    } catch (e) {
      v = { ok: false, error: e.message };
    }
    if (!v.ok) errors.push(`report.verify has not passed (${v.error})`);
    if (!approvals.isApproved(engagementDir, 'report')) {
      errors.push('report/REPORT.md is not approved — record it with: pensieve-sdk approve --engagement <dir> --artifact report --by <name>');
    }
    if (errors.length) {
      throw new Error(`checkpoint gate (ADR-023): reporting -> delivered refused — ${errors.join('; ')}`);
    }
  }

  const isTransition = !cur || cur !== status;
  let out = fm.set(text, 'status', status);
  out = fm.set(out, 'updated', new Date().toISOString());
  out = fm.set(out, 'next', NEXT_HINTS[status]);
  if (status === 'closed' && opts.closeReason) {
    out = fm.set(out, 'close_reason', opts.closeReason);
  }
  // Phase 19 19-02 (SC4): clientlist progress rides the STATE.md digest when
  // the engagement carries an imported client checklist — answered counts per
  // tier, refreshed on every status write. Engagements without one keep the
  // exact digest shape they had (no key added). Lazy require: clientlist
  // pulls state — keep the cycle at call time only.
  try {
    const digest = require('./clientlist.cjs').progressDigest(engagementDir);
    if (digest) out = fm.set(out, 'clientlist', digest);
  } catch {
    /* no clientlist / unreadable — digest unchanged */
  }
  // Phase 28 28-01 (HERM-04): delegation receipts ride the STATE.md digest
  // when the engagement carries recorded receipts (runs/delegations/) —
  // recorded / verified counts, refreshed on every status write, so wave
  // progress is visible without reading the raw dir. Engagements without
  // receipts keep the exact digest shape they had (no key added).
  try {
    const receipts = receiptsDigest(engagementDir);
    if (receipts) out = fm.set(out, 'receipts', receipts);
  } catch {
    /* unreadable receipts — digest unchanged */
  }
  // Phase 30 30-02 (LOOP-04): pending adaptive candidates ride the STATE.md
  // digest — `adaptive candidates awaiting approval: N`, N = plans/PLAN-*.md
  // with frontmatter origin: adaptive and NO recorded approval (approvals
  // state is the source of truth — adaptiveDigest reuses approvedPlans).
  // Absent when zero (the receipts/clientlist absent-when-empty rule) — and
  // unlike those monotonic counters, a line written by an earlier status
  // write is REMOVED once the pending set clears: approve one -> N-1,
  // approve all -> gone (the 30-02 transition truth).
  try {
    const adaptive = adaptiveDigest(engagementDir);
    if (adaptive !== null) {
      out = fm.set(out, ADAPTIVE_DIGEST_KEY, adaptive);
    } else if (fm.get(out, ADAPTIVE_DIGEST_KEY) !== undefined) {
      const { data, body } = fm.parse(out);
      delete data[ADAPTIVE_DIGEST_KEY];
      out = fm.stringify(data, body);
    }
  } catch {
    /* unreadable plans — digest unchanged */
  }
  if (isTransition) {
    // checkpoint id: monotonic per transition; mirrored into frontmatter + history
    const checkpoint = nextCheckpoint(engagementDir);
    out = fm.set(out, 'checkpoint', checkpoint);
    fs.writeFileSync(file, out);
    appendHistory(engagementDir, { checkpoint, from: cur || null, to: status, at: new Date().toISOString() });
  } else {
    fs.writeFileSync(file, out);
  }
  return status;
}

function stateFile(engagementDir) {
  return paths.stateFile(engagementDir);
}

function readStatus(engagementDir) {
  const text = fs.readFileSync(stateFile(engagementDir), 'utf8');
  const status = fm.get(text, 'status');
  // fail-closed (v0.6 01-02, brief 1.2): STATE.md is the engagement ground
  // truth — a missing status frontmatter means human damage, NOT a fresh
  // engagement. Never silently default to 'initialized'; point at state.sync.
  if (status == null || status === '') {
    throw new Error(
      'STATE.md is missing its status frontmatter (fail-closed: STATE.md is the ground truth) — '
      + 'repair it with: pensieve-sdk state.sync --engagement <dir>'
    );
  }
  return status;
}

/**
 * sync(engagementDir) — reattach/repair STATE.md frontmatter WITHOUT touching
 * the human-written body below it (byte-for-byte). Status resolution order:
 *   1. a valid status already in the frontmatter wins (sync refreshes, never
 *      resets the ladder);
 *   2. the registry entry for this path (entry.status, or 'closed' when the
 *      entry carries close.cjs's closed_at stamp);
 *   3. 'initialized'.
 * Tolerant by design: split never throws and unparseable yaml is rebuilt —
 * this command exists precisely for STATE.md files other commands reject.
 */
function sync(engagementDir) {
  if (!engagementDir) throw new Error('state.sync requires --engagement <dir>');
  const root = path.resolve(engagementDir);
  const file = stateFile(root);
  if (!fs.existsSync(file)) {
    throw new Error('no STATE.md at the engagement root — nothing to sync (run init first)');
  }
  const text = fs.readFileSync(file, 'utf8');
  const { yaml, body } = fm.split(text);
  let data = {};
  let corrupted = false;
  if (yaml !== null) {
    try { data = fm.parseYaml(yaml); } catch { corrupted = true; data = {}; }
  }
  const hasValidStatus = !corrupted && typeof data.status === 'string' && STATUSES.includes(data.status);

  let status; let source;
  if (hasValidStatus) {
    status = data.status; source = 'frontmatter';
  } else {
    const reg = readRegistry();
    const entry = Object.values(reg).find((e) => e && e.path && path.resolve(e.path) === root);
    if (entry && typeof entry.status === 'string' && STATUSES.includes(entry.status)) {
      status = entry.status; source = 'registry';
    } else if (entry && entry.closed_at) {
      status = 'closed'; source = 'registry';
    } else {
      status = 'initialized'; source = 'default';
    }
  }

  const merged = { ...data, status, updated: new Date().toISOString(), next: NEXT_HINTS[status] };
  fs.writeFileSync(file, fm.stringify(merged, body));
  return { file, status, source, repaired: !hasValidStatus };
}

/**
 * pause/resume (continue-here.md): pausing is a NOTE, not a status — the
 * status machine's truth does not move because a human stepped away.
 */
function pause(engagementDir, note) {
  const status = readStatus(engagementDir);
  const body = [
    '---',
    `paused: ${new Date().toISOString()}`,
    `status: ${status}`,
    '---',
    '',
    '# Continue here',
    '',
    `Status when paused: **${status}**`,
    `Next: ${NEXT_HINTS[status]}`,
    '',
    note ? `Note: ${note}` : '',
    '',
  ].join('\n');
  const file = paths.continueHereFile(engagementDir);
  fs.writeFileSync(file, body);
  return file;
}

function resumeInfo(engagementDir) {
  const status = readStatus(engagementDir);
  const chFile = paths.continueHereFile(engagementDir);
  let checkpoint = null;
  try {
    const c = fm.get(fs.readFileSync(stateFile(engagementDir), 'utf8'), 'checkpoint');
    checkpoint = typeof c === 'number' ? c : (parseInt(c, 10) || null);
  } catch { checkpoint = null; }
  return {
    status,
    checkpoint,
    next: NEXT_HINTS[status] || null,
    continue_here: fs.existsSync(chFile) ? fs.readFileSync(chFile, 'utf8') : null,
  };
}

/**
 * prune() — registry hygiene (v0.6 01-02, brief 1.9): drop entries whose
 * engagement dir no longer exists on disk, UNLESS the entry carries
 * close.cjs's closed_at stamp — closed records are the archive and survive
 * their directories. Reports both lists.
 */
function prune() {
  const reg = readRegistry();
  const kept = {};
  const dropped = [];
  const keptClosed = [];
  for (const [id, e] of Object.entries(reg)) {
    const exists = e && typeof e.path === 'string' && fs.existsSync(e.path);
    if (exists) { kept[id] = e; continue; }
    if (e && e.closed_at) { kept[id] = e; keptClosed.push(id); continue; }
    dropped.push(id);
  }
  writeRegistry(kept);
  return { dropped, kept_closed: keptClosed, remaining: Object.keys(kept).length };
}

module.exports = { register, list, current, isEngagement, setStatus, sync, prune, pause, resumeInfo, readStatus, readHistory, nextCheckpoint, historyFile, STATUSES, NEXT_HINTS, pensieveHome };
