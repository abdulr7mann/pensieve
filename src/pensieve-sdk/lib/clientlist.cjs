'use strict';
/**
 * clientlist.cjs — client checklist engine core (Phase 19, plan 19-01).
 *
 * The client's tracker is the contract: run it top to bottom, never fabricate
 * coverage, never let scenario text drift silently. A client-provided csv is
 * ingested natively; an xlsx runs through a python3+openpyxl lane-B host-tool
 * bridge (probe-and-instruct when missing, mirroring lib/pdf.cjs) — the sdk
 * itself stays zero-dependency.
 *
 * Storage (design decision 1):
 *   <engagement>/clientlist/<slug>.json      the imported snapshot (below)
 *   <engagement>/clientlist/source/<file>    pristine byte-copy of the
 *                                            ORIGINAL — import never mutates
 *                                            it, export re-reads it as the
 *                                            base for the updated copy.
 *
 * Snapshot schema (pensieve.clientlist/1):
 *   { schema, slug, imported_at,
 *     source: { file, format: csv|xlsx, sha256, bytes, copy },
 *     sheets: [ { index, name, columns: {row_number, scenario, verdict,
 *                evidence, notes}, rows: [ { id, row_number, scenario_text,
 *                scenario_sha256, verdict, evidence, notes, blocker_note } ] } ] }
 *
 * IDs (design decision 2): CR-<sheet-index>-<position>, 1-based position
 * among DATA rows of the sheet. Real client sheets carry duplicate row
 * numbers — the row number is recorded as DATA, never used as the key.
 * A row is a DATA row iff its scenario cell is non-empty (blank filler rows
 * are not tracked; the rule is deterministic so positions never shift).
 *
 * Verdicts (design decision 4) are validated STATES, not free text:
 *   no_done — No + what-was-done text   (done, required)
 *   no_na   — No + N/A reason           (reason, required)
 *   yes     — Yes + finding reference   (finding_id, required)
 *   EMPTY   — an explicitly written empty verdict REQUIRES a blocker note;
 *             an untouched row (verdict null, no blocker) stays untouched.
 * Unknown tiers are refused. Coverage is never fabricated.
 *
 * Write/export touch ONLY verdict/evidence/notes(+blocker) fields; before
 * each cell write export re-verifies the row's scenario hash against the
 * PRISTINE copy and aborts the WHOLE export on drift (fail-closed, atomic
 * temp+rename — no half-written exports).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const state = require('./state.cjs');

const SCHEMA = 'pensieve.clientlist/1';

// ---- lane-B host-tool bridge (python3 + openpyxl), pdf.cjs pattern ----
//
// Ordered probe candidates: an explicit override, the system python3 (when it
// can import openpyxl), then the shared pensieve host venv (when it exists).
// The FIRST candidate that can import openpyxl wins; the sdk never installs
// anything and never crashes — a miss returns ok:false with exact setup
// instructions BEFORE any engagement state is touched.

const SETUP_INSTRUCTIONS = [
  'clientlist xlsx import/export uses a lane-B host tool (ADR-014 pattern): python3 with openpyxl on the HOST.',
  'The sdk is zero-dependency and will not install it for you. Setup:',
  '  python3 -m venv ~/.pensieve/venv',
  '  ~/.pensieve/venv/bin/pip install openpyxl',
  '(the sdk probes python3 then ~/.pensieve/venv/bin/python automatically,',
    ' or pin one with PENSIEVE_CLIENTLIST_PYTHON — a pin is probed exclusively)',
].join('\n');

function bridgeCandidates() {
  // An explicit PENSIEVE_CLIENTLIST_PYTHON pins the interpreter (same
  // semantics as PENSIEVE_PDF_PYTHON in lib/pdf.cjs): it is the ONLY
  // candidate probed, so a bad pin fails loudly instead of silently
  // falling through to another python.
  if (process.env.PENSIEVE_CLIENTLIST_PYTHON) return [process.env.PENSIEVE_CLIENTLIST_PYTHON];
  const list = ['python3'];
  const venv = path.join(os.homedir(), '.pensieve', 'venv', 'bin', 'python');
  if (fs.existsSync(venv)) list.push(venv);
  const legacy = path.join(os.homedir(), '.strike', 'venv', 'bin', 'python'); /* pre-rename venv */
  if (fs.existsSync(legacy)) list.push(legacy);
  return list;
}

/** probe the ordered candidates for an importable openpyxl */
function probePython() {
  const tried = [];
  for (const py of bridgeCandidates()) {
    tried.push(py);
    let r;
    try {
      r = spawnSync(py, ['-c', 'import openpyxl'], { encoding: 'utf8' });
    } catch (e) {
      continue; // candidate could not start — try the next one
    }
    if (r.error) continue; // not found on this host — try the next one
    if (r.status === 0) return { ok: true, python: py };
  }
  return {
    ok: false,
    reason: `no probed python can import openpyxl (tried: ${tried.join(', ')})`,
    instructions: SETUP_INSTRUCTIONS,
  };
}

// Generated python bridge scripts (design decision 3): the sdk writes the
// script to a temp file and passes the payload as JSON on stdin; the script
// answers with one JSON document on stdout. read phase = import + export
// drift verification base; write phase = apply allowed-cell ops to a copy.
const PY_READ = [
  'import json, sys',
  'from openpyxl import load_workbook',
  'payload = json.load(sys.stdin)',
  'wb = load_workbook(payload["file"], data_only=True)',
  'sheets = []',
  'for idx, name in enumerate(wb.sheetnames):',
  '    ws = wb[name]',
  '    rows = []',
  '    for cells in ws.iter_rows():',
  '        rows.append({',
  '            "excel_row": cells[0].row if cells else 1,',
  '            "fields": ["" if c.value is None else str(c.value) for c in cells],',
  '        })',
  '    sheets.append({"index": idx, "name": name, "rows": rows})',
  'json.dump({"sheets": sheets}, sys.stdout)',
].join('\n');

const PY_WRITE = [
  'import json, sys',
  'from openpyxl import load_workbook',
  'payload = json.load(sys.stdin)',
  'wb = load_workbook(payload["source"])',
  'for op in payload["ops"]:',
  '    ws = wb[op["sheet"]]',
  '    ws.cell(row=op["row"], column=op["col"]).value = op["value"]',
  'wb.save(payload["out"])',
].join('\n');

function runBridge(python, script, payload) {
  const tmp = path.join(os.tmpdir(), `pensieve-clientlist-bridge-${process.pid}-${Date.now()}.py`);
  fs.writeFileSync(tmp, script, 'utf8');
  try {
    const r = spawnSync(python, [tmp], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error) throw new Error(`xlsx bridge could not start (${python}): ${r.error.message}`);
    if (r.status !== 0) {
      throw new Error(`xlsx bridge exited ${r.status}: ${(r.stderr || '').trim().slice(-500)}`);
    }
    return r.stdout && r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* best-effort temp cleanup */ }
  }
}

// ---- helpers ----

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/\.(csv|xlsx|xlsm)$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'checklist';
}

function refuse(gate, error, extra = {}) {
  return { ok: false, gate, error, data: null, ...extra };
}

function requireEngagementDir(dir) {
  if (!dir || !state.isEngagement(dir)) {
    throw new Error(
      'clientlist requires an engagement dir (no STATE.md with status frontmatter at the given path)'
    );
  }
  return path.resolve(dir);
}

function clientlistDir(dir) { return path.join(dir, 'clientlist'); }
function sourceDir(dir) { return path.join(clientlistDir(dir), 'source'); }
function snapshotFile(dir, slug) { return path.join(clientlistDir(dir), `${slug}.json`); }

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function loadSnapshot(dir, slug) {
  const file = snapshotFile(dir, slug);
  if (!fs.existsSync(file)) {
    const known = fs.existsSync(clientlistDir(dir))
      ? fs.readdirSync(clientlistDir(dir)).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
      : [];
    throw new Error(`clientlist snapshot "${slug}" not found (imported: ${known.join(', ') || 'none'})`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// ---- csv (native, quoted commas + CRLF tolerant) ----
//
// The parser keeps each field's RAW text (quotes exactly as they appeared)
// and each record's line ending, so a rebuilt export reproduces every
// untouched byte of the pristine copy and only the written cells change.

function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // UTF-8 BOM
  const records = [];
  let fields = [];
  let raw = '';
  let quoted = false;
  let fieldStarted = false;
  const pushField = () => { fields.push(raw); raw = ''; quoted = false; fieldStarted = false; };
  const pushRecord = (eol) => {
    pushField();
    records.push({ fields, rawFields: fields.slice(), eol });
    fields = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { raw += '""'; i++; }
        else { raw += '"'; quoted = false; }
      } else raw += ch;
      continue;
    }
    if (!fieldStarted && ch === '"' && raw === '') {
      quoted = true;
      fieldStarted = true;
      raw = '"';
      continue;
    }
    if (ch === ',') { pushField(); continue; }
    if (ch === '\r' || ch === '\n') {
      const eol = ch === '\r' && text[i + 1] === '\n' ? (i++, '\r\n') : '\n';
      pushRecord(eol);
      continue;
    }
    fieldStarted = true;
    raw += ch;
  }
  if (raw !== '' || fields.length > 0) pushRecord('');
  return records;
}

/** raw field text -> value (strip outer quotes, unescape "" -> ") */
function csvValue(rawField) {
  if (rawField.length >= 2 && rawField[0] === '"' && rawField[rawField.length - 1] === '"') {
    return rawField.slice(1, -1).replace(/""/g, '"');
  }
  return rawField;
}

/** value -> raw field text (quote only when necessary) */
function csvRaw(value) {
  const v = String(value ?? '');
  if (/[",\r\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

// ---- column resolution (header = first row; scenario column REQUIRED) ----

const COLUMN_ALIASES = {
  row_number: ['row', '#', 'no', 'no.', 'number', 'item', 'item no', 'item number', 'id', 'ref', 'sr', 's.no', 'sr no', 'sr. no', 'row number'],
  scenario: ['scenario', 'scenario text', 'scenario description', 'test scenario', 'control', 'control description', 'check', 'check description', 'requirement', 'requirement description', 'description', 'test'],
  verdict: ['verdict', 'result', 'status', 'answer', 'outcome', 'done'],
  evidence: ['evidence', 'evidence id', 'evidence ids', 'proof', 'ref evidence'],
  notes: ['notes', 'note', 'remarks', 'comments', 'comment', 'observations'],
};

function resolveColumns(headerFields, where) {
  const cols = { row_number: null, scenario: null, verdict: null, evidence: null, notes: null };
  for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
    const idx = headerFields.findIndex((h) => aliases.includes(h.trim().toLowerCase()));
    if (idx !== -1) cols[key] = idx;
  }
  if (cols.scenario === null) {
    throw new Error(
      `clientlist: no scenario column found in ${where} `
      + '(looked for Scenario / Control / Check / Requirement / Description headers) '
      + '— cannot hash-freeze what cannot be identified'
    );
  }
  return cols;
}

/**
 * Shared sheet model builder: header record + data records ->
 * { name, index, columns, rows } with position-keyed ids and frozen hashes.
 * `records` items: { fields: [values] } (csv: decoded; xlsx: bridge strings).
 */
function buildSheet({ index, name, records, excelRows }) {
  if (records.length === 0) {
    throw new Error(`clientlist: sheet "${name}" is empty (no header row)`);
  }
  const columns = resolveColumns(records[0].fields, `sheet "${name}"`);
  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const fields = records[i].fields;
    const scenario = String(fields[columns.scenario] ?? '').trim();
    if (scenario === '') continue; // not a data row — positions never shift
    rows.push({
      id: `CR-${index}-${rows.length + 1}`,
      row_number: columns.row_number !== null
        ? String(fields[columns.row_number] ?? '').trim() || null
        : null,
      scenario_text: scenario,
      scenario_sha256: sha256(Buffer.from(scenario, 'utf8')),
      verdict: null,
      evidence: [],
      notes: '',
      blocker_note: null,
      ...(excelRows ? { sheet_row: excelRows[i] } : {}),
    });
  }
  return { index, name, columns, rows };
}

// ---- clientlist.importWorkbook ----

function importWorkbook(dir, { file, slug } = {}) {
  const dirAbs = requireEngagementDir(dir);
  if (!file) throw new Error('clientlist.import requires a --file <csv|xlsx>');
  const src = path.resolve(file);
  if (!fs.existsSync(src)) throw new Error(`clientlist.import: file not found: ${src}`);

  const ext = path.extname(src).toLowerCase();
  const bytes = fs.readFileSync(src);
  const format = ext === '.csv' ? 'csv' : ext === '.xlsx' || ext === '.xlsm' ? 'xlsx' : null;
  if (!format) throw new Error(`clientlist.import: unsupported format "${ext}" (csv or xlsx)`);

  // Parse FIRST (fail-closed on bad content), probe the host tool for xlsx
  // BEFORE any engagement state is touched (design decision 3).
  let sheets;
  let bridge = null;
  if (format === 'csv') {
    const records = parseCsv(bytes.toString('utf8'));
    sheets = [buildSheet({
      index: 0,
      name: path.basename(src).replace(/\.[^.]+$/, ''),
      records: records.map((r) => ({ fields: r.rawFields.map(csvValue) })),
    })];
  } else {
    const probe = probePython();
    if (!probe.ok) {
      return refuse('clientlist-bridge', `${probe.reason}.\n${SETUP_INSTRUCTIONS}`,
        { instructions: SETUP_INSTRUCTIONS });
    }
    bridge = probe.python;
    const out = runBridge(bridge, PY_READ, { file: src });
    sheets = out.sheets.map((s) => buildSheet({
      index: s.index,
      name: s.name,
      records: s.rows.map((r) => ({ fields: r.fields })),
      excelRows: s.rows.map((r) => r.excel_row),
    }));
  }

  const useSlug = slug ? slugify(slug) : slugify(path.basename(src));
  const snapFile = snapshotFile(dirAbs, useSlug);
  if (fs.existsSync(snapFile)) {
    return refuse('clientlist-import',
      `clientlist snapshot "${useSlug}" already imported (${path.relative(dirAbs, snapFile)}) `
      + '— remove it to re-import; import never overwrites silently');
  }

  // pristine byte-copy of the ORIGINAL (import never mutates it)
  const copyPath = path.join(sourceDir(dirAbs), path.basename(src));
  fs.mkdirSync(sourceDir(dirAbs), { recursive: true });
  fs.copyFileSync(src, copyPath);
  if (sha256(fs.readFileSync(copyPath)) !== sha256(bytes)) {
    throw new Error('clientlist.import: pristine copy verification failed (hash mismatch after copy)');
  }

  const snap = {
    schema: SCHEMA,
    slug: useSlug,
    imported_at: new Date().toISOString(),
    source: {
      file: path.basename(src),
      format,
      sha256: sha256(bytes),
      bytes: bytes.length,
      copy: path.relative(dirAbs, copyPath),
    },
    sheets: sheets.map((s) => ({
      index: s.index,
      name: s.name,
      columns: s.columns,
      rows: s.rows,
    })),
  };
  writeAtomic(snapFile, JSON.stringify(snap, null, 2) + '\n');
  return {
    ok: true,
    slug: useSlug,
    snapshot: path.relative(dirAbs, snapFile),
    source_copy: path.relative(dirAbs, copyPath),
    sha256: snap.source.sha256,
    bridge: bridge ? path.basename(bridge) : 'native-csv',
    sheets: snap.sheets.map((s) => ({ name: s.name, rows: s.rows.length })),
    total_rows: snap.sheets.reduce((n, s) => n + s.rows.length, 0),
    ids: snap.sheets.flatMap((s) => s.rows.map((r) => r.id)),
  };
}

// ---- verdict validation (design decision 4: in the SDK, not the prompt) ----
//
// The three tiers and the blocked-empty state are the ONLY states; coverage
// is never fabricated. Each tier carries exactly its required field.

const TIERS = ['no_done', 'no_na', 'yes'];

function validateVerdict(tier, { done, reason, finding_id } = {}) {
  if (!TIERS.includes(tier)) {
    throw new Error(
      `unknown verdict tier "${tier}" (clientlist tiers: ${TIERS.join(', ')}, `
      + 'or an empty verdict with a blocker note)'
    );
  }
  if (tier === 'no_done') {
    if (!String(done ?? '').trim()) {
      throw new Error('verdict no_done requires what-was-done text (--done)');
    }
    return { tier, done: String(done).trim() };
  }
  if (tier === 'no_na') {
    if (!String(reason ?? '').trim()) {
      throw new Error('verdict no_na requires an N/A reason (--reason)');
    }
    return { tier, reason: String(reason).trim() };
  }
  if (!String(finding_id ?? '').trim()) {
    throw new Error('verdict yes requires a finding reference (--finding-id)');
  }
  return { tier, finding_id: String(finding_id).trim() };
}

/** find a row (and its sheet) by position-keyed id across the snapshot */
function findRow(snap, id) {
  for (const sheet of snap.sheets) {
    for (const row of sheet.rows) {
      if (row.id === id) return { sheet, row };
    }
  }
  throw new Error(`clientlist: unknown row id "${id}" (not in snapshot "${snap.slug}")`);
}

// ---- clientlist.write ----
//
// Touches ONLY verdict/evidence/notes(+blocker) fields. The scenario text,
// its hash, the id and the row number are immutable by construction (they
// are not accepted as arguments at all). The snapshot write is atomic.

function write(dir, {
  slug, id,
  tier, verdict, done, reason, finding_id,
  evidence, notes, blocker_note,
} = {}) {
  const dirAbs = requireEngagementDir(dir);
  if (!slug) throw new Error('clientlist.write requires --slug');
  if (!id) throw new Error('clientlist.write requires --id <CR-...>');
  const snap = loadSnapshot(dirAbs, slug);
  const { row } = findRow(snap, id);

  // verdict handling: `tier` given (or a verdict object) -> the verdict IS
  // being set; tier null/'' with the write means EMPTY verdict, which is the
  // blocked state and REQUIRES a blocker note (on this write or already on
  // the row). No tier at all -> the verdict is not being touched.
  let nextVerdict = row.verdict;
  let nextBlocker = row.blocker_note;
  if (verdict !== undefined || tier !== undefined) {
    if (verdict && typeof verdict === 'object') {
      nextVerdict = validateVerdict(verdict.tier, verdict);
    } else if (tier === null || tier === '' || tier === undefined) {
      nextBlocker = blocker_note !== undefined ? blocker_note : row.blocker_note;
      if (!String(nextBlocker ?? '').trim()) {
        throw new Error(
          'an EMPTY verdict requires a blocker note (--blocker-note) — '
          + 'coverage is never fabricated, a blocked row must say why'
        );
      }
      nextVerdict = null;
    } else {
      nextVerdict = validateVerdict(tier, { done, reason, finding_id });
    }
  }
  if (blocker_note !== undefined && (tier !== undefined || verdict !== undefined)) {
    nextBlocker = blocker_note; // explicit --blocker-note alongside a verdict set
  }

  if (evidence !== undefined) {
    row.evidence = (Array.isArray(evidence) ? evidence : String(evidence).split(','))
      .map((s) => String(s).trim()).filter(Boolean);
  }
  if (notes !== undefined) row.notes = String(notes ?? '');
  row.verdict = nextVerdict;
  row.blocker_note = nextBlocker === undefined ? null : (nextBlocker || null);

  writeAtomic(snapshotFile(dirAbs, slug), JSON.stringify(snap, null, 2) + '\n');
  return {
    id: row.id, row_number: row.row_number, scenario_sha256: row.scenario_sha256,
    verdict: row.verdict, evidence: row.evidence, notes: row.notes,
    blocker_note: row.blocker_note,
  };
}

// ---- clientlist.list ----

function list(dir, { slug } = {}) {
  const dirAbs = requireEngagementDir(dir);
  if (!slug) throw new Error('clientlist.list requires --slug');
  const snap = loadSnapshot(dirAbs, slug);
  const rows = snap.sheets.flatMap((s) => s.rows.map((r) => ({ sheet: s.name, ...r })));
  return {
    slug: snap.slug,
    source: snap.source,
    imported_at: snap.imported_at,
    sheets: snap.sheets.map((s) => ({ name: s.name, rows: s.rows.length })),
    total: rows.length,
    rows,
  };
}

// ---- clientlist.exportWorkbook ----
//
// Renders an UPDATED COPY of the client workbook (csv natively here; xlsx via
// the same bridge in the task-4 lane). Design decision 5: only the
// verdict/evidence/notes cells are written; BEFORE any write each row's
// scenario hash is re-verified against the PRISTINE copy and the WHOLE
// export aborts on drift. Atomic: temp file + rename, no half-written
// exports. The pristine copy itself is never modified.

/** client-facing text for a row's verdict state (never fabricates coverage) */
function verdictCellText(row) {
  if (row.verdict && row.verdict.tier === 'no_done') return `No (done: ${row.verdict.done})`;
  if (row.verdict && row.verdict.tier === 'no_na') return `No (N/A: ${row.verdict.reason})`;
  if (row.verdict && row.verdict.tier === 'yes') return `Yes (finding: ${row.verdict.finding_id})`;
  if (!row.verdict && row.blocker_note) return `Blocked: ${row.blocker_note}`;
  return null; // untouched -> the original cell is left exactly as-is
}

/** per-row allowed-cell writes: {verdict, evidence, notes} cell text or null */
function rowCellWrites(row) {
  const out = {};
  const v = verdictCellText(row);
  if (v !== null) out.verdict = v;
  if (Array.isArray(row.evidence) && row.evidence.length > 0) out.evidence = row.evidence.join(', ');
  if (row.notes) out.notes = row.notes;
  return out;
}

/**
 * Align pristine parsed records against snapshot data rows and re-verify the
 * frozen scenario hashes. Returns {writes: Map<recordIndex, {verdict,evidence,notes}>}
 * or throws a drift Error naming the first offending row id.
 */
function alignAndVerify(sheetSnap, dataRecords) {
  if (dataRecords.length !== sheetSnap.rows.length) {
    throw new Error(
      `scenario drift in sheet "${sheetSnap.name}": expected ${sheetSnap.rows.length} data row(s), `
      + `pristine copy has ${dataRecords.length} — re-import before exporting`
    );
  }
  const writes = new Map();
  for (let i = 0; i < sheetSnap.rows.length; i++) {
    const row = sheetSnap.rows[i];
    const rec = dataRecords[i];
    const scenario = String(rec.value(sheetSnap.columns.scenario) ?? '').trim();
    if (sha256(Buffer.from(scenario, 'utf8')) !== row.scenario_sha256) {
      throw new Error(
        `scenario drift on ${row.id}: the pristine copy's scenario text no longer matches `
        + 'the hash frozen at import — re-import before exporting (fail-closed)'
      );
    }
    const w = rowCellWrites(row);
    if (Object.keys(w).length > 0) writes.set(rec.index, w);
  }
  return writes;
}

function exportWorkbook(dir, { slug, out } = {}) {
  const dirAbs = requireEngagementDir(dir);
  if (!slug) throw new Error('clientlist.export requires --slug');
  const snap = loadSnapshot(dirAbs, slug);
  const pristine = path.join(dirAbs, snap.source.copy);
  if (!fs.existsSync(pristine)) {
    return refuse('clientlist-source',
      `pristine copy missing (${snap.source.copy}) — the export base must be the imported original`);
  }

  const stem = snap.source.file.replace(/\.[^.]+$/, '');
  const ext = snap.source.format === 'xlsx' ? '.xlsx' : '.csv';
  const outPath = out ? path.resolve(out) : path.join(clientlistDir(dirAbs), 'export', `${stem}-updated${ext}`);

  let rowsWritten;
  if (snap.source.format === 'csv') {
    const r = exportCsv(snap, pristine, outPath);
    if (r.ok === false) return r;
    rowsWritten = r.rowsWritten;
  } else {
    const r = exportXlsx(snap, pristine, outPath);
    if (r.ok === false) return r;
    rowsWritten = r.rowsWritten;
  }
  return {
    ok: true,
    out: outPath,
    rows_written: rowsWritten,
    base: path.relative(dirAbs, pristine),
  };
}

function exportCsv(snap, pristine, outPath) {
  if (snap.sheets.length !== 1) {
    throw new Error('csv snapshots carry exactly one sheet (internal inconsistency)');
  }
  const sheet = snap.sheets[0];
  let text = fs.readFileSync(pristine, 'utf8');
  const hadBom = text.charCodeAt(0) === 0xfeff;
  const records = parseCsv(text).map((r, index) => ({
    index,
    rawFields: r.rawFields,
    eol: r.eol,
    value: (col) => csvValue(r.rawFields[col] ?? ''),
  }));

  // allowed columns; missing ones are APPENDED (still verdict/evidence/notes
  // fields only — the scenario and row-number columns are never touched)
  const width = records.reduce((n, r) => Math.max(n, r.rawFields.length), 0);
  let nextCol = width;
  const append = (idx, label) => {
    if (idx !== null) return idx;
    for (let i = 0; i < records.length; i++) records[i].rawFields.push(i === 0 ? label : '');
    return nextCol++; // 0-based index of the just-appended column
  };
  const colVerdict = append(sheet.columns.verdict, 'Result');
  const colEvidence = append(sheet.columns.evidence, 'Evidence');
  const colNotes = append(sheet.columns.notes, 'Notes');

  // data rows = records after the header whose scenario cell is non-empty,
  // aligned POSITIONALLY with the snapshot rows; hash re-verified per row.
  const dataRecords = records.slice(1).filter((r) => String(r.value(sheet.columns.scenario) ?? '').trim() !== '');
  let writes;
  try {
    writes = alignAndVerify(sheet, dataRecords);
  } catch (e) {
    return refuse('clientlist-drift', e.message);
  }

  // rebuild: raw fields preserved verbatim except the allowed cells
  let rowsWritten = 0;
  for (const [recordIndex, w] of writes) {
    const rec = records[recordIndex];
    if (w.verdict !== undefined) rec.rawFields[colVerdict] = csvRaw(w.verdict);
    if (w.evidence !== undefined) rec.rawFields[colEvidence] = csvRaw(w.evidence);
    if (w.notes !== undefined) rec.rawFields[colNotes] = csvRaw(w.notes);
    rowsWritten++;
  }
  const rebuilt = (hadBom ? '\ufeff' : '') + records.map((r) => r.rawFields.join(',') + r.eol).join('');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  writeAtomic(outPath, rebuilt);
  return { ok: true, rowsWritten };
}

// xlsx export lane — implemented with the task-4 bridge (probe + generated
// python). Same rules: align + verify hashes against the pristine copy
// FIRST, then apply only the allowed cell ops, atomically.
function exportXlsx(snap, pristine, outPath) {
  const probe = probePython();
  if (!probe.ok) {
    return refuse('clientlist-bridge', `${probe.reason}.\n${SETUP_INSTRUCTIONS}`,
      { instructions: SETUP_INSTRUCTIONS });
  }
  const read = runBridge(probe.python, PY_READ, { file: pristine });
  const byName = new Map(read.sheets.map((s) => [s.name, s]));

  const ops = [];
  let rowsWritten = 0;
  for (const sheet of snap.sheets) {
    const live = byName.get(sheet.name);
    if (!live) {
      return refuse('clientlist-drift',
        `scenario drift: sheet "${sheet.name}" missing from the pristine copy — re-import before exporting`);
    }
    const width = live.rows.reduce((n, r) => Math.max(n, r.fields.length), 0);
    const colVerdict = sheet.columns.verdict !== null ? sheet.columns.verdict : width;
    const colEvidence = sheet.columns.evidence !== null ? sheet.columns.evidence : width + 1;
    const colNotes = sheet.columns.notes !== null ? sheet.columns.notes : width + 2;
    const headerRow = live.rows[0];
    const hdr = (col, label) => {
      if (col >= headerRow.fields.length) {
        ops.push({ sheet: sheet.name, row: headerRow.excel_row, col: col + 1, value: label });
      }
    };
    hdr(colVerdict, 'Result');
    hdr(colEvidence, 'Evidence');
    hdr(colNotes, 'Notes');

    const dataRecords = live.rows.slice(1)
      .map((r, i) => ({ index: i + 1, fields: r.fields, excel_row: r.excel_row, value: (c) => r.fields[c] ?? '' }))
      .filter((r) => String(r.value(sheet.columns.scenario) ?? '').trim() !== '');
    let writes;
    try {
      writes = alignAndVerify(sheet, dataRecords);
    } catch (e) {
      return refuse('clientlist-drift', e.message);
    }
    const byIndex = new Map(dataRecords.map((r) => [r.index, r]));
    for (const [recIndex, w] of writes) {
      const rec = byIndex.get(recIndex);
      if (w.verdict !== undefined) ops.push({ sheet: sheet.name, row: rec.excel_row, col: colVerdict + 1, value: w.verdict });
      if (w.evidence !== undefined) ops.push({ sheet: sheet.name, row: rec.excel_row, col: colEvidence + 1, value: w.evidence });
      if (w.notes !== undefined) ops.push({ sheet: sheet.name, row: rec.excel_row, col: colNotes + 1, value: w.notes });
      rowsWritten++;
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmp = `${outPath}.tmp-${process.pid}`;
  try {
    runBridge(probe.python, PY_WRITE, { source: pristine, out: tmp, ops });
    fs.renameSync(tmp, outPath);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* nothing to clean */ }
    throw e;
  }
  return { ok: true, rowsWritten };
}

// ---- clientlist.status ----
//
// Per-sheet and overall counts. The five states are exhaustive and mutually
// exclusive: no_done / no_na / yes (the three verdict tiers), blocked
// (empty verdict + blocker note), untouched (everything else — never counted
// as covered; coverage is never fabricated).

function countRows(rows) {
  const c = { total: rows.length, no_done: 0, no_na: 0, yes: 0, blocked: 0, untouched: 0 };
  for (const row of rows) {
    if (row.verdict && row.verdict.tier === 'no_done') c.no_done++;
    else if (row.verdict && row.verdict.tier === 'no_na') c.no_na++;
    else if (row.verdict && row.verdict.tier === 'yes') c.yes++;
    else if (!row.verdict && row.blocker_note) c.blocked++;
    else c.untouched++;
  }
  return c;
}

function status(dir, { slug } = {}) {
  const dirAbs = requireEngagementDir(dir);
  if (!slug) throw new Error('clientlist.status requires --slug');
  const snap = loadSnapshot(dirAbs, slug);

  const sheets = snap.sheets.map((s) => ({
    name: s.name, index: s.index, counts: countRows(s.rows),
  }));
  const overall = countRows(snap.sheets.flatMap((s) => s.rows));
  return { slug: snap.slug, sheets, overall };
}

// ---- clientlist.progressDigest (Phase 19 19-02 / SC4) ----
//
// One-line answered-counts-per-tier summary of EVERY imported snapshot, for
// the STATE.md digest on status transitions (lib/state.cjs): 
//   "<slug> <answered>/<total> answered (no_done X, no_na Y, yes Z, blocked
//    B, untouched U)" — one part per snapshot, '; '-joined.
// answered = no_done + no_na + yes (the three verdict tiers; blocked and
// untouched never count as answered — coverage is never fabricated).
// Returns null when the engagement carries no readable snapshot (the caller
// then leaves the digest untouched).

function progressDigest(dir) {
  const dirAbs = path.resolve(dir);
  const clDir = clientlistDir(dirAbs);
  if (!fs.existsSync(clDir)) return null;
  const slugs = fs.readdirSync(clDir).filter((f) => f.endsWith('.json')).sort();
  const parts = [];
  for (const f of slugs) {
    let snap;
    try {
      snap = JSON.parse(fs.readFileSync(path.join(clDir, f), 'utf8'));
    } catch {
      continue; // unreadable snapshot contributes no digest part
    }
    if (!snap || !Array.isArray(snap.sheets)) continue;
    const c = countRows(snap.sheets.flatMap((s) => s.rows || []));
    const answered = c.no_done + c.no_na + c.yes;
    parts.push(
      `${snap.slug || f.replace(/\.json$/, '')} ${answered}/${c.total} answered `
      + `(no_done ${c.no_done}, no_na ${c.no_na}, yes ${c.yes}, blocked ${c.blocked}, untouched ${c.untouched})`
    );
  }
  return parts.length > 0 ? parts.join('; ') : null;
}

module.exports = {
  importWorkbook,
  write,
  list,
  exportWorkbook,
  status,
  progressDigest,
  probePython,
  SETUP_INSTRUCTIONS,
  // exported for tests/export internals
  _internals: { parseCsv, csvValue, csvRaw, resolveColumns, buildSheet, slugify },
};
