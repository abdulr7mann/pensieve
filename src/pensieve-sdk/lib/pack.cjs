'use strict';
/**
 * pack.cjs — methodology packs (ADR-002).
 * Pack dir: packs/<area>/<slug>/ with pack.yaml + checklist.md.
 * checklist.md: status table (agents mark it) + per-item "- test:" sections.
 * ingest: copy a user source (dir) into packs/custom/<slug>/ with validation.
 *
 * MULTI-ROOT (31-01 / SCOP-03): pack resolution MERGES the built-in repo
 * `packs/` tree with the USER root `$PENSIEVE_HOME/packs/` (PENSIEVE_HOME env
 * override respected via paths.pensieveHome(); default ~/.pensieve/packs — a
 * user-made pack survives reinstalls). ONE resolver, everywhere: every
 * consumer (load/list/enable/ingest/learnings, checklist.list/coverage/gate,
 * runbook lint/find, subagent briefs) resolves a slug through roots()/
 * resolveDir() below — identical behavior from either root.
 *
 * Fail-closed collision: a user-root slug that collides with a BUILT-IN repo
 * slug is REFUSED with BOTH filesystem paths named — never silently shadowed.
 */

const fs = require('node:fs');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const { parseYaml } = fm;

// ---- the ONE multi-root resolver (31-01 / SCOP-03) ---------------------------

/** built-in repo packs root: explicit primary (tests/consumers pass their
 *  packsRoot), else PENSIEVE_PACKS_DIR, else <repo>/packs — the same default
 *  the CLI and checklist.gate use. */
function repoRoot(primary) {
  return primary ? path.resolve(primary)
    : (process.env.PENSIEVE_PACKS_DIR || path.resolve(__dirname, '../../../packs'));
}

/** user pack root: $PENSIEVE_HOME/packs (env override via paths.pensieveHome) */
function userRoot() {
  return path.join(paths.pensieveHome(), 'packs');
}

/** resolution order: built-in root first, then the user root (deduped) */
function roots(primary) {
  const repo = repoRoot(primary);
  const user = userRoot();
  return repo === user ? [repo] : [repo, user];
}

/** every root that carries this slug (the slug DIRECTORY exists), repo first.
 *  Identity is the directory — pack.yaml is load()'s validation, and runbook
 *  trees (skills/brief/lint) resolve by presence exactly as they did
 *  single-root. A slug dir in BOTH roots is a collision (fail-closed).
 *  Traversal-safe: a slug that escapes its root resolves to nothing. */
function resolveDirs(primary, slug) {
  const out = [];
  for (const r of roots(primary)) {
    const dir = path.join(r, slug);
    // confinement: the slug must resolve INSIDE the root it came from
    if (dir !== r && !dir.startsWith(r + path.sep)) continue;
    if (fs.existsSync(dir)) out.push(dir);
  }
  return out;
}

/** collision refusal: names BOTH filesystem paths; `.collision` carries them
 *  machine-readably (the CLI passes them through unsanitized — the two paths
 *  ARE the remedy, and security.sanitizeError would redact both to [path]). */
function collisionError(slug, dirs) {
  const e = new Error(
    `pack slug collision: "${slug}" exists in BOTH pack roots — ${dirs[0]} and ${dirs[1]} `
    + '— rename or remove one (a user pack never shadows built-in methodology)'
  );
  e.collision = { slug, paths: dirs };
  return e;
}

/** resolve ONE slug to ONE dir: 0 hits -> not found; ambiguity -> collision
 *  refusal (fail-closed); else the single dir, whichever root it lives in. */
function resolveDir(primary, slug) {
  const dirs = resolveDirs(primary, slug);
  // message carries BOTH legacy phrasings (load's "pack not found" and the
  // learnings lane's "unknown pack") plus the roots actually searched
  if (dirs.length === 0) {
    throw new Error(`pack not found (unknown pack): ${slug} — searched: ${roots(primary).join(', ')}`);
  }
  if (dirs.length > 1) throw collisionError(slug, dirs);
  return dirs[0];
}

function load(root, slug) {
  const dir = resolveDir(root, slug);
  const metaFile = path.join(dir, 'pack.yaml');
  if (!fs.existsSync(metaFile)) throw new Error(`pack not found: ${slug} (no pack.yaml in ${dir})`);
  const meta = parseYaml(fs.readFileSync(metaFile, 'utf8'));
  const clFile = path.join(dir, meta.checklist || 'checklist.md');
  const checklist = fs.existsSync(clFile) ? parseChecklist(fs.readFileSync(clFile, 'utf8')) : [];
  return { slug, meta, checklist };
}

function parseChecklist(text) {
  const items = [];
  const byId = new Map();
  let cur = null;
  const HEADER = new Set(['test', 'title', 'category', 'control', 'check', 'description', 'name']);
  for (const line of String(text).split('\n')) {
    const h = /^##\s+([A-Z][A-Za-z0-9._-]*)\s*[—–-]\s*(.+)$/.exec(line);
    if (h) {
      // heading sections carry execution detail; if a table row already
      // registered this id, enrich it instead of duplicating
      const existing = byId.get(h[1]);
      cur = existing || { id: h[1], title: h[2].trim(), tests: [] };
      if (!existing) { items.push(cur); byId.set(h[1], cur); }
      if (h[2].trim()) cur.title = h[2].trim();
      continue;
    }
    const t = /^-\s+test:\s*(.+)$/.exec(line.trim());
    if (t && cur) { cur.tests.push(t[1].trim()); continue; }
    // table-format rows: | ID | title | status… | — SAMA-style user checklists
    const row = /^\|\s*([A-Z][A-Za-z0-9._-]*(?:-[A-Za-z0-9._-]+)*)\s*\|\s*([^|]+?)\s*\|/.exec(line.trim());
    if (row && row[1] !== 'ID' && !HEADER.has(row[2].trim().toLowerCase()) && !byId.has(row[1])) {
      cur = { id: row[1], title: row[2].trim(), tests: [] };
      items.push(cur);
      byId.set(row[1], cur);
    }
  }
  return items;
}

function walk(root, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'README.md') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (fs.existsSync(path.join(root, rel, 'pack.yaml'))) out.push(rel);
      else out.push(...walk(root, rel));
    }
  }
  return out;
}

/** parse a pack's meta straight from ONE dir (no root resolution) — list() uses
 *  this so a colliding slug can still be LISTED (marked, both paths named)
 *  instead of load()'s refusal. */
function loadMetaFrom(dir) {
  return parseYaml(fs.readFileSync(path.join(dir, 'pack.yaml'), 'utf8'));
}

function list(primary) {
  const rootList = roots(primary);
  const out = [];
  const seen = new Map(); // slug -> row (repo-first; user rows merge in)
  for (let i = 0; i < rootList.length; i++) {
    const root = rootList[i];
    const label = i === 0 ? 'repo' : 'user';
    if (!fs.existsSync(root)) continue;
    for (const slug of walk(root)) {
      const dir = path.join(root, slug);
      const existing = seen.get(slug);
      if (existing) {
        // fail-closed collision, made visible (never silently shadowed):
        // one row, both paths named, unenablable (enable/load refuse).
        existing.collision = true;
        existing.paths = [existing.path, dir];
        continue;
      }
      const meta = loadMetaFrom(dir);
      seen.set(slug, { ...meta, slug, root: label, path: dir });   // path is authoritative; pack.yaml's slug is display-only
      out.push(seen.get(slug));
    }
  }
  return out;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function ingest(root, sourceDir, slug) {
  if (!SLUG_RE.test(slug)) throw new Error(`invalid pack slug: ${slug}`);
  if (!fs.existsSync(path.join(sourceDir, 'pack.yaml'))) {
    throw new Error(`source has no pack.yaml: ${sourceDir}`);
  }
  const dest = path.join(root, 'custom', slug);
  if (fs.existsSync(dest)) throw new Error(`pack already exists: custom/${slug}`);
  // multi-root (31-01): refuse to MINT a collision — the same slug living in
  // the other root would be ambiguous forever after (fail-closed, both named).
  const others = resolveDirs(root, `custom/${slug}`).filter((d) => d !== dest);
  if (others.length > 0) throw collisionError(`custom/${slug}`, [dest, ...others]);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir)) {
    fs.copyFileSync(path.join(sourceDir, entry), path.join(dest, entry));
  }
  // validate it loads
  load(root, `custom/${slug}`);
  return { slug: `custom/${slug}`, path: dest };
}

// ---- scaffold (31-02 / SCOP-02): the authoring half --------------------------

/** scaffold slug shape: exactly `<area>/<name>` — the PACK-FORMAT v1.0 path
 *  convention (packs/<area>/<slug>/). Each segment mints the same safe
 *  charset ingest uses; it is an ALLOWLIST, so traversal (`..`), extra
 *  separators, dotfiles, whitespace and shell metacharacters all fail by
 *  construction. */
const SLUG_SEGMENT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function parseScaffoldSlug(slug) {
  const parts = String(slug).split('/');
  if (parts.length !== 2) {
    throw new Error(`invalid pack slug: ${slug} — expected the area/name shape (e.g. custom/my-checks)`);
  }
  for (const p of parts) {
    if (!SLUG_SEGMENT_RE.test(p)) {
      throw new Error(`invalid pack slug: ${slug} — segment "${p}" must be [a-z0-9-] (unsafe path characters refused)`);
    }
  }
  return { area: parts[0], name: parts[1] };
}

/** pack.yaml skeleton — PACK-FORMAT v1.0 (FROZEN) EXACTLY: the ten spec
 *  fields, in spec order, no additions. TODO guidance lives in comments
 *  (prose), never in a machine-parsed value: the UNTOUCHED file must load,
 *  list and lint as-is. */
function scaffoldYaml(slug, leaf) {
  return `# Scaffolded by \`pensieve-sdk pack.scaffold\` — a valid PACK-FORMAT v1.0 skeleton.
# TODO(you): fill in real methodology. The skeleton is VALID AS-IS (it loads,
# lists, lints and enumerates untouched), so you edit content, never format.
# docs/PACK-FORMAT.md is the frozen contract.

# TODO(you): a real human title (display-only).
name: ${leaf} (scaffolded — replace with a real human title)

# THE PATH IS THE SLUG — packs/<area>/<slug>/ is the identifier everywhere
# (pack.enable, config.yaml enabled_packs, tools.check). pack.cjs treats the
# path as authoritative; this field must equal the pack's path under packs/
# and is display/documentation-only.
slug: ${slug}

version: "1.0"

# DEFAULT applies by default to matching surfaces; DEEP is enabled explicitly
# (regulated engagements).
tier: DEFAULT

# TODO(you): your surface signals — any of api, web, gray, black, white,
# mobile, infra, cloud (from recon). Omit applies_to entirely for a
# surface-agnostic pack.
applies_to:
  - web

# TODO(you): where the methodology comes from (URL or note).
source: internal — scaffolded skeleton, replace with the methodology source

# TODO(you): license of the source material (matters when adapting
# third-party checklists).
license: internal — original content

# TODO(you): the tools this pack needs, one row per tool —
#   name|lane|kind|spec — lane A = toolbox (in the container), B = host
#   exception (ADR-013); kind = builtin | apt | pip | host-manual; spec =
#   binary or package name. The two rows below are safe examples.
tools:
  - curl|A|builtin|curl
  - jq|A|builtin|jq

checklist: checklist.md

# TODO(you): one-line usage guidance for agents.
notes: Scaffolded skeleton for ${slug} — replace the example items with real checks before use.
`;
}

/** checklist.md skeleton — the two parsed layers (table + per-ID `- test:`
 *  sections) with 2-3 obviously-placeholder example rows (ITEM-01..03) in the
 *  exact table syntax consumers parse. */
function scaffoldChecklist(slug, leaf) {
  return `# ${leaf} — engagement checklist (SCAFFOLD)

TODO(you): replace this intro and the three EXAMPLE items below with your
real methodology. The skeleton is valid as-is — \`pensieve-sdk checklist.list
--pack ${slug}\` already enumerates ITEM-01..03; rename the IDs to your scheme
(e.g. PERIM-01), keep one \`## <ID> — <title>\` section per table row, and make
every \`- test:\` row a verifiable check (name the expected evidence when it
helps). docs/PACK-FORMAT.md is the frozen contract.

| ID | Category | Status | Finding |
|----|----------|--------|---------|
| ITEM-01 | Example check lane — replace with a real category | | |
| ITEM-02 | Second example lane — delete or rename me | | |
| ITEM-03 | Third example lane — delete or rename me | | |

## ITEM-01 — Example check lane (replace with a real title)

TODO(you): write the atomic tests for this item — each row is one verifiable
check an agent runs and marks.

- test: curl -skI "https://$TARGET/" and record the security-relevant response header lines (example — replace with your real check)
- test: jq-parse the body of one deep route and record its shape (example — replace with your real check)

## ITEM-02 — Second example lane (replace with a real title)

- test: capture one baseline request/response pair through the engagement proxy and record what normal looks like (example — replace)

## ITEM-03 — Third example lane (replace with a real title)

- test: diff the baseline against one variant request and record any observable state change (example — replace)
`;
}

/** runbooks/ITEM-01/SKILL.md stub — RUNBOOK-FORMAT.md required frontmatter
 *  keys + all four body sections, so the UNTOUCHED skeleton lints clean.
 *  TODO guidance stays in body prose, never in a parsed field. */
function scaffoldRunbook(slug) {
  return `---
name: ITEM-01 — Example check lane (replace with a real title)
item: ITEM-01
description: Example runbook stub — replace with a one-line summary of what this item verifies on the target.
agents: [pensieve-tester]
pack: ${slug}
---

## Tools

curl, jq

## Steps

TODO(you): concrete, copy-pasteable commands — real flags, placeholder targets
only ($TARGET, $TOKEN_A, $TOKEN_B; never a real client host). Not prose hints.

\`\`\`sh
export PROXY=http://127.0.0.1:8080   # engagement proxy from PROJECT.md
export TS=$(date -u +%Y%m%dT%H%M%SZ)

# 1. Example probe — replace with the real procedure for ITEM-01.
curl -sk -x "$PROXY" -D "item01-headers-$TS.txt" -o /dev/null "https://$TARGET/"
\`\`\`

## Expected Evidence

TODO(you): the artifact that proves the step ran and lands in the evidence
ledger — e.g. the saved item01-headers capture plus the header lines judged.

## Pass/Fail

TODO(you): an explicit, decidable rule — e.g. FINDING if a protective control
is absent on the captured lines; PASS if it is present on every probe.
`;
}

/** learnings.md skeleton (OPTIONAL file) — the ADR-022 candidate-pool header
 *  pack.learn expects, primed so the learning loop works out of the box. */
function scaffoldLearnings(slug) {
  return `# Engagement learnings — candidate pool

TODO(you): optional file. Engagement-retrospective TTPs land here via
\`pensieve-sdk pack.learn ${slug} --item "..."\` (ADR-022); a candidate
confirmed in enough independent engagements promotes itself into the
checklist (pack.revert is the human veto). Delete this file if you don't
want the loop.

_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_
`;
}

/**
 * scaffold(primary, slug, { repo }) — generate a COMPLETE, valid-as-is pack
 * skeleton (31-02 / SCOP-02): pack.yaml (PACK-FORMAT v1.0 frozen, exactly) +
 * checklist.md (header + example item rows) + runbooks/ITEM-01/SKILL.md
 * (lint-clean RUNBOOK-FORMAT stub) + learnings.md (optional, primed).
 *
 * Default target: the USER root ($PENSIEVE_HOME/packs/<area>/<name>/) — a
 * user-made pack survives reinstalls. `repo: true` contributes into the repo
 * tree instead: an EXISTING top-level area, or custom/ (the sanctioned
 * contributor area) — never a new top-level area.
 *
 * Fail-closed BEFORE any write: a slug existing in EITHER root is refused
 * (both paths named when both — 31-01 collision semantics); the slug must
 * match the area/name shape with safe segments. HARD ACCEPTANCE, enforced at
 * mint time: the UNTOUCHED skeleton loads through the ONE resolver.
 */
function scaffold(primary, slug, { repo = false } = {}) {
  const { area, name } = parseScaffoldSlug(slug);   // shape FIRST, fail-closed
  const repoDir = repoRoot(primary);

  if (repo && area !== 'custom') {
    const areaDir = path.join(repoDir, area);
    if (!fs.existsSync(areaDir) || !fs.statSync(areaDir).isDirectory()) {
      throw new Error(
        `--repo refuses to invent a new top-level pack area: "${area}" does not exist under ${repoDir} `
        + `— scaffold under custom/ (pack.scaffold custom/${name} --repo) or an existing area`
      );
    }
  }

  // existing slug in EITHER root -> refuse (both paths named when both);
  // scaffold never overwrites, never mints a cross-root collision.
  const dirs = resolveDirs(primary, slug);
  if (dirs.length > 1) throw collisionError(slug, dirs);
  if (dirs.length === 1) {
    const e = new Error(`pack already exists: ${slug} — ${dirs[0]} (scaffold never overwrites)`);
    e.existing = { slug, path: dirs[0] };
    throw e;
  }

  const dir = path.join(repo ? repoDir : userRoot(), area, name);
  const files = {
    'pack.yaml': scaffoldYaml(slug, name),
    'checklist.md': scaffoldChecklist(slug, name),
    'runbooks/ITEM-01/SKILL.md': scaffoldRunbook(slug),
    'learnings.md': scaffoldLearnings(slug),
  };
  fs.mkdirSync(path.dirname(path.join(dir, 'runbooks/ITEM-01/SKILL.md')), { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, rel), content);
  }

  // the untouched skeleton MUST load through the ONE resolver — a scaffold
  // that ever emits an unloadable pack is a bug, not a user problem.
  load(primary, slug);
  return { slug, path: dir, root: repo ? 'repo' : 'user', files: Object.keys(files) };
}

// per-engagement pack switches (config.yaml: enabled_packs list)
function enabled(dir) {
  const cfg = paths.configFile(dir);
  const text = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
  // Format-aware read (mirrors skills.readAgentSkillsMap): flat is canonical, but
  // a fenced config.yaml still occurs when an agent_skills map was written via
  // frontmatter.set. Read either shape; writeEnabled always re-emits flat (SEED-002).
  const fenced = /^---\s*$/.test(text.split('\n')[0]);
  try {
    const list = fenced ? fm.get(text, 'enabled_packs') : (parseYaml(text) || {}).enabled_packs;
    return list || [];
  } catch {
    return [];
  }
}

function enable(dir, slug, { packsRoot } = {}) {
  // fail-closed collision (31-01 / SCOP-03): enabling an ambiguous slug is
  // refused with BOTH filesystem paths named — a user pack never silently
  // shadows built-in methodology. Refusal is not a write: enabled_packs is
  // untouched when this throws. (Unknown slugs stay permitted as before —
  // existence is load's fail-closed check, not enable's.)
  const dirs = resolveDirs(packsRoot, slug);
  if (dirs.length > 1) throw collisionError(slug, dirs);
  const list = enabled(dir);
  if (!list.includes(slug)) list.push(slug);
  writeEnabled(dir, list);
  return list;
}

function disable(dir, slug) {
  const list = enabled(dir).filter((s) => s !== slug);
  writeEnabled(dir, list);
  return list;
}

function writeEnabled(dir, list) {
  const cfg = paths.configFile(dir);
  const text = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : '';
  const obj = parseYaml(text) || {};   // flat: preserve every existing key, never fence
  obj.enabled_packs = list;
  fs.writeFileSync(cfg, fm.emitYaml(obj, 0, []).join('\n') + '\n');
}

/**
 * Learnings loop (ADR-022, M4): engagement-retrospective TTPs land in a
 * pack's candidate pool with provenance. v0.6 05-03 makes promotion
 * AUTONOMOUS: a candidate that is confirmed in enough independent engagements
 * (AUTO_PROMOTE_AFTER) promotes itself into the checklist — no human pick.
 * The human keeps a veto: pack.revert demotes a promoted learning and pulls
 * its checklist row back out. Packs are still methodology — the only auto-edit
 * is the narrow, confirmed, revertible promotion of a proven learning.
 */
// A candidate auto-promotes after this many independent confirmations.
const AUTO_PROMOTE_AFTER = 2;

function learningsFile(root, slug) { return path.join(resolveDir(root, slug), 'learnings.md'); }

function learn(root, slug, { item, source = '' } = {}) {
  const dir = resolveDir(root, slug);   // multi-root: user-root packs learn too (31-01)
  if (!item || !String(item).trim()) throw new Error('learning requires an item (--item "text")');
  const file = learningsFile(root, slug);
  const lines = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').split('\n')
    : ['# Engagement learnings — candidate pool', '', '_appended by pensieve-sdk pack.learn; promoted into the checklist by the pack author (ADR-022)_', ''];
  const n = lines.filter((l) => /^- L-\d+/.test(l)).length + 1;
  const id = `L-${String(n).padStart(3, '0')}`;
  lines.push(`- ${id} [candidate] (${new Date().toISOString().slice(0, 10)}${source ? `, ${source}` : ''}) ${String(item).trim()}`);
  fs.writeFileSync(file, lines.join('\n'));
  return { id, status: 'candidate', pack: slug };
}

function learnings(root, slug) {
  const file = learningsFile(root, slug);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const out = [];
  let cur = null;
  for (const l of lines) {
    const m = l.match(/^- (L-\d+) \[(candidate|promoted|rejected)\] \(([^)]*)\) (.*)$/);
    if (m) {
      cur = { id: m[1], status: m[2], meta: m[3], item: m[4], confirmations: [] };
      out.push(cur);
      continue;
    }
    if (/^- L-\d+/.test(l)) { cur = { raw: l }; out.push(cur); continue; }
    // confirmation sub-bullet under a learning: "  - confirmed by <eng> on <date>"
    const c = l.match(/^\s+- confirmed by (\S+) on (\S+)/);
    if (c && cur && !cur.raw) cur.confirmations.push({ by: c[1], on: c[2] });
  }
  return out;
}

function promote(root, slug, id) {
  const learning = learnings(root, slug).find((x) => x.id === id && !x.raw);
  if (!learning) throw new Error(`learning not found: ${id}`);
  if (learning.status !== 'candidate') throw new Error(`only candidates can be promoted (${id} is ${learning.status})`);
  const checklist = path.join(resolveDir(root, slug), 'checklist.md');
  if (!fs.existsSync(checklist)) throw new Error(`checklist missing for ${slug}`);
  let text = fs.readFileSync(checklist, 'utf8');
  const heading = '## Engagement learnings';
  const row = `- test: ${learning.item}`;
  if (text.includes(heading)) {
    // append after the last existing test row in the section (chronological)
    const lines = text.split('\n');
    const start = lines.indexOf(heading);
    let last = start;
    for (let i = start + 1; i < lines.length && i < start + 60; i++) {
      if (lines[i].startsWith('- test:')) last = i;
      else if (lines[i].startsWith('## ')) break;
    }
    lines.splice(last + 1, 0, row);
    text = lines.join('\n');
  } else {
    text = text.replace(/\s*$/, '\n') + `\n${heading}\n\n${row}\n`;
  }
  fs.writeFileSync(checklist, text);
  const file = learningsFile(root, slug);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n')
    .map((ln) => (ln.startsWith(`- ${id} [candidate]`) ? ln.replace(`- ${id} [candidate]`, `- ${id} [promoted]`) : ln))
    .join('\n'));
  return { id, status: 'promoted', slug };
}

/**
 * confirm(root, slug, id, {by, note}) — the autonomous half of the loop. The
 * agent calls this when it has APPLIED a candidate learning in an engagement
 * and it worked (validated). Each call records provenance as a sub-bullet under
 * the learning. When independent confirmations reach AUTO_PROMOTE_AFTER the
 * candidate promotes itself (reuses promote's checklist injection) — no human
 * pick. The human veto (revert) is always available afterwards.
 */
function confirm(root, slug, id, { by = '', note = '' } = {}) {
  const file = learningsFile(root, slug);
  if (!fs.existsSync(file)) throw new Error(`no learnings for ${slug}`);
  const learning = learnings(root, slug).find((x) => x.id === id && !x.raw);
  if (!learning) throw new Error(`learning not found: ${id}`);
  if (learning.status !== 'candidate') throw new Error(`only candidates accrue confirmations (${id} is ${learning.status})`);
  const when = new Date().toISOString().slice(0, 10);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const idx = lines.findIndex((l) => l.startsWith(`- ${id} [`));
  if (idx === -1) throw new Error(`learning line not found: ${id}`);
  // insert after the learning line and any existing confirmation sub-bullets
  let insertAt = idx + 1;
  while (insertAt < lines.length && /^\s+- /.test(lines[insertAt])) insertAt++;
  lines.splice(insertAt, 0, `  - confirmed by ${by || 'engagement'} on ${when}${note ? ` — ${note}` : ''}`);
  fs.writeFileSync(file, lines.join('\n'));

  const confirmations = (learning.confirmations || []).length + 1;
  if (confirmations >= AUTO_PROMOTE_AFTER) {
    const r = promote(root, slug, id);   // reuse the existing checklist injection
    return { id, status: 'promoted', slug, confirmations, auto: true, threshold: AUTO_PROMOTE_AFTER };
  }
  return { id, status: 'candidate', slug, confirmations, auto: false, needed: AUTO_PROMOTE_AFTER };
}

/**
 * revert(root, slug, id) — the human veto. Demotes a promoted learning back to
 * a candidate and removes the checklist row that promote/auto-promotion added.
 * Deliberately the ONLY way to undo a promotion (keeps packs methodology-safe).
 */
function revert(root, slug, id) {
  const learning = learnings(root, slug).find((x) => x.id === id && !x.raw);
  if (!learning) throw new Error(`learning not found: ${id}`);
  if (learning.status !== 'promoted') throw new Error(`only promoted learnings can be reverted (${id} is ${learning.status})`);
  const checklist = path.join(resolveDir(root, slug), 'checklist.md');
  if (fs.existsSync(checklist)) {
    const row = `- test: ${learning.item}`;
    const kept = fs.readFileSync(checklist, 'utf8').split('\n').filter((l) => l.trim() !== row.trim());
    fs.writeFileSync(checklist, kept.join('\n'));
  }
  const file = learningsFile(root, slug);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n')
    .map((ln) => (ln.startsWith(`- ${id} [promoted]`) ? ln.replace(`- ${id} [promoted]`, `- ${id} [candidate]`) : ln))
    .join('\n'));
  return { id, status: 'candidate', slug, veto: true };
}

module.exports = {
  // the ONE multi-root resolver (31-01 / SCOP-03) — every consumer routes here
  roots, repoRoot, userRoot, resolveDirs, resolveDir, collisionError,
  load, list, ingest, parseChecklist, enabled, enable, disable,
  learn, learnings, promote, confirm, revert, AUTO_PROMOTE_AFTER,
  // authoring half (31-02 / SCOP-02): skeleton generation, valid as-is
  scaffold,
};
