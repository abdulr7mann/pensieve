'use strict';
/**
 * evidence.cjs — hash-indexed evidence store (ADR-004/006).
 * store(): copy into evidence/raw/<ts>-<safe-name>, sha256, JSONL index.
 * verify(): recompute hash, compare against the index entry.
 * Flat layout (v0.6 01-01): paths resolve via lib/paths.cjs at the engagement root.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const paths = require('./paths.cjs');
const vault = require('./vault.cjs');

function evDir(engagementDir) { return paths.evidenceDir(engagementDir); }
function indexFile(engagementDir) { return paths.evidenceIndex(engagementDir); }

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function safeName(name) {
  return name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
}

function readIndex(engagementDir) {
  try {
    return fs.readFileSync(indexFile(engagementDir), 'utf8')
      .split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

// withIndexLock — serialize the read-compute-seq-append critical section of the
// hash-chained ledger across PROCESSES (CWE-362/345, Phase 17 BLOCKER fix). The
// test swarm can fire many `evidence.put` processes at once; without a lock two
// of them read the same `prior.length`, compute the same seq, and fork the chain.
// Lock = an atomic `mkdir` of `<INDEX>.lock` (fails EEXIST if held), bounded wait
// then a busy-throw, and a stale-steal so a crashed holder can't deadlock us.
// ponytail: short synchronous spin — store() is sync + each append is sub-ms, so a
// real blocking wait (async/flock) isn't worth it until contention actually hurts.
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 10000;
function withIndexLock(engagementDir, fn) {
  const idx = indexFile(engagementDir);
  fs.mkdirSync(path.dirname(idx), { recursive: true });
  const lock = idx + '.lock';
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { fs.mkdirSync(lock); break; } // atomic acquire
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.rmdirSync(lock); continue; }
      } catch { continue; } // lock vanished between stat and now — retry acquire
      if (Date.now() >= deadline) {
        throw new Error(`evidence ledger busy: could not acquire append lock within ${LOCK_WAIT_MS}ms (${lock})`);
      }
      const until = Date.now() + 20; while (Date.now() < until) { /* spin */ }
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch { /* already released */ } }
}

/**
 * vaultKeyLeakWarning — Phase 23 (VAULT-01): evidence text (note + raw-file
 * basename) is scanned for vault KEY NAMES. A match means the operator may be
 * one step from pasting the credential itself into the ledger — so the put
 * WARNS, naming the matched key(s) ONLY. It never refuses (operator judgment)
 * and never mentions a value. Returns the warning string or null. Advisory by
 * design: an unreadable vault file silences the check (the vault verbs are
 * the loud path for vault problems — the evidence store must not break on it).
 */
function vaultKeyLeakWarning(engagementDir, texts) {
  let keyNames;
  try {
    keyNames = vault.keys(engagementDir); // NAMES only — values never leave vault.cjs masked
  } catch {
    return null;
  }
  if (!keyNames.length) return null;
  const haystack = (Array.isArray(texts) ? texts : []).filter((t) => typeof t === 'string' && t).join('\n');
  if (!haystack) return null;
  const matched = keyNames.filter((k) => haystack.includes(k));
  if (!matched.length) return null;
  return `vault key name in evidence text: ${matched.join(', ')} — evidence naming a vault key may invite the value itself `
    + 'into the ledger; the vault is never printed (masked read-back only, values stay in <engagement>/.env)';
}

function store(engagementDir, srcPath, opts = {}) {
  if (!fs.existsSync(srcPath)) throw new Error(`evidence source not found: ${srcPath}`);
  // Phase 20 (EVID-01): --screenshot points at a figure file anywhere on disk.
  // It must exist NOW — fail-closed: the ledger never records a dangling figure
  // reference the report renderer would later link to nothing.
  if (opts.screenshot && !fs.existsSync(path.resolve(opts.screenshot))) {
    throw new Error(`screenshot figure not found: ${opts.screenshot} — evidence.put --screenshot requires an existing image file`);
  }
  const sha = sha256File(srcPath);
  const id = `E-${sha.slice(0, 8)}`;
  // The whole dedup-read → seq-compute → append runs inside the exclusive lock so
  // concurrent stores can never read a stale index and fork the chain.
  return withIndexLock(engagementDir, () => {
    const existing = readIndex(engagementDir).find((r) => r.id === id);
    if (existing) {
      // identical content re-store: idempotent, no ledger growth — but only if
      // the stored copy is still intact; a corrupted copy means tampering
      const abs = paths.resolve(engagementDir, existing.path);
      const actual = fs.existsSync(abs) ? sha256File(abs) : null;
      if (actual === existing.sha256) return existing;
      throw new Error(`integrity failure: stored copy of ${id} is missing or tampered — refusing to overwrite (investigate, don't repair)`);
    }
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const destRel = path.join('evidence', 'raw', `${ts}-${safeName(path.basename(srcPath))}`);
    const destAbs = paths.resolve(engagementDir, destRel);
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcPath, destAbs);

    // Phase 20 (EVID-01): figures are REFERENCED, never inlined — the image is
    // copied into the engagement's evidence tree (evidence/figures/) and the
    // record carries the engagement-relative path + caption. The report
    // renderer links it relative to the emitted report location.
    let screenshotRel = null;
    if (opts.screenshot) {
      screenshotRel = path.join('evidence', 'figures', `${ts}-${safeName(path.basename(opts.screenshot))}`);
      const figAbs = paths.resolve(engagementDir, screenshotRel);
      fs.mkdirSync(path.dirname(figAbs), { recursive: true });
      fs.copyFileSync(path.resolve(opts.screenshot), figAbs);
    }

    // M2 (ADR-016): append-only hash-chained ledger — seq + prev_hash +
    // entry_hash. Editing, deleting, or reordering any historical record
    // breaks every subsequent link; verifyChain walks it.
    const prior = readIndex(engagementDir);
    const seq = prior.length + 1;
    const prev_hash = prior.length ? prior[prior.length - 1].entry_hash || null : null;
    const rec = {
      seq,
      id,
      sha256: sha,
      path: destRel,
      finding_id: opts.finding_id || null,
      note: opts.note || null,
      screenshot: screenshotRel,
      caption: opts.caption || null,
      stored_at: new Date().toISOString(),
      prev_hash,
    };
    rec.entry_hash = crypto.createHash('sha256').update(hashedPayload(rec)).digest('hex');
    const idx = indexFile(engagementDir);
    if (!fs.existsSync(idx)) fs.writeFileSync(idx, '# Evidence Index (JSONL — one record per line)\n');
    fs.appendFileSync(idx, JSON.stringify(rec) + '\n');
    return rec;
  });
}

function verify(engagementDir, id) {
  const rec = readIndex(engagementDir).find((r) => r.id === id);
  if (!rec) return { ok: false, reason: `unknown evidence id: ${id}` };
  const abs = paths.resolve(engagementDir, rec.path);
  if (!fs.existsSync(abs)) return { ok: false, reason: `evidence file missing: ${rec.path}` };
  const actual = sha256File(abs);
  if (actual !== rec.sha256) {
    return { ok: false, reason: `hash mismatch: index=${rec.sha256} actual=${actual}` };
  }
  return { ok: true, record: rec };
}

/**
 * hashedPayload — the canonical string covered by entry_hash. Phase 20
 * (EVID-01): the figure fields are APPENDED (never spliced into the middle),
 * so a record written before they existed hashes EXACTLY as it always did —
 * extending the payload cannot rewrite history. Once present, screenshot and
 * caption are covered like every other field: editing either after append
 * breaks entry_hash recompute. Key=value suffixes keep the fields
 * unambiguous (a caption can never masquerade as a figure path).
 */
function hashedPayload(rec) {
  let s = `${rec.prev_hash || 'GENESIS'}|${rec.seq}|${rec.id}|${rec.sha256}|${rec.path}|${rec.stored_at}`;
  if (rec.screenshot != null) s += `|screenshot=${rec.screenshot}`;
  if (rec.caption != null) s += `|caption=${rec.caption}`;
  return s;
}

function entryHashFor(rec) {
  return crypto.createHash('sha256').update(hashedPayload(rec)).digest('hex');
}

/**
 * verifyChain — walk the ledger: seq monotonic, prev_hash linkage intact,
 * entry_hash recomputes. Legacy pre-M2 records (no entry_hash) are counted
 * but chain-exempt (they still get per-id file-hash verify). Returns the
 * first record where verification breaks.
 */
function verifyChain(engagementDir) {
  const records = readIndex(engagementDir);
  let chained = 0;
  let legacy = 0;
  let prev = null;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!r.entry_hash) { legacy++; prev = r; continue; }
    chained++;
    if (r.seq !== i + 1) return { ok: false, broken_at: r.seq ?? i + 1, reason: `seq gap at ledger position ${i + 1}`, records: records.length, chained, legacy };
    const expectedPrev = i === 0 ? null : records[i - 1].entry_hash || null;
    if ((r.prev_hash || null) !== expectedPrev) {
      return { ok: false, broken_at: r.seq, reason: 'prev_hash linkage broken', records: records.length, chained, legacy };
    }
    if (entryHashFor(r) !== r.entry_hash) {
      return { ok: false, broken_at: r.seq, reason: 'entry_hash mismatch — record fields were edited after append', records: records.length, chained, legacy };
    }
    prev = r;
  }
  return { ok: true, records: records.length, chained, legacy };
}

module.exports = { store, verify, verifyChain, readIndex, vaultKeyLeakWarning };
