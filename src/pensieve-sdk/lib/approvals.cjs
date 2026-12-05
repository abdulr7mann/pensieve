'use strict';
/**
 * approvals.cjs — checkpoints recorded as artifact frontmatter (v0.6 01-03
 * item 5, ADR-023 / brief 1.10; extends ADR-009).
 *
 * ADR-009 put human checkpoints at loop boundaries but never said where the
 * CHECKPOINT OUTCOME lives — agents proceeded while PLAN headers still read
 * "pending human approval". This module makes the checkpoint machine-readable:
 * `approved: true` + `approved_by: <name>` + `approved_at: <ISO8601>` written
 * INTO the frontmatter of the artifact being approved, by this deterministic
 * writer (humans never hand-edit frontmatter; hand-edits are exactly what
 * broke STATE.md).
 *
 * Artifact keys:
 *   scope     -> SCOPE.md
 *   plan:<id> -> plans/PLAN-<id>.md
 *   report    -> report/REPORT.md
 *
 * state.setStatus refuses the boundary transitions (scoped->recon,
 * planned->testing, reporting->delivered) without these fields. yolo
 * engagements do NOT skip boundary approvals (ADR-009: "checkpoints at
 * boundaries, never skipped") — they RECORD the scope approval via
 * autoApproveScope (by 'owner-yolo-preauthorized'); plan/report approvals
 * stay explicit.
 */

const fs = require('node:fs');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const config = require('./config.cjs');
const scope = require('./scope.cjs');

const YOLO_PREAUTHORIZED_BY = 'owner-yolo-preauthorized';
// NPX-05 (v1.2): autonomous-mode provenance. Full walk-away means the
// checkpoint is still RECORDED — with this name — so the audit trail always
// shows WHICH mode approved what. The pre-v1.2 'yolo' vocabulary read-side
// aliases to autonomous (config.cjs), so old engagements flow through here.
const AUTONOMOUS_MODE_BY = 'autonomous-mode';

/**
 * Resolve an artifact key to its file. Returns { file } or { error }.
 * plan:<id> ids are restricted to [A-Za-z0-9-] — the id becomes a filename,
 * so path separators / traversal are never accepted.
 */
function artifactPath(engagementDir, artifact) {
  if (typeof artifact !== 'string' || !artifact.trim()) {
    return { error: 'approve requires an artifact: scope | liveness | plan:<id> | report' };
  }
  const a = artifact.trim();
  if (a === 'scope') return { file: paths.scopeFile(engagementDir) };
  // REACH-02 (v1.1): the unreachable-override checkpoint — the human records
  // the decision to continue past an unreachable liveness verdict ON the
  // verdict artifact itself (recon/LIVENESS.md).
  if (a === 'liveness') return { file: path.join(paths.reconDir(engagementDir), 'LIVENESS.md') };
  if (a === 'report') return { file: path.join(paths.reportDir(engagementDir), 'REPORT.md') };
  const m = /^plan:([A-Za-z0-9-]+)$/.exec(a);
  if (m) return { file: path.join(paths.plansDir(engagementDir), `PLAN-${m[1]}.md`) };
  return { error: `unsupported artifact: ${a} (expected scope, liveness, plan:<id>, or report)` };
}

/**
 * approve(dir, { artifact, by }) — write the checkpoint frontmatter onto the
 * artifact. Idempotent: re-approving updates approved_by/approved_at in place
 * (exactly one approved key, never a duplicate) and preserves every other
 * frontmatter field plus the body.
 *
 * Returns a JSON-style envelope { ok, error, data } — approval refusal is a
 * normal outcome, not an exception.
 */
function approve(engagementDir, { artifact, by } = {}) {
  if (!engagementDir) {
    return { ok: false, error: 'approve requires an engagement dir', data: null };
  }
  const resolved = artifactPath(engagementDir, artifact);
  if (resolved.error) return { ok: false, error: resolved.error, data: null };
  if (typeof by !== 'string' || !by.trim()) {
    return { ok: false, error: 'approve requires --by <name> — a checkpoint without a named approver is not a checkpoint', data: null };
  }
  const file = resolved.file;
  if (!fs.existsSync(file)) {
    return { ok: false, error: `cannot approve ${artifact}: the artifact file does not exist (${path.basename(file)}) — write the artifact before recording its checkpoint`, data: null };
  }
  // v0.10 14-01 (SEED-004 / HARDEN-04): fail-closed on a loopback in-scope target
  // at the second scope-finalization choke point (defense in depth). Reuses the
  // shared scope.loopbackTargets predicate — the gate is not duplicated.
  if (artifact && artifact.trim() === 'scope') {
    const bad = scope.loopbackTargets(scope.parse(fs.readFileSync(file, 'utf8')));
    if (bad.length) {
      return { ok: false, error:
        `cannot approve scope: loopback in-scope target rejected (SEED-004/HARDEN-04) — ${bad.join(', ')} — `
        + 'join the target container to pensieve-net and scope its service name + internal port '
        + 'instead (see lab/run.sh), e.g. juice-shop:3000', data: null };
    }
  }
  const at = new Date().toISOString();
  let out = fm.set(fs.readFileSync(file, 'utf8'), 'approved', true);
  out = fm.set(out, 'approved_by', by.trim());
  out = fm.set(out, 'approved_at', at);
  fs.writeFileSync(file, out);
  return { ok: true, error: null, data: { artifact: artifact.trim(), file, approved: true, approved_by: by.trim(), approved_at: at } };
}

/** isApproved(dir, artifact) — boolean; false for unknown keys/missing files. */
function isApproved(engagementDir, artifact) {
  const resolved = artifactPath(engagementDir, artifact);
  if (resolved.error) return false;
  try {
    return fm.get(fs.readFileSync(resolved.file, 'utf8'), 'approved') === true;
  } catch {
    return false;
  }
}

/** planIds(dir) — sorted ids of every plans/PLAN-*.md ([] when no plans dir). */
function planIds(engagementDir) {
  const dir = paths.plansDir(engagementDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .map((f) => /^PLAN-([A-Za-z0-9-]+)\.md$/.exec(f))
    .filter(Boolean)
    .map((m) => m[1])
    .sort();
}

/** unapprovedPlans(dir) — ids of PLAN-*.md files without the checkpoint. */
function unapprovedPlans(engagementDir) {
  return planIds(engagementDir).filter((id) => !isApproved(engagementDir, `plan:${id}`));
}

/**
 * approvedPlans(dir) — SWARM-02 swarm work-list: { approved, unapproved, total }.
 * `approved` = planIds filtered by isApproved('plan:<id>'); `unapproved` = the rest.
 * This is a convenience list for the test swarm, NOT the ROE gate — the real gate
 * is the planned->testing state transition (state.cjs), which already refuses to
 * advance while any plan is unapproved. This query cannot widen what runs.
 */
function approvedPlans(engagementDir) {
  const all = planIds(engagementDir);
  const approved = all.filter((id) => isApproved(engagementDir, `plan:${id}`));
  return { approved, unapproved: all.filter((id) => !approved.includes(id)), total: all.length };
}

/**
 * allApproved(dir, artifactType) — 'plans' requires EVERY plans/PLAN-*.md to
 * be approved (vacuously true with zero plans); 'scope'/'report' delegate to
 * isApproved.
 */
function allApproved(engagementDir, artifactType) {
  if (artifactType === 'plans') return unapprovedPlans(engagementDir).length === 0;
  if (artifactType === 'scope' || artifactType === 'report') return isApproved(engagementDir, artifactType);
  return false;
}

/**
 * approvalGate(dir) — { ok, errors[] } across all checkpoint artifacts;
 * every error names the missing approval and the command that records it.
 */
function approvalGate(engagementDir) {
  const errors = [];
  if (!fs.existsSync(paths.scopeFile(engagementDir))) {
    errors.push('SCOPE.md is missing — write the scope, then record the checkpoint: pensieve-sdk approve --engagement <dir> --artifact scope --by <name>');
  } else if (!isApproved(engagementDir, 'scope')) {
    errors.push('SCOPE.md is not approved — record the checkpoint: pensieve-sdk approve --engagement <dir> --artifact scope --by <name>');
  }
  const pending = unapprovedPlans(engagementDir);
  if (pending.length) {
    errors.push(`unapproved plan(s): ${pending.map((id) => `plan:${id}`).join(', ')} — every plans/PLAN-*.md needs the checkpoint: pensieve-sdk approve --engagement <dir> --artifact plan:<id> --by <name>`);
  }
  const reportFile = path.join(paths.reportDir(engagementDir), 'REPORT.md');
  if (!fs.existsSync(reportFile)) {
    errors.push('report/REPORT.md is missing — compile the report, then record the checkpoint: pensieve-sdk approve --engagement <dir> --artifact report --by <name>');
  } else if (!isApproved(engagementDir, 'report')) {
    errors.push('report/REPORT.md is not approved — record the checkpoint: pensieve-sdk approve --engagement <dir> --artifact report --by <name>');
  }
  return { ok: errors.length === 0, errors };
}

/**
 * autoRecord(dir, artifact) — NPX-05 (v1.2) autonomous-mode checkpoint
 * recording. FULL WALK-AWAY, with the two things that keep it honest:
 *
 *  1. RECORDED, never skipped: approved_by autonomous-mode is written onto
 *     the artifact, so every audit trail shows the mode that approved it.
 *  2. BLOCKERS STILL STOP: any failed guardrail (account gap, ROE
 *     violation/HUMAN NEEDED, hard-stop WAF alert) refuses the
 *     auto-record — the boundary gate then refuses and the agent surfaces
 *     it. A missing artifact file refuses too (the report must be compiled
 *     before its checkpoint can exist). Autonomy is not silence.
 *
 * aiApprove's confidence floor does NOT apply here: the human chose
 * walk-away; guardrails are the objective safety checks that remain.
 */
function autoRecord(engagementDir, artifact) {
  const resolved = artifactPath(engagementDir, artifact);
  if (resolved.error) return { ok: false, error: resolved.error, data: null };
  if (!fs.existsSync(resolved.file)) {
    return { ok: true, error: null, data: { artifact, auto_approved: false, blocked: ['artifact does not exist — write it before its checkpoint'] } };
  }
  const failed = guardrails(engagementDir).filter((g) => !g.ok);
  if (failed.length) {
    return {
      ok: true, error: null,
      data: { artifact, auto_approved: false, blocked: failed.map((g) => `${g.name}: ${g.reason}`) },
    };
  }
  const r = approve(engagementDir, { artifact, by: AUTONOMOUS_MODE_BY });
  if (!r.ok) return r;
  return { ok: true, error: null, data: { ...r.data, auto_approved: true, autonomy: 'autonomous' } };
}

/**
 * autoApproveScope(dir) — NPX-05: autonomy: autonomous (formerly yolo)
 * pre-authorizes WITHIN scope/payload limits, so the SCOPE checkpoint is
 * recorded automatically — RECORDED, never skipped, and refused when a
 * guardrail is failing. Other levels are a no-op: supervised keeps the
 * human checkpoint; semi-autonomous keeps scope human too (only plans go
 * through the AI approver). Idempotent.
 *
 * autonomy is read from the engagement config (config.yaml via config.load),
 * the same source of truth every other dial uses — never from STATE.md.
 */
function autoApproveScope(engagementDir) {
  const { cfg } = config.load(engagementDir);
  if (cfg.autonomy !== 'autonomous') {
    return { ok: true, error: null, data: { auto_approved: false, autonomy: cfg.autonomy } };
  }
  const r = autoRecord(engagementDir, 'scope');
  if (!r.ok) return r;
  return { ok: true, error: null, data: { ...r.data, auto_approved: r.data.auto_approved, autonomy: 'autonomous' } };
}

/**
 * autoApprovePlans(dir) — NPX-05: autonomous mode records the plan
 * checkpoints (approved_by autonomous-mode) for every UNapproved plan.
 * semi-autonomous is a NO-OP by design: its plans go through aiApprove
 * (guardrails + confidence floor), and scope/report stay human. supervised
 * is a no-op. Mechanical gates untouched: plans that do not exist are not
 * created; guardrail failures block and surface.
 */
function autoApprovePlans(engagementDir) {
  const { cfg } = config.load(engagementDir);
  if (cfg.autonomy !== 'autonomous') {
    return { ok: true, error: null, data: { auto_approved: false, autonomy: cfg.autonomy, stamped: [], blocked: [] } };
  }
  const stamped = [];
  const blocked = [];
  for (const id of unapprovedPlans(engagementDir)) {
    const r = autoRecord(engagementDir, `plan:${id}`);
    if (!r.ok) return r;
    if (r.data.auto_approved) stamped.push(`plan:${id}`);
    else blocked.push({ plan: `plan:${id}`, blocked: r.data.blocked });
  }
  return { ok: true, error: null, data: { auto_approved: stamped.length > 0, autonomy: 'autonomous', stamped, blocked } };
}

/**
 * autoApproveReport(dir) — NPX-05: autonomous mode records the report
 * checkpoint. The report must EXIST (report.compile ran) and the
 * guardrails must be clean — report.verify itself is a separate,
 * untouched mechanical gate at the reporting->delivered boundary.
 */
function autoApproveReport(engagementDir) {
  const { cfg } = config.load(engagementDir);
  if (cfg.autonomy !== 'autonomous') {
    return { ok: true, error: null, data: { auto_approved: false, autonomy: cfg.autonomy } };
  }
  const r = autoRecord(engagementDir, 'report');
  if (!r.ok) return r;
  return { ok: true, error: null, data: { ...r.data, auto_approved: r.data.auto_approved, autonomy: 'autonomous' } };
}

/* ---- AI-as-approver (v0.6 05-04 / ADR-024) ----
 * The AI is the approver of record: it records a verdict + confidence +
 * reasoning + cited evidence. The checkpoint is auto-accepted ONLY inside the
 * guardrails; a low confidence OR any failed guardrail -> verdict 'escalate'
 * (## HUMAN NEEDED) and the checkpoint is NOT recorded. The human stays the
 * exception handler via the existing approve() command.
 *
 * The confidence floor is the AI's self-assessment; the guardrails are the
 * objective safety checks. Together they make this NOT a blind auto-approve:
 * a rubber stamp (empty reasoning / no evidence) is refused outright.
 */
const AI_CONFIDENCE_FLOOR = 0.8;

/** floorFrom(cfg) — the engagement's AI-approval confidence floor: the
 * ai_confidence_floor dial (config.yaml / PENSIEVE_AI_CONFIDENCE_FLOOR) when it
 * is a valid number in [0,1], else the AI_CONFIDENCE_FLOOR default. */
function floorFrom(cfg) {
  const v = parseFloat(cfg && cfg.ai_confidence_floor);
  return (!Number.isNaN(v) && v >= 0 && v <= 1) ? v : AI_CONFIDENCE_FLOOR;
}

function guardrailScope(engagementDir) {
  const f = paths.scopeFile(engagementDir);
  if (!fs.existsSync(f)) return { name: 'scope', ok: false, reason: 'SCOPE.md missing' };
  const ast = scope.parse(fs.readFileSync(f, 'utf8'));
  if (!ast.assets.length) return { name: 'scope', ok: false, reason: 'SCOPE.md declares no in-scope assets' };
  return { name: 'scope', ok: true, reason: `${ast.assets.length} in-scope asset(s)` };
}

function guardrailAccounts(engagementDir) {
  const f = paths.accountsFile(engagementDir);
  if (!fs.existsSync(f)) return { name: 'accounts', ok: true, reason: 'no ACCOUNTS.md (unauthenticated scope)' };
  if (/##\s*HUMAN NEEDED/i.test(fs.readFileSync(f, 'utf8'))) {
    return { name: 'accounts', ok: false, reason: 'ACCOUNTS.md has an open ## HUMAN NEEDED (account gap)' };
  }
  return { name: 'accounts', ok: true, reason: 'no account gap' };
}

function guardrailRoe(engagementDir) {
  const f = paths.resolve(engagementDir, 'ROE.md');
  if (!fs.existsSync(f)) return { name: 'roe', ok: false, reason: 'ROE.md missing (no authorization reference)' };
  const text = fs.readFileSync(f, 'utf8');
  if (/##\s*HUMAN NEEDED/i.test(text) || /violation:\s*open/i.test(text)) {
    return { name: 'roe', ok: false, reason: 'ROE has an open violation / HUMAN NEEDED marker' };
  }
  return { name: 'roe', ok: true, reason: 'ROE clean' };
}

function guardrailWaf(engagementDir) {
  const f = path.join(paths.envDir(engagementDir), 'waf-alerts.log');
  if (!fs.existsSync(f)) return { name: 'waf', ok: true, reason: 'no WAF alerts recorded' };
  const hard = fs.readFileSync(f, 'utf8').split('\n').filter((l) => /\[(waf_blocking|origin_overload)\]/.test(l));
  if (hard.length) return { name: 'waf', ok: false, reason: `${hard.length} hard-stop WAF/tripwire alert(s) recorded` };
  return { name: 'waf', ok: true, reason: 'no hard-stop WAF/tripwire alerts' };
}

function guardrails(engagementDir) {
  return [guardrailScope(engagementDir), guardrailAccounts(engagementDir), guardrailRoe(engagementDir), guardrailWaf(engagementDir)];
}

function escalateHuman(engagementDir, { artifact, by, confidence, reasons, reasoning, at }) {
  const f = path.join(path.resolve(engagementDir), 'HUMAN-NEEDED.md');
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, '# Human needed\n\n_AI-approval escalations (v0.6 05-04): the AI approver deferred these to a human._\n');
  }
  const block = [
    '',
    `## ${at} — ai-approve ${artifact} (escalate)`,
    `- approver: ${by}`,
    `- confidence: ${confidence}`,
    `- failed guardrails / floor: ${reasons.join('; ')}`,
    `- reasoning: ${reasoning}`,
    `- action: human reviews, then records the checkpoint: pensieve-sdk approve --engagement <dir> --artifact ${artifact} --by <name>`,
    '',
  ].join('\n');
  fs.appendFileSync(f, block);
}

/**
 * aiApprove(engagementDir, {artifact, by, confidence, reasoning, evidence}) ->
 * { ok, error, data }. data.verdict is 'approved' (checkpoint recorded) or
 * 'escalate' (deferred to a human; checkpoint NOT recorded).
 */
function aiApprove(engagementDir, { artifact, by, confidence, reasoning, evidence } = {}) {
  if (!engagementDir) return { ok: false, error: 'ai-approve requires an engagement dir', data: null };
  const resolved = artifactPath(engagementDir, artifact);
  if (resolved.error) return { ok: false, error: resolved.error, data: null };
  if (typeof by !== 'string' || !by.trim()) return { ok: false, error: 'ai-approve requires --by <agent> — the approver of record', data: null };
  if (!fs.existsSync(resolved.file)) return { ok: false, error: `cannot approve ${artifact}: the artifact file does not exist — write it first`, data: null };
  if (typeof reasoning !== 'string' || !reasoning.trim()) return { ok: false, error: 'ai-approve requires --reasoning "<why this is safe to approve>" — a verdict without reasoning is a rubber stamp', data: null };
  const ev = Array.isArray(evidence) ? evidence.filter(Boolean) : [];
  const needsEvidence = String(artifact).trim() !== 'scope'; // scope is the first checkpoint — nothing to cite yet
  if (needsEvidence && ev.length === 0) return { ok: false, error: 'ai-approve requires --evidence <E-id> for a plan/report — a verdict without cited evidence is a rubber stamp', data: null };

  const conf = typeof confidence === 'number' ? confidence : parseFloat(confidence);
  const confVal = Number.isNaN(conf) ? 0 : conf;
  const { cfg } = config.load(engagementDir);
  const floor = floorFrom(cfg);
  const confOk = confVal >= floor;
  const checks = guardrails(engagementDir);
  const failed = checks.filter((c) => !c.ok);
  const escalate = failed.length > 0 || !confOk;
  const at = new Date().toISOString();

  // record the full structured verdict on the artifact frontmatter
  let out = fm.set(fs.readFileSync(resolved.file, 'utf8'), 'approval_kind', 'ai');
  out = fm.set(out, 'approval_verdict', escalate ? 'escalate' : 'approved');
  out = fm.set(out, 'approval_confidence', confVal);
  out = fm.set(out, 'approval_reasoning', reasoning.trim());
  if (ev.length) out = fm.set(out, 'approval_evidence', ev);

  if (escalate) {
    const reasons = [
      ...failed.map((c) => `${c.name}: ${c.reason}`),
      ...(!confOk ? [`confidence ${confVal} < floor ${floor}`] : []),
    ];
    out = fm.set(out, 'approved', false);
    out = fm.set(out, 'escalation_reasons', reasons);
    fs.writeFileSync(resolved.file, out);
    escalateHuman(engagementDir, { artifact, by: by.trim(), confidence: confVal, reasons, reasoning: reasoning.trim(), at });
    return { ok: true, error: null, data: { artifact, verdict: 'escalate', approved: false, confidence: confVal, guardrails: checks, escalation_reasons: reasons } };
  }

  out = fm.set(out, 'approved', true);
  out = fm.set(out, 'approved_by', by.trim());
  out = fm.set(out, 'approved_at', at);
  fs.writeFileSync(resolved.file, out);
  return { ok: true, error: null, data: { artifact, verdict: 'approved', approved: true, approved_by: by.trim(), approved_at: at, confidence: confVal, guardrails: checks } };
}

module.exports = {
  approve, isApproved, allApproved, approvalGate, autoApproveScope,
  autoApprovePlans, autoApproveReport, autoRecord,
  planIds, unapprovedPlans, approvedPlans, YOLO_PREAUTHORIZED_BY, AUTONOMOUS_MODE_BY,
  aiApprove, AI_CONFIDENCE_FLOOR, floorFrom,
};
