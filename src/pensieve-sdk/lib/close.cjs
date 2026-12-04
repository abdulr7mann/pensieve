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

function close(dir, { note = '' } = {}) {
  const status = state.readStatus(dir);
  if (!['delivered', 'retesting'].includes(status)) {
    throw new Error(`close requires status delivered|retesting (current: ${status}) — finish the loop first`);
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
  };
  fs.mkdirSync(state.pensieveHome(), { recursive: true });
  fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n');

  state.setStatus(dir, 'closed');
  return { closed: id, retrospective: file, findings: reg[id].findings };
}

module.exports = { close };
