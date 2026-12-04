'use strict';
const fs = require('node:fs');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const scope = require('./scope.cjs');
/**
 * recon.cjs — per-engagement structured recon surface (GRAPH-06).
 *
 * recon/surface.json is the machine-readable host/service set the attack graph
 * (ADR-025, plan 06-01 part 2) reads instead of parsing recon/SUMMARY.md prose.
 * Per-engagement ONLY: this module never imports the cross-engagement asset
 * registry (reading it would leak hosts from other engagements — see
 * 06-CONTEXT data-source trap). Modeled on scope.recordBox: fail-closed writer,
 * preserve-existing, deterministic serialize.
 *
 * Surface shape:
 *   { "hosts": [ { "host": "api.acme.com", "services": [ { "port": 443, "proto": "https" } ] } ] }
 */

function normalizeServices(services) {
  if (services === undefined || services === null) return [];
  if (!Array.isArray(services)) throw new Error('services must be an array');
  return services.map((s) => {
    const port = Number(s && s.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`invalid service port: ${s && s.port} (expected integer 1..65535)`);
    }
    const svc = { port };
    if (s.proto !== undefined && s.proto !== null && String(s.proto).trim() !== '') {
      svc.proto = String(s.proto).trim();
    }
    return svc;
  });
}

/**
 * readSurface — read recon/surface.json. Returns { hosts: [] } when the file is
 * absent or unparseable (the graph must never crash on missing/corrupt recon
 * data — T-06-03). Always guarantees a hosts array on the returned object.
 */
function readSurface(engagementDir) {
  const file = paths.reconSurfaceFile(engagementDir);
  if (!fs.existsSync(file)) return { hosts: [] };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { hosts: [] };
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.hosts)) {
    return { hosts: [] };
  }
  return parsed;
}

/**
 * recordHost — add/merge an in-scope discovered host (+ optional services) into
 * recon/surface.json. Fail-closed (T-06-02): an empty normalized host or an
 * out-of-range port throws and writes nothing. Dedupes by normalized host and
 * merges services by port (no duplicate ports). Returns the updated host entry.
 */
// Markdown-table / report-injection + control chars. Recon host/port flow into
// node labels rendered into REPORT.md / ATTACK-GRAPH.md tables; a host carrying
// '|', newline, '[' ']' '<' '>' or a backtick breaks or injects the table.
// Fail-closed at write time (T-06-02 style), so a crafted host never reaches a node.
const UNSAFE_HOST_CHARS = /[|\r\n\[\]<>`]/;

function recordHost(engagementDir, { host, services } = {}) {
  const normHost = scope.extractHost(host === undefined || host === null ? '' : host);
  if (!normHost) throw new Error('recon.recordHost: host is required');
  if (UNSAFE_HOST_CHARS.test(normHost)) {
    throw new Error(`recon.recordHost: host has unsafe markdown/control chars: ${JSON.stringify(normHost)}`);
  }
  const newServices = normalizeServices(services); // validate before any write

  const surface = readSurface(engagementDir);
  let entry = surface.hosts.find((h) => h.host === normHost);
  if (!entry) {
    entry = { host: normHost, services: [] };
    surface.hosts.push(entry);
  }
  if (!Array.isArray(entry.services)) entry.services = [];
  for (const svc of newServices) {
    if (!entry.services.some((e) => e.port === svc.port)) entry.services.push(svc);
  }

  const file = paths.reconSurfaceFile(engagementDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(surface, null, 2) + '\n');
  return entry;
}

/**
 * fingerprintDiff — compare live markers against the STORED baseline
 * (recon/FINGERPRINT.md `## Markers`; history is never diffed). Returns
 * { same, drift, added, removed }:
 *   drift   — [{ key, stored, live }] for every marker whose value changed
 *             (comparison is trimmed + case-sensitive, like the store);
 *   added   — keys only the live set carries;
 *   removed — keys only the baseline carries;
 *   same    — true iff all three lists are empty (the retest may proceed).
 * Fail-closed: no stored fingerprint refuses (diffing against nothing would
 * rubber-stamp same:true); an empty live set refuses the same way the writer
 * does. 22-02 wires this as the diff-first gate: any drift aborts to
 * re-fingerprint + redo guidance.
 */
function fingerprintDiff(engagementDir, liveMarkers) {
  const stored = readFingerprint(engagementDir);
  if (!stored) {
    throw new Error(
      'recon.fingerprintDiff: no stored fingerprint at recon/FINGERPRINT.md — capture the baseline first (recon.fingerprint); refusing to diff against nothing'
    );
  }
  const live = normalizeMarkers(liveMarkers);
  const drift = [];
  const added = [];
  const removed = [];
  for (const key of Object.keys(live).sort()) {
    if (!(key in stored.markers)) added.push(key);
    else if (stored.markers[key] !== live[key]) drift.push({ key, stored: stored.markers[key], live: live[key] });
  }
  for (const key of Object.keys(stored.markers).sort()) {
    if (!(key in live)) removed.push(key);
  }
  return { same: drift.length === 0 && added.length === 0 && removed.length === 0, drift, added, removed };
}

module.exports = { readSurface, recordHost, fingerprint, readFingerprint, fingerprintDiff, normalizeMarkers };

// ---------------------------------------------------------------------------
// Phase 22 (RETEST-01, plan 22-01): recon fingerprint capture + deterministic
// diff — the upgrade-aware retest baseline.
//
// recon/FINGERPRINT.md is the version/build snapshot taken at recon time
// (server headers, version/build strings, cookie names — whatever the recon
// pass observed). The retest pass (22-02 wires the workflow) re-observes the
// same markers and diffs them: any drift means the target moved under us and
// the retest verdicts are about a DIFFERENT build than the findings were.
//
// Hard rules (pinned in recon.test.cjs):
//   - the SDK NEVER fetches: markers are caller-supplied key=value strings
//     (or a plain object / JSON object) — store + diff, nothing else;
//   - deterministic: keys sorted, keys/values trimmed, values case-sensitive;
//   - fail-closed on an empty or malformed marker set (no partial writes);
//   - human-inspectable markdown (file-based state philosophy): frontmatter
//     (captured_at, count) + a `## Markers` block of `- `key`: value` lines
//     the diff re-parses;
//   - overwrite KEEPS HISTORY: each superseded capture is appended to a
//     `## History` block (the one mechanism — no backup-file fan-out).
// ---------------------------------------------------------------------------

const fingerprintFile = (engagementDir) => path.join(paths.reconDir(engagementDir), 'FINGERPRINT.md');

// marker keys render inside backticks and both sides of a `key: value` line
// the diff re-parses: a key/value carrying whitespace, ':', backtick or a
// control char would break or inject the line. Fail closed at write time.
const UNSAFE_MARKER_CHARS = /[\s`:|\r\n<>\[\]]/;

/**
 * normalizeMarkers — accept every caller shape and reduce it to a validated,
 * key-sorted plain object of trimmed, case-sensitive values:
 *   ['k=v', ...]  |  { k: v }  |  ['{"k":"v"}'] (a JSON object string)
 * Throws (naming the offender) on: empty set, a pair without '=', a duplicate
 * key, or unsafe key/value characters. Values may be empty ('cookie=') — a
 * present-but-empty header is a real observation.
 */
function normalizeMarkers(markers) {
  let entries = [];
  if (markers !== null && typeof markers === 'object' && !Array.isArray(markers)) {
    entries = Object.entries(markers);
  } else {
    const items = (Array.isArray(markers) ? markers : [markers]).map((s) => String(s));
    for (const item of items) {
      const s = item.trim();
      if (!s) continue;
      if (s.startsWith('{')) {
        let parsed;
        try {
          parsed = JSON.parse(s);
        } catch {
          throw new Error(`recon fingerprint: marker is not valid JSON: ${JSON.stringify(s.slice(0, 60))}`);
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('recon fingerprint: JSON markers must be an object of key/value pairs');
        }
        entries.push(...Object.entries(parsed));
        continue;
      }
      const eq = s.indexOf('=');
      if (eq === -1) {
        throw new Error(`recon fingerprint: marker is not a key=value pair: ${JSON.stringify(s)}`);
      }
      entries.push([s.slice(0, eq), s.slice(eq + 1)]);
    }
  }
  if (entries.length === 0) {
    throw new Error('recon fingerprint: at least one marker (key=value) is required — an empty fingerprint is meaningless');
  }
  const out = {};
  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey).trim();
    const val = String(rawVal).trim();
    if (!key) throw new Error(`recon fingerprint: marker key is empty in ${JSON.stringify(`${rawKey}=${rawVal}`)}`);
    if (UNSAFE_MARKER_CHARS.test(key) || UNSAFE_MARKER_CHARS.test(val)) {
      throw new Error(
        `recon fingerprint: marker ${JSON.stringify(key)} has unsafe chars (whitespace, ':', backtick, table/control chars) — refusing`
      );
    }
    if (key in out) throw new Error(`recon fingerprint: duplicate marker key ${JSON.stringify(key)} — a marker means exactly one thing`);
    out[key] = val;
  }
  return out;
}

/** re-parse the `- `key`: value` lines of a `## Section` block (current or history) */
function parseMarkerBlock(text, heading) {
  const idx = text.indexOf(`## ${heading}`);
  if (idx === -1) return {};
  const rest = text.slice(idx).split('\n').slice(1);
  const markers = {};
  for (const line of rest) {
    if (line.startsWith('## ')) break;   // next section ends the block
    const m = /^- `([^`]+)`: (.*)$/.exec(line);
    if (m) markers[m[1]] = m[2];
  }
  return markers;
}

/**
 * readFingerprint — parse recon/FINGERPRINT.md. Returns
 * { captured_at, count, markers } or null when no fingerprint exists
 * (absent is absent — never guessed).
 */
function readFingerprint(engagementDir) {
  const file = fingerprintFile(engagementDir);
  if (!fs.existsSync(file)) return null;
  const txt = fs.readFileSync(file, 'utf8');
  const { data } = fm.parse(txt);
  const markers = parseMarkerBlock(txt, 'Markers');
  return { captured_at: data.captured_at || null, count: data.count, markers };
}

/**
 * fingerprint — capture (or re-capture) the recon marker baseline.
 * Writes recon/FINGERPRINT.md: frontmatter (captured_at, count) + the current
 * `## Markers` block. On overwrite the previous capture (captured_at + its
 * markers) is appended to `## History`, newest last — the baseline is
 * replaceable, the record is not. Returns the readFingerprint view.
 */
function fingerprint(engagementDir, markers) {
  const normalized = normalizeMarkers(markers);   // validate BEFORE any write
  const file = fingerprintFile(engagementDir);
  const capturedAt = new Date().toISOString();

  const markerLines = Object.keys(normalized).sort()
    .map((k) => `- \`${k}\`: ${normalized[k]}`);

  const historyEntries = [];
  const prior = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (prior) {
    // keep the existing history, then append the capture being superseded
    const histIdx = prior.indexOf('## History');
    if (histIdx !== -1) {
      historyEntries.push(prior.slice(histIdx + '## History'.length).replace(/^\s+/, '').replace(/\s+$/, ''));
    }
    const priorRead = readFingerprint(engagementDir);
    const priorLines = Object.keys(priorRead.markers).sort()
      .map((k) => `- \`${k}\`: ${priorRead.markers[k]}`);
    historyEntries.push([
      `### Superseded ${priorRead.captured_at || '(unknown capture time)'} (${Object.keys(priorRead.markers).length} markers)`,
      '',
      ...priorLines,
    ].join('\n'));
  }

  const body = [
    '# Recon Fingerprint',
    '',
    'Baseline markers captured at recon time (server headers, version/build',
    'strings, cookie names — what the recon pass observed). The retest pass',
    'diffs live markers against this file (`recon.fingerprint-diff`); ANY drift',
    'means the target moved: re-fingerprint and redo the retest before',
    'trusting verdicts measured against a different build.',
    '',
    '## Markers',
    '',
    ...markerLines,
    ...(historyEntries.length ? ['', '## History', '', ...historyEntries.map((h) => h + '\n')] : []),
  ].join('\n');

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = fm.stringify({ captured_at: capturedAt, count: markerLines.length }, body);
  fs.writeFileSync(file, out.endsWith('\n') ? out : out + '\n');
  return readFingerprint(engagementDir);
}
