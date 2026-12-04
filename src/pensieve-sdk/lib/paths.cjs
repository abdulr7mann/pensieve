'use strict';
/**
 * paths.cjs — single source of truth for the engagement layout (v0.6, plan 01-01).
 * The .pentest/ layer is eliminated: STATE.md, SCOPE.md, ROE.md, PROJECT.md,
 * ACCOUNTS.md, ATTACK-SURFACE.md, config.yaml and the findings/, evidence/,
 * recon/, plans/, runs/, report/, research/, env/ dirs all live DIRECTLY at
 * the engagement root. Every sdk module resolves engagement-relative paths
 * through here — the layout is defined exactly once.
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

/**
 * $PENSIEVE_HOME (31-01 / SCOP-03): env override respected exactly as the rest
 * of the SDK resolves it (state.cjs registry, target.cjs profiles — same
 * expression, now defined once here for home-level layout, incl. the USER
 * pack root). Default ~/.pensieve.
 */
function pensieveHome() {
  return process.env.PENSIEVE_HOME
    || process.env.STRIKE_HOME /* legacy pre-rename override */
    || (fs.existsSync(path.join(os.homedir(), '.pensieve'))
        ? path.join(os.homedir(), '.pensieve')
        : path.join(os.homedir(), '.strike') /* legacy install fallback */);
}

/** root-level files every engagement carries (init skeleton set) */
const ROOT_FILES = ['STATE.md', 'SCOPE.md', 'ROE.md', 'PROJECT.md', 'ACCOUNTS.md', 'ATTACK-SURFACE.md', 'config.yaml'];

/** directories init creates (evidence/raw is intentionally nested) */
const DIRS = ['recon', 'plans', 'findings', 'evidence/raw', 'research', 'report', 'runs'];

/** resolve engagement-relative segments against the engagement root */
function resolve(root, ...segments) {
  return path.join(root, ...segments);
}

const stateFile = (root) => resolve(root, 'STATE.md');
const scopeFile = (root) => resolve(root, 'SCOPE.md');
const projectFile = (root) => resolve(root, 'PROJECT.md');
const accountsFile = (root) => resolve(root, 'ACCOUNTS.md');
const configFile = (root) => resolve(root, 'config.yaml');
const continueHereFile = (root) => resolve(root, 'continue-here.md');
const retrospectiveFile = (root) => resolve(root, 'RETROSPECTIVE.md');

const findingsDir = (root) => resolve(root, 'findings');
const findingsIndex = (root) => resolve(root, 'findings', 'INDEX.md');
const evidenceDir = (root) => resolve(root, 'evidence');
const evidenceRawDir = (root) => resolve(root, 'evidence', 'raw');
const evidenceIndex = (root) => resolve(root, 'evidence', 'INDEX.md');
const reconDir = (root) => resolve(root, 'recon');
const reconSurfaceFile = (root) => resolve(root, 'recon', 'surface.json');
const plansDir = (root) => resolve(root, 'plans');
const runsDir = (root) => resolve(root, 'runs');
const reportDir = (root) => resolve(root, 'report');
const researchDir = (root) => resolve(root, 'research');
const envDir = (root) => resolve(root, 'env');

// ---- attack graph (ADR-025) ----
const surfaceDir = (root) => resolve(root, 'surface');
const graphFile = (root) => resolve(root, 'surface', 'graph.json');
const attackGraphMdFile = (root) => resolve(root, 'surface', 'ATTACK-GRAPH.md');

module.exports = {
  ROOT_FILES, DIRS, resolve, pensieveHome,
  stateFile, scopeFile, projectFile, accountsFile, configFile,
  continueHereFile, retrospectiveFile,
  findingsDir, findingsIndex, evidenceDir, evidenceRawDir, evidenceIndex,
  reconDir, reconSurfaceFile, plansDir, runsDir, reportDir, researchDir, envDir,
  surfaceDir, graphFile, attackGraphMdFile,
};
