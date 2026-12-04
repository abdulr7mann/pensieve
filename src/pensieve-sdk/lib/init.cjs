'use strict';
/**
 * init.cjs — engagement scaffolding (ADR-006).
 * Creates <cwd>/<id>/ with the full FLAT layout: skeleton files and dirs live
 * directly at the engagement root (the .pentest/ layer is gone, v0.6 01-01).
 * The rich templates/ directory (repo) overrides these skeletons at install time;
 * the sdk stays self-contained so `pensieve-sdk init` always works.
 */

const fs = require('node:fs');
const path = require('node:path');
const { engagementId } = require('./ids.cjs');
const config = require('./config.cjs');
const state = require('./state.cjs');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');

/**
 * REACH-04 (v1.1): the SCOPE.md asset line carries the HOST only (the
 * scope parser rejects scheme-prefixed tokens). Accepts a URL, host[:port],
 * or bare host and returns the hostname.
 */
function extractTargetHost(target) {
  const t = String(target || '').trim();
  try { return new URL(t).hostname || t; } catch { /* not a full URL */ }
  const m = /^([A-Za-z0-9.-]+)(?::\d+)?/.exec(t);
  return m ? m[1] : t;
}

function skeletons(id, client, target, methodology) {
  const today = new Date().toISOString().slice(0, 10);
  // REACH-04 (v1.1): the skeleton asset line must be the CANONICAL parser
  // form from day one — the ai-approve gate rejected the old scheme-prefixed
  // skeleton line twice in the live walkthrough (2026-12-04). HOST only,
  // single line, ports in the parenthetical.
  const targetHostOnly = extractTargetHost(target);
  return {
    'PROJECT.md': `# ${id}\n\n- Client: ${client}\n- Primary target: ${target}\n- Methodology: ${methodology}\n- Created: ${today}\n\n_Engagement overview, objectives, constraints._\n`,
    'SCOPE.md': `# Scope — ${id}\n\n## In Scope\n\n- AST-001 ${targetHostOnly} (primary target, ports 80,443)\n\n## Out of Scope\n\n- _to be confirmed at /pensieve-scope checkpoint_\n`,
    'ROE.md': `# Rules of Engagement — ${id}\n\n_Authorization reference, allowed techniques, blackout windows, emergency contacts._\n\n## Layer notes (from spike 001)\n\nThe scope-guard hook sees command text only; redirects/CNAME chains are\nenforced at the network layer (squid sees the real destination).\nRaw-socket scanning lanes are deferred (M2); web/API tooling runs proxied.\n`,
    'STATE.md': fm.stringify({ status: 'initialized', engagement: id, methodology, updated: today },
      `\n## Phase Notes\n\n_engagement initialized; awaiting /pensieve-scope_\n`),
    'ATTACK-SURFACE.md': `# Attack Surface — ${id}\n\n_pending /pensieve-recon_ \n`,
    'ACCOUNTS.md': `# Accounts — ${id}\n\n| Account | Role | Source | Created by | Status |\n|---------|------|--------|------------|--------|\n\n_provided credentials and self-provisioned test accounts (ADR-010)_\n`,
    // Phase 23 (VAULT-01): the credential vault lives at <engagement>/.env —
    // a 0600 JSON slot file the SDK writes atomically. The scaffold ships a
    // .gitignore entry for it from day one so the vault NEVER lands in git,
    // even when the engagement root sits inside a repository.
    '.gitignore': '# Engagement-local secrets — never commit\n.env\n',
    // methodology is per-engagement metadata: override the schema default
    // with the value the operator gave at /pensieve-new-engagement (VIZ-05).
    'config.yaml': Object.entries({ ...config.defaults(), methodology }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n',
  };
}

function initEngagement({ client, target, methodology = 'web', cwd, date }) {
  if (!client || !target) throw new Error('init requires client and target');
  if (typeof methodology !== 'string' || !methodology.trim()) {
    throw new Error('init requires a non-empty methodology (e.g. web, api) — it is engagement metadata (VIZ-05)');
  }
  methodology = methodology.trim();
  const id = engagementId(client, target, date);
  const root = path.resolve(cwd || process.cwd());
  const engPath = path.join(root, id);
  if (fs.existsSync(engPath)) throw new Error(`engagement dir already exists: ${engPath}`);

  fs.mkdirSync(engPath, { recursive: true });
  for (const d of paths.DIRS) fs.mkdirSync(paths.resolve(engPath, d), { recursive: true });
  for (const [name, content] of Object.entries(skeletons(id, client, target, methodology))) {
    fs.writeFileSync(paths.resolve(engPath, name), content);
  }
  fs.writeFileSync(paths.findingsIndex(engPath), '# Findings Index\n\n_(empty)_\n');
  fs.writeFileSync(paths.evidenceIndex(engPath), '# Evidence Index (JSONL — one record per line)\n');

  state.register(engPath, id);
  return { id, path: engPath, methodology };
}

module.exports = { initEngagement };
