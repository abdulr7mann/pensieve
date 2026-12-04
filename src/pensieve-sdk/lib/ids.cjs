'use strict';
/**
 * ids.cjs — engagement/finding ID generation and validation (ADR-006).
 * Format: <client>-<target>-YYYYMMDD (lowercase slug). Findings: F-NNN.
 */

const path = require('node:path');

function slug(s) {
  return String(s)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')   // strip diacritics
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

function yyyymmdd(date) {
  const d = date || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function engagementId(client, target, date) {
  return `${slug(client)}-${slug(target)}-${yyyymmdd(date)}`;
}

const ENGAGEMENT_ID_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?-[0-9]{8}$/;
function validateEngagementId(id) {
  return ENGAGEMENT_ID_RE.test(String(id || ''));
}

function findingId(seq) {
  return `F-${String(seq).padStart(3, '0')}`;
}

const FINDING_ID_RE = /^F-(\d{3,})$/;
function nextFindingSeq(existingIds) {
  let max = 0;
  for (const id of existingIds || []) {
    const m = FINDING_ID_RE.exec(String(id));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

/**
 * composeProjectName(engagementDir) — THE docker compose project name for an
 * engagement (v0.6 01-02, brief 1.8): ONE derivation, shared by
 * env.renderCompose (emits it) and bin findContainer (matches containers
 * with it) so the two can never drift. Compose project names allow
 * [a-z0-9_-] and must be lowercase — underscores are kept here (unlike
 * slug(), which is for engagement ids).
 */
function composeProjectName(engagementDir) {
  const base = path.basename(String(engagementDir || ''));
  return 'pensieve-' + base.toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

module.exports = { engagementId, findingId, validateEngagementId, nextFindingSeq, composeProjectName };
