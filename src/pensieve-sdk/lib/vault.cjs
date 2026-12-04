'use strict';
/**
 * vault.cjs — the per-engagement credential vault (Phase 23, VAULT-01).
 *
 * Storage: <engagement>/.env — a JSON object of key -> string value, written
 * ATOMICALLY (temp + rename) with chmod 0600 on every write, and kept out of
 * git by the init scaffold's .gitignore entry.
 *
 * Masked read-back is the ONLY read surface this module exports: key, length
 * and the first 8 hex chars of the value's sha256. There is DELIBERATELY no
 * function or CLI flag that prints a value — consumers that need the actual
 * secret read the 0600 file directly with their own tooling. No error message
 * on any path embeds a value (or the raw file contents).
 *
 * Rotation (owner rule from the operational record): set() on an EXISTING key
 * moves the current value to `<key>.old.<n>` (next free integer) before the
 * new value is stored — old values are never lost. Rotated credentials are
 * persisted immediately, in the same atomic write.
 *
 * The SDK never reads the vault itself beyond this module: tools/agents
 * reference it (evidence.cjs loads KEY NAMES only, for the leak warning).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const vaultFile = (engagementDir) => path.join(engagementDir, '.env');

function mask(value) {
  return { length: value.length, sha8: crypto.createHash('sha256').update(value).digest('hex').slice(0, 8) };
}

/**
 * readVault — parse <engagement>/.env. Missing file -> {} (fresh engagement).
 * A file that EXISTS but does not parse refuses loudly: silently treating it
 * as empty would let the next set() wipe every stored credential.
 * The thrown error never embeds the file's contents.
 */
function readVault(engagementDir) {
  let text;
  try {
    text = fs.readFileSync(vaultFile(engagementDir), 'utf8');
  } catch {
    return {};
  }
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v;
  } catch {
    throw new Error(
      `vault file is not valid JSON (${vaultFile(engagementDir)}) — refusing to overwrite; inspect it manually`
    );
  }
}

/** atomic write: temp file (created 0600) -> chmod 0600 -> rename over target -> chmod 0600 again */
function writeVault(engagementDir, data) {
  const file = vaultFile(engagementDir);
  const tmp = path.join(path.dirname(file), `.env.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600); // writeFileSync mode applies at creation only — enforce on every write
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

/** keys() — key NAMES only (never values); evidence.put's leak warning scans these. */
function keys(engagementDir) {
  return Object.keys(readVault(engagementDir)).sort();
}

/**
 * set — write/rotate one slot. Value must be a non-empty string (the CLI reads
 * it from stdin). Returns the MASKED result; `previous_slot` names where the
 * old value was preserved (`<key>.old.<n>`), or null on first write.
 */
function set(engagementDir, key, value) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new Error(`invalid vault key name ${JSON.stringify(key)} — must match ${KEY_RE}`);
  }
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('vault value required (non-empty string)');
  }
  const v = readVault(engagementDir);
  let previousSlot = null;
  if (Object.prototype.hasOwnProperty.call(v, key)) {
    let n = 1;
    while (Object.prototype.hasOwnProperty.call(v, `${key}.old.${n}`)) n++;
    previousSlot = `${key}.old.${n}`;
    v[previousSlot] = v[key]; // old value preserved — never lost
  }
  v[key] = value;
  writeVault(engagementDir, v); // single atomic write covers rotation + new value
  return { key, ...mask(value), rotated: previousSlot != null, previous_slot: previousSlot };
}

/** getMasked — {key, length, sha8}. Unknown key throws naming the KEY only. */
function getMasked(engagementDir, key) {
  const v = readVault(engagementDir);
  if (!Object.prototype.hasOwnProperty.call(v, key)) {
    throw new Error(`unknown vault key: ${key}`);
  }
  return { key, ...mask(v[key]) };
}

/** list — every slot (including preserved .old.<n>) with a masked fingerprint. */
function list(engagementDir) {
  const v = readVault(engagementDir);
  return Object.keys(v).sort().map((k) => ({ key: k, ...mask(v[k]) }));
}

/** verify — does the key exist? Masked fingerprint included on a hit; no value ever. */
function verify(engagementDir, key) {
  const v = readVault(engagementDir);
  if (!Object.prototype.hasOwnProperty.call(v, key)) return { key, exists: false };
  return { key, exists: true, ...mask(v[key]) };
}

module.exports = { set, getMasked, list, verify, keys, vaultFile };
