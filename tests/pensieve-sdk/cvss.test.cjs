'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const cvss = require('../../src/pensieve-sdk/lib/cvss.cjs');

test('severityBand maps score ranges to bands', () => {
  assert.equal(cvss.severityBand(0.0), 'None');
  assert.equal(cvss.severityBand(0.1), 'Low');
  assert.equal(cvss.severityBand(3.9), 'Low');
  assert.equal(cvss.severityBand(4.0), 'Medium');
  assert.equal(cvss.severityBand(6.9), 'Medium');
  assert.equal(cvss.severityBand(7.0), 'High');
  assert.equal(cvss.severityBand(8.9), 'High');
  assert.equal(cvss.severityBand(9.0), 'Critical');
  assert.equal(cvss.severityBand(10.0), 'Critical');
});

test('CVSS 3.1: full-impact network vector scores 9.8 Critical', () => {
  const r = cvss.score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H');
  assert.equal(r.version, '3.1');
  assert.equal(r.score, 9.8);
  assert.equal(r.severity, 'Critical');
});

test('CVSS 3.1: scope-changed full impact scores 10.0', () => {
  assert.equal(cvss.score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H').score, 10.0);
});

test('CVSS 3.1: confidentiality-only scores 7.5 High', () => {
  const r = cvss.score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N');
  assert.equal(r.score, 7.5);
  assert.equal(r.severity, 'High');
});

test('CVSS 3.1: no impact scores 0.0 None', () => {
  const r = cvss.score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N');
  assert.equal(r.score, 0.0);
  assert.equal(r.severity, 'None');
});

test('CVSS 3.1: PR:H under changed scope uses the changed weight', () => {
  // hand-verified against the spec: expl=0.6167, impact=2.7267,
  // base=roundup(1.08*3.3434)=3.7 (PR:H counts 0.5 not 0.27 when S:C)
  const r = cvss.score('CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:C/C:L/I:L/A:N');
  assert.equal(r.score, 3.7);
});

test('CVSS 4.0: full-impact vector scores 10.0 Critical (official calc)', () => {
  const r = cvss.score('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H');
  assert.equal(r.version, '4.0');
  assert.equal(r.score, 10.0);
  assert.equal(r.severity, 'Critical');
});

test('CVSS 4.0: medium/low/none pinned to official calculator values', () => {
  assert.equal(cvss.score('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N').score, 6.9);
  assert.equal(cvss.score('CVSS:4.0/AV:N/AC:H/AT:P/PR:H/UI:P/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N').score, 2.0);
  assert.equal(cvss.score('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N').score, 0.0);
});

test('malformed vectors throw with a clear message', () => {
  assert.throws(() => cvss.score('CVSS:9.9/AV:N'), /unsupported|invalid/i);
  assert.throws(() => cvss.score('not a vector'), /unsupported|invalid/i);
  assert.throws(() => cvss.score(''), /unsupported|invalid/i);
});
