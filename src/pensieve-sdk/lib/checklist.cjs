'use strict';
/**
 * checklist.cjs — deterministic checklist selection + coverage (v0.6, GSD).
 *
 * Two commands, both driven by pack.checklist.md (the same data the
 * planner cites via `templates/PLAN.md` "## Pack checklist"):
 *
 *  1. checklist.list — "see the checklist, pick from it".
 *      lib.list(root, { slug, select? }):
 *        - no select        -> { slug, name, total, items }
 *                              items: [{ id, title, tests }] (pack order)
 *        - select = id | "a,b" | ["a","b"] -> + selected + unknown
 *                              selected: chosen items, pack order
 *                              unknown: ids that don't exist (typo detection)
 *        throws when select is given but picks NOTHING valid (fail-closed:
 *        a checklist pick must be real, like pack.load requires a real pack).
 *
 *  2. checklist.coverage — "does a plan actually cover its checklist?".
 *      Plans declare it in frontmatter:
 *        ---
 *        id: PLAN-001
 *        pack: web/owasp-testing-checklist   (full packs/ path)
 *        checklist:                          (the picked ids, one per line)
 *          - WSTG-ATHZ-02
 *          - WSTG-ATHN-06
 *        ---
 *      lib.coverage(dir, { packsRoot, planFile?, pack? }):
 *        - plans/ scanned (or --plan-file scopes to one plan)
 *        - for each plan: covered / missing / invalid against the reference
 *          pack, plus warnings for undeclared plans.
 *        --pack overrides a plan's reference pack (used when a plan omits
 *          `pack:`); --plan-file is engagement-relative unless absolute.
 *
 *      Returns { plans: [ { plan, planId, pack, covered, missing, invalid,
 *                          warnings } ],
 *                summary: { totalPlans, totalDeclared, covered, missing,
 *                           invalid } }.
 *      Never crashes on a plan missing pack:/checklist: — it fails closed
 *      (declared ids -> invalid, whole pack -> missing) and warns.
 *
 * Design notes:
 *  - "picks" live in plan frontmatter as a machine-readable `checklist:`
 *    list (the "## Pack checklist" section is still human-readable prose;
 *    frontmatter is the source of truth for coverage).
 *  - `select` accepts a comma string, an array, or a single id, so both
 *    `--select A1,A2` and programmatic use work.
 */
const fs = require('node:fs');
const path = require('node:path');

const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const packLib = require('./pack.cjs');

function normalizeIds(select) {
  if (select === undefined || select === null) return [];
  const arr = Array.isArray(select) ? select : String(select).split(',');
  return arr.map((s) => String(s).trim()).filter(Boolean);
}

function dedupe(arr) {
  const out = [];
  const seen = new Set();
  for (const x of arr) {
    if (!seen.has(x)) { seen.add(x); out.push(x); }
  }
  return out;
}

// ---- checklist.list ----
function list(root, { slug, select } = {}) {
  if (!slug) throw new Error('checklist.list requires --pack <slug>');
  const p = packLib.load(root, slug);
  const items = p.checklist || [];
  const out = { slug: p.slug, name: p.meta.name, total: items.length, items };
  if (select === undefined || select === null) return out;

  const ids = normalizeIds(select);
  if (ids.length === 0) {
    throw new Error('checklist.list select requires at least one checklist id');
  }
  const idSet = new Set(ids);
  const byId = new Map(items.map((i) => [i.id, i]));
  const selected = items.filter((i) => idSet.has(i.id));
  const seenUnknown = new Set();
  const unknown = [];
  for (const id of ids) {
    if (byId.has(id)) continue;
    if (!seenUnknown.has(id)) { seenUnknown.add(id); unknown.push(id); }
  }
  if (selected.length === 0) {
    throw new Error(`checklist.list: unknown in pack ${slug}: ${unknown.join(', ')}`);
  }
  return { ...out, selected, unknown };
}

// ---- checklist.coverage ----
function coverage(dir, { packsRoot, planFile = null, pack = null } = {}) {
  if (!dir) throw new Error('checklist.coverage requires an engagement dir');
  const dirAbs = path.resolve(dir);
  if (!fs.existsSync(dirAbs)) throw new Error(`engagement dir not found: ${dirAbs}`);

  let planFiles;
  if (planFile) {
    const pf = path.isAbsolute(planFile) ? path.resolve(planFile) : path.resolve(dirAbs, planFile);
    if (!fs.existsSync(pf)) throw new Error(`plan file not found: ${pf}`);
    planFiles = [pf];
  } else {
    const plansDir = paths.plansDir(dirAbs);
    if (!fs.existsSync(plansDir)) {
      planFiles = [];
    } else {
      planFiles = fs.readdirSync(plansDir)
        .filter((f) => f.endsWith('.md') && !f.startsWith('.'))
        .sort((a, b) => a.localeCompare(b, { numeric: true }))
        .map((f) => path.join(plansDir, f));
    }
  }

  const rows = [];
  let totalDeclared = 0;
  let covered = 0;
  let missing = 0;
  let invalid = 0;
  const client = loadClientRows(dirAbs);
  const clientCited = new Set();

  for (const pf of planFiles) {
    const rel = path.relative(dirAbs, pf);
    let data = {};
    try {
      data = fm.parse(fs.readFileSync(pf, 'utf8')).data || {};
    } catch {
      /* unreadable plan: warn, don't crash */
    }
    const planId =
      data && typeof data.id === 'string'
        ? data.id
        : path.basename(pf).replace(/\.md$/, '');
    const declared = normalizeIds(data && data.checklist);
    // --pack wins over frontmatter pack: (covers plans that omit `pack:`).
    const packRef = pack || (data && typeof data.pack === 'string' ? data.pack : null);

    const row = { plan: rel, planId, pack: packRef, covered: [], missing: [], invalid: [], warnings: [] };
    totalDeclared += declared.length;
    for (const id of dedupe(declared)) {
      if (client.byId.has(id)) clientCited.add(id); // a client row cite (CR-*)
    }

    if (!packRef) {
      // No reference pack: ids that are NOT client row cites can't be
      // validated -> invalid (fail-closed, unchanged); client cites resolve
      // against the engagement clientlist on their own.
      const nonClient = dedupe(declared.filter((id) => !client.byId.has(id)));
      if (nonClient.length > 0) {
        row.invalid = nonClient;
        row.warnings.push(
          `no pack declared on plan ${planId}: set frontmatter pack: to validate coverage`
        );
      } else if (declared.length === 0) {
        row.warnings.push('no checklist declared on plan ' + planId);
      }
    } else {
      const p = packLib.load(packsRoot, packRef);
      const items = p.checklist || [];
      const idSet = new Set(items.map((i) => i.id));
      const declaredSet = new Set(declared);
      row.covered = items.filter((i) => declaredSet.has(i.id));
      row.invalid = dedupe(declared.filter((id) => !idSet.has(id) && !client.byId.has(id)));
      row.missing = items.filter((i) => !declaredSet.has(i.id));
      if (declared.length === 0) {
        row.warnings.push('no checklist declared on plan ' + planId);
      }
    }

    covered += row.covered.length;
    missing += row.missing.length;
    invalid += row.invalid.length;
    rows.push(row);
  }

  // Clientlist section (Phase 19 19-02 / SC4): every imported client row,
  // covered iff a scanned plan cites it. Verdict progress (answered tiers)
  // is a separate track — clientlist.status; here coverage is plan-citation
  // coverage, mirroring the pack rows above.
  const clientRows = client.rows.map((r) => ({ ...r, covered: clientCited.has(r.id) }));
  const clientCovered = clientRows.filter((r) => r.covered).length;

  return {
    plans: rows,
    summary: { totalPlans: rows.length, totalDeclared, covered, missing, invalid },
    clientlist: {
      imported: client.slugs,
      rows: clientRows,
      summary: { total: clientRows.length, covered: clientCovered, missing: clientRows.length - clientCovered },
    },
  };
}

// ---- Phase 19 19-02 (SC4): the engagement clientlist as a cite set ----
// The engagement's imported client checklist rows (CR-<sheet>-<position>,
// lib/clientlist.cjs) are an ADDITIONAL valid cite set for gate/coverage:
// plans may cite client rows through the same auto-cite path as pack cites.
// Fail-closed stays fail-closed — a CR id that is not in any imported
// snapshot resolves to nothing and is refused with the id named.

function loadClientRows(dirAbs) {
  const clDir = path.join(dirAbs, 'clientlist');
  const out = { slugs: [], byId: new Map(), rows: [] };
  if (!fs.existsSync(clDir)) return out;
  const files = fs.readdirSync(clDir).filter((f) => f.endsWith('.json')).sort();
  for (const f of files) {
    let snap;
    try {
      snap = JSON.parse(fs.readFileSync(path.join(clDir, f), 'utf8'));
    } catch {
      continue; // unparseable snapshot contributes no valid cites (fail-closed)
    }
    if (!snap || !Array.isArray(snap.sheets)) continue;
    const slug = snap.slug || f.replace(/\.json$/, '');
    out.slugs.push(slug);
    for (const sheet of snap.sheets) {
      for (const row of sheet.rows || []) {
        out.byId.set(row.id, { slug, sheet: sheet.name });
        out.rows.push({ id: row.id, slug, sheet: sheet.name }); // snapshot order
      }
    }
  }
  return out;
}

// ---- checklist.gate (planner auto-cite gate) ----
// Fail-closed gate for the `mapped -> planned` transition. The planner writes
// plans/PLAN-*.md (citing pack checklist ids) and then runs
//   state set-status <engagement> planned
// so the "planned" state only ever exists after every plan's cited ids have
// been verified. This gate rejects that transition when a plan cites a checklist
// id that does not resolve to a real item in the pack it declares — exactly the
// failure the planner contract forbids ("cite only real pack checklist IDs").
//
// Returns { ok: boolean, errors: string[] } (mirrors findings.gate). One error
// per offending plan, named for the operator. A plan citing nothing passes
// (nothing to verify); this gate only checks cited ids, it does not require
// full checklist coverage — that is checklist.coverage()'s job.
//
// Fails closed (returns ok:false) when a plan cites ids but:
//   1. declares no frontmatter `pack:`        -> unresolvable
//   2. declares a pack that is not in packs/  -> bad/stale pack reference
//   3. cites ids not present in that pack     -> typo / stale / hallucinated id
// plus (Phase 19 19-02 / SC4) cites that resolve to neither the declared pack
// NOR an imported clientlist row (CR-*) are refused the same way — the
// clientlist only ever WIDENS what can resolve, never weakens pack checks.

function defaultPacksRoot() {
  // Same default as the CLI (src/pensieve-sdk/bin/pensieve-sdk.cjs line 40):
  // env PENSIEVE_PACKS_DIR, else <repo root>/packs. From this file
  // (src/pensieve-sdk/lib/) that is THREE dirs up to the repo root.
  return process.env.PENSIEVE_PACKS_DIR || path.resolve(__dirname, '../../../packs');
}

function gate(dir, { packsRoot = null } = {}) {
  if (!dir) throw new Error('checklist.gate requires an engagement dir');
  const dirAbs = path.resolve(dir);
  if (!fs.existsSync(dirAbs)) throw new Error(`engagement dir not found: ${dirAbs}`);
  const packs = packsRoot ? path.resolve(packsRoot) : defaultPacksRoot();

  const plansDir = paths.plansDir(dirAbs);
  const planFiles = fs.existsSync(plansDir)
    ? fs.readdirSync(plansDir)
        .filter((f) => f.endsWith('.md') && !f.startsWith('.'))
        .sort((a, b) => a.localeCompare(b, { numeric: true }))
        .map((f) => path.join(plansDir, f))
    : [];

  const errors = [];
  const client = loadClientRows(dirAbs);

  for (const pf of planFiles) {
    let data = {};
    try {
      data = fm.parse(fs.readFileSync(pf, 'utf8')).data || {};
    } catch {
      /* unreadable plan: nothing to verify */
    }
    const planId =
      data && typeof data.id === 'string'
        ? data.id
        : path.basename(pf).replace(/\.md$/, '');
    const declared = dedupe(normalizeIds(data && data.checklist));
    const packRef = data && typeof data.pack === 'string' ? data.pack : null;

    // No citations -> nothing to verify (not a hard fail, consistent with
    // checklist.coverage's "no checklist declared" warning).
    if (declared.length === 0) continue;

    // Client row cites resolve on their own: a plan citing ONLY real CR-* ids
    // needs no pack (the clientlist is a sufficient cite set). Any cite that
    // is NOT a client row still needs the pack to resolve against.
    const nonClient = declared.filter((id) => !client.byId.has(id));

    if (!packRef) {
      if (nonClient.length > 0) {
        errors.push(
          `plan ${planId} cites ${declared.length} checklist id(s) (${declared.join(
            ', '
          )}) but declares no pack - add frontmatter pack: to resolve them`
        );
      }
      continue;
    }

    let itemIds;
    try {
      itemIds = (packLib.load(packs, packRef).checklist || []).map((i) => i.id);
    } catch {
      // pack.load throws for a missing/unknown pack slug (same as checklist.list).
      errors.push(
        `plan ${planId} references missing pack "${packRef}" — check the frontmatter pack:`
      );
      continue;
    }

    const idSet = new Set(itemIds);
    const invalid = dedupe(declared.filter((id) => !idSet.has(id) && !client.byId.has(id)));
    if (invalid.length > 0) {
      errors.push(
        `plan ${planId} cites unknown checklist id(s): ${invalid.join(
          ', '
        )} (not in pack ${packRef}${client.byId.size > 0 ? ' or the imported clientlist' : ''})`
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

module.exports = { list, coverage, gate };
