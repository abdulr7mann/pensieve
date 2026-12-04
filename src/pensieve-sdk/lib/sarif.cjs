'use strict';
/**
 * sarif.cjs — SARIF 2.1.0 export of the findings register (ADR-013).
 * One direction here: PENSIEVE -> SARIF (pipelines: GitHub code scanning,
 * GitLab, DefectDojo…). The reverse (tool-native SARIF -> draft findings)
 * is the M1 ingest lane.
 *
 * Mapping:
 *   finding.id            -> rule.id + result.ruleId
 *   severity              -> level: Critical/High=error, Medium=warning, Low=note, None=none
 *   cwe                   -> rule relationships (CWE taxonomy reference)
 *   cvss vector+score     -> rule properties + result fingerprint
 *   evidence hashes       -> partialFingerprints (integrity anchor)
 * Only validated findings are exported by default (the register gate holds).
 *
 * Ingest (parseSarif): tool-native SARIF -> DRAFT finding inputs. Ingest is
 * NOT a verdict: imported rows land as drafts and face the same independent
 * replay gate as everything else (ADR-013). Provenance (tool name) is kept
 * in the summary; rows without a CVSS vector get an unscored placeholder so
 * the register stays well-formed — the validator assigns the real vector.
 */

const UNSCORED_VECTOR = 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:N'; // 0.0 None

/** rule map id -> {title, cwe, cvss_vector} for one run */
function ruleIndex(run) {
  const rules = run?.tool?.driver?.rules || [];
  const idx = new Map();
  for (const r of rules) {
    const rel = (r.relationships || [])
      .map((x) => /CWE-(\d+)/.exec(x?.target?.id || '')?.[0])
      .find(Boolean);
    idx.set(r.id, {
      title: r.shortDescription?.text || r.name || null,
      cwe: r.properties?.cwe || rel || null,
      cvss_vector: r.properties?.cvss_vector || null,
    });
  }
  return idx;
}

const SKIP_KINDS = new Set(['pass', 'notApplicable', 'informational']);

function parseSarif(log) {
  if (!log || typeof log !== 'object' || !Array.isArray(log.runs)) {
    throw new Error('not a SARIF log (missing runs[])');
  }
  const out = [];
  for (const run of log.runs) {
    const tool = run?.tool?.driver?.name || 'unknown-tool';
    const idx = ruleIndex(run);
    for (const res of run.results || []) {
      const kind = res.kind || 'fail'; // spec default
      if (SKIP_KINDS.has(kind)) continue;
      const rule = res.ruleId ? idx.get(res.ruleId) : null;
      const message = res.message?.text || '';
      const title = (rule?.title || message || res.ruleId || 'untitled').slice(0, 200);
      out.push({
        title,
        cwe: rule?.cwe || null,
        cvss_vector: rule?.cvss_vector || UNSCORED_VECTOR,
        summary: `${message}${res.ruleId ? ` [${res.ruleId}]` : ''} — imported from ${tool} via SARIF; replay required (ingest is not a verdict)`,
      });
    }
  }
  return out;
}

module.exports = { buildSarif, levelFor, parseSarif, UNSCORED_VECTOR };

function levelFor(severity) {
  switch (severity) {
    case 'Critical':
    case 'High': return 'error';
    case 'Medium': return 'warning';
    case 'Low': return 'note';
    default: return 'none';
  }
}

function cweNumber(cwe) {
  const m = /CWE-(\d+)/.exec(cwe || '');
  return m ? parseInt(m[1], 10) : null;
}

function ruleFor(f) {
  const n = cweNumber(f.cwe);
  return {
    id: f.id,
    name: String(f.title || f.id).replace(/[^A-Za-z0-9]+/g, ' ').trim().slice(0, 120),
    shortDescription: { text: String(f.title || '').slice(0, 200) },
    fullDescription: { text: `${f.cwe || 'no-cwe'} — CVSS ${f.cvss_score} (${f.severity})` },
    properties: {
      cwe: f.cwe || null,
      cvss_vector: f.cvss_vector,
      cvss_score: f.cvss_score,
      severity: f.severity,
      'problem.severity': levelFor(f.severity) === 'error' ? 'error' : 'warning',
      ...(n ? { tags: [`CWE-${n}`, 'security'] } : { tags: ['security'] }),
    },
    ...(n ? {
      relationships: [{
        target: {
          id: `CWE-${n}`,
          toolComponent: { name: 'CWE', version: '4.12' },
        },
        kinds: ['superset'],
      }],
    } : {}),
  };
}

function resultFor(f) {
  return {
    ruleId: f.id,
    level: levelFor(f.severity),
    kind: 'fail',
    message: { text: `${f.title}${f.assets?.length ? ` (assets: ${f.assets.join(', ')})` : ''}` },
    properties: {
      status: f.status,
      assets: f.assets || [],
      evidence: f.evidence || [],
    },
    partialFingerprints: {
      'pensieve/cvss': `${f.cvss_vector}=${f.cvss_score}`,
      'pensieve/finding': String(f.id),
    },
  };
}

function buildSarif(findingsList, opts = {}) {
  const rows = findingsList.filter((f) => f.status && f.status !== 'draft');
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [{
      tool: {
        driver: {
          name: 'PENSIEVE',
          version: opts.version || '0.1.0',
          informationUri: 'https://github.com/abdulr7mann/pensieve',
          rules: rows.map(ruleFor),
        },
      },
      results: rows.map(resultFor),
      properties: {
        engagement: opts.engagement || null,
        generated: new Date().toISOString(),
        note: 'validated findings only; drafts never leave the register',
      },
    }],
  };
}

