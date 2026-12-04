'use strict';
/**
 * findings.cjs — findings register: add, status machine, report gate, index (ADR-005/006).
 * Status flow: draft -> validated|rejected; validated -> retest_pending -> retested_pass|retested_fail
 *            | validated -> risk_accepted (34-02 REP-04: owner-gated terminal closure)
 * CVSS score/severity are COMPUTED from the vector here — never taken from the caller.
 */

const fs = require('node:fs');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const cvss = require('./cvss.cjs');
const paths = require('./paths.cjs');

// ---------------------------------------------------------------------------
// Phase 33 (REP-01): severity-letter finding IDs + structured standard fields
// (binding contract: reference/vulnerability-finding-standard.md).
//
// New registrations are IDed by SEVERITY LETTER + per-severity sequence
// (C-1, C-2 / H-1 / M-1 / L-1 / I-1), assigned ONCE from the SDK-computed
// CVSS bucket and IMMUTABLE — later status changes or re-scores never touch
// the id; the CURRENT severity stays its own stored/displayed field. Legacy
// F-### ids from existing engagements remain valid forever and resolve
// everywhere alongside the letter format (one resolver, below).
// ---------------------------------------------------------------------------

/** rank for the canonical register order (severity desc, then registration) */
const SEVERITY_RANK = { Critical: 4, High: 3, Medium: 2, Low: 1, None: 0, Informational: 0 };
/** CVSS bucket (cvss.severityBand: >=9.0 C, >=7.0 H, >=4.0 M, >0 L, 0.0 I) -> id letter */
const SEVERITY_LETTER = { Critical: 'C', High: 'H', Medium: 'M', Low: 'L', None: 'I', Informational: 'I' };
/** the Affected Assets fields of the standard (section 3) */
const AFFECTED_KEYS = ['app', 'env', 'host', 'endpoint', 'method', 'parameter', 'ip'];

/**
 * CWE -> OWASP Top 10 / API Security Top 10 derivation (standard section 8:
 * auto-derived from the CWE, best-effort, OVERRIDABLE via --references-owasp,
 * and never forced when nothing maps). One CWE may derive several references
 * (e.g. CWE-639 -> A01 access control AND API1 BOLA).
 */
const CWE_TO_OWASP = [
  { ref: 'OWASP Top 10 A01:2021 — Broken Access Control',
    cwes: [22, 35, 59, 276, 284, 285, 402, 425, 441, 552, 639, 654, 668, 862, 863, 869] },
  { ref: 'OWASP Top 10 A02:2021 — Cryptographic Failures',
    cwes: [261, 295, 310, 319, 321, 322, 323, 324, 325, 326, 327, 328, 329, 330, 331, 335, 336, 337, 338, 340, 347] },
  { ref: 'OWASP Top 10 A03:2021 — Injection',
    cwes: [20, 74, 75, 77, 78, 79, 80, 83, 87, 88, 89, 90, 91, 93, 94, 95, 96, 97, 98, 99, 113, 116] },
  { ref: 'OWASP Top 10 A05:2021 — Security Misconfiguration',
    cwes: [2, 11, 13, 15, 16, 260, 315, 520, 521, 538, 541, 542, 547, 611, 614, 756] },
  { ref: 'OWASP Top 10 A07:2021 — Identification and Authentication Failures',
    cwes: [255, 259, 287, 288, 290, 294, 303, 307, 346, 384, 613, 640, 798, 916] },
  { ref: 'OWASP API Security Top 10 API1:2023 — Broken Object Level Authorization',
    cwes: [284, 285, 639, 862, 863] },
  { ref: 'OWASP API Security Top 10 API2:2023 — Broken Authentication',
    cwes: [287, 303, 613, 798] },
];

function deriveOwaspRefs(cwe) {
  const n = cweNumber(cwe);
  if (n == null) return [];
  return CWE_TO_OWASP.filter((e) => e.cwes.includes(n)).map((e) => e.ref);
}

/** severity-letter id for the NEXT registration of the given bucket letter */
function nextLetterId(existingIds, letter) {
  let max = 0;
  const re = new RegExp(`^${letter}-(\\d+)$`);
  for (const id of existingIds || []) {
    const m = re.exec(String(id));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${letter}-${max + 1}`;
}

/** global registration order: legacy F-number, or the stored seq of new-format rows */
function regSeqOf(f) {
  if (typeof f.seq === 'number') return f.seq;
  const m = /^F-(\d{3,})$/.exec(String(f.id || ''));
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
}

function nextRegSeq(rows) {
  let max = 0;
  for (const r of rows) max = Math.max(max, regSeqOf(r));
  return max + 1;
}

/**
 * normalizeFindingId — the canonical form used for EVERY id comparison:
 * legacy F-### loses its zero padding (F-001/F-1/f-1 -> F-1), letter ids are
 * uppercased (c-1 -> C-1). One rule, applied to both the stored and the
 * supplied id, so both formats resolve everywhere through resolveFinding.
 */
function normalizeFindingId(id) {
  const s = String(id ?? '').trim();
  if (!s) return '';
  const m = /^f-(\d+)$/i.exec(s);
  if (m) return `F-${parseInt(m[1], 10)}`;
  return s.toUpperCase();
}

/** THE dual-format resolver: finds a register row by legacy F-### or letter id */
function resolveFinding(rows, id) {
  const want = normalizeFindingId(id);
  if (!want) return undefined;
  return rows.find((r) => normalizeFindingId(r.id) === want);
}

/**
 * parseAssetsTokens — --assets accepts BOTH shapes in one list:
 *   bare tokens (legacy array entries: scope asset ids / free-form tags) and
 *   key=value pairs for the standard's Affected Assets fields. key=value
 *   values DOUBLE as legacy array entries so asset->finding graph linkage
 *   (which matches array entries against in-scope asset ids/labels) keeps
 *   working. Unknown structured keys refuse fail-closed (typo protection).
 */
function parseAssetsTokens(tokens) {
  const list = [];
  const affected = {};
  for (const raw of (tokens || []).map((t) => String(t).trim()).filter(Boolean)) {
    const eq = raw.indexOf('=');
    if (eq > 0) {
      const key = raw.slice(0, eq).trim().toLowerCase();
      const val = raw.slice(eq + 1).trim();
      if (!AFFECTED_KEYS.includes(key)) {
        throw new Error(
          `findings.add: unknown structured asset key "${key}" (in "${raw}") — accepted keys: `
          + AFFECTED_KEYS.join(', ')
        );
      }
      if (!val) throw new Error(`findings.add: structured asset "${raw}" has an empty value`);
      affected[key] = val;
      list.push(val);
    } else {
      list.push(raw);
    }
  }
  return { list, affected };
}

function listOf(v) {
  return (Array.isArray(v) ? v : (v == null ? [] : [v])).map((s) => String(s).trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Phase 33 (REP-01, plan 33-02): the finding DOCUMENT layer — the 9-section
// rendering of reference/vulnerability-finding-standard.md. The frontmatter
// stays the source of truth; the body is a DETERMINISTIC derived artifact
// (same record -> byte-identical document, no clocks in section bodies).
// ---------------------------------------------------------------------------

/** the explicit marker for sections a legacy record cannot fill (never fabricated) */
const LEGACY_MARKER = '_not recorded — legacy format_';
/** the marker for closure fields no retest has filled yet (not a legacy issue — just not done) */
const NOT_RECORDED = '_not recorded_';

/** machine status -> the standard's section-9 closure vocabulary */
const STANDARD_STATUS = {
  draft: 'Open',
  validated: 'Open',
  'validated-static': 'Open',
  rejected: 'Not Fixed (rejected at validation)',
  retest_pending: 'Open (retest requested)',
  retested_pass: 'Fixed',
  retested_fail: 'Not Fixed',
  risk_accepted: 'Risk Accepted',
};
const CLOSED_STATUSES = new Set(['rejected', 'retested_pass', 'retested_fail', 'risk_accepted']);

/**
 * closureStatus — the standard's section-9 wording for a machine status (the
 * ONE vocabulary accessor, 34-02 REP-04): validated is Open (awaiting retest),
 * retest_pending is Open with the request named, retested_pass/retested_fail
 * are Fixed/Not Fixed, risk_accepted is Risk Accepted, rejected is Not Fixed
 * with the rejection point named. 'Partially Fixed' and 'Not Applicable' are
 * DOCUMENTATION-ONLY statuses of the standard — they enter via the retest
 * note, never as machine states (no status here invents them).
 */
function closureStatus(status) {
  return STANDARD_STATUS[status] || 'Open';
}

/** section 3 label/value rows: the standard's Affected Assets fields, in order */
const AFFECTED_LABELS = [
  ['app', 'Application'], ['env', 'Environment'], ['host', 'Host'], ['endpoint', 'Endpoint'],
  ['method', 'HTTP Method'], ['parameter', 'Parameter'], ['ip', 'IP'],
];

/**
 * closureLines — section 9's closure lines, the ONE renderer shared by the
 * finding document layer (renderDocumentBody) and the report layer (REPORT.md
 * finding blocks + the PDF payload, 35-01 REP-03): the current machine status
 * in the standard vocabulary, the retest record's fields (date, endpoint,
 * steps, observed result, supporting evidence — '_not recorded_' when the
 * record does not carry them), the final status (the vocabulary word once
 * closed, '_pending closure_' while open), the note, and the owner-signed
 * risk acceptance when present. A pure function of the record.
 */
function closureLines(data) {
  const vocab = closureStatus(data.status);
  const retest = data.retest && typeof data.retest === 'object' ? data.retest : {};
  const risk = data.risk_acceptance && typeof data.risk_acceptance === 'object' ? data.risk_acceptance : null;
  const lines = [
    `- Current status: ${vocab} (register state: ${data.status})`,
    `- Retest date: ${retest.date || NOT_RECORDED}`,
    `- Tested endpoint: ${retest.endpoint || NOT_RECORDED}`,
    `- Validation steps: ${retest.steps || NOT_RECORDED}`,
    `- Observed result: ${retest.verdict === 'pass'
      ? 'FIX VERIFIED — the reproduction no longer succeeds'
      : retest.verdict === 'fail' ? 'STILL REPRODUCIBLE — the fix is ineffective' : NOT_RECORDED}`,
    `- Final status: ${CLOSED_STATUSES.has(data.status) ? vocab : '_pending closure_'}`,
    `- Supporting evidence: ${listOf(retest.evidence).join(', ') || NOT_RECORDED}`,
  ];
  if (retest.note) lines.push(`- Note: ${retest.note}`);
  // 34-02 (REP-04): the owner-signed acceptance — who, when, why — rendered
  // from the stored risk record (never a live clock), per the standard's
  // 'Risk Accepted (with justification)'.
  if (risk) {
    lines.push(`- Risk accepted by: ${risk.by} on ${risk.date} — ${risk.note}`);
  }
  return lines;
}

/** the ledger lookup for inline rendering: caption (or note), figure if linked */
function evidenceEntry(dir, eid) {
  const evidenceLib = require('./evidence.cjs');
  const v = evidenceLib.verify(dir, eid);
  if (!v.ok) return { id: eid, caption: '_not in the ledger_', figure: null };
  const rec = v.record;
  return {
    id: eid,
    caption: rec.caption || rec.note || '_no caption recorded_',
    figure: rec.screenshot || null,
  };
}

/** the citations a PoC step carries: inline [E-id] tokens (in order) + the poc_evidence mapping */
function citationsForStep(stepText, mapped) {
  const out = [];
  for (const m of String(stepText || '').matchAll(/\[(E-[0-9a-f]+)\]/gi)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  for (const eid of mapped || []) {
    if (!out.includes(eid)) out.push(eid);
  }
  return out;
}

/**
 * renderDocumentBody — the 9 sections in the EXACT standard order, evidence
 * COMBINED into the PoC (each ordered step immediately followed by its cited
 * artifacts as numbered Evidence entries), Impact with Demonstrated-before-
 * Potential separation, Retest/Validation carrying the current machine status
 * in the standard vocabulary + closure fields. Deterministic: a pure function
 * of the record and the evidence ledger (no clocks).
 */
function renderDocumentBody(dir, data, relPath) {
  const L = [];
  const push = (...lines) => L.push(...lines);

  // -- section 1: Finding ID + Title --------------------------------------
  push(`# ${data.id}: ${data.title}`);
  const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
  if (summary) push('', `_${summary}_`);

  // -- section 2: Severity & Risk Rating ----------------------------------
  const band = data.severity === 'None' || data.severity == null ? 'Informational' : data.severity;
  const business = listOf(data.impact && data.impact.business);
  push('', '## Severity & Risk Rating', '',
    `- Severity band: ${band}`,
    `- CVSS base score: ${data.cvss_score} (SDK-computed)`,
    `- CVSS vector: \`${data.cvss_vector}\``,
    `- Business context: ${business.length ? business.join('; ') : LEGACY_MARKER}`);

  // -- section 3: Affected Assets ------------------------------------------
  const affected = data.affected && typeof data.affected === 'object' ? data.affected : {};
  const assetLines = AFFECTED_LABELS
    .filter(([key]) => affected[key])
    .map(([key, label]) => `- ${label}: ${affected[key]}`);
  const shown = new Set(Object.values(affected));
  for (const tag of listOf(data.assets)) {
    if (!shown.has(tag)) assetLines.push(`- Registered asset: ${tag}`);
  }
  push('', '## Affected Assets', '', ...(assetLines.length ? assetLines : [LEGACY_MARKER]));

  // -- section 4: Description ----------------------------------------------
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  push('', '## Description', '', description || LEGACY_MARKER);

  // -- section 5: Technical Details / Proof of Concept (evidence COMBINED) --
  push('', '## Technical Details / Proof of Concept');
  const poc = listOf(data.poc);
  const pocEvidence = data.poc_evidence && typeof data.poc_evidence === 'object' ? data.poc_evidence : {};
  if (!poc.length) {
    push('', LEGACY_MARKER);
  } else {
    let evN = 0;
    const cited = new Set();
    poc.forEach((step, i) => {
      const n = i + 1;
      const ids = citationsForStep(step, listOf(pocEvidence[String(n)]));
      push('', `${n}. ${step}`);
      if (ids.length) {
        const entries = ids.map((eid) => { evN += 1; cited.add(eid); return [evN, evidenceEntry(dir, eid)]; });
        push('');
        for (const [n2, e] of entries) {
          push(`   - Evidence ${n2} — ${e.id}: ${e.caption}`);
          if (e.figure) {
            const rel = path.relative(path.dirname(relPath || 'findings/x.md'), e.figure).split(path.sep).join('/');
            push(`   - Figure — Evidence ${n2}: ![${e.id}](${rel})`);
          }
        }
      }
    });
    // register evidence no step cites still belongs INSIDE the PoC section
    // (the standard forbids a standalone evidence section)
    const uncited = listOf(data.evidence).filter((eid) => !cited.has(eid));
    if (uncited.length) {
      push('', 'Additional register evidence (not cited by a PoC step):', '');
      for (const eid of uncited) {
        evN += 1;
        const e = evidenceEntry(dir, eid);
        push(`- Evidence ${evN} — ${e.id}: ${e.caption}`);
      }
    }
  }

  // -- section 6: Impact (Demonstrated FIRST, then Potential) --------------
  const impact = data.impact && typeof data.impact === 'object' ? data.impact : {};
  const impactBlocks = [
    ['Demonstrated impact (proved during this assessment):', listOf(impact.demonstrated)],
    ['Potential impact (substantiated, not demonstrated):', listOf(impact.potential)],
    ['Technical impact:', listOf(impact.technical)],
    ['Business impact:', listOf(impact.business)],
  ];
  push('', '## Impact');
  for (const [header, items] of impactBlocks) {
    push('', header, '', ...(items.length ? items.map((it) => `- ${it}`) : [`- ${LEGACY_MARKER}`]));
  }

  // -- section 7: Remediation ----------------------------------------------
  const remediation = listOf(data.remediation);
  push('', '## Remediation', '',
    ...(remediation.length
      ? remediation.map((r, i) => `${i + 1}. ${r}`)
      : [LEGACY_MARKER]));

  // -- section 8: References ------------------------------------------------
  push('', '## References', '',
    `- CWE: ${data.cwe || LEGACY_MARKER}`);
  if (data.references_owasp == null) {
    push(`- OWASP: ${LEGACY_MARKER}`);
  } else if (!data.references_owasp.length) {
    push('- OWASP: none derived (unmapped CWE — nothing forced)');
  } else {
    for (const ref of data.references_owasp) push(`- OWASP: ${ref}`);
  }

  // -- section 9: Retest / Validation ---------------------------------------
  push('', '## Retest / Validation', '', ...closureLines(data));

  return '\n' + L.join('\n') + '\n';
}

/** the appended `## Retest — <date>` log lanes (retestRecord) survive re-renders verbatim */
function retestLogSections(body) {
  const out = [];
  let cur = null;
  for (const line of String(body).split('\n')) {
    if (/^## Retest — /.test(line)) { cur = [line]; out.push(cur); continue; }
    if (cur) {
      if (/^## /.test(line)) cur = null;
      else cur.push(line);
    }
  }
  const text = out.map((l) => l.join('\n').replace(/\s+$/, '')).join('\n\n');
  // single blank line before the first lane — byte-identical to what the
  // retestRecord append itself produces (content\n + \n## Retest — ...)
  return text ? '\n' + text : '';
}

/** a body is in the standard 9-section shape iff it carries the section-9 signature */
function isStandardShape(body) {
  return /^## Retest \/ Validation$/m.test(String(body));
}

/**
 * the standard body + any preserved retest log lanes, normalized to exactly
 * one trailing newline — so the composition is byte-stable across re-renders
 * (the retestRecord append leaves a trailing newline; the log extraction
 * strips it; this puts it back deterministically).
 */
function standardBodyWithLogs(dir, data, relPath, oldBody) {
  const body = renderDocumentBody(dir, data, relPath) + retestLogSections(oldBody);
  return body.endsWith('\n') ? body : body + '\n';
}

/** the `## <name>` section text of a body (legacy harvesting) */
function sectionText(body, name) {
  const lines = String(body).split('\n');
  const start = lines.findIndex((l) => l === `## ${name}`);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/**
 * renderDocument — (re)render a finding's .md in the 9-section standard shape
 * from its record. Legacy records (F-### or letter-id without the structured
 * fields) render EXPLICIT markers for what they lack — never fabricated
 * content; their legacy Summary prose is harvested into the record so nothing
 * real is lost. Appended `## Retest — ` log lanes are preserved verbatim.
 * Idempotent: the same record renders byte-identically.
 */
function renderDocument(dir, id) {
  const found = resolveFinding(allFindings(dir), id);
  if (!found) throw new Error(`finding not found: ${id}`);
  const abs = paths.resolve(dir, found.path);
  const { data, body } = fm.parse(fs.readFileSync(abs, 'utf8'));
  if (data.summary == null || String(data.summary).trim() === '') {
    const legacy = sectionText(body, 'Summary');
    if (legacy && legacy !== '_pending_') data.summary = legacy;
  }
  const next = fm.stringify(data, standardBodyWithLogs(dir, data, found.path, body));
  fs.writeFileSync(abs, next);
  return { id: data.id, path: found.path, rendered: true };
}



const TRANSITIONS = {
  draft: ['validated', 'rejected', 'validated-static'],
  validated: ['retest_pending', 'risk_accepted'],
  'validated-static': [],   // static-only verdict: no dynamic replay -> no retest lane
  rejected: [],
  retest_pending: ['retested_pass', 'retested_fail'],
  retested_pass: [],
  retested_fail: ['retest_pending'],
  // 34-02 (REP-04): owner-gated terminal CLOSURE. Reachable ONLY from
  // validated — the open, independently-proven finding the owner is accepting.
  // The retest lane (retest_pending/retested_fail) and the producer/refusal
  // states cannot reach it; and like retested_pass it has no exits.
  risk_accepted: [],
};

// ---- Phase 21 (VAL-01): CWE-class-conditional validation controls ----
//
// Two hard-won validation rules become deterministic SDK gates instead of
// agent discipline, enforced at the draft->validated transition, fail-closed
// BEFORE any status write. Both classes come from the real operational record:
//   TLS_FLOOR (CWE 319/310/326/327) — a silent TLS1.3 negotiation once faked
//     a NULL-cipher acceptance: the replay must PROVE the protocol was forced
//     (forced-protocol:) and the cipher observed on that forced protocol
//     (control-cipher:).
//   DISCLOSURE (CWE 200/209) — 200-with-friendly-error bodies are the endemic
//     disclosure false-positive: the record must quote the actual response
//     BODY (a fenced ```body-quote block), never a status code alone.
const TLS_FLOOR_CWES = new Set([319, 310, 326, 327]);
const DISCLOSURE_CWES = new Set([200, 209]);

/** 'CWE-319' / 'cwe 319' / '319' -> 319; anything unparsable/absent -> null */
function cweNumber(cwe) {
  if (cwe == null) return null;
  const m = /(\d+)\s*$/.exec(String(cwe).trim());
  return m ? parseInt(m[1], 10) : null;
}

/** the validator-record convention (agents/pensieve-validator.md): one file per finding */
function validationRecordRel(id) { return path.join('findings', `VALIDATION-${id}.md`); }

/** line-prefix grep: the marker must START its own line — prose mentions are not controls */
function hasMarkerLine(text, marker) {
  return text.split(/\r?\n/).some((line) => line.startsWith(marker));
}

/** fenced ```body-quote block holding >=1 line with >10 non-space chars (the actual body, not 'HTTP 200') */
function hasBodyQuote(text) {
  const lines = text.split(/\r?\n/);
  let inBlock = false;
  for (const line of lines) {
    const t = line.trim();
    if (!inBlock) {
      if (/^```body-quote\b/.test(t)) inBlock = true;
    } else if (/^```$/.test(t)) {
      inBlock = false;
    } else if (t.replace(/\s/g, '').length > 10) {
      return true;
    }
  }
  return false;
}

/**
 * enforceValidationControls — called by setStatus BEFORE the status write.
 *   - only the dynamic `validated` verdict is controlled: `validated-static`
 *     is the white-box lane (no replay by definition) and rejected/retest
 *     transitions are untouched;
 *   - findings outside both CWE classes validate exactly as before (no record
 *     is read for them);
 *   - refusal names the finding id, the CWE class, and the missing control,
 *     and leaves all state untouched (fail-closed, no partial writes).
 */
function enforceValidationControls(dir, found, nextStatus) {
  if (nextStatus !== 'validated') return;
  const cwe = cweNumber(found.cwe);
  const isTlsFloor = TLS_FLOOR_CWES.has(cwe);
  const isDisclosure = DISCLOSURE_CWES.has(cwe);
  if (!isTlsFloor && !isDisclosure) return;
  const rel = validationRecordRel(found.id);
  const cls = isTlsFloor ? 'TLS-floor (CWE 319/310/326/327)' : 'disclosure (CWE 200/209)';
  const abs = paths.resolve(dir, rel);
  if (!fs.existsSync(abs)) {
    throw new Error(
      `${found.id} refused: CWE class ${cls} — no validation record at ${rel}; the control markers cannot be checked`
    );
  }
  const record = fs.readFileSync(abs, 'utf8');
  if (isTlsFloor) {
    const missing = [];
    if (!hasMarkerLine(record, 'forced-protocol:')) {
      missing.push('forced-protocol: (the replay FORCED the exact protocol — silent negotiation once faked a NULL-cipher accept)');
    }
    if (!hasMarkerLine(record, 'control-cipher:')) {
      missing.push('control-cipher: (the cipher observed ON the forced protocol)');
    }
    if (missing.length) {
      throw new Error(`${found.id} refused: CWE class ${cls} — ${rel} missing markers: ${missing.join('; ')}`);
    }
  } else if (!hasBodyQuote(record)) {
    throw new Error(
      `${found.id} refused: CWE class ${cls} — ${rel} missing control: body-quote `
      + '(a fenced ```body-quote block quoting the actual response BODY — a status code alone, '
      + "e.g. 'HTTP 200 returned', is not disclosure proof)"
    );
  }
}


// ---- Phase 34 (REP-02): the mandatory-sections gate (findings-standard) ----
//
// reference/vulnerability-finding-standard.md stops being a template and
// becomes a GATE: no finding leaves draft for `validated` until its MANDATORY
// sections exist on the STORED record (the 33-01 field shapes — the gate reads
// the record, never a re-parse of the rendered document). This rides the exact
// 21-01 refusal pattern: fail-closed BEFORE the status write, ONE message
// naming EVERY missing section at once, nothing changed on refusal.
//
//   affected-assets          section 3 — structured identifiers OR registered tags
//   description              section 4 — the root cause
//   poc-with-inline-evidence section 5 — >=1 step AND >=1 citation, and every
//                            cited [E-id] re-verified against the ledger (the
//                            DOCUMENT state, not just the add-time check)
//   impact                   section 6 — at least DEMONSTRATED impact
//   remediation              section 7 — an actionable fix
//
//   title + severity         computed at add — can never be missing
//   references               section 8 — recommended-only, NEVER blocks
//
// Legacy / field-less records (F-### or letter ids without the structured
// fields) refuse the SAME way — no grandfathering into validated. Completing
// an existing record in place is a findings.update verb, DEFERRED (34-01
// SUMMARY); completion today is a NEW record registered with the add-time
// flags. `validated-static` (the white-box lane) keeps the VAL-01 exemption:
// no dynamic replay, no controls — and no standard gate either.

/** the mandatory sections missing from a stored record, in standard order */
function standardSectionGaps(dir, found) {
  const gaps = [];
  const affected = found.affected && typeof found.affected === 'object' ? found.affected : {};
  if (!Object.keys(affected).length && !listOf(found.assets).length) {
    gaps.push('affected-assets (no asset identifiers recorded — app/env/host/endpoint/method/parameter/ip, or a registered asset tag)');
  }
  if (!String(found.description || '').trim()) {
    gaps.push('description (the root cause is undocumented)');
  }
  const poc = listOf(found.poc);
  const pocEvidence = found.poc_evidence && typeof found.poc_evidence === 'object' ? found.poc_evidence : {};
  if (!poc.length) {
    gaps.push('poc-with-inline-evidence (no reproduction steps)');
  } else {
    // every [E-id] a step cites — inline tokens first, then the poc_evidence
    // mapping for that step — deduped in citation order
    const cited = [];
    for (let i = 0; i < poc.length; i += 1) {
      for (const eid of citationsForStep(poc[i], listOf(pocEvidence[String(i + 1)]))) {
        if (!cited.includes(eid)) cited.push(eid);
      }
    }
    if (!cited.length) {
      gaps.push('poc-with-inline-evidence (poc: no evidence citations — every claim-carrying step must cite its proof [E-id] inline, evidence detached from the steps it proves proves nothing)');
    } else {
      // the gate re-verifies the DOCUMENT state: add-time verification is not
      // enough once the ledger can drift (tamper/reorder) after registration
      const evidenceLib = require('./evidence.cjs');
      const drifted = cited.filter((eid) => !evidenceLib.verify(dir, eid).ok);
      if (drifted.length) {
        gaps.push(`poc-with-inline-evidence (citations no longer verify in the ledger: ${drifted.join(', ')})`);
      }
    }
  }
  const impact = found.impact && typeof found.impact === 'object' ? found.impact : {};
  if (!listOf(impact.demonstrated).length) {
    gaps.push('impact (no demonstrated impact — separate demonstrated from potential, never claim what was not shown)');
  }
  if (!listOf(found.remediation).length) {
    gaps.push('remediation (no actionable fix recorded)');
  }
  return gaps;
}

/**
 * enforceStandardSections — the REP-02 gate, called by setStatus after the
 * 21-01 class controls and BEFORE the status write. The thrown Error carries
 * `gate: 'findings-standard'`; the CLI surfaces it as its own ok:false
 * envelope with the gate name and the full message (the report.pdf
 * pass-through pattern — sanitizeError would truncate the every-section-
 * at-once message at 300 chars).
 */
function enforceStandardSections(dir, found, nextStatus) {
  if (nextStatus !== 'validated') return;
  const gaps = standardSectionGaps(dir, found);
  if (!gaps.length) return;
  const err = new Error(
    `${found.id} refused: findings-standard gate — missing mandatory sections: ${gaps.join('; ')}. `
    + 'A finding leaves draft for validated only when the standard '
    + '(reference/vulnerability-finding-standard.md) is complete on its record; references are '
    + 'recommended-only and never block. Nothing was changed.'
  );
  err.gate = 'findings-standard';
  throw err;
}


// ---- Phase 34 (REP-04, plan 34-02): risk_accepted — the owner gate -------
//
// The standard's Risk Accepted becomes a REAL machine state, but an
// acceptance is a signed decision, not a status flip: it requires BOTH the
// accountable owner (--by) and the recorded justification (--note), checked
// fail-closed BEFORE any write (the 21-01/34-01 pattern — one refusal names
// every missing input, nothing is changed). The record stores who/when/why
// (risk_acceptance: { by, date, note }); the date is recorded ONCE, like
// retest.date, so document re-renders stay deterministic (no live clocks in
// bodies). The state itself is terminal closure — PASSING_STATUSES is
// UNCHANGED: risk_accepted does not cover a goal path (goal.verify still
// gaps it); it only closes the finding.
function enforceRiskAcceptance(found, meta) {
  const by = typeof meta.by === 'string' ? meta.by.trim() : '';
  const note = typeof meta.note === 'string' ? meta.note.trim() : '';
  const missing = [];
  if (!by) missing.push('--by <owner> (the accountable owner accepting the risk)');
  if (!note) missing.push("--note '<justification>' (why the residual risk is acceptable)");
  if (missing.length) {
    throw new Error(
      `${found.id} refused: risk_accepted requires BOTH --by and --note — missing: ${missing.join('; ')}. `
      + 'An acceptance without an accountable owner or a recorded justification is an opinion, '
      + 'not a closure. Nothing was changed.'
    );
  }
  return { by, date: new Date().toISOString().slice(0, 10), note };
}


// brief 1.5 (v0.6 01-03 / ADR-012): the white-box lane. A finding resolved
// by static (white-box) review alone — validated-static — is a PASSING verdict
// for the findings gate, exactly like a dynamically validated one. It just
// cannot enter the retest lane (no dynamic replay was performed).
const PASSING_STATUSES = new Set(['validated', 'validated-static', 'retested_pass', 'retested_fail']);
function isPassing(f) { return PASSING_STATUSES.has(f.status); }

function findingsDir(dir) { return paths.findingsDir(dir); }

function slugTitle(t) {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

function readFindingFile(file) {
  const { data } = fm.parse(fs.readFileSync(file, 'utf8'));
  return data;
}

/**
 * the register read — THE single choke point every consumer goes through.
 * Accepts BOTH id formats' files (legacy F-### and severity-letter C/H/M/L/I)
 * and returns the canonical order: severity desc, then registration order
 * (global seq; legacy rows derive theirs from the F-number). The filename
 * sort the letter format would break at N>=10 (C-10 < C-2 lexically) is
 * therefore never relied upon.
 */
const FINDING_FILE_RE = /^(?:F-\d+|[CHMLI]-\d+).*\.md$/;

function allFindings(dir) {
  const fd = findingsDir(dir);
  if (!fs.existsSync(fd)) return [];
  const rows = fs.readdirSync(fd)
    .filter((f) => FINDING_FILE_RE.test(f))
    .map((f) => ({ ...readFindingFile(path.join(fd, f)), path: path.join('findings', f) }));
  const rank = (r) => SEVERITY_RANK[r.severity] ?? 0;
  return rows.sort((a, b) => (rank(b) - rank(a)) || (regSeqOf(a) - regSeqOf(b))
    || String(a.id).localeCompare(String(b.id)));
}

function rebuildIndex(dir) {
  const rows = allFindings(dir);
  const lines = [
    '# Findings Index',
    '',
    '| ID | Title | CWE | CVSS | Severity | Status |',
    '|----|-------|-----|------|----------|--------|',
    ...rows.map((r) => `| ${r.id} | ${String(r.title).replace(/\|/g, '\\|')} | ${r.cwe} | ${r.cvss_score} | ${r.severity} | ${r.status} |`),
    '',
  ];
  fs.writeFileSync(paths.findingsIndex(dir), lines.join('\n'));
}

function add(dir, {
  title, cwe, cvss_vector, assets = [], summary = '', evidence = [],
  // ---- Phase 33 (REP-01) structured standard fields. ALL optional at add —
  // REP-02 enforces completeness at the draft->validated transition, not here.
  // Evidence citations they carry (poc inline '[E-id]', poc-evidence mapping)
  // join the SAME ledger verification as --evidence (fail-closed at add).
  description = '',
  poc = [],                       // ordered steps; inline '[E-id]' citations allowed
  pocEvidence = {},               // { stepNumber(1-based): [evidence ids] }
  impact = {},                    // { demonstrated[], potential[], technical[], business[] }
  remediation = [],               // ordered
  referencesOwasp = null,         // array — overrides the CWE auto-derivation
} = {}) {
  if (!title || !cvss_vector) throw new Error('finding requires title and cvss_vector');
  // brief 1.4 (v0.6 01-03): every evidence id cited by a finding MUST exist in
  // the hash-chained ledger (evidence/INDEX.md). A finding is a claim; it must
  // be bound to proof we can re-verify. REP-01 extends the SAME bar to the
  // citations carried by the structured fields (poc steps cite inline,
  // --poc-evidence maps step numbers) — every cited id, wherever it appears,
  // is verified, and the refusal names the offending id(s) so the operator
  // can correct a typo / stale id rather than silently dropping the linkage.
  const evidenceLib = require('./evidence.cjs');
  const evidenceList = listOf(evidence);
  const pocList = listOf(poc);
  const pocEvidenceMap = {};
  for (const [step, ids] of Object.entries(pocEvidence || {})) {
    const l = listOf(ids);
    if (l.length) pocEvidenceMap[String(step)] = l;
  }
  const cited = new Set(evidenceList);
  for (const step of pocList) {
    for (const m of String(step).matchAll(/\[(E-[0-9a-f]+)\]/gi)) cited.add(m[1]);
  }
  for (const ids of Object.values(pocEvidenceMap)) for (const eid of ids) cited.add(eid);
  for (const eid of cited) {
    const v = evidenceLib.verify(dir, eid);
    if (!v.ok) {
      throw new Error(`findings.add: cited evidence id ${eid} is not in the ledger — ${v.reason}`);
    }
  }
  const scored = cvss.score(cvss_vector);   // throws on malformed vector
  const rows = allFindings(dir);
  // ID: severity letter from the SDK-computed bucket + INDEPENDENT per-severity
  // counter. Assigned ONCE, immutable from here on (later status changes /
  // re-scores never rewrite it — the current severity is its own field below).
  const letter = SEVERITY_LETTER[scored.severity] || 'I';
  const id = nextLetterId(rows.map((f) => f.id), letter);
  const seq = nextRegSeq(rows);   // global registration order (register sort key)
  const { list: assetList, affected } = parseAssetsTokens(assets);
  const impactFields = {
    demonstrated: listOf(impact.demonstrated),
    potential: listOf(impact.potential),
    technical: listOf(impact.technical),
    business: listOf(impact.business),
  };
  const data = {
    id, title, cwe: cwe || null,
    cvss_vector, cvss_score: scored.score, severity: scored.severity,
    status: 'draft', assets: assetList, evidence: evidenceList,
    // REP-01 structured standard fields
    description: description || null,
    poc: pocList,
    poc_evidence: pocEvidenceMap,
    impact: impactFields,
    remediation: listOf(remediation),
    affected,
    references_owasp: referencesOwasp != null ? listOf(referencesOwasp) : deriveOwaspRefs(cwe),
    seq,
    summary: summary || null,   // 33-02: stored (not just body-embedded) so re-renders are lossless
    created: new Date().toISOString().slice(0, 10),
  };
  // 33-02 (REP-01 document layer): a finding carrying structured standard
  // fields is written DIRECTLY in the 9-section standard shape; a field-less
  // add keeps the legacy 4-section template (the historical record shape —
  // renderDocument upgrades it on demand, with explicit markers).
  const hasStandardFields = Boolean((description || '').trim())
    || pocList.length > 0
    || Object.values(impactFields).some((l) => l.length > 0)
    || listOf(remediation).length > 0;
  const rel = path.join('findings', `${id}-${slugTitle(title)}.md`);
  const body = hasStandardFields
    ? renderDocumentBody(dir, data, rel)
    : `\n## Summary\n\n${summary || '_pending_'}\n\n## Attack Narrative\n\n_pending_\n\n## Evidence\n\n_pending_\n\n## Remediation\n\n_pending_\n`;
  fs.mkdirSync(findingsDir(dir), { recursive: true });
  fs.writeFileSync(paths.resolve(dir, rel), fm.stringify(data, body));
  rebuildIndex(dir);
  return { ...data, path: rel };
}

/**
 * update — complete/edit an EXISTING record in place (36-01, closing the
 * 34-01 deferral). Takes the SAME field inputs as add(); provided fields
 * REPLACE the stored ones, unprovided fields are untouched. IMMUTABLE: the
 * finding id, the cvss vector/score/severity letter (a --cvss input is
 * REFUSED pointing at registering a new finding — the id scheme is assigned
 * once at registration), and the status (transitions belong to
 * findings.status, so the REP-02 gates still run on the completed record —
 * update NEVER weakens them). Works on BOTH id formats through the ONE
 * dual-format resolver. The add-time evidence bar rides along: every id the
 * RESULTING record cites (--evidence, inline [E-id] in poc steps,
 * --poc-evidence values) is ledger-verified fail-closed BEFORE any write.
 * After the write the document re-renders (renderDocument — a legacy body is
 * upgraded to the standard shape on demand) and rebuildIndex refreshes the
 * register index; repeated renders stay byte-stable.
 */
function update(dir, id, {
  cvss: newCvss = null,
  description, poc, pocEvidence, impact = {}, remediation,
  assets, referencesOwasp, evidence,
} = {}) {
  const found = resolveFinding(allFindings(dir), id);
  if (!found) throw new Error(`finding not found: ${id}`);
  if (newCvss != null && String(newCvss).trim() !== '') {
    throw new Error(
      `${found.id} refused: findings.update cannot change the cvss vector/score/severity — `
      + 'the id scheme is assigned ONCE at registration and the severity letter is immutable. '
      + 'Register a NEW finding (findings.add --title ... --cvss ...) for the re-scored issue. '
      + 'Nothing was changed.'
    );
  }
  const abs = paths.resolve(dir, found.path);
  const { data, body } = fm.parse(fs.readFileSync(abs, 'utf8'));
  const updated = [];

  // -- section 4: description (string) ------------------------------------
  if (description !== undefined) {
    data.description = String(description || '') || null;   // the add-time shape
    updated.push('description');
  }
  // -- section 5: poc steps + the step->evidence mapping ------------------
  if (poc !== undefined) {
    data.poc = listOf(poc);
    updated.push('poc');
  }
  if (pocEvidence !== undefined) {
    const map = {};
    for (const [step, ids] of Object.entries(pocEvidence || {})) {
      const l = listOf(ids);
      if (l.length) map[String(step)] = l;
    }
    data.poc_evidence = map;
    updated.push('poc-evidence');
  }
  // -- section 6: impact — sub-fields replace INDIVIDUALLY ----------------
  const impactStored = data.impact && typeof data.impact === 'object' && !Array.isArray(data.impact)
    ? { ...data.impact } : {};
  for (const key of ['demonstrated', 'potential', 'technical', 'business']) {
    if (impact[key] !== undefined) {
      impactStored[key] = listOf(impact[key]);
      updated.push(`impact-${key}`);
    }
  }
  if (updated.some((u) => u.startsWith('impact-'))) data.impact = impactStored;
  // -- section 7: remediation (ordered) ------------------------------------
  if (remediation !== undefined) {
    data.remediation = listOf(remediation);
    updated.push('remediation');
  }
  // -- section 3: assets — ONE input populates both shapes (the add-time
  // parser: bare tokens = legacy array entries, key=value = structured fields;
  // unknown structured keys refuse fail-closed)
  if (assets !== undefined) {
    const { list, affected } = parseAssetsTokens(listOf(assets));
    data.assets = list;
    data.affected = affected;
    updated.push('assets');
  }
  // -- section 8: references (recommended-only — never gates) --------------
  if (referencesOwasp !== undefined) {
    data.references_owasp = listOf(referencesOwasp);
    updated.push('references-owasp');
  }
  // -- ledger links (--evidence) -------------------------------------------
  if (evidence !== undefined) {
    data.evidence = listOf(evidence);
    updated.push('evidence');
  }

  // the 33-01 evidence bar, re-run over the RESULTING record's citations —
  // fail-closed BEFORE any write, naming the offending id(s).
  const evidenceLib = require('./evidence.cjs');
  const cited = new Set(listOf(data.evidence));
  for (const step of listOf(data.poc)) {
    for (const m of String(step).matchAll(/\[(E-[0-9a-f]+)\]/gi)) cited.add(m[1]);
  }
  const pe = data.poc_evidence && typeof data.poc_evidence === 'object' ? data.poc_evidence : {};
  for (const ids of Object.values(pe)) for (const eid of listOf(ids)) cited.add(eid);
  for (const eid of cited) {
    const v = evidenceLib.verify(dir, eid);
    if (!v.ok) {
      throw new Error(`findings.update: cited evidence id ${eid} is not in the ledger — ${v.reason}`);
    }
  }

  // write the record (body untouched here — renderDocument re-renders it
  // from the record below, upgrading legacy bodies on demand)
  fs.writeFileSync(abs, fm.stringify(data, body));
  renderDocument(dir, id);
  rebuildIndex(dir);
  const row = resolveFinding(allFindings(dir), id);
  return { ...row, updated };
}

function setStatus(dir, id, status, meta = {}) {
  if (!(status in TRANSITIONS)) throw new Error(`unknown finding status: ${status}`);
  // REP-01: the ONE dual-format resolver — legacy F-### and C/H/M/L/I ids
  // both land here; ids are matched, never mutated, by any status change.
  const found = resolveFinding(allFindings(dir), id);
  if (!found) throw new Error(`finding not found: ${id}`);
  const allowed = TRANSITIONS[found.status];
  if (!allowed.includes(status)) {
    throw new Error(`invalid transition: ${found.status} -> ${status} (allowed: ${allowed.join('|') || 'none'})`);
  }
  enforceValidationControls(dir, found, status);   // Phase 21 VAL-01: fail-closed BEFORE the write
  enforceStandardSections(dir, found, status);     // Phase 34 REP-02: mandatory sections before the write
  // Phase 34 REP-04: the owner gate — checked and stamped only for the
  // acceptance itself (every other transition ignores by/note entirely).
  const risk = status === 'risk_accepted' ? enforceRiskAcceptance(found, meta) : null;
  const abs = paths.resolve(dir, found.path);
  let next = fm.set(fs.readFileSync(abs, 'utf8'), 'status', status);
  if (risk) next = fm.set(next, 'risk_acceptance', risk);
  // 33-02: a document in the standard 9-section shape re-renders on every
  // status change so section 9 always carries the CURRENT machine status.
  // Legacy-template bodies are left byte-untouched (history is never rewritten
  // implicitly — renderDocument upgrades them on demand).
  const parsed = fm.parse(next);
  if (isStandardShape(parsed.body)) {
    next = fm.stringify(parsed.data, standardBodyWithLogs(dir, parsed.data, found.path, parsed.body));
  }
  fs.writeFileSync(abs, next);
  rebuildIndex(dir);
  return { id, status };
}

function list(dir, filter = {}) {
  let rows = allFindings(dir);
  if (filter.id) rows = rows.filter((r) => resolveFinding([r], filter.id));   // dual-format
  if (filter.status) rows = rows.filter((r) => r.status === filter.status);
  return rows;
}

/**
 * attestClean(dir, evidenceIds[]) — zero-findings gate (v0.6 01-03, ADR-023
 * extension / brief 1.3). A genuinely clean engagement (zero findings) can
 * pass the gate, but ONLY if the operator supplies evidence ids that back
 * the "no findings" verdict — same evidence bar as add/retest-record. Refuses:
 *   - a non-empty register (you cannot attest "clean" while findings exist);
 *   - with no evidence ids (a verdict without proof is an assertion);
 *   - with any evidence id that is missing / hash-tampered in the ledger
 *     (evidence.verify), naming the offending id(s).
 * On success it stamps an ATTESTATION block into findings/INDEX.md and the
 * gate opens (report_ready) — the report may compile with zero findings.
 */
function attestClean(dir, evidenceIds) {
  const rows = allFindings(dir);
  if (rows.length > 0) {
    throw new Error(`findings.register is non-empty (${rows.length} finding(s)) — 'clean' is not a valid attestation (brief 1.3: zero-findings gate)`);
  }
  const ids = (evidenceIds || []).map((s) => String(s).trim()).filter(Boolean);
  if (ids.length === 0) {
    throw new Error(`attestClean requires at least one evidence id (--evidence E-id[,E-id]) — a clean verdict without evidence is an assertion (brief 1.3)`);
  }
  const evidenceLib = require('./evidence.cjs');
  for (const eid of ids) {
    const v = evidenceLib.verify(dir, eid);
    if (!v.ok) {
      throw new Error(`attestClean evidence invalid: ${eid} — ${v.reason}`);
    }
  }
  const file = paths.findingsIndex(dir);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
  }
  rebuildIndex(dir);
  const stamp = fs.readFileSync(file, 'utf8');
  const attLine = `## ATTESTATION\n\n- **clean verdict**: registered 0 findings; evidence ${ids.join(', ')}`;
  fs.writeFileSync(file, stamp + '\n' + attLine + '\n');
  return { attested: true, evidence: ids, findings: rows.length };
}

function gate(dir) {
  const rows = allFindings(dir);
  const drafts = rows.filter((r) => r.status === 'draft').map((r) => r.id);
  // "resolved / accepted" = a passing status (brief 1.5: the white-box lane,
  // validated-static, counts as passing alongside the dynamic verdicts).
  const validated = rows.filter((r) => isPassing(r)).map((r) => r.id);
  const validatedStatic = rows.filter((r) => r.status === 'validated-static').map((r) => r.id);
  // zero-findings: opens ONLY when attestClean stamped the register (brief 1.3)
  const clean = fs.existsSync(paths.findingsIndex(dir))
    ? /## ATTESTATION/.test(fs.readFileSync(paths.findingsIndex(dir), 'utf8'))
    : false;
  return {
    total: rows.length,
    draft: drafts,
    validated,
    validatedStatic,
    rejected: rows.filter((r) => r.status === 'rejected').map((r) => r.id),
    clean,
    report_ready: (rows.length === 0 && clean) || (rows.length > 0 && drafts.length === 0),
  };
}

/**
 * retestRequest — move validated findings into the retest lane (ADR-020).
 * No id = ALL currently-validated findings. Returns the moved ids.
 */
function retestRequest(dir, id) {
  const targets = id ? [id] : list(dir, { status: 'validated' }).map((f) => f.id);
  if (!targets.length) throw new Error('no validated findings to retest');
  return targets.map((fid) => setStatus(dir, fid, 'retest_pending'));
}

/**
 * retestRecord — record an evidence-bound retest verdict (ADR-020).
 * pass = fix verified (replay no longer reproduces) -> retested_pass
 * fail = still reproducible -> retested_fail (can re-enter retest_pending)
 * A verdict without verified replay evidence is REFUSED — same bar as add.
 */
function retestRecord(dir, id, { verdict, evidence: evIds = [], note = '', endpoint = '', steps = '' } = {}) {
  if (!['pass', 'fail'].includes(verdict)) throw new Error('verdict must be pass|fail');
  if (!evIds.length) {
    throw new Error('retest verdict requires replay evidence (--evidence E-id[,E-id]) — a verdict without proof is an assertion');
  }
  const evidenceLib = require('./evidence.cjs');
  for (const eid of evIds) {
    const v = evidenceLib.verify(dir, eid);
    if (!v.ok) throw new Error(`retest evidence invalid: ${eid} — ${v.reason}`);
  }
  const status = verdict === 'pass' ? 'retested_pass' : 'retested_fail';
  // 33-02 (REP-01 document layer): the closure block is persisted BEFORE the
  // status write so a standard-shape document re-renders section 9 with real
  // closure fields (retest date, observed result, supporting evidence).
  const target = resolveFinding(allFindings(dir), id);
  if (!target) throw new Error(`finding not found: ${id}`);
  const closure = {
    date: new Date().toISOString().slice(0, 10),
    verdict,
    evidence: evIds,
  };
  if (note) closure.note = note;
  // 36-01 (TD-02): the standard's section-9 closure fields — the endpoint the
  // replay actually hit and the validation steps actually performed. Free-text
  // strings, stored ONLY when supplied: a record closed without them keeps
  // rendering the honest '_not recorded_' markers (never fabricated).
  if (endpoint) closure.endpoint = String(endpoint).trim();
  if (steps) closure.steps = String(steps).trim();
  const abs = paths.resolve(dir, target.path);
  fs.writeFileSync(abs, fm.set(fs.readFileSync(abs, 'utf8'), 'retest', closure));
  setStatus(dir, id, status);   // enforces retest_pending -> retested_* (dual-format resolver) + re-render
  const found = resolveFinding(allFindings(dir), id);
  if (!found) throw new Error(`finding not found: ${id}`);
  const text = fs.readFileSync(abs, 'utf8');
  const section = [
    '',
    `## Retest — ${new Date().toISOString().slice(0, 10)}`,
    '',
    `- Verdict: ${verdict === 'pass' ? 'FIX VERIFIED — the reproduction no longer succeeds' : 'STILL REPRODUCIBLE — the fix is ineffective'}`,
    // 34-02 (REP-04): the closure vocabulary on the retest output itself —
    // the lane states the standard's final status, not just the machine verdict
    `- Final status: ${closureStatus(status)}`,
    `- Evidence: ${evIds.join(', ')}`,
    ...(note ? [`- Note: ${note}`] : []),
    '',
  ].join('\n');
  fs.writeFileSync(abs, text.replace(/\s*$/, '\n') + section);
  return { id, status, evidence: evIds };
}

module.exports = { add, update, setStatus, list, gate, attestClean, retestRequest, retestRecord,
  enforceValidationControls, TRANSITIONS,
  // Phase 34 (REP-02): the mandatory-sections gate at draft->validated
  enforceStandardSections, standardSectionGaps,
  // Phase 34 (REP-04, 34-02): the owner-gated terminal closure + the ONE
  // closure-vocabulary accessor every render surface goes through
  enforceRiskAcceptance, closureStatus,
  // Phase 35 (REP-03, 35-01): the shared section renderers/sources the report
  // layer REUSES (REPORT.md blocks + the PDF payload) — never forked
  closureLines, AFFECTED_LABELS, citationsForStep, evidenceEntry,
  // Phase 33 (REP-01): the dual-format resolver + severity-letter helpers
  resolveFinding, normalizeFindingId, SEVERITY_LETTER, SEVERITY_RANK, deriveOwaspRefs,
  // Phase 33 (REP-01, 33-02): the 9-section document renderer
  renderDocument };
