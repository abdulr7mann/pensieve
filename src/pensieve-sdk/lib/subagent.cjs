'use strict';
/**
 * subagent.cjs — deterministic subagent orchestration (Wave 3, GSD
 * v1.43.0-rc2 sub-agent contracts).
 *
 * The orchestrator (an agent) delegates work to the nine `agents/pensieve-*.md`
 * sub-agents. This library is the *deterministic bridge* the SDK exposes; it
 * does NOT execute the agents (that is the Hermes orchestrator's job — it
 * spawns them and collects their output). It provides:
 *
 *   - list()   : registry of the agent contracts (repo agents/ dir)
 *   - brief()  : composed delegation brief for one agent + unit
 *   - record() : durable receipt under runs/delegations/<runId> (self-report)
 *   - verify() : independent gate — declared artifact paths MUST exist;
 *                 self-reports are NOT evidence (mirrors report.verify)
 *
 * Design mirrors approvals.cjs: deterministic, idempotent, durable records,
 * and gated verification.
 */
const fs = require('node:fs');
const path = require('node:path');
const skills = require('./skills.cjs');
const approvals = require('./approvals.cjs');
const config = require('./config.cjs');
const paths = require('./paths.cjs');
const state = require('./state.cjs');
const fm = require('./frontmatter.cjs');

const AGENTS_DIR = path.resolve(__dirname, '../../../agents');

// GSD contract alias: `roes-checker` (extra 's') is a long-standing alias.
const AGENT_ALIASES = Object.freeze({
  'roes-checker': 'roe-checker',
});

// Delegation map: subagent -> engagement command (agents/README.md / orchestrator-core.md).
const DELEGATION_COMMANDS = Object.freeze({
  'scoper': 'new-engagement',
  'reconner': 'recon',
  'mapper': 'map',
  'planner': 'plan',
  'tester': 'test',
  'validator': 'validate',
  'code-auditor': 'audit',
  'reporter': 'report',
  'roe-checker': 'roe',
});

/* ---------------------------------------------------------------------------
 * Agent contract parsing
 * --------------------------------------------------------------------------- */

// Frontmatter single-value getter (description, model_tier).
function fmValue(content, label) {
  const m = content.match(new RegExp('^' + label + '\\s*:\\s*(.+)$', 'm'));
  return m ? m[1].trim() : '';
}

// Frontmatter `tools: [...]` or `tools: a, b`.
function parseTools(content) {
  const m = content.match(/^tools:\s*(.+)$/m);
  if (!m) return [];
  const raw = m[1].trim().replace(/^\[/, '').replace(/\]$/, '').trim();
  return raw ? raw.split(',').map((t) => t.trim()).filter(Boolean) : [];
}

// The section that declares output: "## Output contract" (most agents) or
// "# OUTPUT" (pensieve-code-auditor). Returns the lines between that heading and
// the next heading.
function outputSectionLines(content) {
  const lines = content.split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^#{1,2}\s*(Output contract|OUTPUT)\b/i.test(lines[i].trim())) {
      start = i;
      break;
    }
  }
  if (start === -1) return [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i].trim())) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end);
}

// Path-like tokens from text: contain '/' or end in '.md'. Keeps template
// tokens (<id>, *, NNN).
function extractPaths(text) {
  const tokens = text.match(/[A-Za-z0-9_\-<>*\.\/]+/g) || [];
  const out = [];
  for (const t of tokens) {
    const clean = t.trim();
    if (clean.length > 2 && (clean.includes('/') || /\.md$/i.test(clean))) {
      if (!out.includes(clean)) out.push(clean);
    }
  }
  return out;
}

// `- Files: runs/RUN-*.md ..., findings/F-*.md ...` bullets (and their
// indented continuation lines). Returns declared artifact path templates.
function collectOutputFiles(section) {
  const out = [];
  for (let i = 0; i < section.length; i++) {
    const m = section[i].trim().match(/^(?:-\s*)?(?:Files|File|Updated)\s*:\s*(.*)$/);
    if (!m) continue;
    const parts = [section[i]];
    let j = i + 1;
    while (j < section.length && /^[ \t]{2,}\S/.test(section[j])) {
      parts.push(section[j]);
      j++;
    }
    out.push(...extractPaths(parts.join(' ')));
  }
  return out.filter((x, idx, arr) => arr.indexOf(x) === idx);
}

// `- Terminal marker: `## ...`` bullets; gather backtick-enclosed tokens from
// the marker line and its indented continuation lines (disjunctions span 2
// lines for pensieve-validator / pensieve-roe-checker).
function collectMarkers(section) {
  const start = section.findIndex((l) => /Terminal marker:/i.test(l));
  if (start === -1) return [];
  const out = [];
  let i = start;
  while (i < section.length) {
    const ln = section[i];
    const bt = ln.match(/`([^`]+)`/g) || [];
    out.push(...bt.map((b) => b.replace(/`/g, '').trim()));
    i += 1;
    // continuation lines of the marker bullet are indented
    if (i < section.length && /^[ \t]{2,}\S/.test(section[i])) continue;
    break;
  }
  return out.filter(Boolean).filter((x, idx, arr) => arr.indexOf(x) === idx);
}

function parseAgentFile(content) {
  return {
    description: fmValue(content, 'description'),
    marker: collectMarkers(outputSectionLines(content)),
    files: collectOutputFiles(outputSectionLines(content)),
    tools: parseTools(content),
  };
}

/* ---------------------------------------------------------------------------
 * Internal helpers
 * --------------------------------------------------------------------------- */

function resolveAgent(agent, agentsDir) {
  if (!agent || String(agent).trim() === '') {
    throw new Error('missing agent');
  }
  // Accept both the short name ('tester') and the full agent file name
  // ('pensieve-tester') the orchestrator passes at spawn.
  const bare = String(agent).trim().toLowerCase().replace(/^pensieve-/, '');
  const key = AGENT_ALIASES[bare] || bare;
  const rows = list({ agentsDir });
  const row = rows.find((a) => a.name === key);
  if (!row) {
    const names = rows.map((a) => a.name).join(', ');
    throw new Error(`unknown agent '${agent}'; available: ${names}`);
  }
  return row;
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

function unitSlug(unit) {
  return String(unit).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/, '').slice(0, 40) || 'unit';
}

function yamlScalar(v) {
  const s = String(v);
  if (s.includes(': ') || s.includes('\n') || s.includes('#') || s.startsWith('- ') || s.startsWith(' ')) {
    return JSON.stringify(s);
  }
  return s;
}

// Convert a declared marker template to an anchored, case-insensitive regex.
// Placeholder `<...>` tokens become `.*` (so a real marker with the token filled
// in still matches the declared template).
function markerSatisfies(declared, provided) {
  if (declared == null || provided == null) return false;
  const parts = String(declared).split(/(<[^>]*>)/);
  const pattern = parts
    .map((p) => (p.startsWith('<') ? '.*' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp('^' + pattern + '$', 'i').test(String(provided).trim());
}

// Convert a single-level glob (with '*' and '<...>') to an anchored regex.
function globToRe(glob) {
  let out = '';
  for (const ch of glob) {
    if (ch === '*') {
      out += '.*';
    } else {
      const special = '^$.*+?()|[]{}\\';
      out += special.includes(ch) ? '\\' + ch : ch;
    }
  }
  return out;
}

function isTemplate(p) {
  return p.includes('*') || p.includes('<') || /-[NNn]{3,}\b/.test(p);
}

function patternFrom(p) {
  return p.replace(/<[^>]+>/g, '*').replace(/-[NNn]{3,}\b/g, '-*');
}

/* ---------------------------------------------------------------------------
 * public API
 * --------------------------------------------------------------------------- */

function list({ agentsDir = AGENTS_DIR } = {}) {
  const abs = path.resolve(agentsDir);
  if (!fs.existsSync(abs)) return [];
  const files = fs.readdirSync(abs).filter((f) => f.startsWith('pensieve-') && f.endsWith('.md')).sort();
  return files.map((file) => {
    const name = file.replace(/\.md$/, '').replace(/^pensieve-/, '');
    const parsed = parseAgentFile(fs.readFileSync(path.join(abs, file), 'utf8'));
    return {
      name,
      file,
      description: parsed.description,
      // primary (first) terminal template, as a string; all templates in `markers`
      marker: parsed.marker[0] || '',
      markers: parsed.marker.slice(),
      files: parsed.files,
      tools: parsed.tools,
      command: DELEGATION_COMMANDS[name] || null,
    };
  });
}

function brief({ agent, unit = '', agentsDir = AGENTS_DIR, engagementDir, packsRoot } = {}) {
  const row = resolveAgent(agent, agentsDir);
  const fileAbs = path.resolve(agentsDir, row.file);
  const contract = fs.readFileSync(fileAbs, 'utf8');
  const promptParts = [
    `Delegate this unit to the ${row.name} sub-agent (contract: ${row.file}).`,
    '',
    `Command: ${row.command || 'n/a'}`,
    `Unit: ${unit || ''}`,
    `Required tools: ${row.tools.join(', ') || 'n/a'}`,
    `Files to produce: ${row.files.join(', ') || 'n/a'}`,
    `Terminal marker(s) to end with: ${row.marker || row.markers.join(' | ') || 'n/a'}`,
    '',
    "END the sub-agent's run by printing the terminal marker shown above (fill any <token> with real values).",
    '',
    '### Agent contract',
    contract,
  ];
  // INJECT-02: agent-aware pack runbooks, appended AFTER the contract. Empty
  // (no engagement / no matching pack) -> nothing added, byte-identical brief (SC3).
  if (engagementDir) {
    const injected = skills.agentSkills('pensieve-' + row.name, engagementDir, { packsRoot });
    if (injected && injected.data !== '') {
      promptParts.push('', '### Agent skills', injected.data);
    }
  }
  const prompt = promptParts.join('\n');
  return {
    agent: row.name,
    file: row.file,
    description: row.description,
    marker: row.marker,
    files: row.files,
    tools: row.tools,
    command: row.command || null,
    prompt,
    contract,
  };
}

function record({ engagementDir, agent, unit = '', marker = null, summary = '', artifacts = null, agentsDir = AGENTS_DIR } = {}) {
  if (!engagementDir) throw new Error('missing engagementDir');
  const row = resolveAgent(agent, agentsDir);
  const abs = path.resolve(engagementDir);

  const provided = marker == null || String(marker).trim() === '' ? null : String(marker).trim();
  let storedMarker;
  if (provided) {
    // A reported marker is only valid if it satisfies one of the declared
    // terminal templates (case-insensitive, <token> -> any).
    if (!row.markers.some((d) => markerSatisfies(d, provided))) {
      throw new Error(
        `marker '${provided}' does not match the declared marker(s) for agent '${agent}': ${row.markers.join(' | ')}`
      );
    }
    storedMarker = provided;
  } else {
    // None provided: default to the declared primary template (it IS the
    // canonical declared marker, so no validation is needed).
    storedMarker = row.marker;
    if (!storedMarker) {
      throw new Error(`agent '${agent}' has no declared marker and no marker provided`);
    }
  }

  const art =
    artifacts && artifacts.length
      ? artifacts.map((a) => String(a).trim()).filter(Boolean)
      : row.files.slice();

  const now = new Date();
  const iso = now.toISOString();
  const datePart = iso.slice(0, 10).replace(/-/g, '');
  // HHMMSS (no colons) so the runId is filesystem-safe and matches the
  // RUN-YYYYMMDD-HHMMSS-<unitslug>-NNN design.
  const timePart = iso.slice(11, 19).replace(/:/g, '');
  const slug = unitSlug(unit);
  const base = `RUN-${datePart}-${timePart}-${slug}`;

  const runsDir = path.join(abs, 'runs', 'delegations');
  fs.mkdirSync(runsDir, { recursive: true });

  let maxSeq = 0;
  if (fs.existsSync(runsDir)) {
    for (const f of fs.readdirSync(runsDir)) {
      if (f.startsWith(base + '-') && f.match(/-(\d+)$/)) {
        const m = f.match(/-(\d+)$/);
        maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
      }
    }
  }
  let seq = maxSeq + 1;
  let runId = `${base}-${pad3(seq)}`;
  while (fs.existsSync(path.join(runsDir, runId))) {
    seq += 1;
    runId = `${base}-${pad3(seq)}`;
  }

  const fm = (key, value) => {
    // Plain (unquoted) YAML scalar. Safe for the values we store: agent/unit
    // (lowercase), at (ISO timestamp), run_id (alphanum-hyphen), marker
    // (backtick-stripped template text, no leading indicator), and the
    // comma-joined artifact string (no ': ' / '#' / '-' sequences).
    const s = String(value);
    return s.includes(': ') || s.startsWith('# ') || s.startsWith('---')
      ? JSON.stringify(s)
      : s;
  };
  const frontmatter = [
    `agent: ${fm('agent', row.name)}`,
    `unit: ${fm('unit', unit || '')}`,
    `marker: ${fm('marker', storedMarker)}`,
    `run_id: ${runId}`,
    `at: ${iso}`,
    `artifacts: ${fm('artifacts', art.join(', ') || '')}`,
  ];

  const body = [
    '# Delegation receipt',
    '',
    `**Agent:** ${row.name}`,
    `**Unit:** ${unit || '(none)'}`,
    `**Run ID:** ${runId}`,
    `**At:** ${iso}`,
    '',
    '## Marker (self-reported)',
    '',
    `> ${storedMarker}`,
    '',
    '## Summary',
    '',
    summary ? summary : '(no summary provided)',
    '',
    '## Self-reported artifacts (NOT evidence)',
    '',
    art.length ? art.map((a, i) => `${i + 1}. ${a}`).join('\n') : '(none declared)',
  ].join('\n');

  const content = frontmatter.join('\n') + '\n---\n' + body + '\n';
  const fp = path.join(runsDir, runId);
  fs.writeFileSync(fp, content, 'utf8');

  return {
    ok: true,
    agent: row.name,
    unit: unit || '',
    marker: storedMarker,
    runId,
    at: iso,
    artifacts: art.slice(),
    path: fp,
  };
}

function matchSingleLevel(dir, pattern) {
  if (!fs.existsSync(dir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch (e) {
    return [];
  }
  const re = new RegExp('^' + globToRe(pattern) + '$');
  return entries.filter((f) => re.test(f));
}

function checkArtifact(engagementDir, declared) {
  const isTpl = isTemplate(declared);
  if (!isTpl) {
    const abs = path.join(engagementDir, declared);
    const ok = fs.existsSync(abs);
    return {
      declared,
      status: ok ? 'found' : 'missing',
      ok,
      matched: ok ? [declared] : [],
    };
  }
  const declaredDir = path.dirname(path.join(engagementDir, declared));
  const pattern = patternFrom(path.basename(declared));
  const matches = matchSingleLevel(declaredDir, pattern);
  const ok = matches.length >= 1;
  return {
    declared,
    status: ok ? 'template-matched' : 'missing',
    ok,
    matched: ok ? matches : [],
  };
}

// Receipt marker findings-count for one agent: receipts are plain-YAML-head
// files under runs/delegations/ (record() writer format: `agent:` and
// `marker:` raw scalar lines). Returns [] when none exist.
function agentReceiptMarkers(abs, agentName) {
  const dir = path.join(abs, 'runs', 'delegations');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (!fs.statSync(p).isFile()) continue;
    const text = fs.readFileSync(p, 'utf8');
    const agent = (text.match(/^agent:\s*(.+)$/m) || [])[1] || '';
    const unq = (s) => s.replace(/^"|"$/g, '');
    if (unq(agent.trim()) !== agentName) continue;
    const marker = unq(((text.match(/^marker:\s*(.+)$/m) || [])[1] || '').trim());
    out.push(marker);
  }
  return out;
}

function verify({ engagementDir, agent, agentsDir = AGENTS_DIR } = {}) {
  if (!engagementDir) throw new Error('missing engagementDir');
  const row = resolveAgent(agent, agentsDir);
  const abs = path.resolve(engagementDir);
  // Conditional findings artifacts (v0.16 live proof): a clean zero-finding
  // run produces no findings files BY CONTRACT. A findings/ artifact is
  // satisfied when the glob matches OR receipts exist for this agent and
  // every one declares findings=0. A receipt claiming findings>0 still
  // requires the files; no receipts keeps the strict legacy behavior.
  const markers = agentReceiptMarkers(abs, row.name);
  const cleanRun = markers.length > 0 && markers.every((m) => {
    const n = (m.match(/findings=(\d+)/) || [])[1];
    return n !== undefined && parseInt(n, 10) === 0;
  });
  const checks = (row.files || []).map((declared) => {
    const c = checkArtifact(abs, declared);
    if (!c.ok && cleanRun && declared.replace(/\\/g, '/').startsWith('findings/')) {
      return { ...c, ok: true, status: 'optional-clean' };
    }
    return c;
  });
  const missing = checks.filter((c) => !c.ok).map((c) => c.declared);
  const found = checks.filter((c) => c.ok).map((c) => c.declared);
  return {
    ok: true,
    verdict: missing.length === 0 ? 'pass' : 'fail',
    agent: row.name,
    missing,
    found,
    artifacts: checks,
  };
}

/* ---------------------------------------------------------------------------
 * wave() — Phase 27 (HERM-01): the deterministic NEXT-WAVE derivation.
 * ---------------------------------------------------------------------------
 */

// Receipt units already recorded under runs/delegations/. record() writes the
// receipt head as plain YAML lines up to the `---` body fence (no leading
// fence). The unit is read as the RAW scalar of the `unit:` line: the shared
// YAML parser coerces `unit: 001` to the NUMBER 1, losing the plan id's
// leading zeros — and record()'s own writer emits plain (or JSON-quoted)
// scalars, so the verbatim line is exact. A plan "has a receipt" when some
// receipt's `unit:` equals the plan id (the exact --unit the workflow passes
// at spawn).
function receiptUnitFromHead(head) {
  const m = head.match(/^unit: (.*)$/m);
  if (!m) return '';
  let raw = m[1].trim();
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try { raw = String(JSON.parse(raw)); } catch { /* keep the raw text */ }
  }
  return raw;
}

function receiptUnits(engagementDir) {
  const dir = path.join(paths.runsDir(engagementDir), 'delegations');
  if (!fs.existsSync(dir)) return new Set();
  const units = new Set();
  for (const f of fs.readdirSync(dir)) {
    const fp = path.join(dir, f);
    let isFile = false;
    try { isFile = fs.statSync(fp).isFile(); } catch { continue; }
    if (!isFile) continue;
    let text;
    try { text = fs.readFileSync(fp, 'utf8'); } catch { continue; }
    const fence = text.indexOf('\n---\n');
    const unit = receiptUnitFromHead(fence === -1 ? text : text.slice(0, fence));
    if (unit !== '') units.add(unit);
  }
  return units;
}

/* ---------------------------------------------------------------------------
 * TD-09 (36-03): PATH-aware wave ordering.
 * ---------------------------------------------------------------------------
 */

// plans/PATH.md — the planner's execution order (waves table: each row is a
// wave, the "Plans (run in listed order)" column carries that wave's plan
// ids). ONLY that column is authoritative: prose mentions of plan ids
// (graph-state notes, gate rationales, deviation justifications) must never
// reorder anything. Ids are cited as 'PLAN-001' or bare '001' — both
// normalize to the plan id. Read-only; a missing PATH.md is simply no order.
function pathPlanOrder(engagementDir) {
  const file = path.join(paths.plansDir(engagementDir), 'PATH.md');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const order = [];
  const seen = new Set();
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length) {
    if (!/^\s*\|/.test(lines[i])) { i += 1; continue; }
    const table = [];
    while (i < lines.length && /^\s*\|/.test(lines[i])) { table.push(lines[i]); i += 1; }
    // header row: locate the "Plans" column (the separator row below it
    // contributes no ids, so it needs no special case)
    const header = (table[0] || '').split('|').map((c) => c.trim().toLowerCase());
    const col = header.findIndex((c) => /\bplans?\b/.test(c));
    if (col === -1) continue;
    for (let r = 1; r < table.length; r++) {
      const cell = (table[r].split('|')[col] || '');
      // single left-to-right pass: 'PLAN-<id>' citations and bare '<nnn>'
      // citations keep their listed order
      for (const m of cell.matchAll(/plan-([a-z0-9-]+)|\b(\d{3})\b/gi)) {
        const id = String(m[1] || m[2] || '').toLowerCase();
        if (id && !seen.has(id)) { seen.add(id); order.push(id); }
      }
    }
  }
  return order;
}

/**
 * TD-09: order the pending (approved-unrun) plans by the planner's PATH.md
 * execution order. Plans absent from PATH — adaptive candidates the planner
 * never saw — keep today's approval order AFTER the covered ones. A PATH.md
 * that is absent or covers nothing pending returns `pending` itself: the
 * ordering is a no-op and the wave is byte-identical to the legacy one.
 * Id matching is case-insensitive (PATH citations normalize to lowercase).
 */
function orderByPath(pending, pathOrder) {
  if (!pathOrder.length) return pending;
  const byLower = new Map(pending.map((id) => [String(id).toLowerCase(), id]));
  const covered = [];
  for (const id of pathOrder) {
    const key = String(id).toLowerCase();
    const hit = byLower.get(key);
    if (hit !== undefined) { covered.push(hit); byLower.delete(key); }
  }
  const uncovered = [...byLower.values()]; // Map preserves pending (approval) order
  return covered.concat(uncovered);
}

/**
 * wave({ engagementDir }) — the NEXT capped wave for the orchestrator:
 *
 *   approved plans (approvals.approvedPlans — the SAME checkpoint state the
 *     planned->testing gate reads; only approved plans ever run)
 *   MINUS plans with a recorded delegation receipt (runs/delegations/, receipt
 *     `unit:` == plan id — a plan that already ran is not re-issued)
 *   ordered by plans/PATH.md execution order when it covers pending plans
 *     (TD-09: the planner's waves decide; plans absent from PATH append in
 *     approval order after the covered ones; absent/empty PATH is a no-op)
 *   sliced to config.maxParallelItems(cfg) — the CFG-01 ROE no-DoS clamp,
 *     NEVER the raw config value, so a hand-edit cannot exceed the tier ceiling.
 *
 * Deterministic: sorted plan ids (approvals.planIds sorts), no timestamps —
 * the same engagement state always yields the same wave. Read-only: nothing
 * is written, so repeated calls are identical (the caller advances the wave
 * by recording receipts). Fails CLOSED: a missing/invalid engagement returns
 * ok:false, never a guessed wave.
 */
function wave({ engagementDir } = {}) {
  if (!engagementDir || String(engagementDir).trim() === '') {
    return { ok: false, error: 'subagent.wave requires an engagement dir', data: null };
  }
  const abs = path.resolve(String(engagementDir).trim());
  if (!state.isEngagement(abs)) {
    return {
      ok: false,
      error: 'engagement not found (no STATE.md with status frontmatter) at the given path',
      data: null,
    };
  }
  const approved = approvals.approvedPlans(abs).approved; // sorted plan ids
  const recorded = receiptUnits(abs);
  const pending = approved.filter((id) => !recorded.has(id));
  const ordered = orderByPath(pending, pathPlanOrder(abs));
  const { cfg } = config.load(abs);
  const cap = config.maxParallelItems(cfg);
  const next = ordered.slice(0, cap);
  return {
    ok: true,
    error: null,
    data: {
      engagement: abs,
      cap,
      approved: approved.length,
      pending: pending.length,
      wave: next.map((id) => ({
        plan: id,
        brief: `pensieve-sdk subagent.brief pensieve-tester --engagement ${abs} --unit ${id}`,
      })),
      remaining: pending.length - next.length,
    },
  };
}

module.exports = {
  list,
  brief,
  record,
  verify,
  wave,
  // exported for tests / tooling
  unitSlug,
  AGENT_ALIASES,
  DELEGATION_COMMANDS,
};
