'use strict';
/**
 * runbook.cjs — deterministic presence validator for RUNBOOK-01 SKILL.md files.
 *
 * Checks that a runbook carries every required frontmatter key and body section
 * (the three mandated parts: exact tool calls, expected evidence, pass/fail).
 * Ceiling: PRESENCE only, not semantic quality of the commands — see
 * docs/RUNBOOK-FORMAT.md. Zero new dependency: node builtins + ./frontmatter.cjs
 * + ./skills.cjs (resolveWithinBase, for slug/path confinement).
 */
const fs = require('node:fs');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const pack = require('./pack.cjs');
const { resolveWithinBase } = require('./skills.cjs');

const REQUIRED_KEYS = ['name', 'item', 'description', 'agents', 'pack'];
const REQUIRED_SECTIONS = ['## Tools', '## Steps', '## Expected Evidence', '## Pass/Fail'];

// absent, null, empty string, or empty array all count as missing (T-09-03:
// an empty-string/empty-array key is NOT "present").
function isMissing(v) {
  if (v === undefined || v === null || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  // a bare `key:` with no value parses to an empty object -> no real content
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

function hasSection(body, heading) {
  return String(body).split('\n').some((line) => line.trim() === heading);
}

function lint(text) {
  let data = {};
  let body = String(text);
  try {
    const parsed = fm.parse(text);
    data = parsed.data || {};
    body = parsed.body || '';
  } catch {
    // malformed frontmatter -> treat as absent; sections checked against raw text
  }
  const missing = [];
  for (const key of REQUIRED_KEYS) {
    if (isMissing(data[key])) missing.push(`frontmatter:${key}`);
  }
  for (const section of REQUIRED_SECTIONS) {
    if (!hasSection(body, section)) missing.push(`section:${section}`);
  }
  return missing;
}

function lintFile(absPath) {
  const missing = lint(fs.readFileSync(absPath, 'utf8'));
  return { path: absPath, missing };
}

// target is either a path to a SKILL.md OR a pack slug (resolved to
// <pack-dir>/runbooks/*/SKILL.md through pack's ONE multi-root resolver —
// 31-01: a USER-root pack lints identically; a slug colliding across roots
// refuses with both paths named, never lints a silently-shadowed tree).
function collect(target, { packsRoot } = {}) {
  const results = [];

  if (typeof target === 'string' && fs.existsSync(target) && fs.statSync(target).isFile()) {
    results.push(lintFile(path.resolve(target)));
  } else {
    if (!packsRoot) throw new Error(`cannot resolve runbook target without packsRoot: ${target}`);
    const dirs = pack.resolveDirs(packsRoot, String(target));
    if (dirs.length > 1) throw pack.collisionError(String(target), dirs);
    if (dirs.length === 0) throw new Error(`no runbooks found for: ${target}`);
    for (const dir of dirs) {
      const runbooksDir = resolveWithinBase(path.join(dir, 'runbooks'), dir);
      if (!runbooksDir || !fs.existsSync(runbooksDir)) {
        throw new Error(`no runbooks found for: ${target}`);
      }
      for (const entry of fs.readdirSync(runbooksDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const confined = resolveWithinBase(path.join(runbooksDir, entry.name, 'SKILL.md'), dir);
        if (confined && fs.existsSync(confined)) results.push(lintFile(confined));
      }
    }
  }

  const ok = results.every((r) => r.missing.length === 0);
  return { ok, results };
}

// find(itemId) -> the runbook for itemId in the FIRST enabled pack that carries
// it, or null. READ-ONLY by construction: no writes, no scope decisions — an
// unknown ID resolves to nothing and changes nothing (SC4). Every candidate is
// resolved through pack's multi-root resolver (31-01: user-root packs work;
// collision -> refuse naming both paths) and confined to the pack's own dir via
// resolveWithinBase (T-11-01: a traversal ID -> null), item frontmatter must
// match (defensive mismatch -> skip), and a clean hit is lint-gated (T-11-02:
// a missing-part runbook throws, never half-runs).
function find(itemId, { engagementDir, packsRoot } = {}) {
  for (const slug of pack.enabled(engagementDir)) {
    let dirs = [];
    try {
      dirs = pack.resolveDirs(packsRoot, slug);
    } catch {
      continue; // unreadable root -> this pack contributes nothing (fail-closed)
    }
    if (dirs.length > 1) throw pack.collisionError(slug, dirs);
    for (const dir of dirs) {
      const candidate = path.join(dir, 'runbooks', String(itemId), 'SKILL.md');
      const confined = resolveWithinBase(candidate, dir);
      if (!confined || !fs.existsSync(confined)) continue;
      let data = {};
      try { data = fm.parse(fs.readFileSync(confined, 'utf8')).data || {}; } catch { data = {}; }
      if (data.item !== itemId) continue; // defensive: dir name vs declared item mismatch
      const { missing } = lintFile(confined);
      if (missing.length) {
        throw new Error(`runbook for ${itemId} is incomplete — ${confined}: missing ${missing.join(', ')}`);
      }
      return { path: confined, pack: slug, item: itemId };
    }
  }
  return null;
}

module.exports = { REQUIRED_KEYS, REQUIRED_SECTIONS, lint, lintFile, collect, find };
