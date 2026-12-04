'use strict';
/**
 * pdf.cjs — report.pdf: formal (keystone-style) PDF export (v0.6 01-04,
 * brief 1.11 / ADR-014 lane-B host tool).
 *
 * Flow (every refusal names its gate):
 *   1. engagement marker — STATE.md with status frontmatter (flat layout).
 *   2. gate report.verify — verifyReport() must pass (no reporter
 *      placeholders; findings table in sync with the register).
 *   3. gate approval:report — approvals.isApproved(dir, 'report') must be
 *      true: the human checkpoint on report/REPORT.md (ADR-023). PDF export
 *      happens only AFTER recorded human approval.
 *   4. probe — the renderer is a Python/ReportLab script running on the HOST
 *      (lane B, ADR-014). The sdk stays ZERO-DEPENDENCY: it never installs
 *      anything. A failed probe returns ok:false with exact setup
 *      instructions (venv + pip install reportlab + PENSIEVE_PDF_PYTHON).
 *   5. execute — the engagement payload (findings register + evidence ledger
 *      + PROJECT/SCOPE metadata + branding) is passed to the renderer as JSON
 *      on stdin; report/REPORT.pdf comes back; its path + sha256 are returned.
 *
 * Branding: neutral Pensieve defaults in assets/branding/config.json, with
 * per-engagement overrides via config.yaml (pdf_brand_org / pdf_brand_accent
 * / pdf_brand_footer / pdf_classification / pdf_tlp — see lib/config.cjs).
 * Keystone's own brand identity is NOT carried over.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fm = require('./frontmatter.cjs');
const state = require('./state.cjs');
const paths = require('./paths.cjs');
const config = require('./config.cjs');
const evidence = require('./evidence.cjs');
const approvals = require('./approvals.cjs');
const report = require('./report.cjs');

const REPO_ROOT = path.join(__dirname, '..', '..', '..');
const RENDERER = path.join(__dirname, 'renderers', 'formal_report.py');
const BRANDING_DIR = path.join(REPO_ROOT, 'assets', 'branding');
const BRANDING_CONFIG = path.join(BRANDING_DIR, 'config.json');

// Last-resort defaults if assets/branding/config.json is unreadable — the
// neutral Pensieve identity (keystone's brand is deliberately NOT reused).
const BRAND_FALLBACK = {
  companyName: 'PENSIEVE',
  reportTitle: 'Penetration Test Report',
  accentColor: '1F5F6B',
  footerText: 'Confidential — for the intended recipients only',
  logoFile: null,
};

const SETUP_INSTRUCTIONS = [
  'report.pdf renders via a lane-B host tool (ADR-014): python3 with ReportLab on the HOST.',
  'The sdk is zero-dependency and will not install it for you. Setup:',
  '  python3 -m venv ~/.venvs/pensieve-pdf',
  '  ~/.venvs/pensieve-pdf/bin/pip install reportlab',
  '  export PENSIEVE_PDF_PYTHON=~/.venvs/pensieve-pdf/bin/python3',
  '(alternative: python3 -m pip install --user reportlab to use the system python3)',
].join('\n');

function refuse(gate, error, extra = {}) {
  return { ok: false, gate, error, data: null, ...extra };
}

function readOr(file, fallback = '') {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fallback;
}

/** probe python3 (+ optional override) for an importable reportlab */
function probePython(py) {
  let r;
  try {
    r = spawnSync(py, ['-c', 'import reportlab'], { encoding: 'utf8' });
  } catch (e) {
    return { ok: false, reason: `python probe could not start (${py}): ${e.message}` };
  }
  if (r.error) {
    return { ok: false, reason: `python3 not found on the host (looked for "${py}")` };
  }
  if (r.status !== 0) {
    return { ok: false, reason: `python3 found ("${py}") but reportlab is not importable` };
  }
  return { ok: true, python: py };
}

/** branding resolution: assets/branding/config.json < config.yaml overrides */
function resolveBranding(cfg) {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(BRANDING_CONFIG, 'utf8'));
  } catch { /* missing/corrupt branding config degrades to fallback */ }
  const b = { ...BRAND_FALLBACK, ...file };
  if (cfg.pdf_brand_org) b.companyName = String(cfg.pdf_brand_org);
  if (cfg.pdf_brand_accent) b.accentColor = String(cfg.pdf_brand_accent);
  if (cfg.pdf_brand_footer) b.footerText = String(cfg.pdf_brand_footer);
  b.accentColor = String(b.accentColor || BRAND_FALLBACK.accentColor).replace(/^#/, '');
  // logo: resolved to an absolute path only when it really exists inside
  // assets/branding/ (the renderer treats a missing logo as "no logo").
  b.logoPath = null;
  if (b.logoFile && typeof b.logoFile === 'string') {
    const lp = path.resolve(BRANDING_DIR, b.logoFile);
    if (lp.startsWith(BRANDING_DIR + path.sep) && fs.existsSync(lp) && fs.statSync(lp).isFile()) {
      b.logoPath = lp;
    }
  }
  delete b.logoFile;
  return b;
}

/** the approved report source: REPORT.md (the approved artifact) > EXEC.md */
function reportSource(dir) {
  const rd = paths.reportDir(dir);
  for (const f of ['REPORT.md', 'EXEC.md']) {
    const p = path.join(rd, f);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** reporter prose for the executive summary: the '## ... Executive Summary'
 *  section of the approved report, markdown tables stripped (the PDF renders
 *  its own tables from the register). */
function execSummary(body) {
  const secs = report.sections(body);
  const key = Object.keys(secs).find((k) => /executive summary/i.test(k));
  if (!key) return [];
  return secs[key]
    .split('\n')
    .filter((l) => !l.trim().startsWith('|'))
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * assemblePayload(dir) — the data contract with the Python renderer.
 * Findings come from the register via report.sortedReportFindings (the SAME
 * ordering/severity the markdown report uses); each finding's payload carries
 * the ordered 9-section standard shape (report.findingBlock — 35-01 REP-03:
 * ONE sourcing for REPORT.md and the PDF, structured fields first, legacy
 * prose fallback) and the per-finding prose keys formal_report.py reads,
 * derived from the same sections; evidence comes from the hash-chained ledger.
 */
function assemblePayload(dir) {
  const { cfg } = config.load(dir);
  const branding = resolveBranding(cfg);
  const id = path.basename(path.resolve(dir));
  const src = reportSource(dir);
  const { data: srcFm, body: srcBody } = src ? fm.parse(readOr(src)) : { data: {}, body: '' };

  const scopeSecs = report.sections(readOr(paths.scopeFile(dir)));
  const projectSecs = report.sections(readOr(paths.projectFile(dir)));

  const rows = report.sortedReportFindings(dir);
  const findingsPayload = rows.map((r) => {
    // 35-01 (REP-03): the ordered 9-section payload — formal_report.py renders
    // the standard's section order from it (reportDir omitted = payload mode)
    const { sections } = report.findingBlock(dir, r);
    const sec = (key) => {
      const s = sections.find((x) => x.key === key);
      return s && s.text ? s.text : '';
    };
    return {
      id: r.id,
      title: String(r.title || ''),
      cwe: r.cwe || '—',
      cvss_score: r.cvss_score,
      cvss_vector: r.cvss_vector || '',
      severity: report.sevLabel(r),
      status: r.status,
      assets: r.assets || [],
      evidence: r.evidence || [],
      sections,
      // legacy per-finding prose keys — now fed from the new standard fields
      // (structured first, legacy prose fallback), never '_pending_'
      summary: sec('description'),
      impact: sec('impact'),
      evidence_text: sec('poc'),
      remediation: sec('remediation'),
    };
  });

  const rejected = require('./findings.cjs').list(dir, { status: 'rejected' })
    .map((r) => ({ id: r.id, title: String(r.title || '') }));

  return {
    schema: 'pensieve.report-pdf/1',
    meta: {
      engagement: id,
      title: `${branding.reportTitle} — ${id}`,
      client: srcFm.client || '—',
      service: srcFm.service || 'Penetration Test',
      classification: String(cfg.pdf_classification || 'CONFIDENTIAL'),
      tlp: String(cfg.pdf_tlp || 'AMBER'),
      version: srcFm.version || '1.0',
      date: (srcFm.approved_at ? String(srcFm.approved_at).slice(0, 10) : null)
        || new Date().toISOString().slice(0, 10),
      reference: id,
      prepared_by: srcFm.prepared_by || 'pensieve-reporter',
      approved_by: srcFm.approved_by || null,
      approved_at: srcFm.approved_at || null,
    },
    branding,
    executive_summary: execSummary(srcBody),
    scope: {
      in_scope: scopeSecs['In Scope'] || '',
      out_of_scope: scopeSecs['Out of Scope'] || '',
      coverage_notes: scopeSecs['Coverage notes'] || '',
      objectives: projectSecs.Objectives || '',
    },
    findings: findingsPayload,
    evidence: evidence.readIndex(dir).map((e) => ({
      id: e.id, path: e.path, sha256: e.sha256,
      finding_id: e.finding_id ?? null, note: e.note ?? null, stored_at: e.stored_at || null,
    })),
    rejected,
  };
}

/**
 * render(dir, { out, python }) — the report.pdf pipeline. JSON-style
 * envelope { ok, gate, error, data }; every refusal names its gate.
 */
function render(dir, { out = null, python = null } = {}) {
  if (!dir || !state.isEngagement(dir)) {
    return refuse('engagement-marker',
      'report.pdf requires an engagement dir (no STATE.md with status frontmatter at the given path)');
  }

  // Gate 1: report.verify (brief 1.6/1.11) — placeholders + register sync.
  let v;
  try {
    v = report.verifyReport(dir);
  } catch (e) {
    return refuse('report.verify', `gate report.verify refused: ${e.message}`);
  }
  if (!v.ok) {
    return refuse('report.verify', `gate report.verify refused: ${v.error}`);
  }

  // Gate 2: recorded human approval of report/REPORT.md (ADR-023).
  if (!approvals.isApproved(dir, 'report')) {
    return refuse('approval:report',
      'gate approval:report refused — report/REPORT.md is not approved. '
      + 'Record the checkpoint: pensieve-sdk approve --engagement <dir> --artifact report --by <name>');
  }

  // Lane-B probe (ADR-014): python3 + reportlab on the HOST. Never install,
  // never crash — return exact setup instructions.
  const py = python || process.env.PENSIEVE_PDF_PYTHON || 'python3';
  const probe = probePython(py);
  if (!probe.ok) {
    return refuse('renderer-probe', `${probe.reason}.\n${SETUP_INSTRUCTIONS}`,
      { instructions: SETUP_INSTRUCTIONS });
  }

  if (!fs.existsSync(RENDERER)) {
    return refuse('renderer-exec', `renderer script missing from the sdk install: ${RENDERER}`);
  }

  const payload = assemblePayload(dir);
  const outPath = out || path.join(paths.reportDir(dir), 'REPORT.pdf');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const r = spawnSync(py, [RENDERER, '--output', outPath], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) {
    return refuse('renderer-exec', `renderer failed to start: ${r.error.message}`);
  }
  if (r.status !== 0) {
    return refuse('renderer-exec',
      `renderer exited ${r.status}: ${(r.stderr || '').trim().slice(-500)}`);
  }
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
    return refuse('renderer-exec', 'renderer reported success but the PDF is missing or empty');
  }
  const buf = fs.readFileSync(outPath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    ok: true, gate: null, error: null,
    data: { written: outPath, sha256, bytes: buf.length, findings: payload.findings.length },
  };
}

module.exports = { render, assemblePayload, probePython, resolveBranding, SETUP_INSTRUCTIONS, RENDERER };
