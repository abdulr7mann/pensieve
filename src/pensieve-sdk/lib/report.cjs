'use strict';
/**
 * report.cjs — deterministic report assembly (ADR-019, M3).
 *
 * The sdk assembles every DETERMINISTIC part of the deliverable — gate,
 * severity ordering copied from the register, per-finding sections inlined
 * from the finding files, appendix manifests — so "every severity traces to
 * the sdk" is literally true: code copies numbers, agents never retype them.
 * Prose sections (executive summary, compliance mapping) are emitted as
 * TODO placeholders for the pensieve-reporter agent to write.
 *
 * Variants: client (full report/REPORT.md), exec (1-page report/EXEC.md),
 * retest (verdict table report/RETEST.md).
 */

const fs = require('node:fs');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const findings = require('./findings.cjs');
const evidence = require('./evidence.cjs');
const pack = require('./pack.cjs');
const paths = require('./paths.cjs');
const graph = require('./graph.cjs');
const config = require('./config.cjs');
const clientlist = require('./clientlist.cjs');

const PACKS_ROOT = process.env.PENSIEVE_PACKS_DIR
  || path.join(__dirname, '..', '..', '..', 'packs');

function readOr(file, fallback = '') {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fallback;
}

/** split a markdown body into { heading: content } on '## ' boundaries;
 *  duplicate headings (e.g. several 'Retest — <date>' lanes) get suffixed */
function sections(body) {
  const out = {};
  let cur = null;
  for (const line of body.split('\n')) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) {
      cur = m[1];
      let n = 2;
      while (cur in out) cur = `${m[1]} #${n++}`;
      out[cur] = '';
    } else if (cur) out[cur] += line + '\n';
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim();
  return out;
}

function scopeSection(text, name) {
  const m = text.match(new RegExp(`## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`));
  return m ? m[1].trim() : '';
}

function findingDetail(dir, f) {
  const abs = paths.resolve(dir, f.path);
  const { body } = fm.parse(readOr(abs));
  return sections(body);
}

function gateAndChain(dir) {
  const g = findings.gate(dir);
  if (!g.report_ready) {
    throw new Error(`report gate refuses: ${g.total === 0 ? 'no findings registered' : `unresolved drafts: ${g.draft.join(', ')}`}`);
  }
  const chain = evidence.verifyChain(dir);
  if (!chain.ok) {
    throw new Error(`evidence chain broken — report refused (ADR-016): ${chain.reason || `broken at seq ${chain.broken_at}`}`);
  }
  return g;
}

function sortedReportFindings(dir) {
  // 35-01 (REP-05, the 34-02 follow-up): an owner-accepted finding closed the
  // register row exactly like a verified fix does — it renders in the client
  // findings table (and the PDF findings set) with its closure verdict, it is
  // never silently dropped from what the client reads.
  return findings.list(dir)
    .filter((r) => r.status === 'validated' || r.status.startsWith('retested') || r.status === 'risk_accepted')
    .sort((a, b) => b.cvss_score - a.cvss_score || String(a.id).localeCompare(String(b.id)));
}

// ---------------------------------------------------------------------------
// Phase 20 (EVID-01, plan 20-01): figure-bearing evidence records render as
// the client-standard reproduction interleave — 'Step N' prose block + a
// markdown image linked RELATIVE to the emitted report + 'What to look at:'
// caption line (quoting the caption; a generic deterministic caption when none
// was recorded at put time). Only records carrying a screenshot consume a step
// number; text-only records stay prose citations. A finding with no figure
// evidence contributes NOTHING here, so its rendered body stays byte-identical
// to the pre-20 renderer (pinned by tests/pensieve-sdk/report.test.cjs).
//
// Phase 35 (REP-03, plan 35-01): the interleave gained TWO extensions —
//   - extraIds: figure-bearing ids cited by the structured PoC steps (inline
//     [E-id] / poc_evidence) but never registered on --evidence render too,
//     appended in citation order AFTER the register's own figures;
//   - reportDir === null selects the PAYLOAD mode (the PDF finding payload):
//     each figure renders as a one-line caption reference pointing at the
//     appendix manifest instead of the markdown image link.
// ---------------------------------------------------------------------------
function figureSteps(r, recById, engagementDir, reportDir, extraIds = []) {
  const steps = [];
  let n = 0;
  const ids = [...(r.evidence || [])];
  for (const eid of extraIds || []) {
    if (!ids.includes(eid)) ids.push(eid);
  }
  for (const eid of ids) {
    const rec = recById.get(String(eid).trim());
    if (!rec || !rec.screenshot) continue;
    n += 1;
    const caption = rec.caption || `terminal capture ${rec.id} (no caption recorded)`;
    if (reportDir) {
      const link = path.relative(reportDir, paths.resolve(engagementDir, rec.screenshot))
        .split(path.sep).join('/');
      steps.push(
        `**Step ${n}.** ${caption}`,
        '',
        `![Step ${n} — ${rec.id}](${link})`,
        '',
        `**What to look at:** ${caption}`,
        ''
      );
    } else {
      steps.push(`- Figure ${n} — ${rec.id}: ${caption} (see Appendix — Evidence manifest)`);
    }
  }
  return steps;
}

// ---------------------------------------------------------------------------
// Phase 35 (REP-03, plan 35-01): the 9-section finding block. What the client
// READS follows reference/vulnerability-finding-standard.md — REPORT.md
// finding blocks render the standard's nine sections in order:
//   1. Finding Title        the '### <id> <title> — <band> (CVSS <score>)' heading
//   2. Severity & Risk      the badge line: band — score — vector
//   3. Affected Assets      the label/value table (the standard's 7 fields)
//   4. Description          the root cause
//   5. PoC                  ordered steps with the evidence COMBINED inline
//                           (the 20-01 step/figure interleave, extended)
//   6. Impact               demonstrated first, then potential; technical/business
//   7. Remediation          ordered
//   8. References           CWE + derived/overridden OWASP mappings
//   9. Retest / Validation  the closure vocabulary (closureLines)
// Report-level sections (exec summary, scope, methodology, limitations) stay
// REPORT-level — never inside a finding block.
//
// SOURCING is structured-fields-FIRST (the 33-01 record fields) with the
// legacy det['Summary'/'Attack Narrative'/'Evidence'/'Remediation'] prose as
// the fallback for legacy records — the 33-02 follow-up: a complete record
// never renders '_pending_' placeholder prose, a legacy record never has
// content fabricated for it, and a section nothing sources renders the
// explicit '_not recorded_' marker.
//
// ONE sourcing, two render surfaces: `lines` is the REPORT.md block and
// `sections` is the ordered 9-section payload pdf.cjs feeds formal_report.py
// (the PDF carries the same section shape; key order is pinned by
// tests/pensieve-sdk/report-standard.test.cjs).
// ---------------------------------------------------------------------------

/** the report layer's explicit marker (the document layer's convention) */
const NOT_RECORDED = '_not recorded_';

function listOf(v) {
  return (Array.isArray(v) ? v : (v == null ? [] : [v])).map((s) => String(s).trim()).filter(Boolean);
}

/** legacy section prose, or null when the legacy body has nothing real there */
function legacyProse(det, key) {
  const t = det && det[key] ? String(det[key]).trim() : '';
  return t && t !== '_pending_' ? t : null;
}

/** the standard's section keys/labels, in the pinned order */
const STANDARD_SECTIONS = [
  ['title', 'Finding Title'],
  ['severity', 'Severity & Risk Rating'],
  ['assets', 'Affected Assets'],
  ['description', 'Description'],
  ['poc', 'Technical Details / Proof of Concept'],
  ['impact', 'Impact'],
  ['remediation', 'Remediation'],
  ['references', 'References'],
  ['retest', 'Retest / Validation'],
];

/**
 * findingBlock(dir, r, { reportDir, det, recById }) — the 9-section standard
 * block for one register row. `reportDir` selects the surface: a real report
 * directory renders the REPORT.md markdown (figure links relative to it);
 * null renders the PDF payload (figure captions as appendix references).
 * Deterministic: a pure function of the record + the evidence ledger.
 */
function findingBlock(dir, r, { reportDir = null, det = null, recById = null } = {}) {
  det = det || findingDetail(dir, r);
  recById = recById || new Map(evidence.readIndex(dir).map((e) => [e.id, e]));

  const band = sevLabel(r);
  const summary = typeof r.summary === 'string' ? r.summary.trim() : '';

  // ---- shared section sources: structured FIRST, legacy fallback ----------
  const assetRows = [];
  const shown = new Set();
  const affected = r.affected && typeof r.affected === 'object' ? r.affected : {};
  for (const [key, label] of findings.AFFECTED_LABELS) {
    if (affected[key]) {
      assetRows.push([label, String(affected[key])]);
      shown.add(String(affected[key]));
    }
  }
  for (const tag of listOf(r.assets)) {
    if (!shown.has(tag)) assetRows.push(['Registered asset', tag]);
  }

  const description = String(r.description || '').trim() || legacyProse(det, 'Summary') || NOT_RECORDED;

  // ---- the PoC section: ordered steps, each IMMEDIATELY followed by the
  // evidence it cites; figure-bearing artifacts render through the (extended)
  // 20-01 interleave so a figure is NEVER rendered twice ------------------
  const pocSteps = listOf(r.poc);
  const pocEvidence = r.poc_evidence && typeof r.poc_evidence === 'object' ? r.poc_evidence : {};
  const stepLines = [];
  const figureIds = [];      // figure-bearing cited ids, in citation order
  const cited = new Set();
  let evN = 0;
  for (let i = 0; i < pocSteps.length; i += 1) {
    stepLines.push(`${i + 1}. ${pocSteps[i]}`);
    const ids = findings.citationsForStep(pocSteps[i], listOf(pocEvidence[String(i + 1)]));
    const entries = [];
    for (const eid of ids) {
      cited.add(eid);
      const e = findings.evidenceEntry(dir, eid);
      if (e.figure) {
        if (!figureIds.includes(eid)) figureIds.push(eid);
      } else {
        entries.push(e);
      }
    }
    if (entries.length) {
      stepLines.push('');
      for (const e of entries) {
        evN += 1;
        stepLines.push(`   - Evidence ${evN} — ${e.id}: ${e.caption}`);
      }
    }
  }
  if (!pocSteps.length) {
    // legacy record: the narrative + evidence prose land INSIDE the PoC section
    const legacyNarrative = legacyProse(det, 'Attack Narrative');
    const legacyEvidence = legacyProse(det, 'Evidence');
    if (legacyNarrative) stepLines.push(legacyNarrative, '');
    if (legacyEvidence) stepLines.push(`**Evidence.** ${legacyEvidence}`, '');
  }
  // register evidence no step cites stays INSIDE the PoC section (the standard
  // forbids a standalone evidence section); figures among it render through
  // the interleave, text-only records render as numbered entries
  const additionalEntries = [];
  for (const eid of listOf(r.evidence)) {
    if (cited.has(eid)) continue;
    const rec = recById.get(String(eid).trim());
    if (rec && rec.screenshot) continue;
    const e = findings.evidenceEntry(dir, eid);
    evN += 1;
    additionalEntries.push(`- Evidence ${evN} — ${e.id}: ${e.caption}`);
  }
  const additionalLines = additionalEntries.length
    ? ['', 'Additional register evidence (not cited by a PoC step):', '', ...additionalEntries]
    : [];
  const anyFigure = [...listOf(r.evidence), ...figureIds].some((eid) => {
    const rec = recById.get(String(eid).trim());
    return rec && rec.screenshot;
  });
  const pocSectionLines = (rd) => [
    ...stepLines,
    ...(stepLines.length || anyFigure ? [] : [NOT_RECORDED]),
    ...figureSteps(r, recById, dir, rd, figureIds),
    ...additionalLines,
  ];

  // ---- impact: demonstrated FIRST, then potential; technical + business ----
  const impact = r.impact && typeof r.impact === 'object' ? r.impact : {};
  const impactLines = [];
  for (const [header, items] of [
    ['Demonstrated impact (proved during this assessment):', listOf(impact.demonstrated)],
    ['Potential impact (substantiated, not demonstrated):', listOf(impact.potential)],
    ['Technical impact:', listOf(impact.technical)],
    ['Business impact:', listOf(impact.business)],
  ]) {
    impactLines.push(header, '', ...(items.length ? items.map((it) => `- ${it}`) : [`- ${NOT_RECORDED}`]), '');
  }

  // ---- remediation: ordered; references; section 9 (closure vocabulary) ----
  const remediation = listOf(r.remediation);
  const remediationLines = remediation.length
    ? remediation.map((x, i) => `${i + 1}. ${x}`)
    : [legacyProse(det, 'Remediation') || NOT_RECORDED];
  const refLines = [`- CWE: ${r.cwe || NOT_RECORDED}`];
  if (Array.isArray(r.references_owasp)) {
    if (!r.references_owasp.length) {
      refLines.push('- OWASP: none derived (unmapped CWE — nothing forced)');
    } else {
      for (const ref of r.references_owasp) refLines.push(`- OWASP: ${ref}`);
    }
  }
  const closure = findings.closureLines(r);
  const business = listOf(impact.business);

  // ---- the ordered 9-section payload (pdf.cjs -> formal_report.py) --------
  const sections = STANDARD_SECTIONS.map(([key, label]) => {
    const text = {
      title: `${r.id} ${r.title} — ${band} (CVSS ${r.cvss_score})`,
      severity: [
        `- Severity band: ${band}`,
        `- CVSS base score: ${r.cvss_score} (SDK-computed)`,
        `- CVSS vector: ${r.cvss_vector}`,
        `- Business context: ${business.length ? business.join('; ') : NOT_RECORDED}`,
      ].join('\n'),
      assets: (assetRows.length ? assetRows : [[NOT_RECORDED, null]])
        .map(([k, v]) => (v == null ? `- ${NOT_RECORDED}` : `- ${k}: ${v}`)).join('\n'),
      description,
      poc: pocSectionLines(null).join('\n'),
      impact: impactLines.join('\n'),
      remediation: remediationLines.join('\n'),
      references: refLines.join('\n'),
      retest: closure.join('\n'),
    }[key];
    return { key, label, text };
  });

  // ---- the REPORT.md block ------------------------------------------------
  const lines = [];
  lines.push(`### ${r.id} ${r.title} — ${band} (CVSS ${r.cvss_score})`, '');
  if (summary) lines.push(`_${summary}_`, '');
  lines.push(`**Severity & Risk Rating:** ${band} — CVSS ${r.cvss_score} — \`${r.cvss_vector}\``, '');
  if (assetRows.length) {
    lines.push(
      '**Affected assets:**', '',
      '| Field | Value |',
      '|-------|-------|',
      ...assetRows.map(([k, v]) => `| ${escCell(k)} | ${escCell(v)} |`),
      ''
    );
  } else {
    lines.push(`**Affected assets:** ${NOT_RECORDED}`, '');
  }
  lines.push(`**Description.** ${description}`, '');
  lines.push('**Technical Details / Proof of Concept.**', '', ...pocSectionLines(reportDir), '');
  lines.push('**Impact.**', '', ...impactLines);
  lines.push('**Remediation.**', '', ...remediationLines, '');
  lines.push('**References.**', '', ...refLines, '');
  lines.push('**Retest / Validation.**', '', ...closure, '');
  return { lines, sections };
}

// ---------------------------------------------------------------------------
// Phase 20 (EVID-01, plan 20-02): --deliverable-dir assembly. The deliverable
// folder is the CLIENT handoff package, assembled by COPY from the engagement
// (the repo stays the source of truth — nothing is moved or deleted):
//   <dir>/README.md   auto-README (engagement id, date, status, clientlist
//                     progress digest, findings counts, figures manifest)
//   <dir>/workbook/   clientlist.export output — ONLY when a clientlist
//                     snapshot exists
//   <dir>/sheets/     per-sheet markdown status tables (same condition)
//   <dir>/figures/    every evidence screenshot, named <evidence-id>.<ext>
// A missing figure file fails the WHOLE assembly (a broken ledger must not
// ship a half-empty package); a clientlist export refusal (drift / missing
// bridge) propagates the same way.
// ---------------------------------------------------------------------------

// client-facing text for a checklist row's verdict state — the rendering twin
// of clientlist.cjs verdictCellText (kept local: coverage is never fabricated)
function checklistVerdictText(row) {
  if (row.verdict && row.verdict.tier === 'no_done') return `No (done: ${row.verdict.done})`;
  if (row.verdict && row.verdict.tier === 'no_na') return `No (N/A: ${row.verdict.reason})`;
  if (row.verdict && row.verdict.tier === 'yes') return `Yes (finding: ${row.verdict.finding_id})`;
  if (!row.verdict && row.blocker_note) return `Blocked: ${row.blocker_note}`;
  return '_not answered_';
}

function sheetStatusMarkdown(snap, sheet, rows) {
  const lines = [
    `# ${snap.slug} — sheet "${sheet.name}" (${rows.length} rows)`,
    '',
    '| ID | Row | Scenario | Verdict | Evidence | Notes |',
    '|----|-----|----------|---------|----------|-------|',
  ];
  const esc = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  for (const r of rows) {
    lines.push(
      `| ${r.id} | ${esc(r.row_number || '')} | ${esc(r.scenario_text)} | ${esc(checklistVerdictText(r))} `
      + `| ${esc((r.evidence || []).join(', '))} | ${esc(r.notes)} |`
    );
  }
  lines.push('');
  return lines;
}

function assembleDeliverable(dir, outDir, { rows, rejected }) {
  fs.mkdirSync(path.join(outDir, 'figures'), { recursive: true });

  // figures/ — every screenshot in the ledger, collected as <evidence-id>.<ext>
  // (citation linkage is resolved from the findings REGISTER — findings cite
  // evidence, not the other way round)
  const citingByEvidence = new Map();
  for (const f of findings.list(dir)) {
    for (const eid of f.evidence || []) {
      const k = String(eid).trim();
      citingByEvidence.set(k, [...(citingByEvidence.get(k) || []), f.id]);
    }
  }
  const figures = [];
  const manifest = [];
  for (const rec of evidence.readIndex(dir)) {
    if (!rec.screenshot) continue;
    const src = paths.resolve(dir, rec.screenshot);
    if (!fs.existsSync(src)) {
      throw new Error(`deliverable refused: figure for evidence ${rec.id} is missing at ${rec.screenshot} (broken ledger — investigate, don't ship)`);
    }
    const fname = `${rec.id}${path.extname(rec.screenshot) || '.png'}`;
    fs.copyFileSync(src, path.join(outDir, 'figures', fname));
    figures.push(fname);
    const caption = rec.caption || `terminal capture ${rec.id} (no caption recorded)`;
    const cited = [...new Set(citingByEvidence.get(rec.id) || [])];
    manifest.push(`- ${fname} — ${caption}${cited.length ? ` (cited by ${cited.join(', ')})` : ''}`);
  }

  // workbook/ + sheets/ — only when a clientlist snapshot exists
  const clDir = path.join(dir, 'clientlist');
  const slugs = fs.existsSync(clDir)
    ? fs.readdirSync(clDir).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''))
    : [];
  const workbook = [];
  const sheets = [];
  const slugify = clientlist._internals.slugify;
  for (const slug of slugs) {
    const snap = clientlist.list(dir, { slug });

    // updated workbook export — written DIRECTLY into the deliverable (the
    // engagement's pristine copy and snapshot are never touched)
    const stem = snap.source.file.replace(/\.[^.]+$/, '');
    const ext = snap.source.format === 'xlsx' ? '.xlsx' : '.csv';
    const outPath = path.join(outDir, 'workbook', `${stem}-updated${ext}`);
    const exp = clientlist.exportWorkbook(dir, { slug, out: outPath });
    if (exp.ok === false) {
      throw new Error(`deliverable refused: clientlist export for "${slug}" failed: ${exp.error}`);
    }
    workbook.push(path.relative(outDir, exp.out));

    // per-sheet status tables
    for (const sheet of snap.sheets) {
      const rows = snap.rows.filter((r) => r.sheet === sheet.name);
      const file = path.join(outDir, 'sheets', `${slug}--${slugify(sheet.name)}.md`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, sheetStatusMarkdown(snap, sheet, rows).join('\n'));
      sheets.push(path.relative(outDir, file));
    }
  }

  // README.md — the auto summary + manifest (design decision 3)
  const id = path.basename(dir);
  const state = fm.parse(readOr(path.join(dir, 'STATE.md')));
  const digest = clientlist.progressDigest(dir);
  const readme = [
    `# Deliverables — ${id}`,
    '',
    `- Engagement: ${id}`,
    `- Assembled: ${new Date().toISOString()}`,
    `- Status: ${state.data && state.data.status ? state.data.status : '_unknown_'}`,
    `- Findings: ${rows.length} reportable (validated/retested/risk-accepted), ${rejected.length} rejected`,
    `- Clientlist: ${digest || '_none imported_'}`,
    '',
    '## Contents',
    '',
    ...(slugs.length
      ? [
          '- `workbook/` — updated client checklist export (one per imported snapshot)',
          '- `sheets/` — per-sheet checklist status tables (coverage is never fabricated; untouched rows say so)',
        ]
      : ['- _no clientlist imported — no workbook/ or sheets/ in this package_']),
    '- `figures/` — evidence screenshots, named `<evidence-id>.<ext>` (the engagement repo remains the source of truth; this folder is a copy)',
    '',
    '## Figures manifest',
    '',
    ...(manifest.length ? manifest : ['_no figures recorded_']),
    '',
  ].join('\n');
  const readmePath = path.join(outDir, 'README.md');
  fs.writeFileSync(readmePath, readme);

  return { dir: outDir, readme: readmePath, workbook, sheets, figures };
}


function appendixManifests(dir) {
  const ev = evidence.readIndex(dir);
  const runsDir = paths.runsDir(dir);
  const runs = fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((f) => f.endsWith('.md')).sort() : [];
  let toolLines = [];
  for (const slug of pack.enabled(dir)) {
    try {
      const manifest = pack.load(PACKS_ROOT, slug);
      for (const t of manifest.tools || []) toolLines.push(`${t} (${slug})`);
    } catch { toolLines.push(`n/a (${slug} — manifest unreadable)`); }
  }
  if (!toolLines.length) toolLines = ['_none declared_'];
  return { evidence: ev, runs, toolLines };
}

function severityCounts(rows) {
  const order = ['Critical', 'High', 'Medium', 'Low', 'Informational'];
  const counts = {};
  for (const r of rows) {
    const sev = sevLabel(r);
    counts[sev] = (counts[sev] || 0) + 1;
  }
  return order.filter((s) => counts[s]).map((s) => `| ${s} | ${counts[s]} |`);
}

// CVSS 0.0 scores as severity 'None' (cvss.cjs); display as Informational.
function sevLabel(r) {
  return r.severity === 'None' ? 'Informational' : r.severity;
}

// ---------------------------------------------------------------------------
// ADR-025 — objective-driven attack graph. The client report's "Attack Path"
// and "Defensive Implications" sections are ASSEMBLED BY CODE from the graph
// (surface/graph.json, or a fresh compute) — the SDK copies nodes, hops,
// findings and severities; no number is retyped. The sections are emitted only
// when an objective is declared; if the graph is unavailable the report still
// assembles (the graph commands report their own errors).
// ---------------------------------------------------------------------------

function escCell(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|');
}

function attackPathBody(pathRes, g, rows) {
  const nodeById = new Map();
  if (g.nodes) for (const n of g.nodes) nodeById.set(n.id, n);
  const sevById = new Map(rows.map((r) => [r.id, sevLabel(r)]));
  const objective = g.objective || (pathRes && pathRes.objective) || '';
  const lines = [];
  lines.push(`**Objective:** ${escCell(objective)}`);
  if (g.crownArtifact) {
    lines.push(`**Crown artifact:** ${escCell(g.crownArtifact)}`);
  }
  lines.push('');
  const hops = pathRes && pathRes.ok && Array.isArray(pathRes.hops) ? pathRes.hops : [];
  if (hops.length) {
    lines.push('| Hop | From | To | Finding | Evidence | Severity |');
    lines.push('|-----|------|----|---------|----------|----------|');
    hops.forEach((e, i) => {
      const fnode = (nodeById.get(e.to) && nodeById.get(e.to).type === 'finding')
        ? e.to
        : (nodeById.get(e.from) && nodeById.get(e.from).type === 'finding')
          ? e.from
          : null;
      const evidence = Array.isArray(e.evidence) && e.evidence.length
        ? e.evidence.join(', ')
        : '_n/a_';
      const severity = fnode && sevById.has(fnode) ? escCell(sevById.get(fnode)) : '_n/a_';
      lines.push(
        `| ${i + 1} | ${escCell(e.from)} | ${escCell(e.to)} | ${escCell(fnode || '_n/a_')} | ${escCell(evidence)} | ${severity} |`
      );
    });
    lines.push('');
    const total = hops.length;
    lines.push(
      `**Route weight:** ${escCell(String(pathRes.totalWeight || total))} — ` +
      `${total} hop${total === 1 ? '' : 's'} from foothhold to objective.`
    );
    lines.push('');
  } else {
    lines.push(
      '_No confirmed path to the objective yet: no validated finding currently links a ' +
      'scoped foothold to it. The graph is in place (surface/graph.json); the cheapest ' +
      'route is assembled here and asserted by the shortest-path solver as soon as such ' +
      'a finding is validated. No hop is claimed in this section._'
    );
    lines.push('');
  }
  return lines;
}

function defensiveImplicationsBody(sim, g) {
  const nodes = g && g.nodes ? g.nodes : [];
  const labelOf = (id) => {
    const n = nodes.find((x) => x.id === id);
    return n ? (n.label || n.id) : String(id);
  };
  const lines = [];
  const chokepoints = sim && sim.ok ? (Array.isArray(sim.chokepoints) ? sim.chokepoints : []) : [];
  if (chokepoints.length === 0) {
    lines.push(
      '_No chokepoint identified: removing no single node breaks every route to the ' +
      'objective (no confirmed route yet, or multiple independent routes exist)._'
    );
    lines.push('');
  } else {
    lines.push('| Chokepoint | Defensive implication |');
    lines.push('|------------|-----------------------|');
    chokepoints.forEach((c) => {
      lines.push(
        `| ${escCell(c)} | removing this control makes the objective unreachable — the highest-leverage ` +
        'remediation target; after the fix, re-run the simulate command and confirm ' +
        'the objective is no longer reachable |'
      );
    });
    lines.push('');
  }
  lines.push(
    '_Chokepoints come from the simulate command (graph.simulate): nodes whose removal ' +
    'makes the objective unreachable. Fixing a chokepoint kills every confirmed route ' +
    'to the objective — it is both the top remediation and the retest anchor._'
  );
  lines.push('');
  return lines;
}

// ---------------------------------------------------------------------------
// Phase 22 (RETEST-01, plan 22-01): retest verdict flips. Grounding semantics
// (findings.cjs TRANSITIONS): validated -> retest_pending -> retested_pass |
// retested_fail, where retested_pass = the fix HELD (FIXED) and retested_fail
// = still vulnerable (RETAINED) — both gate-passing statuses. Upgrades flip
// verdicts BOTH ways, so the section lists BOTH directions with counts and
// never implies fixes are the only outcome. Rendered ONLY when a retested_*
// finding exists; without one the report stays byte-identical (pinned in
// report.test.cjs). A WORSE post-upgrade finding is a NEW registration — the
// register is append-only history — and the section states that rule in one
// line.
// ---------------------------------------------------------------------------
function flipSummaryBody(fixed, retained) {
  const listLines = (fs2) => fs2.length
    ? fs2.map((r) => `- ${r.id} ${escCell(r.title)} — ${sevLabel(r)} (CVSS ${r.cvss_score})`)
    : ['_none_'];
  return [
    '',
    'Upgrades flip verdicts in BOTH directions — this section lists each side',
    'explicitly: fixes that held AND findings that stayed vulnerable.',
    '',
    `**Fixed — fix held (retested_pass): ${fixed.length} finding${fixed.length === 1 ? '' : 's'}.** `,
    'The reproduction no longer succeeds after the upgrade.',
    ...listLines(fixed),
    '',
    `**Retained — still vulnerable (retested_fail): ${retained.length} finding${retained.length === 1 ? '' : 's'}.** `,
    'The fix is ineffective; the finding stands after the upgrade.',
    ...listLines(retained),
    '',
    'A finding that got WORSE after the upgrade is never overwritten: it is registered as a NEW finding.',
  ];
}

// ---------------------------------------------------------------------------
// Phase 34 (REP-04, plan 34-02): closure entries in RETEST.md. The standard
// (reference/vulnerability-finding-standard.md section 9) documents closure
// per finding: retest date, tested endpoint, validation steps, observed
// result, final status, supporting evidence — sourced from the STORED
// records (the existing retest record plus the new risk_accepted record),
// never fabricated: a field the record does not carry renders the explicit
// _not recorded_ marker (the document layer's convention). The final status
// is the closure vocabulary (findings.cjs closureStatus — validated 'Open',
// retest_pending 'Open (retest requested)', retested_pass 'Fixed',
// retested_fail 'Not Fixed', risk_accepted 'Risk Accepted', rejected 'Not
// Fixed (rejected at validation)').
// ---------------------------------------------------------------------------
const CLOSURE_NOT_RECORDED = '_not recorded_';

function closureEntryLines(r) {
  const retest = r.retest && typeof r.retest === 'object' ? r.retest : {};
  const risk = r.risk_acceptance && typeof r.risk_acceptance === 'object' ? r.risk_acceptance : null;
  const observed = retest.verdict === 'pass'
    ? 'FIX VERIFIED — the reproduction no longer succeeds'
    : retest.verdict === 'fail'
      ? 'STILL REPRODUCIBLE — the fix is ineffective'
      : CLOSURE_NOT_RECORDED;
  const evIds = Array.isArray(retest.evidence) ? retest.evidence : [];
  const lines = [
    `- Retest date: ${retest.date || CLOSURE_NOT_RECORDED}`,
    `- Tested endpoint: ${retest.endpoint || CLOSURE_NOT_RECORDED}`,
    `- Validation steps: ${retest.steps || CLOSURE_NOT_RECORDED}`,
    `- Observed result: ${observed}`,
    `- Final status: ${findings.closureStatus(r.status)}`,
    `- Supporting evidence: ${evIds.join(', ') || CLOSURE_NOT_RECORDED}`,
  ];
  if (retest.note) lines.push(`- Note: ${retest.note}`);
  if (risk) lines.push(`- Risk accepted by: ${risk.by} (${risk.date}) — ${risk.note}`);
  return lines;
}

function compile(dir, { variant = 'client', deliverableDir = null } = {}) {
  gateAndChain(dir);
  const id = path.basename(dir);
  const rows = sortedReportFindings(dir);
  const rejected = findings.list(dir, { status: 'rejected' });
  const project = readOr(paths.projectFile(dir));
  const scopeText = readOr(paths.scopeFile(dir));
  const accounts = readOr(paths.accountsFile(dir)).trim();
  const { cfg } = config.load(dir);
  const { evidence: evManifest, runs, toolLines } = appendixManifests(dir);
  const reportDir = paths.reportDir(dir);
  fs.mkdirSync(reportDir, { recursive: true });

  // 20-02: assemble the client deliverable folder (COPY semantics — the
  // engagement stays the source of truth) when --deliverable-dir is given,
  // and attach its inventory to every variant's result envelope.
  const finish = (res) => (deliverableDir
    ? { ...res, deliverable: assembleDeliverable(dir, path.resolve(deliverableDir), { rows, rejected }) }
    : res);

  // 35-01 (REP-05): the status cell of an owner-accepted row carries the
  // standard's closure verdict — the same wording the retest document's
  // verdict table uses (one vocabulary everywhere a status shows)
  const statusCell = (r) => (r.status === 'risk_accepted' ? 'RISK ACCEPTED' : r.status);
  const findingsTable = [
    '| ID | Title | CWE | CVSS | Severity | Status |',
    '|----|-------|-----|------|----------|--------|',
    ...rows.map((r) => `| ${r.id} | ${String(r.title).replace(/\|/g, '\\|')} | ${r.cwe} | ${r.cvss_score} | ${sevLabel(r)} | ${statusCell(r)} |`),
  ];

  if (variant === 'exec') {
    const out = path.join(reportDir, 'EXEC.md');
    fs.writeFileSync(out, [
      `# Executive Summary — ${id}`,
      '',
      `_TODO: reporter writes the leadership narrative (risk posture, the 3–5`,
      `findings that matter most, the single most important remediation)._`,
      '',
      '## Findings by severity',
      '',
      '| Severity | Count |',
      '|----------|-------|',
      ...severityCounts(rows),
      '',
      '## Findings register',
      '',
      ...findingsTable,
      '',
    ].join('\n'));
    return finish({ written: out, variant, findings: rows.length });
  }

  if (variant === 'retest') {
    const out = path.join(reportDir, 'RETEST.md');
    // 34-02 (REP-04): the retest document is the CLOSURE document — the
    // owner-accepted register joins the retested one (an acceptance closes a
    // finding exactly like a verified fix does), same severity-desc order.
    // 35-01 (REP-05): sortedReportFindings now INCLUDES risk_accepted, so the
    // closure rows ARE the report rows — no separate append, no duplicates.
    const closureRows = rows;
    const verdictCell = (r) => (r.status === 'risk_accepted'
      ? 'RISK ACCEPTED'
      : r.status.replace('retested_', '').toUpperCase());
    const lines = [
      `# Retest Verdicts — ${id}`,
      '',
      '| ID | Title | Severity | Verdict |',
      '|----|-------|----------|---------|',
      ...closureRows.map((r) => `| ${r.id} | ${String(r.title).replace(/\|/g, '\\|')} | ${sevLabel(r)} | ${verdictCell(r)} |`),
      '',
    ];
    for (const r of closureRows) {
      const det = findingDetail(dir, r);
      const retestSections = Object.keys(det).filter((k) => k.startsWith('Retest'));
      for (const k of retestSections) lines.push(`### ${r.id} — ${k}`, '', det[k], '');
    }
    // 34-02 (REP-04): the standard's closure entry per CLOSED finding —
    // retested_* or risk_accepted; a validated row has no closure record yet.
    for (const r of closureRows) {
      if (!(r.status.startsWith('retested') || r.status === 'risk_accepted')) continue;
      lines.push(`### ${r.id} — Closure`, '', ...closureEntryLines(r), '');
    }
    fs.writeFileSync(out, lines.join('\n'));
    return finish({ written: out, variant, findings: closureRows.length });
  }

  // client (default): full REPORT.md
  const draftPath = path.join(dir, 'report', 'REPORT.md');

  // ADR-025: the Attack Path + Defensive Implications sections are ASSEMBLED
  // BY CODE from the graph (surface/graph.json, or a fresh compute) when an
  // objective is declared; they sit between Findings and Compliance Mapping.
  // If the graph is unavailable, the sections are omitted and the rest of the
  // report still assembles (the graph commands report their own errors).
  let g = null, pathRes = null, sim = null;
  try {
    // The graph is first built at `mapped`, before any finding exists. By the
    // time we compile (reporting / retest), the register is settled — rebuild
    // so the Attack Path reflects the real findings (and retest verdicts), not
    // the finding-less mapped-time graph. If no objective is set, build is a
    // graceful no-op and we fall back to whatever is stored.
    try { graph.build(dir); } catch (e) { /* keep the stored graph.json */ }
    g = graph.readGraph(dir);
    pathRes = g ? graph.shortest(dir, g.objective || undefined) : null;
    sim = g ? graph.simulate(dir) : null;
  } catch (e) {
    g = pathRes = sim = null;
  }
  const hasObjective = !!(g && g.objective);

  const findingBodies = [];
  // EVID-01: ledger records by id — figure lookup for the step interleave
  const recById = new Map(evManifest.map((e) => [e.id, e]));
  for (const r of rows) {
    const det = findingDetail(dir, r);
    // 35-01 (REP-03): the 9-section standard block — structured fields first,
    // legacy det[] prose as the fallback (never '_pending_' for a complete
    // record), evidence combined into the PoC through the 20-01 interleave
    findingBodies.push(...findingBlock(dir, r, { reportDir, det, recById }).lines);
    // legacy '## Retest — <date>' log lanes ride after the block (the standard's
    // section 9 above is sourced from the record itself)
    for (const k of Object.keys(det).filter((x) => /^Retest — /.test(x))) {
      findingBodies.push(`**${k}.** ${det[k]}`, '');
    }
  }

  // Phase 22 (RETEST-01): the flip summary renders ONLY when a retested_*
  // finding exists — placed after the findings summary. Without retested
  // findings the sections array is unchanged and the report byte-identical
  // (pinned by the 22-01 tests).
  const fixedRows = rows.filter((r) => r.status === 'retested_pass');
  const retainedRows = rows.filter((r) => r.status === 'retested_fail');
  const hasRetested = fixedRows.length + retainedRows.length > 0;

  const sections = [
    { h: 'Executive Summary', body: [
      '',
      '_TODO: reporter writes this — leadership language, the 3–5 findings that',
      'matter most, the single most important remediation. One page max._',
      '',
      '### Findings by severity',
      '',
      ...severityCounts(rows),
    ] },
    { h: 'Scope & Methodology', body: [
      '',
      `**Box level:** ${cfg.box || '_not recorded_'}`,
      '',
      '### In scope (from SCOPE.md)',
      '',
      scopeSection(scopeText, 'In Scope') || '_see SCOPE.md_',
      '',
      '### Project',
      '',
      scopeSection(project, 'Objectives') || '_see PROJECT.md_',
      '',
      '### Coverage limitations (verbatim from SCOPE.md)',
      '',
      scopeSection(scopeText, 'Coverage notes') || '_none stated_',
    ] },
    { h: 'Findings', body: [
      '',
      ...findingsTable,
      '',
      ...findingBodies,
    ] },
    ...(hasRetested
      ? [{ h: 'Retest Verdict Flips', body: flipSummaryBody(fixedRows, retainedRows) }]
      : []),
    ...(hasObjective
      ? [
          { h: 'Attack Path', body: attackPathBody(pathRes, g, rows) },
          { h: 'Defensive Implications', body: defensiveImplicationsBody(sim, g) },
        ]
      : []),
    { h: 'Compliance Mapping', body: [
      '',
      '_TODO: reporter maps findings + pack coverage to the client frameworks',
      'named in PROJECT.md (SAMA CSF / PCI DSS / …). Mark gaps explicitly —',
      'never invent a mapping._',
    ] },
    { h: 'Appendix', body: [
      '',
      '### Tools (enabled packs)',
      '',
      ...toolLines.map((t) => `- ${t}`),
      '',
      '### Accounts',
      '',
      accounts || '_none_',
      '',
      '### Evidence manifest (hash-chained ledger, ADR-016)',
      '',
      ...evManifest.map((e) => `- ${e.id} — ${e.path} (sha256 ${String(e.sha256).slice(0, 12)}…)`),
      '',
      '### Raw-log manifest (runs/)',
      '',
      ...(runs.length ? runs.map((r) => `- ${r}`) : ['_no run logs_']),
      '',
      '### Rejected findings (did not meet the validation bar)',
      '',
      ...(rejected.length
        ? rejected.map((r) => `- ${r.id} ${r.title} — rejected at independent replay`)
        : ['_none_']),
    ] },
  ];
  const parts = [`# Penetration Test Report — ${id}`];
  let n = 1;
  for (const s of sections) {
    parts.push(`## ${n++}. ${s.h}`, ...s.body, '');
  }
  fs.writeFileSync(draftPath, parts.join('\n'));
  return finish({ written: draftPath, variant, findings: rows.length, rejected: rejected.length });
}

/**
 * ---------- v0.6 01-03: report.verify (brief 1.6 / ADR-023) ----------
 *
 * verifyReport is the "report gate". It is the deterministic backstop that would
 * have caught the 20260924 delivery (a report marked REVIEW-READY while the
 * register was empty / inconsistent):
 *
 *   1. PLACEHOLDER SCAN — the reporter must have replaced every _TODO: / FIXME
 *      / REDACTED block that report.compile emits. A fresh (unfilled) REPORT.md
 *      is therefore REFUSED.
 *   2. REGISTER SYNC — the findings table rendered into the report must match
 *      the findings register (findings/INDEX.md) exactly: same set of finding
 *      ids and same severity per id. Any missing, extra, or severity-divergent
 *      row is a REFUSAL that names the offending id.
 *
 * The check is two-sided and deterministic: the severity used is normalized so
 * the client-facing "Informational" band (sevLabel) and the register's raw
 * "None" severity compare equal. report.compile deliberately emits placeholders
 * for the reporter, so compile() does NOT call verifyReport(); the `report.verify`
 * CLI command is the separate gate the reporter must clear before delivery.
 */
const PLACEHOLDER_RE = /[Tt]ODO|[Ff]IXME|[Rr]EDACTED/g;
const PLACEHOLDER_MARKERS_RE = /[Tt]ODO|[Ff]IXME|[Rr]EDACTED/;

// Split a markdown table row into cells. report.compile escapes pipes inside
// titles/cwe as \\| so a literal "|" in a cell doesn't break alignment; the
// unescaped form would silently split that cell into two. Restore them first.
function splitCells(line) {
  return line.replace(/\\\|/g, '\x00').split('|').map((c) => c.replace(/\x00/g, '|').trim());
}

// A row is the table separator iff every non-empty cell is dashes/colons.
function isSeparatorRow(cells) {
  return cells.some((c) => /^[\-:]+$/.test(c))
    && cells.every((c) => /^[\-: ]*$/.test(c));
}

/**
 * parseFindingsRows — extract the findings-register table from any markdown
 * document. Returns [{id, title, cwe, cvss, severity, status}, ...]. Only
 * tables whose header row reads `| ID | ... | Severity |` are considered
 * (this disambiguates the findings register from the severity-count table
 * `| Severity | Count |` and the retest verdict table
 * `| ID | Title | Severity | Verdict |`).
 */
function parseFindingsRows(text) {
  const lines = text.split('\n');
  const rows = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim().startsWith('|')) {
      const run = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        run.push(lines[i]);
        i++;
      }
      const cells = run.map(splitCells);
      const headerIdx = cells.findIndex((c) => c[1] === 'ID' && c[5] === 'Severity');
      if (headerIdx === -1) continue;
      for (let r = headerIdx + 1; r < cells.length; r++) {
        const c = cells[r];
        if (isSeparatorRow(c)) continue;
        if (c.length < 6) continue;
        rows.push({ id: c[1], title: c[2] || '', cwe: c[3] || '', cvss: c[4] || '', severity: c[5], status: c[6] || '' });
      }
    } else {
      i++;
    }
  }
  return rows;
}

// Client-facing severity band: "None" (CVSS 0.0) is displayed as
// "Informational" (report.cjs sevLabel); the raw register uses "None".
// Normalize so the two sides compare equal.
function normSeverity(s) {
  let v = String(s == null ? '' : s).trim();
  if (!v) return '';
  if (v.toLowerCase() === 'none') return 'Informational';
  return v.charAt(0).toUpperCase() + v.slice(1);
}

/** ADR-025 — parse the "## N. Attack Path" table rows out of a report.
 *  Returns null if the section is absent (nothing to ground), otherwise an
 *  array of {from, to, finding} for each hop row. */
function attackPathRows(text) {
  const lines = text.split('\n');
  const startIdx = lines.findIndex((l) => /^##\s.+\bAttack Path\b/i.test(l));
  if (startIdx === -1) return null;
  const endIdx = lines.findIndex((l, i) => i > startIdx && /^##\s.+$/.test(l));
  const sectionLines = endIdx === -1 ? lines.slice(startIdx + 1) : lines.slice(startIdx + 1, endIdx);
  const rows = [];
  let header = null;
  for (const l of sectionLines) {
    if (!l.trim().startsWith('|')) continue;
    const cells = splitCells(l);
    const candidate = { from: -1, to: -1, finding: -1 };
    cells.forEach((c, idx) => {
      const k = c.toLowerCase();
      if (k === 'from' && candidate.from < 0) candidate.from = idx;
      else if (k === 'to' && candidate.to < 0) candidate.to = idx;
      else if (k === 'finding' && candidate.finding < 0) candidate.finding = idx;
    });
    if (candidate.from >= 0 && candidate.to >= 0 && candidate.finding >= 0) {
      header = candidate;
      continue;
    }
    if (!header) continue;
    if (isSeparatorRow(cells)) continue;
    rows.push({
      from: (cells[header.from] || '').trim(),
      to: (cells[header.to] || '').trim(),
      finding: (cells[header.finding] || '').trim(),
    });
  }
  const body = lines.slice(startIdx, endIdx === -1 ? lines.length : endIdx).join('\n');
  return { rows, body };
}

function verifyReport(engagementDir) {
  if (!engagementDir) throw new Error('report.verify requires --engagement <dir>');
  const reportDir = paths.reportDir(engagementDir);
  let reportFile;
  if (fs.existsSync(path.join(reportDir, 'REPORT.md'))) reportFile = path.join(reportDir, 'REPORT.md');
  else if (fs.existsSync(path.join(reportDir, 'EXEC.md'))) reportFile = path.join(reportDir, 'EXEC.md');
  else {
    throw new Error('no compiled report at report/REPORT.md (run report.compile first) — cannot verify an uncompiled report (v0.6 01-03)');
  }
  const errors = [];

  // 1. placeholder scan across every compiled report file in report/.
  const mdFiles = fs.existsSync(reportDir)
    ? fs.readdirSync(reportDir).filter((f) => f.endsWith('.md'))
    : [];
  for (const f of mdFiles) {
    const t = fs.readFileSync(path.join(reportDir, f), 'utf8');
    const hits = t.split('\n').filter((l) => PLACEHOLDER_MARKERS_RE.test(l));
    if (hits.length) {
      const first = hits[0].trim();
      errors.push(`${f}: ${hits.length} unfilled reporter placeholder(s) remain — e.g. "${first.slice(0, 80)}"`);
    }
  }

  // 2. findings table vs findings register (findings/INDEX.md).
  const registerFile = paths.findingsIndex(engagementDir);
  const registerRows = fs.existsSync(registerFile)
    ? parseFindingsRows(fs.readFileSync(registerFile, 'utf8'))
    : [];
  const reportRows = parseFindingsRows(fs.readFileSync(reportFile, 'utf8'));
  const reportText = fs.readFileSync(reportFile, 'utf8');
  const byIdRegister = new Map(registerRows.map((r) => [r.id, r]));
  const byIdReport = new Map(reportRows.map((r) => [r.id, r]));
  for (const r of registerRows) {
    if (!byIdReport.has(r.id)) {
      errors.push(`findings table is missing register finding ${r.id} ("${r.title || ''}")`);
    }
  }
  for (const r of reportRows) {
    const reg = byIdRegister.get(r.id);
    if (!reg) {
      errors.push(`findings table lists finding ${r.id} which is not in the register`);
    } else if (normSeverity(r.severity) !== normSeverity(reg.severity)) {
      errors.push(`severity divergence for ${r.id}: report="${r.severity}" register="${reg.severity}"`);
    }
  }

  // 3. ADR-025 — the Attack Path section, when present, must be grounded.
  //    - every cited finding is in the register,
  //    - every path node exists in the graph and any asset node is in-scope,
  //    - the declared objective is named in the section.
  const ap = attackPathRows(reportText);
  let g = null;
  if (ap) {
    try {
      g = graph.readGraph(engagementDir);
    } catch (e) {
      g = null;
    }
    for (const r of ap.rows) {
      if (r.finding && !byIdRegister.has(r.finding)) {
        errors.push(`attack path cites finding ${r.finding} that is not in the register`);
      }
    }
    const nodeById = g && Array.isArray(g.nodes)
      ? new Map(g.nodes.map((n) => [n.id, n]))
      : new Map();
    const allPathIds = new Set();
    for (const r of ap.rows) {
      if (r.from) allPathIds.add(r.from);
      if (r.to) allPathIds.add(r.to);
    }
    for (const nid of allPathIds) {
      const n = nodeById.get(nid);
      if (!n) {
        errors.push(`attack path references unknown node ${nid} (not in the graph)`);
      } else if (n.type === 'asset' && n.inScope !== true) {
        errors.push(`attack path uses out-of-scope asset node ${nid}`);
      }
    }
    if (g && g.objective) {
      const obj = String(g.objective);
      if (!ap.body.includes(obj)) {
        errors.push(`attack path section does not name the declared objective ${obj}`);
      }
    }
    if (ap.rows.length && !g) {
      errors.push('attack path is present but the graph (surface/graph.json) is unreadable — cannot ground the hops');
    }
  }

  return {
    ok: errors.length === 0,
    error: errors.length ? errors.join(' ') : null,
    checks: {
      placeholders: errors.filter((e) => /placeholder/.test(e)).length,
      findings: { report: reportRows.length, register: registerRows.length },
      attackPath: ap ? { rows: ap.rows.length } : undefined,
    },
  };
}

// internals are exported for lib/pdf.cjs (v0.6 01-04): the PDF payload must
// assemble findings with the EXACT same ordering/severity normalization the
// markdown report uses — one implementation, two consumers. parseFindingsRows
// is additionally consumed by lib/audit.cjs (v0.6 03-01): the findings-index
// and report-freshness checks parse the SAME table shape verifyReport does.
// 35-01 (REP-03): findingBlock is the shared 9-section source — REPORT.md
// blocks and the PDF payload sections both come from it.
module.exports = { compile, verifyReport, sortedReportFindings, sevLabel, sections, findingDetail, parseFindingsRows, findingBlock };
