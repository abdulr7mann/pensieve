'use strict';
/**
 * close.cjs — engagement close-out (ADR-021, M3).
 *
 * Close is a gated archival step, not "stop touching it": requires a
 * delivered|retesting status and an intact evidence chain, brings the
 * engagement stack down (idempotent), writes the RETROSPECTIVE skeleton
 * (whose "learnings → pack candidates" section feeds pack updates), stamps
 * the registry, and moves STATE to closed.
 */

const fs = require('node:fs');
const path = require('node:path');
const state = require('./state.cjs');
const evidence = require('./evidence.cjs');
const findings = require('./findings.cjs');
const env = require('./env.cjs');
const paths = require('./paths.cjs');
const liveness = require('./liveness.cjs');

// REACH-03 (v1.1): early close reasons. `completed` keeps the delivered|retesting
// gate byte-identical; the early reasons close from ANY status but are
// owner-gated (--by, --note) and `unreachable` additionally requires an
// evidence-backed recon/LIVENESS.md verdict — the risk_accepted precedent
// (owner-gated terminal transitions carry their authority on the verb).
const EARLY_REASONS = new Set(['unreachable', 'withdrawn', 'owner-abort']);

function close(dir, { note = '', reason = 'completed', by = '' } = {}) {
  const status = state.readStatus(dir);
  if (status === 'closed') {
    throw new Error('engagement is already closed');
  }
  let closeReason = 'completed';
  if (reason === 'completed') {
    if (!['delivered', 'retesting'].includes(status)) {
      throw new Error(
        `close requires status delivered|retesting (current: ${status}) — finish the loop first, `
        + 'or close early with --reason unreachable|withdrawn|owner-abort --by <name>'
      );
    }
  } else {
    if (!EARLY_REASONS.has(reason)) {
      throw new Error(`unknown close reason: ${reason} (accepted: completed, unreachable, withdrawn, owner-abort)`);
    }
    if (!String(by || '').trim()) {
      throw new Error(`early close (reason: ${reason}) is owner-gated — pass --by <name> (and --note <why>)`);
    }
    if (reason === 'unreachable') {
      const liv = liveness.readLiveness(dir);
      if (liv.verdict !== 'unreachable') {
        throw new Error(
          `close --reason unreachable refused: recon/LIVENESS.md verdict is '${liv.verdict}' — the target answered; `
          + 'use the normal loop or a different reason'
        );
      }
      for (const eid of liv.evidence) {
        const v = evidence.verify(dir, eid);
        if (!v.ok) {
          throw new Error(`liveness evidence ${eid} does not verify (${v.reason}) — refusing unreachable close`);
        }
      }
    }
    closeReason = reason;
  }
  const chain = evidence.verifyChain(dir);
  if (!chain.ok) {
    throw new Error(`evidence chain broken — close refused (ADR-016): ${chain.reason || `broken at seq ${chain.broken_at}`}`);
  }
  try { env.down(dir); } catch { /* stack already down or never up — close must not fail on it */ }

  const id = path.basename(dir);
  const g = findings.gate(dir);
  const rows = findings.list(dir);
  const retested = rows.filter((r) => r.status.startsWith('retested'));
  const file = paths.retrospectiveFile(dir);
  fs.writeFileSync(file, [
    `# Retrospective — ${id}`,
    '',
    `Closed: ${new Date().toISOString()}`,
    `Findings: ${g.validated.length} validated, ${g.rejected.length} rejected, ${retested.length} retested (${retested.filter((r) => r.status === 'retested_pass').length} fix-verified)`,
    closeReason !== 'completed' ? `Close reason: ${closeReason} (early close — by ${by})` : '',
    note ? `Close note: ${note}` : '',
    '',
    '## Objectives — met?',
    '',
    '_TODO: human/agent — one paragraph vs PROJECT.md objectives._',
    '',
    '## What worked',
    '',
    '_TODO_',
    '',
    '## What did not (incl. live findings / tooling defects)',
    '',
    '_TODO_',
    '',
    '## Learnings → pack candidates',
    '',
    '_TODO: TTPs/checklist rows worth folding back into packs (M4 learnings',
    'loop input — write them as pack-ready candidate items, not prose)._',
    '',
  ].filter((l) => l !== '').join('\n'));

  // registry stamp
  const regFile = path.join(state.pensieveHome(), 'engagements.json');
  let reg = {};
  try { reg = JSON.parse(fs.readFileSync(regFile, 'utf8')); } catch { /* empty */ }
  reg[id] = {
    ...(reg[id] || { id, path: dir }),
    closed_at: new Date().toISOString(),
    findings: { validated: g.validated.length, rejected: g.rejected.length, retested: retested.length },
    ...(closeReason !== 'completed' ? { close_reason: closeReason } : {}),
  };
  fs.mkdirSync(state.pensieveHome(), { recursive: true });
  fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n');

  state.setStatus(dir, 'closed', { closeReason });
  if (String(by || '').trim()) {
    const sf = paths.stateFile(dir);
    let st = fs.readFileSync(sf, 'utf8');
    st = fmSet(st, 'closed_by', by.trim());
    if (note) st = fmSet(st, 'close_note', note);
    fs.writeFileSync(sf, st);
  }
  return { closed: id, retrospective: file, findings: reg[id].findings, ...(closeReason !== 'completed' ? { close_reason: closeReason } : {}) };
}

// frontmatter helper (avoids a require cycle: frontmatter.cjs is state-free)
const fmSet = (text, key, value) => {
  const { parse, set } = require('./frontmatter.cjs');
  return set(text, key, value);
};

module.exports = { close };
