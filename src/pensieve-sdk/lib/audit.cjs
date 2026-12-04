'use strict';
/**
 * audit.cjs — deterministic engagement compliance report (v0.6 03-01,
 * VIZ-01 + VIZ-02 / brief 3.1–3.2).
 *
 * Drift today is INVISIBLE: a 20260925-style engagement can sit at
 * REVIEW-READY with an empty gate and an empty ledger and nothing notices.
 * This module makes protocol drift one command away. It composes the sdk
 * libraries (state / findings / evidence / report / approvals / env naming)
 * and never reimplements their logic; every check returns
 * { name, ok, detail } and the envelope data is { ok, checks, drift } where
 * drift is the list of failed check names.
 *
 * Checks:
 *   state-frontmatter      STATE.md frontmatter parses; status in STATUSES
 *   status-ladder          status consistent with artifacts present
 *                          (findings before testing / a compiled report
 *                          before reporting = drift)
 *   findings-index-sync    findings/INDEX.md rows match the F-*.md register
 *                          (ids, statuses, severities)
 *   evidence-ledger        every evidence/raw/ artifact ledgered, every
 *                          ledger record intact, hash chain verifies (ADR-016)
 *   report-freshness       compiled report passes report.verify (placeholders
 *                          + findings table vs register)
 *   approvals-consistency  ADR-023: status past a boundary implies the
 *                          corresponding recorded approval exists
 *   env-running-idle       VIZ-02: compose stack up while the engagement is
 *                          in an idle lane (running-stack-with-idle-status)
 *
 * audit() never throws on damaged engagements — damage IS the drift it
 * exists to report (a stripped STATE.md is a failed check, not a crash).
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const state = require('./state.cjs');
const findings = require('./findings.cjs');
const evidence = require('./evidence.cjs');
const report = require('./report.cjs');
const approvals = require('./approvals.cjs');
const ids = require('./ids.cjs');

// Lanes where the compose stack has no business running: before recon (env
// comes up at /pensieve-recon) and after delivery/close (retest re-enters an
// active lane). "idle/paused" in brief 3.2 maps to these statuses — pause
// itself is a note, not a status (state.cjs), so a paused engagement keeps
// its underlying status and is judged by it.
const IDLE_STATUSES = new Set(['initialized', 'scoped', 'delivered', 'closed']);

const REPORT_FILES_RE = /^(EXEC|RETEST|REPORT)\.md$/;

/** status from STATE.md frontmatter, or null when missing/invalid. */
function readStatusLoose(dir) {
  let text;
  try {
    text = fs.readFileSync(paths.stateFile(dir), 'utf8');
  } catch {
    return null;
  }
  const { yaml } = fm.split(text);
  if (yaml === null) return null;
  let data;
  try {
    data = fm.parseYaml(yaml);
  } catch {
    return null;
  }
  return typeof data.status === 'string' && data.status ? data.status : null;
}

function checkStateFrontmatter(dir) {
  const name = 'state-frontmatter';
  const file = paths.stateFile(dir);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { name, ok: false, detail: 'STATE.md missing at the engagement root — repair with: pensieve-sdk state.sync --engagement <dir>' };
  }
  const { yaml } = fm.split(text);
  if (yaml === null) {
    return { name, ok: false, detail: 'STATE.md has no frontmatter block (fail-closed ground truth, brief 1.2) — repair with: pensieve-sdk state.sync --engagement <dir>' };
  }
  let data;
  try {
    data = fm.parseYaml(yaml);
  } catch (e) {
    return { name, ok: false, detail: `STATE.md frontmatter unparseable (${e.message}) — repair with: pensieve-sdk state.sync --engagement <dir>` };
  }
  if (typeof data.status !== 'string' || !data.status) {
    return { name, ok: false, detail: 'STATE.md frontmatter has no status field — repair with: pensieve-sdk state.sync --engagement <dir>' };
  }
  if (!state.STATUSES.includes(data.status)) {
    return { name, ok: false, detail: `status "${data.status}" is not in STATUSES (${state.STATUSES.join(' | ')}) — human hand-edit; repair with state.sync or state.set-status` };
  }
  return { name, ok: true, detail: `frontmatter valid; status: ${data.status}` };
}

function checkStatusLadder(dir, status) {
  const name = 'status-ladder';
  if (!status || !state.STATUSES.includes(status)) {
    return { name, ok: false, detail: 'cannot evaluate — status missing/invalid (see state-frontmatter)' };
  }
  const idx = state.STATUSES.indexOf(status);
  const problems = [];
  const rows = findings.list(dir);
  if (rows.length && idx < state.STATUSES.indexOf('testing')) {
    problems.push(
      `${rows.length} finding(s) registered (${rows.map((r) => r.id).join(', ')}) while status is "${status}" `
      + '(findings arrive at testing — walk the ladder with state.set-status, recording checkpoints)'
    );
  }
  const rd = paths.reportDir(dir);
  const compiled = fs.existsSync(rd) ? fs.readdirSync(rd).filter((f) => REPORT_FILES_RE.test(f)) : [];
  if (compiled.length && idx < state.STATUSES.indexOf('reporting')) {
    problems.push(
      `compiled report present (${compiled.join(', ')}) while status is "${status}" (report compiles at reporting)`
    );
  }
  return problems.length
    ? { name, ok: false, detail: problems.join('; ') }
    : { name, ok: true, detail: `status "${status}" consistent with the artifacts present` };
}

function checkFindingsIndex(dir) {
  const name = 'findings-index-sync';
  const rows = findings.list(dir);   // ground truth: the F-*.md register files
  const indexFile = paths.findingsIndex(dir);
  if (!fs.existsSync(indexFile)) {
    return rows.length
      ? { name, ok: false, detail: `findings/INDEX.md is missing but ${rows.length} register file(s) exist (${rows.map((r) => r.id).join(', ')}) — re-run findings.add/status to rebuild it` }
      : { name, ok: true, detail: 'empty register; no index required' };
  }
  const indexRows = report.parseFindingsRows(fs.readFileSync(indexFile, 'utf8'));
  const byIdIndex = new Map(indexRows.map((r) => [r.id, r]));
  const byIdRegister = new Map(rows.map((r) => [r.id, r]));
  const problems = [];
  for (const r of rows) {
    const ix = byIdIndex.get(r.id);
    if (!ix) { problems.push(`INDEX.md is missing register finding ${r.id}`); continue; }
    if (String(ix.status) !== String(r.status)) {
      problems.push(`${r.id} status diverges: index="${ix.status}" register="${r.status}"`);
    }
    if (String(ix.severity) !== String(r.severity)) {
      problems.push(`${r.id} severity diverges: index="${ix.severity}" register="${r.severity}"`);
    }
  }
  for (const ix of indexRows) {
    if (!byIdRegister.has(ix.id)) {
      problems.push(`INDEX.md lists ${ix.id} which has no F-*.md register file`);
    }
  }
  return problems.length
    ? { name, ok: false, detail: problems.join('; ') }
    : { name, ok: true, detail: `INDEX.md in sync with the register (${rows.length} finding(s))` };
}

function checkEvidence(dir) {
  const name = 'evidence-ledger';
  const rawDir = paths.evidenceRawDir(dir);
  const rawFiles = fs.existsSync(rawDir)
    ? fs.readdirSync(rawDir).filter((f) => fs.statSync(path.join(rawDir, f)).isFile())
    : [];
  const records = evidence.readIndex(dir);
  const ledgeredNames = new Set(records.map((r) => path.basename(r.path || '')));
  const problems = [];

  const unledgered = rawFiles.filter((f) => !ledgeredNames.has(f));
  if (unledgered.length) {
    problems.push(`unledgered raw artifact(s): ${unledgered.join(', ')} — every evidence/raw/ file must enter via evidence.put (hand-copied files break the chain of custody)`);
  }
  for (const r of records) {
    const v = evidence.verify(dir, r.id);
    if (!v.ok) problems.push(`ledger record ${r.id}: ${v.reason}`);
  }
  const chain = evidence.verifyChain(dir);
  if (!chain.ok) {
    problems.push(`evidence chain broken (ADR-016): ${chain.reason} (at seq ${chain.broken_at})`);
  }
  return problems.length
    ? { name, ok: false, detail: problems.join('; ') }
    : { name, ok: true, detail: `${records.length} ledger record(s), raw/ fully ledgered, chain verifies` };
}

function checkReportFreshness(dir) {
  const name = 'report-freshness';
  const rd = paths.reportDir(dir);
  const compiled = fs.existsSync(rd) ? fs.readdirSync(rd).filter((f) => /^(REPORT|EXEC)\.md$/.test(f)) : [];
  if (!compiled.length) {
    return { name, ok: true, detail: 'no compiled report — nothing to go stale' };
  }
  let v;
  try {
    v = report.verifyReport(dir);
  } catch (e) {
    return { name, ok: false, detail: `report.verify could not run: ${e.message}` };
  }
  return v.ok
    ? { name, ok: true, detail: `report in sync with the register (${v.checks.findings.report} row(s)); no unfilled placeholders` }
    : { name, ok: false, detail: `stale/inconsistent report (${compiled.join(', ')}): ${v.error}` };
}

function checkApprovals(dir, status) {
  const name = 'approvals-consistency';
  if (!status || !state.STATUSES.includes(status)) {
    return { name, ok: false, detail: 'cannot evaluate — status missing/invalid (see state-frontmatter)' };
  }
  const idx = state.STATUSES.indexOf(status);
  const problems = [];
  if (idx >= state.STATUSES.indexOf('recon') && !approvals.isApproved(dir, 'scope')) {
    problems.push(
      `status "${status}" is past the scope boundary but SCOPE.md has no recorded approval (ADR-023) — `
      + 'record it with: pensieve-sdk approve --engagement <dir> --artifact scope --by <name>'
    );
  }
  if (idx >= state.STATUSES.indexOf('testing')) {
    const pending = approvals.unapprovedPlans(dir);
    if (pending.length) {
      problems.push(
        `status "${status}" is past the plan boundary but unapproved plan(s) remain: ${pending.map((id) => `plan:${id}`).join(', ')} — `
        + 'pensieve-sdk approve --engagement <dir> --artifact plan:<id> --by <name>'
      );
    }
  }
  if (idx >= state.STATUSES.indexOf('delivered') && !approvals.isApproved(dir, 'report')) {
    problems.push(
      `status "${status}" is past the report boundary but report/REPORT.md has no recorded approval (ADR-023) — `
      + 'pensieve-sdk approve --engagement <dir> --artifact report --by <name>'
    );
  }
  return problems.length
    ? { name, ok: false, detail: problems.join('; ') }
    : { name, ok: true, detail: `recorded approvals consistent with status "${status}"` };
}

/** default stack-running probe: docker ps filtered by the compose project. */
function defaultIsRunning(dir) {
  const project = ids.composeProjectName(dir);
  try {
    const r = spawnSync('docker', ['ps', '--filter', `name=${project}-`, '--format', '{{.Names}}'], { encoding: 'utf8' });
    return (r.stdout || '').split('\n').some((n) => n.startsWith(`${project}-`));
  } catch {
    return false;   // docker absent: nothing can be running
  }
}

function checkEnvRunningIdle(dir, status, isRunning) {
  const name = 'env-running-idle';
  if (!status || !state.STATUSES.includes(status)) {
    return { name, ok: false, detail: 'cannot evaluate — status missing/invalid (see state-frontmatter)' };
  }
  if (!IDLE_STATUSES.has(status)) {
    return { name, ok: true, detail: `status "${status}" is an active lane — a running stack is legitimate` };
  }
  if (isRunning(dir)) {
    return {
      name, ok: false,
      detail: `running-stack-with-idle-status: the compose stack is up while status is "${status}" — `
        + 'env.down when testing is done (VIZ-02: an idle engagement with a live stack burns resources and widens the attack surface)',
    };
  }
  return { name, ok: true, detail: `status "${status}" and the stack is down` };
}

/**
 * audit(engagementDir, deps) — run every check, return the compliance report.
 * deps.isRunning (optional) overrides the docker probe (tests inject it).
 * Never throws on damaged engagements: damage is a failed check.
 */
function audit(engagementDir, deps = {}) {
  const dir = engagementDir;
  const isRunning = deps.isRunning || defaultIsRunning;
  const status = readStatusLoose(dir);
  const checks = [
    checkStateFrontmatter(dir),
    checkStatusLadder(dir, status),
    checkFindingsIndex(dir),
    checkEvidence(dir),
    checkReportFreshness(dir),
    checkApprovals(dir, status),
    checkEnvRunningIdle(dir, status, isRunning),
  ];
  const drift = checks.filter((c) => !c.ok).map((c) => c.name);
  return { ok: drift.length === 0, checks, drift };
}

module.exports = { audit, IDLE_STATUSES };
