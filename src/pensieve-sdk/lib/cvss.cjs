'use strict';
/**
 * cvss.cjs — deterministic CVSS scoring (ADR-011).
 * The LLM proposes the VECTOR; this module computes score + band. Never LLM math.
 * 3.1: direct spec implementation. 4.0: vendored official calculator
 * (lib/vendor/cvss40.js — FIRST.ORG/Red Hat, BSD-2-Clause, license in repo).
 */

const { CVSS40 } = require('./vendor/cvss40.js');

function severityBand(score) {
  if (score === 0) return 'None';
  if (score < 4.0) return 'Low';
  if (score < 7.0) return 'Medium';
  if (score < 9.0) return 'High';
  return 'Critical';
}

/* ---------------- CVSS 3.1 ---------------- */

const V31 = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  PR: { N: 0.85, L: { U: 0.62, C: 0.68 }, H: { U: 0.27, C: 0.5 } },
  UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
};

function roundup31(x) {
  // official roundup: integer arithmetic to avoid float drift
  const i = Math.round(x * 100000);
  if (i % 10000 === 0) return i / 100000;
  return (Math.floor(i / 10000) + 1) / 10;
}

function score31(vector) {
  const parts = vector.split('/');
  if (parts[0] !== 'CVSS:3.1') throw new Error(`invalid CVSS 3.1 vector: ${vector}`);
  const m = {};
  for (const kv of parts.slice(1)) {
    const [k, v] = kv.split(':');
    m[k] = v;
  }
  for (const req of ['AV', 'AC', 'PR', 'UI', 'S', 'C', 'I', 'A']) {
    if (!(req in m)) throw new Error(`CVSS 3.1 vector missing metric ${req}`);
  }
  const scope = m.S;
  if (!['U', 'C'].includes(scope)) throw new Error(`invalid S value: ${m.S}`);
  const pr = V31.PR[m.PR];
  const prVal = typeof pr === 'object' ? pr[scope] : pr;
  if (prVal === undefined) throw new Error(`invalid PR value: ${m.PR}`);

  const c = V31.CIA[m.C], i = V31.CIA[m.I], a = V31.CIA[m.A];
  if ([c, i, a].some((v) => v === undefined)) throw new Error('invalid C/I/A value');

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = scope === 'U'
    ? 6.42 * iss
    : 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15);
  const exploitability = 8.22 * V31.AV[m.AV] * V31.AC[m.AC] * prVal * V31.UI[m.UI];

  if (impact <= 0) return 0.0;
  const base = scope === 'U'
    ? roundup31(Math.min(impact + exploitability, 10))
    : roundup31(Math.min(1.08 * (impact + exploitability), 10));
  return base;
}

/* ---------------- CVSS 4.0 ---------------- */

function score40(vector) {
  try {
    return new CVSS40(vector).calculateScore();
  } catch (e) {
    throw new Error(`invalid CVSS 4.0 vector: ${e.message}`);
  }
}

/* ---------------- dispatch ---------------- */

function score(vector) {
  const v = String(vector || '').trim();
  let version, base;
  if (v.startsWith('CVSS:3.1/')) { version = '3.1'; base = score31(v); }
  else if (v.startsWith('CVSS:4.0/')) { version = '4.0'; base = score40(v); }
  else throw new Error(`unsupported or invalid CVSS vector: ${v || '(empty)'}`);
  const rounded = Math.round(base * 10) / 10;
  return { version, score: rounded, severity: severityBand(rounded) };
}

module.exports = { score, severityBand };
