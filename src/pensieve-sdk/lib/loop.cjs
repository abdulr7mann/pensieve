'use strict';
/**
 * loop.cjs — the adaptive half of the wave loop (Phase 29, LOOP-01).
 *
 * `loop.candidates --engagement <dir> [--emit] [--json]` deterministically
 * diffs the CURRENT engagement state against existing plans and derives
 * ADAPTIVE plan candidates. It is a pure derivation over state that other
 * modules own — every input is read through the existing accessors, never
 * re-parsed ad hoc:
 *
 *   enabled packs          pack.enabled(dir)            (config.yaml)
 *   methodology            config.load(dir).cfg         (scope-applicability)
 *   scope                  scope.parse / scope.check    (the GRAPH-06 in-scope gate)
 *   recorded hosts         recon.readSurface(dir)       (recon.add-host state)
 *   objective path         graph.shortest(dir)          (ADR-025 foothold→objective)
 *   clientlist rows        clientlist.list per slug     (Phase 19 snapshots)
 *   existing plans         approvals.planIds + fm.parse (the checklist.cjs
 *                           convention: frontmatter `checklist:` IS the
 *                           source of truth for coverage — approved or not)
 *
 * Candidate sources, all deterministic:
 *
 *   (a) new-host        — items of enabled, scope-applicable packs
 *                         (pack.yaml `applies_to` ∋ the engagement
 *                         methodology; a pack with no applies_to is
 *                         methodology-agnostic) that are uncovered by ANY
 *                         existing plan and newly enabled by in-scope hosts
 *                         recorded in recon state. The rationale names the
 *                         first (sorted) in-scope host.
 *   (b) objective-edge  — unpursued edges on the graph.shortest
 *                         foothold→objective path: an edge is covered when
 *                         some existing plan cites an item that tests the
 *                         edge's CWE; uncovered edges map to their covering
 *                         checklist items (items whose id/title/tests cite
 *                         that CWE). An edge with no covering item produces
 *                         NO candidate (nothing citable — LOOP-03's named-gap
 *                         reporting is the surface for that).
 *   (c) clientlist-row  — clientlist rows not covered by any existing plan
 *                         and now derivable as testable: no verdict tier yet
 *                         AND no open blocker note.
 *
 * --emit writes each candidate as plans/PLAN-<next>.md with frontmatter
 * `origin: adaptive` and NO approval — unapproved by construction. The human
 * (or orchestrator `approve`) gate is the ONLY path into a wave:
 * subagent.wave reads approvals.approvedPlans, so emitting candidates never
 * changes what runs (structure-tested in loop-candidates.test.cjs).
 *
 * Deterministic: sorted inputs, sorted output, sequential next plan ids, no
 * timestamps — the same engagement state always yields the same candidates.
 * Read-only without --emit. Fails CLOSED on a missing/invalid engagement.
 */
const fs = require('node:fs');
const path = require('node:path');

const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const config = require('./config.cjs');
const packLib = require('./pack.cjs');
const scope = require('./scope.cjs');
const recon = require('./recon.cjs');
const graph = require('./graph.cjs');
const state = require('./state.cjs');
const approvals = require('./approvals.cjs');
const clientlist = require('./clientlist.cjs');
const findings = require('./findings.cjs');

const SOURCE_RANK = { 'new-host': 0, 'objective-edge': 1, 'clientlist-row': 2 };

// Phase 29 (LOOP-02): the worker-discovery ingest — the writeback door at the
// wave boundary. Workers record discoveries in their scratch and RETURN the
// file path (SPAWN-PROTOCOL rule 6); the orchestrator — only — ingests it
// here, BEFORE loop.candidates, so newly recorded in-scope hosts feed the
// derivation.
//
// DOOR-LEVEL refusal: recon.recordHost validates FORMAT (empty host, unsafe
// chars, ports) but not scope — the scope gate lives at consumption
// (graph.build / loop.candidates filter). Worker discoveries enter through
// THIS door instead: every entry is scope-checked (scope.parse +
// scope.check verdict allow) BEFORE any write. In-scope entries are recorded
// via the existing recon.recordHost (semantics untouched); out-of-scope
// entries are REFUSED per-entry — the host is named in the result, recorded
// NOWHERE, never silently dropped. Two fail-closed layers:
//   ATOMIC    — malformed file / non-array / invalid entry shape → ok:false,
//               NOTHING recorded (validation of EVERY entry precedes ANY
//               write; a bad first entry stops the in-scope second one too);
//   per-entry — a mixed file reports [{host, accepted|refused, reason}].
//
// The evidence hash chain is not involved (ingest never touches evidence/);
// recordHost itself becoming scope-refusing is logged as candidate
// hardening in the plan SUMMARY (design observation, deliberately NOT
// changed here).

/** the discovery-entry keys (schema: {host, port?, source?}) */
const DISCOVERY_KEYS = ['host', 'port', 'source'];

// recon.cjs's markdown-injection guard (T-06-02), mirrored here so a crafted
// host is refused at the DOOR (shape validation, atomically) instead of
// throwing out of recordHost mid-write.
const UNSAFE_HOST_CHARS = /[|\r\n\[\]<>`]/;

/** one entry's shape validation; returns an error detail string or null */
function discoveryEntryError(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return 'entry must be an object';
  }
  for (const k of Object.keys(entry)) {
    if (!DISCOVERY_KEYS.includes(k)) {
      return `unknown key "${k}" (allowed: ${DISCOVERY_KEYS.join(', ')})`;
    }
  }
  if (typeof entry.host !== 'string' || entry.host.trim() === '') {
    return 'host must be a non-empty string';
  }
  const normHost = scope.extractHost(entry.host);
  if (!normHost) return 'host is required (nothing recognizable after normalization)';
  if (UNSAFE_HOST_CHARS.test(normHost)) {
    return `host has unsafe markdown/control chars: ${JSON.stringify(normHost)}`;
  }
  if (entry.port !== undefined) {
    const p = Number(entry.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      return `port must be an integer 1..65535 (got ${JSON.stringify(entry.port)})`;
    }
  }
  if (entry.source !== undefined && typeof entry.source !== 'string') {
    return 'source must be a string (plan/worker provenance)';
  }
  return null;
}

/**
 * ingestDiscoveries — scope-validated serial ingest of a worker discovery
 * file (a JSON array of {host, port?, source?}). Returns the
 * { ok, error, data } envelope; data on success:
 *   { engagement, file, results: [{host, status: 'accepted'|'refused',
 *     reason}], counts: { accepted, refused } }
 * Fails CLOSED (ok:false, nothing recorded) on a missing/invalid engagement,
 * a missing/unreadable file, non-JSON, a non-array, or ANY invalid entry
 * shape — atomically, before the first write.
 */
function ingestDiscoveries(engagementDir, filePath) {
  if (!engagementDir || String(engagementDir).trim() === '') {
    return { ok: false, error: 'loop.ingest-discoveries requires an engagement dir', data: null };
  }
  const abs = path.resolve(String(engagementDir).trim());
  if (!state.isEngagement(abs)) {
    return {
      ok: false,
      error: 'engagement not found (no STATE.md with status frontmatter) at the given path',
      data: null,
    };
  }
  if (!filePath || String(filePath).trim() === '') {
    return {
      ok: false,
      error: 'loop.ingest-discoveries requires a discovery file path (--file <path>)',
      data: null,
    };
  }
  const file = path.resolve(String(filePath).trim());

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { ok: false, error: `discovery file not found or unreadable: ${file}`, data: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `discovery file is not valid JSON: ${e.message}`, data: null };
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      error: `discovery file must be a JSON array of {host, port?, source?} entries — got ${parsed === null ? 'null' : typeof parsed}`,
      data: null,
    };
  }

  // ATOMIC: validate EVERY entry's shape BEFORE any write — one bad entry
  // refuses the whole file, in-scope siblings included.
  for (let i = 0; i < parsed.length; i++) {
    const detail = discoveryEntryError(parsed[i]);
    if (detail) {
      return { ok: false, error: `invalid discovery entry at index ${i}: ${detail}`, data: null };
    }
  }

  // The scope AST: unreadable/absent scope -> empty AST -> scope.check
  // default-denies EVERYTHING (door-level; nothing sneaks in without scope).
  const scopeAst = (() => {
    try {
      return scope.parse(fs.readFileSync(paths.scopeFile(abs), 'utf8'));
    } catch {
      return { assets: [], outOfScope: [] };
    }
  })();

  const results = [];
  const counts = { accepted: 0, refused: 0 };
  for (const entry of parsed) {
    const normHost = scope.extractHost(entry.host);
    const verdict = scope.check(scopeAst, normHost);
    if (verdict.verdict === 'allow') {
      try {
        recon.recordHost(abs, {
          host: normHost,
          services: entry.port !== undefined ? [{ port: Number(entry.port) }] : [],
        });
        counts.accepted += 1;
        results.push({ host: normHost, status: 'accepted', reason: verdict.reason });
      } catch (e) {
        // door-level belt-and-braces: a recordHost refusal (format-level)
        // records NOTHING for this entry and is surfaced, never swallowed.
        counts.refused += 1;
        results.push({ host: normHost, status: 'refused', reason: `record refused: ${e.message}` });
      }
    } else {
      counts.refused += 1;
      results.push({ host: normHost, status: 'refused', reason: verdict.reason });
    }
  }
  return { ok: true, error: null, data: { engagement: abs, file, results, counts } };
}

/** codepoint sort — stable across locales/node versions (no localeCompare) */
function byCodepoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** checklist.cjs normalizeIds semantics: string | "a,b" | [..] -> trimmed ids */
function normalizeIds(v) {
  if (v === undefined || v === null) return [];
  const arr = Array.isArray(v) ? v : String(v).split(',');
  return arr.map((s) => String(s).trim()).filter(Boolean);
}

/**
 * nextPlanId — the id the NEXT emitted plan takes, given the sorted existing
 * ids. Numeric ids advance max+1 zero-padded to >= 3 (the SWARM-01 '001'
 * convention); a plans/ dir with no numeric ids starts at '001'.
 */
function nextPlanId(ids) {
  let max = 0;
  for (const id of ids) {
    const m = /^(\d+)$/.exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return String(max + 1).padStart(3, '0');
}

/** every checklist id cited by ANY existing plan (approved or not) */
function citedIds(engagementDir) {
  const out = new Set();
  for (const id of approvals.planIds(engagementDir)) {
    let data = {};
    try {
      data = fm.parse(fs.readFileSync(path.join(paths.plansDir(engagementDir), `PLAN-${id}.md`), 'utf8')).data || {};
    } catch {
      continue; // unreadable plan: contributes no cites (fail-closed, like coverage)
    }
    for (const cid of normalizeIds(data.checklist)) out.add(cid);
  }
  return out;
}

/** enabled packs that are scope-applicable: applies_to missing (agnostic) or ∋ methodology */
function applicablePacks(engagementDir, packsRoot) {
  const { cfg } = config.load(engagementDir);
  const methodology = String(cfg.methodology || '').trim().toLowerCase();
  const out = [];
  const warnings = [];
  for (const slug of packLib.enabled(engagementDir)) {
    let p;
    try {
      p = packLib.load(packsRoot, slug);
    } catch (e) {
      warnings.push(`enabled pack not loadable: ${slug} (${e.message})`);
      continue;
    }
    const applies = (p.meta && Array.isArray(p.meta.applies_to) ? p.meta.applies_to : null);
    if (applies && !applies.some((a) => String(a).trim().toLowerCase() === methodology)) continue;
    out.push({ slug, items: p.checklist || [] });
  }
  return { packs: out, warnings };
}

/** searchable text of one checklist item (the CWE-cite surface for edges) */
function itemText(item) {
  return [item.id, item.title, ...(item.tests || [])].join(' ');
}

/** the digits of a CWE reference ('CWE-548' | '548' -> '548'; null when absent) */
function cweDigits(cwe) {
  if (cwe == null) return null;
  const m = /(\d+)/.exec(String(cwe));
  return m ? m[1] : null;
}

/**
 * The GATE-INVARIANT derivation. Returns the { ok, error, data } envelope.
 * data: { engagement, candidates[], counts{}, emitted[], warnings[] } where
 * each candidate is { source, plan, pack, items[], rationale{ source, ... } }.
 */
function candidates({ engagementDir, emit = false, packsRoot } = {}) {
  if (!engagementDir || String(engagementDir).trim() === '') {
    return { ok: false, error: 'loop.candidates requires an engagement dir', data: null };
  }
  const abs = path.resolve(String(engagementDir).trim());
  if (!state.isEngagement(abs)) {
    return {
      ok: false,
      error: 'engagement not found (no STATE.md with status frontmatter) at the given path',
      data: null,
    };
  }
  const packsRootAbs = packsRoot
    ? path.resolve(packsRoot)
    : (process.env.PENSIEVE_PACKS_DIR || path.resolve(__dirname, '../../../packs'));

  const warnings = [];
  const covered = citedIds(abs);
  const { packs, warnings: packWarnings } = applicablePacks(abs, packsRootAbs);
  warnings.push(...packWarnings);

  // every item of every applicable pack, deduped by id (first pack wins)
  const allItems = new Map(); // id -> { item, pack }
  for (const p of packs) {
    for (const item of p.items) {
      if (!allItems.has(item.id)) allItems.set(item.id, { item, pack: p.slug });
    }
  }

  const out = [];

  // ---- (a) new-host: in-scope recorded hosts enable uncovered items ----
  const scopeAst = (() => {
    try {
      return scope.parse(fs.readFileSync(paths.scopeFile(abs), 'utf8'));
    } catch {
      return { assets: [], outOfScope: [] };
    }
  })();
  const inScopeHosts = recon
    .readSurface(abs)
    .hosts
    .map((h) => (h && h.host ? scope.extractHost(h.host) : ''))
    .filter(Boolean)
    .filter((host) => scope.check(scopeAst, host).verdict === 'allow')
    .sort(byCodepoint);
  const claimedItems = new Set();
  if (inScopeHosts.length > 0) {
    const enablingHost = inScopeHosts[0];
    for (const id of [...allItems.keys()].sort(byCodepoint)) {
      if (covered.has(id)) continue;
      claimedItems.add(id);
      out.push({
        source: 'new-host',
        pack: allItems.get(id).pack,
        items: [id],
        rationale: { source: 'new-host', host: enablingHost },
      });
    }
  }

  // ---- (b) objective-edge: unpursued edges on the shortest path ----
  // graph.shortest's `hops` are the FULL path edges (cwe/attackStep included);
  // its `edges` projection strips cwe, so hops is the edge output reused here.
  const shortest = graph.shortest(abs);
  if (shortest && shortest.ok && Array.isArray(shortest.hops)) {
    for (const edge of shortest.hops) {
      const digits = cweDigits(edge.cwe);
      if (!digits) continue;
      const re = new RegExp(`cwe[-\\s]?${digits}\\b`, 'i');
      const covering = [...allItems.keys()]
        .filter((id) => re.test(itemText(allItems.get(id).item)))
        .sort(byCodepoint);
      if (covering.length === 0) continue; // unmapped edge: no citable item, no candidate
      const edgeCovered = covering.some((id) => covered.has(id));
      if (edgeCovered) continue; // an existing plan already pursues this edge
      for (const id of covering) {
        if (claimedItems.has(id)) continue; // already a (higher-priority) new-host candidate
        claimedItems.add(id);
        out.push({
          source: 'objective-edge',
          pack: allItems.get(id).pack,
          items: [id],
          rationale: {
            source: 'objective-edge',
            edge: `${edge.from}->${edge.to}`,
            from: edge.from,
            to: edge.to,
            cwe: edge.cwe || null,
          },
        });
      }
    }
  }

  // ---- (c) clientlist-row: uncovered, verdict-less, blocker-less rows ----
  const clDir = path.join(abs, 'clientlist');
  if (fs.existsSync(clDir)) {
    for (const f of fs.readdirSync(clDir).filter((x) => x.endsWith('.json')).sort(byCodepoint)) {
      const slug = f.replace(/\.json$/, '');
      let listed;
      try {
        listed = clientlist.list(abs, { slug });
      } catch {
        continue; // unreadable snapshot contributes no rows (fail-closed)
      }
      for (const row of listed.rows || []) {
        if (covered.has(row.id)) continue; // covered by any existing plan cite
        if (row.verdict) continue; // already answered — nothing left to test
        if (row.blocker_note) continue; // open blocker: not testable yet
        out.push({
          source: 'clientlist-row',
          pack: null,
          items: [row.id],
          rationale: { source: 'clientlist-row', row: row.id, slug },
        });
      }
    }
  }

  // ---- deterministic order: source rank, then item id; then plan ids ----
  out.sort((a, b) => {
    const r = SOURCE_RANK[a.source] - SOURCE_RANK[b.source];
    if (r !== 0) return r;
    return byCodepoint(a.items[0], b.items[0]);
  });

  const ids = approvals.planIds(abs);
  let seq = parseInt(nextPlanId(ids), 10);
  for (const c of out) {
    c.plan = `PLAN-${String(seq).padStart(3, '0')}`;
    seq += 1;
  }

  const counts = { 'new-host': 0, 'objective-edge': 0, 'clientlist-row': 0 };
  for (const c of out) counts[c.source] += 1;

  // ---- --emit: write each candidate as an UNAPPROVED adaptive plan ----
  const emitted = [];
  if (emit) {
    for (const c of out) {
      const id = c.plan.replace(/^PLAN-/, '');
      const file = path.join(paths.plansDir(abs), `PLAN-${id}.md`);
      if (fs.existsSync(file)) continue; // never overwrite (id collision = skip)
      fs.writeFileSync(file, renderPlan(c, allItems), 'utf8');
      emitted.push(id);
    }
  }

  return {
    ok: true,
    error: null,
    data: {
      engagement: abs,
      candidates: out.map(({ source, plan, pack, items, rationale }) => ({ source, plan, pack, items, rationale })),
      counts,
      emitted,
      warnings,
    },
  };
}

// ---- Phase 30 (LOOP-03): the deterministic goal verifier ----
//
// `goal.verify --engagement <dir> [--json]` closes the loop on evidence: the
// objective's reachability is judged against VALIDATED findings only, and
// untested legs become named gaps feeding the same adaptive candidates. It
// is a thin deterministic verdict over graph.shortest + the findings
// register — zero LLM, zero writes:
//
//   path     graph.shortest(abs) — the shortest foothold→objective path,
//            hops first (the FULL edges: cwe included; the .edges projection
//            strips cwe). loadGraph reuses a persisted surface/graph.json
//            when present, else computes — the lab's v0.8 empty-path guard
//            (4a676dd) is the seed of this check.
//   coverage the LIVE register via findings.gate().validated — the passing
//            set is findings.cjs PASSING_STATUSES (validated and beyond)
//            read through its accessor, never redefined here. An edge is
//            COVERED when a cited confirming finding (hop.sources
//            `finding/<id>`) is in that set — so a leg claimed by a DRAFT
//            finding, or suspended for retest (retest_pending), is a gap.
//   verdict  clean — objective unreachable (per the owner-approved brief an
//            unreachable objective is NOT a gap) or the shortest path fully
//            covered; gap — reachable while no fully-covered path exists.
//            Gaps name the exact uncovered edges (from/to/cwe) and the
//            covering plan candidates — the 29-01 objective-edge mapping
//            (items whose id/title/tests cite the edge's CWE; an edge with
//            no covering item is still a named gap, candidates: []).
//
// Deterministic: path order (Dijkstra), codepoint-sorted cited findings and
// candidates, no timestamps. Fail-closed: ok:false on missing/invalid
// engagement, graph.shortest's refusal reused verbatim (missing objective),
// and an unparsable surface/graph.json (shortest throws -> caught here).
function verifyGoal({ engagementDir, packsRoot } = {}) {
  if (!engagementDir || String(engagementDir).trim() === '') {
    return { ok: false, error: 'goal.verify requires an engagement dir', data: null };
  }
  const abs = path.resolve(String(engagementDir).trim());
  if (!state.isEngagement(abs)) {
    return {
      ok: false,
      error: 'engagement not found (no STATE.md with status frontmatter) at the given path',
      data: null,
    };
  }
  const packsRootAbs = packsRoot
    ? path.resolve(packsRoot)
    : (process.env.PENSIEVE_PACKS_DIR || path.resolve(__dirname, '../../../packs'));

  let shortest;
  try {
    shortest = graph.shortest(abs);
  } catch (e) {
    return { ok: false, error: `broken engagement graph: ${e.message}`, data: null };
  }
  if (!shortest.ok && shortest.error !== 'no path to objective') {
    // missing/unmatched objective — graph.shortest's own refusal, reused.
    return { ok: false, error: shortest.error, data: null };
  }

  // the passing set: findings.cjs PASSING_STATUSES via its accessor
  // (gate().validated) — the live register decides, not graph build time.
  const passing = new Set(findings.gate(abs).validated);

  // covering items for a gap: the 29-01 objective-edge mapping (same packs,
  // same item text surface, same CWE regex). Only loaded when a path exists.
  const warnings = [];
  let allItems = new Map(); // id -> { item, pack }
  if (shortest.ok) {
    const { packs, warnings: packWarnings } = applicablePacks(abs, packsRootAbs);
    warnings.push(...packWarnings);
    for (const p of packs) {
      for (const item of p.items) {
        if (!allItems.has(item.id)) allItems.set(item.id, { item, pack: p.slug });
      }
    }
  }

  const edges = [];
  for (const hop of shortest.ok ? shortest.hops : []) {
    const cited = [...new Set((hop.sources || [])
      .filter((s) => String(s).startsWith('finding/'))
      .map((s) => String(s).slice('finding/'.length)))]
      .sort(byCodepoint);
    const covered = cited.some((id) => passing.has(id));
    let candidates = [];
    if (!covered) {
      const digits = cweDigits(hop.cwe);
      if (digits) {
        const re = new RegExp(`cwe[-\\s]?${digits}\\b`, 'i');
        candidates = [...allItems.keys()]
          .filter((id) => re.test(itemText(allItems.get(id).item)))
          .sort(byCodepoint)
          .map((id) => ({ item: id, pack: allItems.get(id).pack }));
      }
    }
    edges.push({ from: hop.from, to: hop.to, cwe: hop.cwe || null, covered, findings: cited, candidates });
  }
  const gaps = edges.filter((e) => !e.covered);

  const g = shortest.ok ? null : graph.readGraph(abs);
  return {
    ok: true,
    error: null,
    data: {
      engagement: abs,
      objective: shortest.ok ? shortest.objective : (g && g.objective) || null,
      verdict: gaps.length > 0 ? 'gap' : 'clean',
      reason: !shortest.ok ? 'objective-unreachable' : (gaps.length > 0 ? 'uncovered-edges' : 'path-covered'),
      path: shortest.ok ? shortest.path : null,
      edges,
      gaps,
      warnings,
    },
  };
}

/** the emitted plan file: origin adaptive, NO approval, per-item cite. */
function renderPlan(c, allItems) {
  const info = allItems.get(c.items[0]);
  const title = info ? info.item.title : null;
  const lines = [
    '## Objective',
    '',
    'Adaptive follow-up plan (origin: adaptive) — derived by `pensieve-sdk',
    'loop.candidates` from the CURRENT engagement state, NOT the initial plan set.',
    '',
    `- Source: ${c.source}`,
    c.rationale.host ? `- Enabling host: ${c.rationale.host}` : null,
    c.rationale.edge ? `- Unpursued objective-path edge: ${c.rationale.edge} (${c.rationale.cwe || 'CWE n/a'})` : null,
    c.rationale.row ? `- Client checklist row: ${c.rationale.row} (snapshot ${c.rationale.slug})` : null,
    `- Pack item: ${c.items[0]}${title ? ` — ${title}` : ''}`,
    c.pack ? `- Pack: ${c.pack}` : null,
    '',
    '## Status',
    '',
    'UNAPPROVED by construction. This plan requires the human/orchestrator approve',
    'gate (`pensieve-sdk approve --engagement <dir> --artifact plan:<id>`) before it',
    'can EVER run — `subagent.wave` only takes approved plans.',
  ].filter((l) => l !== null);
  return fm.stringify(
    {
      id: c.plan,
      ...(c.pack ? { pack: c.pack } : {}),
      origin: 'adaptive',
      checklist: c.items.slice(),
      rationale: `${c.source} ${c.rationale.host || c.rationale.edge || c.rationale.row || ''}`.trim(),
    },
    '\n' + lines.join('\n') + '\n'
  );
}

module.exports = { candidates, nextPlanId, ingestDiscoveries, verifyGoal };
