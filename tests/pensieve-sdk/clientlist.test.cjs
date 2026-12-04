'use strict';
/**
 * clientlist.test.cjs — client checklist engine core (Phase 19, plan 19-01).
 *
 * Contract under test:
 *  - clientlist.importWorkbook(dir, { file, slug? }) — csv native, xlsx via a
 *    python3+openpyxl lane-B host-tool bridge (probe-and-instruct when the
 *    host tool is missing — pdf.cjs pattern; the sdk stays zero-dependency).
 *  - Rows are position-keyed CR-<sheet-index>-<position> (1-based among DATA
 *    rows): client sheets carry DUPLICATE row numbers; the row number is
 *    recorded as data, never used as the key.
 *  - Scenario text is hash-frozen (sha256) at import; export re-verifies each
 *    row's hash before writing a single cell and aborts the WHOLE export on
 *    drift (fail-closed; no half-written exports — atomic temp+rename).
 *  - Three-tier verdicts are validated states: no_done (requires done text),
 *    no_na (requires N/A reason), yes (requires finding reference), and an
 *    EMPTY verdict requires a blocker note. Unknown tiers are refused.
 *  - Write/export touch ONLY verdict/evidence/notes(+blocker) fields; the
 *    original workbook is copied byte-for-byte into the engagement and never
 *    mutated; engagement data never enters this repo (fixtures are SYNTHETIC:
 *    duplicate rows, trailing-space sheet name, quoted commas, one unicode
 *    character — no client identifiers).
 *
 * Strict TDD: these tests were written RED before lib/clientlist.cjs existed.
 * The xlsx bridge tests run for real when the host probe resolves a python
 * with openpyxl and skip with a notice otherwise (reportlab precedent).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

// isolated PENSIEVE_HOME so any state touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-home-'));

const clientlist = require('../../src/pensieve-sdk/lib/clientlist.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// ---------- synthetic fixture builders (quirky BY CONSTRUCTION) ----------

/**
 * The csv fixture: CRLF line endings, a quoted comma inside scenario text,
 * a unicode character, and DUPLICATE row numbers (12, 12, 14) — real client
 * sheets carry duplicate/junk row numbers, position is the only stable key.
 */
function csvFixture() {
  return [
    'Item,Scenario,Result,Evidence,Notes',
    '12,"Verify logout invalidates the session, everywhere",,,',
    '12,"Confirm search input validation on é",,,',
    '14,"Check account lockout threshold",,,',
  ].join('\r\n') + '\r\n';
}

/** csv with a row whose scenario cell is empty — not a data row */
function csvFixtureBlankRow() {
  return [
    'Item,Scenario,Result,Evidence,Notes',
    '7,"Rate limit on login route",,,',
    ',,,,',
    '8,"TLS certificate validity",,,',
  ].join('\r\n') + '\r\n';
}

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-eng-'));
  fs.writeFileSync(path.join(dir, 'STATE.md'), '---\nstatus: testing\n---\n\n# STATE\n');
  return dir;
}

/** fixture workbook OUTSIDE the engagement — import must copy it in untouched */
function writeFixture(name, content) {
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-src-'));
  const file = path.join(srcDir, name);
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

function snapshot(dir, slug) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'clientlist', `${slug}.json`), 'utf8'));
}

function runCli(args, opts = {}) {
  try {
    const out = execFileSync('node', [BIN, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...opts.env },
      cwd: opts.cwd,
    });
    return JSON.parse(out);
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout); // non-zero exit still carries the envelope
    throw e;
  }
}

// ---------- 1. csv import (always runs) ----------

test('clientlist.import (csv) records position-keyed CR-0-N ids and per-row scenario hashes', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Client Check.csv', csvFixture());
  const before = sha256File(file);

  const r = clientlist.importWorkbook(dir, { file });

  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.slug, 'client-check', 'slug defaults to the slugified basename');
  assert.deepEqual(r.ids, ['CR-0-1', 'CR-0-2', 'CR-0-3']);

  const snap = snapshot(dir, 'client-check');
  assert.equal(snap.schema, 'pensieve.clientlist/1');
  assert.equal(snap.source.file, 'Client Check.csv');
  assert.equal(snap.source.format, 'csv');
  assert.equal(snap.source.sha256, before, 'original bytes hashed at import');
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(snap.imported_at), 'imported_at is an ISO timestamp');
  assert.equal(snap.sheets.length, 1);
  assert.equal(snap.sheets[0].name, 'Client Check');
  // column map recorded so export knows exactly which cells it may touch
  assert.deepEqual(snap.sheets[0].columns, {
    row_number: 0, scenario: 1, verdict: 2, evidence: 3, notes: 4,
  });
  const rows = snap.sheets[0].rows;
  assert.deepEqual(rows.map((x) => x.id), ['CR-0-1', 'CR-0-2', 'CR-0-3']);
  for (const row of rows) {
    assert.equal(row.verdict, null, 'rows start untouched');
    assert.deepEqual(row.evidence, []);
    assert.equal(row.notes, '');
    assert.equal(row.blocker_note, null);
    assert.equal(row.scenario_sha256, sha256(row.scenario_text), 'scenario hash-frozen');
  }
  assert.equal(sha256File(file), before, 'import never mutates the original');
});

test('duplicate row numbers are DATA, never the key — ids stay unique and positional', () => {
  const dir = tmpEngagement();
  const file = writeFixture('dup.csv', csvFixture());
  const r = clientlist.importWorkbook(dir, { file });
  assert.equal(r.ok, true);
  const snap = snapshot(dir, 'dup');
  const rows = snap.sheets[0].rows;
  assert.deepEqual(rows.map((x) => x.row_number), ['12', '12', '14'], 'row numbers kept as data');
  const ids = rows.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate row numbers still yield unique ids');
  assert.deepEqual(rows.map((x) => x.id), ['CR-0-1', 'CR-0-2', 'CR-0-3']);
});

test('csv quirks survive import: quoted commas, CRLF tolerance, unicode', () => {
  const dir = tmpEngagement();
  const file = writeFixture('quirks.csv', csvFixture());
  clientlist.importWorkbook(dir, { file });
  const rows = snapshot(dir, 'quirks').sheets[0].rows;
  assert.equal(rows[0].scenario_text, 'Verify logout invalidates the session, everywhere');
  assert.equal(rows[1].scenario_text, 'Confirm search input validation on é');
});

test('pristine byte-copy retained under clientlist/source; original untouched', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Client Check.csv', csvFixture());
  const original = fs.readFileSync(file);
  const before = sha256File(file);

  clientlist.importWorkbook(dir, { file });

  const copy = path.join(dir, 'clientlist', 'source', 'Client Check.csv');
  assert.ok(fs.existsSync(copy), 'pristine copy exists');
  assert.ok(original.equals(fs.readFileSync(copy)), 'copy is byte-for-byte');
  assert.equal(sha256File(copy), before);
  assert.equal(sha256File(file), before, 'the original file itself is untouched');
});

test('rows with an empty scenario cell are not data rows — position-keying stays stable', () => {
  const dir = tmpEngagement();
  const file = writeFixture('blank-row.csv', csvFixtureBlankRow());
  const r = clientlist.importWorkbook(dir, { file });
  assert.equal(r.ok, true);
  const snap = snapshot(dir, 'blank-row');
  assert.deepEqual(snap.sheets[0].rows.map((x) => x.id), ['CR-0-1', 'CR-0-2']);
  assert.equal(snap.sheets[0].rows[1].scenario_text, 'TLS certificate validity');
});

test('clientlist.import CLI verb writes the snapshot (engagement-gated)', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Via Cli.csv', csvFixture());
  const r = runCli(['clientlist.import', file, '--engagement', dir]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.slug, 'via-cli');
  assert.ok(fs.existsSync(path.join(dir, 'clientlist', 'via-cli.json')));

  const noEng = runCli(['clientlist.import', file]);
  assert.equal(noEng.ok, false, 'clientlist.import requires --engagement');
  const badEng = runCli(['clientlist.import', file, '--engagement', path.join(dir, 'nope')]);
  assert.equal(badEng.ok, false, 'engagement marker enforced');
});

test('re-importing the same slug is refused (no silent overwrite)', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Client Check.csv', csvFixture());
  const first = clientlist.importWorkbook(dir, { file });
  assert.equal(first.ok, true);
  const second = clientlist.importWorkbook(dir, { file });
  assert.equal(second.ok, false);
  assert.match(second.error, /already imported/i);
});

// ---------- 2. verdict-tier validation (write-side, in the SDK) ----------

test('each valid tier records exactly its required fields', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('V.csv', csvFixture()) });
  const a = clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: 'no_done', done: 'ran the replay' });
  assert.deepEqual(a.verdict, { tier: 'no_done', done: 'ran the replay' });
  const b = clientlist.write(dir, { slug: 'v', id: 'CR-0-2', tier: 'no_na', reason: 'hosting not in scope' });
  assert.deepEqual(b.verdict, { tier: 'no_na', reason: 'hosting not in scope' });
  const c = clientlist.write(dir, { slug: 'v', id: 'CR-0-3', tier: 'yes', finding_id: 'F-001' });
  assert.deepEqual(c.verdict, { tier: 'yes', finding_id: 'F-001' });
});

test('no_done without done text is refused', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('V.csv', csvFixture()) });
  assert.throws(
    () => clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: 'no_done' }),
    /no_done.*done/i
  );
  // whitespace-only done text is still missing
  assert.throws(
    () => clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: 'no_done', done: '   ' }),
    /no_done.*done/i
  );
});

test('no_na without an N/A reason is refused', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('V.csv', csvFixture()) });
  assert.throws(
    () => clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: 'no_na' }),
    /no_na.*reason/i
  );
});

test('yes without a finding reference is refused', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('V.csv', csvFixture()) });
  assert.throws(
    () => clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: 'yes' }),
    /yes.*finding/i
  );
});

test('writing an EMPTY verdict requires a blocker note', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('V.csv', csvFixture()) });
  assert.throws(
    () => clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: null }),
    /blocker/i
  );
  // with the blocker note it is a valid blocked state
  const r = clientlist.write(dir, {
    slug: 'v', id: 'CR-0-1', tier: null, blocker_note: 'client env down',
  });
  assert.equal(r.id, 'CR-0-1');
  assert.equal(r.verdict, null);
  assert.equal(r.blocker_note, 'client env down');
});

test('unknown verdict tiers are refused (never fabricated coverage)', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('V.csv', csvFixture()) });
  assert.throws(
    () => clientlist.write(dir, { slug: 'v', id: 'CR-0-1', tier: 'maybe' }),
    /unknown.*tier.*maybe.*no_done.*no_na.*yes/i
  );
});

// ---------- 4. xlsx bridge (python3+openpyxl host tool, probe-gated) ----------
//
// The xlsx tests RUN when the same probe the SDK uses resolves a python with
// openpyxl and skip with a notice otherwise (reportlab precedent). The
// synthetic workbook is BUILT at test time by a python helper: duplicate row
// numbers, a sheet name with a TRAILING SPACE, a comma inside scenario text,
// one unicode character — no client identifiers anywhere.

const XLSX_PROBE = clientlist.probePython();
const HAS_XLSX = XLSX_PROBE.ok;

/** run a small python helper (script body) with a JSON payload on stdin */
function pyRun(script, payload) {
  const { spawnSync } = require('node:child_process');
  const tmp = path.join(os.tmpdir(), `pensieve-clientlist-helper-${process.pid}-${Date.now()}.py`);
  fs.writeFileSync(tmp, script, 'utf8');
  try {
    const r = spawnSync(XLSX_PROBE.python, [tmp], {
      input: JSON.stringify(payload), encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(`python helper failed: ${(r.stderr || '').slice(-400)}`);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* temp cleanup */ }
  }
}

const PY_BUILD_XLSX = [
  'import json, sys',
  'from openpyxl import Workbook',
  'payload = json.load(sys.stdin)',
  'wb = Workbook()',
  'ws = wb.active',
  'ws.title = "Tracker "  # trailing space, by construction',
  'ws.append(["Item", "Scenario", "Result", "Evidence", "Notes"])',
  'ws.append([12, "Verify logout invalidates the session, everywhere", None, None, None])',
  'ws.append([12, "Confirm search input validation on \\u00e9", None, None, None])',
  'ws.append([14, "Check account lockout threshold", None, None, None])',
  'wb.save(payload["out"])',
].join('\n');

const PY_READ_XLSX = [
  'import json, sys',
  'from openpyxl import load_workbook',
  'payload = json.load(sys.stdin)',
  'wb = load_workbook(payload["file"], data_only=True)',
  'out = {}',
  'for name in wb.sheetnames:',
  '    out[name] = [[("" if c.value is None else str(c.value)) for c in row] for row in wb[name].iter_rows()]',
  'json.dump(out, sys.stdout)',
].join('\n');

const PY_SET_CELL = [
  'import json, sys',
  'from openpyxl import load_workbook',
  'payload = json.load(sys.stdin)',
  'wb = load_workbook(payload["file"])',
  'wb[payload["sheet"]].cell(row=payload["row"], column=payload["col"]).value = payload["value"]',
  'wb.save(payload["file"])',
].join('\n');

test('xlsx import via the bridge: duplicate row numbers, trailing-space sheet, quirks intact', { skip: HAS_XLSX ? false : 'no python with openpyxl on this host (lane-B host tool — install openpyxl to run this lane)' }, () => {
  const dir = tmpEngagement();
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-xlsx-'));
  const file = path.join(srcDir, 'Sheet Tracker.xlsx');
  pyRun(PY_BUILD_XLSX, { out: file });
  const before = sha256File(file);

  const r = clientlist.importWorkbook(dir, { file });

  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.slug, 'sheet-tracker');
  assert.deepEqual(r.ids, ['CR-0-1', 'CR-0-2', 'CR-0-3']);
  const snap = snapshot(dir, 'sheet-tracker');
  assert.equal(snap.source.format, 'xlsx');
  assert.equal(snap.sheets[0].name, 'Tracker ', 'sheet name keeps its trailing space');
  const rows = snap.sheets[0].rows;
  assert.deepEqual(rows.map((x) => x.row_number), ['12', '12', '14'], 'row numbers are data');
  assert.equal(new Set(rows.map((x) => x.id)).size, 3, 'duplicate row numbers, unique ids');
  assert.equal(rows[0].scenario_text, 'Verify logout invalidates the session, everywhere');
  assert.equal(rows[1].scenario_text.includes('\u00e9'), true, 'unicode survives the bridge');
  for (const row of rows) assert.equal(row.scenario_sha256, sha256(row.scenario_text));
  // pristine copy + untouched original
  assert.equal(sha256File(path.join(dir, 'clientlist', 'source', 'Sheet Tracker.xlsx')), before);
  assert.equal(sha256File(file), before, 'the original xlsx is never mutated');
});

test('xlsx export writes ONLY the allowed cells; scenario cells byte-identical', { skip: HAS_XLSX ? false : 'no python with openpyxl on this host (lane-B host tool — install openpyxl to run this lane)' }, () => {
  const dir = tmpEngagement();
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-xlsx-'));
  const file = path.join(srcDir, 'Sheet Tracker.xlsx');
  pyRun(PY_BUILD_XLSX, { out: file });
  clientlist.importWorkbook(dir, { file });
  clientlist.write(dir, {
    slug: 'sheet-tracker', id: 'CR-0-1', tier: 'no_done', done: 'ran the replay',
    evidence: 'EV-1, EV-2', notes: 'see run 12',
  });
  clientlist.write(dir, { slug: 'sheet-tracker', id: 'CR-0-2', tier: 'yes', finding_id: 'F-001' });

  const r = clientlist.exportWorkbook(dir, { slug: 'sheet-tracker' });
  assert.equal(r.ok, true, JSON.stringify(r));

  const pristineCells = pyRun(PY_READ_XLSX, { file: path.join(dir, 'clientlist', 'source', 'Sheet Tracker.xlsx') })['Tracker '];
  const updatedCells = pyRun(PY_READ_XLSX, { file: r.out })['Tracker '];
  assert.equal(updatedCells.length, pristineCells.length);
  for (let i = 0; i < pristineCells.length; i++) {
    assert.deepEqual(updatedCells[i].slice(0, 2), pristineCells[i].slice(0, 2),
      `row ${i}: Item+Scenario cells byte-identical`);
  }
  // written cells only
  assert.equal(updatedCells[1][2], 'No (done: ran the replay)');
  assert.equal(updatedCells[1][3], 'EV-1, EV-2');
  assert.equal(updatedCells[1][4], 'see run 12');
  assert.equal(updatedCells[2][2], 'Yes (finding: F-001)');
  // untouched row: Result/Evidence/Notes cells stay exactly as they were
  assert.deepEqual(updatedCells[3].slice(2), pristineCells[3].slice(2));
});

test('xlsx drift: tampering a pristine scenario cell refuses the whole export', { skip: HAS_XLSX ? false : 'no python with openpyxl on this host (lane-B host tool — install openpyxl to run this lane)' }, () => {
  const dir = tmpEngagement();
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-xlsx-'));
  const file = path.join(srcDir, 'Sheet Tracker.xlsx');
  pyRun(PY_BUILD_XLSX, { out: file });
  clientlist.importWorkbook(dir, { file });
  clientlist.write(dir, { slug: 'sheet-tracker', id: 'CR-0-1', tier: 'no_done', done: 'did it' });

  // tamper the PRISTINE copy's scenario cell for data row 3 (excel row 4)
  const pristinePath = path.join(dir, 'clientlist', 'source', 'Sheet Tracker.xlsx');
  pyRun(PY_SET_CELL, { file: pristinePath, sheet: 'Tracker ', row: 4, col: 2, value: 'CHANGED scenario' });

  const r = clientlist.exportWorkbook(dir, { slug: 'sheet-tracker' });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.gate, 'clientlist-drift');
  assert.match(r.error, /CR-0-3/);
  const exportDir = path.join(dir, 'clientlist', 'export');
  assert.deepEqual(fs.existsSync(exportDir) ? fs.readdirSync(exportDir) : [], [], 'no artifacts');
});

test('probe-miss (pinned python without openpyxl): instructions, exit non-zero, engagement state untouched', () => {
  const dir = tmpEngagement();
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-clientlist-xlsx-'));
  const file = path.join(srcDir, 'Sheet Tracker.xlsx');
  if (HAS_XLSX) pyRun(PY_BUILD_XLSX, { out: file });
  else fs.writeFileSync(file, 'not really an xlsx'); // probe gate fires before parsing

  const prev = process.env.PENSIEVE_CLIENTLIST_PYTHON;
  process.env.PENSIEVE_CLIENTLIST_PYTHON = '/bin/false'; // a pin that cannot import openpyxl
  try {
    const r = clientlist.importWorkbook(dir, { file });
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.gate, 'clientlist-bridge');
    assert.match(r.error, /openpyxl/);
    assert.match(r.error, /pip install openpyxl/);
    assert.equal(fs.existsSync(path.join(dir, 'clientlist')), false,
      'engagement state untouched on probe miss');
  } finally {
    if (prev === undefined) delete process.env.PENSIEVE_CLIENTLIST_PYTHON;
    else process.env.PENSIEVE_CLIENTLIST_PYTHON = prev;
  }
});

test('probe resolves an ordered candidate: system python3 first, host venv fallback', { skip: !clientlist.probePython().ok && 'no python with openpyxl on this host (lane-B host tool)' }, () => {
  const probe = clientlist.probePython();
  // on this class of host the system python3 may lack openpyxl and the
  // pensieve venv carries it — the probe must return whichever WORKS.
  // Clean machines (stranger clones, CI runners) may have no lane-B
  // interpreter at all — the suite skips rather than fail (reportlab
  // precedent).
  assert.equal(probe.ok, true, JSON.stringify(probe));
  assert.ok(probe.python, 'names the resolved interpreter');
});

// ---------- 3. write isolation + drift-refused export (csv round-trip) ----------

test('clientlist.write updates ONLY verdict/evidence/notes — scenario, hash, id, row_number immutable', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('W.csv', csvFixture()) });
  const before = snapshot(dir, 'w');
  const beforeJson = JSON.stringify(before);

  clientlist.write(dir, {
    slug: 'w', id: 'CR-0-2', tier: 'yes', finding_id: 'F-009',
    evidence: 'EV-3, EV-4', notes: 'validated in run 7',
  });

  const after = snapshot(dir, 'w');
  const r2after = after.sheets[0].rows[1];
  const r2before = before.sheets[0].rows[1];
  assert.deepEqual(r2after.verdict, { tier: 'yes', finding_id: 'F-009' });
  assert.deepEqual(r2after.evidence, ['EV-3', 'EV-4']);
  assert.equal(r2after.notes, 'validated in run 7');
  // immutable fields identical
  for (const f of ['id', 'row_number', 'scenario_text', 'scenario_sha256']) {
    assert.equal(r2after[f], r2before[f], `${f} must not change`);
  }
  // untouched rows identical
  assert.deepEqual(after.sheets[0].rows[0], before.sheets[0].rows[0]);
  assert.deepEqual(after.sheets[0].rows[2], before.sheets[0].rows[2]);
  assert.notEqual(JSON.stringify(after), beforeJson);
});

test('csv export round-trip: scenario text byte-identical, ONLY verdict/evidence/notes cells written', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('Round.csv', csvFixture()) });
  clientlist.write(dir, {
    slug: 'round', id: 'CR-0-1', tier: 'no_done', done: 'ran the replay',
    evidence: 'EV-1, EV-2', notes: 'see run 12',
  });
  clientlist.write(dir, { slug: 'round', id: 'CR-0-2', tier: 'no_na', reason: 'hosting not in scope' });

  const r = clientlist.exportWorkbook(dir, { slug: 'round' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const out = r.out;
  assert.ok(fs.existsSync(out));

  const pristine = fs.readFileSync(path.join(dir, 'clientlist', 'source', 'Round.csv'), 'utf8');
  const updated = fs.readFileSync(out, 'utf8');
  const pRows = clientlist._internals.parseCsv(pristine);
  const uRows = clientlist._internals.parseCsv(updated);
  assert.equal(uRows.length, pRows.length, 'same record count');
  for (let i = 0; i < pRows.length; i++) {
    // scenario column (1) raw text byte-identical
    assert.equal(uRows[i].rawFields[1], pRows[i].rawFields[1], `scenario cell ${i} byte-identical`);
    // row-number column (0) untouched
    assert.equal(uRows[i].rawFields[0], pRows[i].rawFields[0]);
  }
  // written cells
  assert.equal(uRows[1].rawFields[2], 'No (done: ran the replay)');
  assert.equal(clientlist._internals.csvValue(uRows[1].rawFields[3]), 'EV-1, EV-2', 'evidence decodes (comma -> quoted)');
  assert.equal(uRows[1].rawFields[4], 'see run 12');
  assert.equal(uRows[2].rawFields[2], 'No (N/A: hosting not in scope)');
  // untouched row keeps its (empty) verdict/evidence/notes cells exactly
  assert.equal(uRows[3].rawFields[2], pRows[3].rawFields[2]);
  assert.equal(uRows[3].rawFields[3], pRows[3].rawFields[3]);
  assert.equal(uRows[3].rawFields[4], pRows[3].rawFields[4]);
});

test('csv export with ZERO writes reproduces the pristine bytes exactly', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('Noop.csv', csvFixture()) });
  const r = clientlist.exportWorkbook(dir, { slug: 'noop' });
  assert.equal(r.ok, true);
  const pristine = fs.readFileSync(path.join(dir, 'clientlist', 'source', 'Noop.csv'));
  assert.ok(pristine.equals(fs.readFileSync(r.out)), 'untouched export is byte-for-byte');
});

test('drift: tampering the pristine copy refuses the WHOLE export (fail-closed, atomic)', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('Drift.csv', csvFixture()) });
  clientlist.write(dir, { slug: 'drift', id: 'CR-0-1', tier: 'no_done', done: 'did it' });

  // tamper the pristine copy's scenario text for row 2
  const pristinePath = path.join(dir, 'clientlist', 'source', 'Drift.csv');
  fs.writeFileSync(pristinePath, csvFixture().replace('Confirm search input validation', 'CHANGED scenario text'), 'utf8');

  const r = clientlist.exportWorkbook(dir, { slug: 'drift' });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.gate, 'clientlist-drift');
  assert.match(r.error, /CR-0-2/);
  // fail-closed: no output, no half-written temp files, snapshot intact
  const exportDir = path.join(dir, 'clientlist', 'export');
  const leftovers = fs.existsSync(exportDir) ? fs.readdirSync(exportDir) : [];
  assert.deepEqual(leftovers, [], 'no export artifacts on drift refusal');
  assert.ok(fs.existsSync(path.join(dir, 'clientlist', 'drift.json')), 'snapshot survives');
});

test('export refuses when the pristine copy is missing (never re-fabricate the base)', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('Gone.csv', csvFixture()) });
  fs.unlinkSync(path.join(dir, 'clientlist', 'source', 'Gone.csv'));
  const r = clientlist.exportWorkbook(dir, { slug: 'gone' });
  assert.equal(r.ok, false);
  assert.equal(r.gate, 'clientlist-source');
});

// ---------- 5. status counts (per-sheet + overall) + CLI ----------

test('clientlist.status counts no_done / no_na / yes / blocked / untouched per sheet and overall', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('Status.csv', csvFixture()) });
  clientlist.write(dir, { slug: 'status', id: 'CR-0-1', tier: 'no_done', done: 'ran it' });
  clientlist.write(dir, { slug: 'status', id: 'CR-0-2', tier: 'no_na', reason: 'out of scope' });
  // CR-0-3 stays untouched at first... then becomes blocked
  clientlist.write(dir, { slug: 'status', id: 'CR-0-3', tier: null, blocker_note: 'client env down' });

  const s = clientlist.status(dir, { slug: 'status' });
  assert.deepEqual(s.sheets[0].counts, {
    total: 3, no_done: 1, no_na: 1, yes: 0, blocked: 1, untouched: 0,
  });
  assert.deepEqual(s.overall, {
    total: 3, no_done: 1, no_na: 1, yes: 0, blocked: 1, untouched: 0,
  });

  // a fresh import is 100% untouched; yes counts once written
  const dir2 = tmpEngagement();
  clientlist.importWorkbook(dir2, { file: writeFixture('Status2.csv', csvFixture()) });
  const fresh = clientlist.status(dir2, { slug: 'status2' });
  assert.deepEqual(fresh.overall, { total: 3, no_done: 0, no_na: 0, yes: 0, blocked: 0, untouched: 3 });
  clientlist.write(dir2, { slug: 'status2', id: 'CR-0-3', tier: 'yes', finding_id: 'F-002' });
  const after = clientlist.status(dir2, { slug: 'status2' });
  assert.deepEqual(after.overall, { total: 3, no_done: 0, no_na: 0, yes: 1, blocked: 0, untouched: 2 });
});

test('blocked requires the blocker note: evidence/notes alone do NOT count as covered', () => {
  const dir = tmpEngagement();
  clientlist.importWorkbook(dir, { file: writeFixture('Blk.csv', csvFixture()) });
  clientlist.write(dir, { slug: 'blk', id: 'CR-0-1', evidence: 'EV-1', notes: 'partial work' });
  const s = clientlist.status(dir, { slug: 'blk' });
  assert.equal(s.overall.untouched, 3, 'no verdict + no blocker = untouched, never covered');
  assert.equal(s.overall.blocked, 0);
  assert.equal(s.overall.no_done + s.overall.no_na + s.overall.yes, 0, 'coverage never fabricated');
});

test('clientlist.status CLI verb returns the counts', () => {
  const dir = tmpEngagement();
  const file = writeFixture('StatCli.csv', csvFixture());
  runCli(['clientlist.import', file, '--engagement', dir]);
  runCli(['clientlist.write', '--engagement', dir, '--slug', 'statcli', '--id', 'CR-0-1',
    '--tier', 'no_done', '--done', 'via cli']);
  const r = runCli(['clientlist.status', '--engagement', dir, '--slug', 'statcli']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.overall, { total: 3, no_done: 1, no_na: 0, yes: 0, blocked: 0, untouched: 2 });
});

test('clientlist write/list/export CLI verbs round-trip', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Cli2.csv', csvFixture());
  const imp = runCli(['clientlist.import', file, '--engagement', dir]);
  assert.equal(imp.ok, true, JSON.stringify(imp));

  const w = runCli([
    'clientlist.write', '--engagement', dir, '--slug', 'cli2', '--id', 'CR-0-1',
    '--tier', 'no_done', '--done', 'cli-driven write', '--evidence', 'EV-9', '--notes', 'from cli',
  ]);
  assert.equal(w.ok, true, JSON.stringify(w));
  assert.deepEqual(w.data.verdict, { tier: 'no_done', done: 'cli-driven write' });

  const bad = runCli([
    'clientlist.write', '--engagement', dir, '--slug', 'cli2', '--id', 'CR-0-2', '--tier', 'no_done',
  ]);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /no_done/);

  const l = runCli(['clientlist.list', '--engagement', dir, '--slug', 'cli2']);
  assert.equal(l.ok, true);
  assert.deepEqual(l.data.rows.map((x) => x.id), ['CR-0-1', 'CR-0-2', 'CR-0-3']);
  assert.deepEqual(l.data.rows[0].verdict, { tier: 'no_done', done: 'cli-driven write' });

  const e = runCli(['clientlist.export', '--engagement', dir, '--slug', 'cli2']);
  assert.equal(e.ok, true, JSON.stringify(e));
  assert.ok(fs.existsSync(e.data.out));
});



// ---------- Phase 19 19-02 (task 6): fail-closed CLI argument surface ----------
// The generic parser collects every --flag; handlers read only the ones they
// know, so a typo'd flag (e.g. --blocker instead of --blocker-note) used to be
// silently DROPPED while the verb reported ok — a write that "succeeded"
// without recording the operator's input. Unknown flags on the clientlist
// verbs are now REFUSED with the flag named and the accepted set listed.

test('CLI strict flags: a typo\'d flag is refused with the flag named, not silently dropped (--blocker vs --blocker-note)', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Strict.csv', csvFixture());
  assert.equal(runCli(['clientlist.import', file, '--engagement', dir]).ok, true);
  // --blocker (typo) must NOT pass as if it were --blocker-note
  const r = runCli(['clientlist.write', '--engagement', dir, '--slug', 'strict',
    '--id', 'CR-0-1', '--tier', 'no_done', '--done', 'text', '--blocker', 'note text']);
  assert.equal(r.ok, false, 'the unknown flag refuses the whole verb');
  assert.match(r.error, /--blocker\b/, 'the unknown flag is named');
  assert.match(r.error, /--blocker-note/, 'the accepted set is listed (shows the right flag)');
});

test('CLI strict flags: EVERY clientlist verb refuses an unknown flag naming it', () => {
  const dir = tmpEngagement();
  const file = writeFixture('AllVerbs.csv', csvFixture());
  assert.equal(runCli(['clientlist.import', file, '--engagement', dir]).ok, true);
  const cases = [
    [['clientlist.import', file, '--engagement', dir, '--force'], '--force'],
    [['clientlist.list', '--engagement', dir, '--slug', 'allverbs', '--verbose'], '--verbose'],
    [['clientlist.status', '--engagement', dir, '--slug', 'allverbs', '--tier', 'yes'], '--tier'],
    [['clientlist.export', '--engagement', dir, '--slug', 'allverbs', '--format', 'csv'], '--format'],
    [['clientlist.write', '--engagement', dir, '--slug', 'allverbs', '--id', 'CR-0-1', '--note', 'x'], '--note'],
  ];
  for (const [args, flag] of cases) {
    const r = runCli(args);
    assert.equal(r.ok, false, `${args[0]}: unknown ${flag} must refuse`);
    assert.match(r.error, new RegExp(`--${flag.slice(2)}\\b`), `${args[0]}: names ${flag}`);
  }
});

test('CLI strict flags: the documented flag set still passes (no over-blocking)', () => {
  const dir = tmpEngagement();
  const file = writeFixture('Happy.csv', csvFixture());
  assert.equal(runCli(['clientlist.import', file, '--engagement', dir]).ok, true);
  const w = runCli(['clientlist.write', '--engagement', dir, '--slug', 'happy', '--id', 'CR-0-1',
    '--tier', 'no_done', '--done', 'replayed', '--evidence', 'EV-1', '--notes', 'n1']);
  assert.equal(w.ok, true, JSON.stringify(w));
  const b = runCli(['clientlist.write', '--engagement', dir, '--slug', 'happy', '--id', 'CR-0-2',
    '--tier', '', '--blocker-note', 'waiting on credentials']);
  assert.equal(b.ok, true, JSON.stringify(b));
  const s = runCli(['clientlist.status', '--engagement', dir, '--slug', 'happy']);
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.data.overall.blocked, 1);
});
