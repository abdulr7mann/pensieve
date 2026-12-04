'use strict';
/**
 * skills.cjs — agent-skills resolver + path confinement (Phase 8, SKILL-01/02/03).
 *
 * Resolves an agent's runbooks from the engagement's ACTIVE methodology packs
 * (PRIMARY, SKILL-03) plus an optional `agent_skills` config map (SECONDARY,
 * SKILL-02), confines every path to a base dir (realpath, symlink-safe), and
 * emits a verbatim <agent_skills> text block for a spawn prompt to embed raw.
 *
 * Every return is { data: <string>, format: 'text' } — INCLUDING the empty case —
 * so the CLI writes a raw (possibly empty) line, never a JSON envelope. On a fresh
 * repo (no runbooks, no config map) the correct end state is an empty block, no error.
 *
 * ponytail scope (Phase 8): lists ALL runbooks under active packs. Per-agent
 * filtering WITHIN a pack is deferred to the Phase-9 runbook schema (runbook
 * frontmatter will declare agent applicability); wire the filter when it exists.
 *
 * Zero-dependency: node: builtins + local lib only. lib/security.cjs is REDACTION,
 * NOT confinement — intentionally not used here. config.cjs SCHEMA is untouched;
 * the agent_skills map is read format-aware (flat vs fenced) directly, never via
 * config.load (whose flat/fenced bug is a separate seed, out of scope here).
 */

const { existsSync, realpathSync, readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { sep, resolve, join } = path;
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');
const pack = require('./pack.cjs');
const { parseYaml } = fm;

const EMPTY = { data: '', format: 'text' };

/**
 * Resolve `target` against `baseDir` and reject (return null) anything that
 * escapes the base — including via symlink (realpath-resolved). Returns null on
 * any error. The confinement primitive PENSIEVE lacked (security.cjs is redaction).
 */
function resolveWithinBase(target, baseDir) {
  try {
    const resolvedBase = existsSync(baseDir) ? realpathSync(baseDir) : resolve(baseDir);
    const abs = resolve(resolvedBase, target);
    const resolvedTarget = existsSync(abs) ? realpathSync(abs) : abs;
    const baseWithSep = resolvedBase.endsWith(sep) ? resolvedBase : resolvedBase + sep;
    if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(baseWithSep)) return null;
    return resolvedTarget;
  } catch {
    return null;
  }
}

function warn(msg) {
  process.stderr.write(`[agent-skills] WARNING: ${msg}\n`);
}

/**
 * Format-aware read of the agent_skills map. config.yaml exists in TWO shapes:
 *   flat   (no leading ---): parseYaml(text).agent_skills  (fm.get misses it)
 *   fenced (leading ---):    fm.get(text, 'agent_skills')  (parseYaml throws on ---)
 * The fenced shape is the normal SKILL-03 precondition (packs enabled). Each
 * branch degrades to undefined on any throw — never propagates.
 */
function readAgentSkillsMap(engagementDir) {
  let text;
  try {
    text = readFileSync(paths.configFile(engagementDir), 'utf8');
  } catch {
    return undefined;
  }
  const fenced = /^---\s*$/.test(text.split('\n')[0]);
  if (fenced) {
    try { return fm.get(text, 'agent_skills'); } catch { return undefined; }
  }
  try { return parseYaml(text).agent_skills; } catch { return undefined; }
}

// frontmatter.cjs has no flow-collection support, so an inline-flow `agents: [a, b]`
// comes back as the STRING "[a, b]" (not an array). Normalize to an array for
// membership testing; anything unrecognised -> [] (fail-closed, excludes the runbook).
function normalizeAgents(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean);
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s.startsWith('[') || !s.endsWith(']')) return [];
    return s.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
  }
  return [];
}

// PRIMARY (SKILL-03): runbooks under the engagement's active methodology packs.
// Multi-root (31-01 / SCOP-03): each enabled slug resolves through pack's ONE
// resolver — a USER-root pack's runbooks flow identically. A colliding slug
// (both roots) injects NOTHING (fail-closed: ambiguity is never picked from)
// and warns with both paths; agentSkills still never throws.
// Agent-aware (INJECT-01): include a runbook only when `agent` is listed in its
// `agents:` frontmatter. Absent/empty/malformed agents -> excluded (fail-closed).
function packRunbookRefs(engagementDir, packsRoot, agent) {
  const refs = [];
  let slugs;
  try {
    slugs = pack.enabled(engagementDir); // fenced/flat-safe inside pack.cjs; guard anyway
  } catch {
    return refs;
  }
  for (const slug of slugs || []) {
    let dirs = [];
    try {
      dirs = pack.resolveDirs(packsRoot, slug);
    } catch {
      dirs = []; // unreadable root -> no runbooks from this slug (fail-closed)
    }
    if (dirs.length > 1) {
      warn(`pack slug "${slug}" collides across pack roots — runbooks skipped: ${dirs.join(' and ')}`);
      continue;
    }
    for (const dir of dirs) {
      const runbooksDir = join(dir, 'runbooks');
      let entries;
      try {
        entries = readdirSync(runbooksDir, { withFileTypes: true });
      } catch {
        continue; // runbooks dir absent (fresh-repo case) -> correct empty result
      }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const skillMd = join(runbooksDir, e.name, 'SKILL.md');
        // confinement against the pack's OWN resolved dir (inside its root)
        const confined = resolveWithinBase(skillMd, dir);
        if (!confined || !existsSync(confined)) continue;
        // T-10-02/T-10-03: read+parse+normalize per runbook, fail-closed on any throw.
        let agents;
        try {
          agents = normalizeAgents(fm.parse(readFileSync(confined, 'utf8')).data.agents);
        } catch {
          continue; // malformed runbook -> skip, never abort the brief
        }
        if (!agents.includes(agent)) continue;
        refs.push(`${slug}/runbooks/${e.name}/SKILL.md`); // same shape as path.relative(packsRoot, …)
      }
    }
  }
  return refs;
}

// SECONDARY (SKILL-02): operator-authored config map, confined to engagementDir.
function configMapRefs(agent, engagementDir) {
  const refs = [];
  const map = readAgentSkillsMap(engagementDir);
  if (!map || typeof map !== 'object') return refs;
  const raw = map[agent];
  let entries;
  if (typeof raw === 'string') entries = [raw];
  else if (Array.isArray(raw)) entries = raw;
  else return refs;
  for (const entry of entries) {
    if (typeof entry !== 'string') continue;
    if (!resolveWithinBase(entry, engagementDir)) {
      warn(`"${entry}" escapes engagement root — skipping`);
      continue;
    }
    if (!existsSync(join(engagementDir, entry, 'SKILL.md'))) {
      warn(`skill not found at "${entry}/SKILL.md" — skipping`);
      continue;
    }
    refs.push(`${entry}/SKILL.md`);
  }
  return refs;
}

/**
 * Resolve + emit the <agent_skills> block for `agent`. Always returns
 * { data: <string>, format: 'text' }. Never throws.
 */
function agentSkills(agent, engagementDir, options = {}) {
  const name = String(agent || '').trim();
  if (!name) return EMPTY;
  // WARNING 1: guard before pack.enabled/paths.configFile — they path.join(undefined,…) throws.
  if (!engagementDir) return EMPTY;
  const packsRoot = options.packsRoot;

  const refs = [];
  if (packsRoot) refs.push(...packRunbookRefs(engagementDir, packsRoot, name));
  refs.push(...configMapRefs(name, engagementDir));

  if (refs.length === 0) return EMPTY;
  const lines = refs.map((r) => `- @${r}`).join('\n');
  return {
    data: `<agent_skills>\nRead these runbooks:\n${lines}\n</agent_skills>`,
    format: 'text',
  };
}

module.exports = { agentSkills, resolveWithinBase };
