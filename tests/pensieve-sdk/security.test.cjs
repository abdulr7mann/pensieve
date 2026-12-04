'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { sanitizeError, sanitizeText } = require('../../src/pensieve-sdk/lib/security.cjs');

test('sanitizeError strips absolute paths from messages', () => {
  const err = new Error('ENOENT: no such file, open /etc/shadow or /home/abdulr7man/.env');
  const out = sanitizeError(err);
  assert.ok(!out.includes('/etc/shadow'), `leaked path in: ${out}`);
  assert.ok(!out.includes('/home/abdulr7man'), `leaked home path in: ${out}`);
  assert.match(out, /\[path\]/);
});

test('sanitizeError redacts bearer tokens and api-key-shaped strings', () => {
  const err = new Error('request failed: Authorization: Bearer sk-abc123def456ghi789jkl token=ghp_0123456789abcdefghij');
  const out = sanitizeError(err);
  assert.ok(!out.includes('sk-abc123def456ghi789jkl'), `leaked key in: ${out}`);
  assert.ok(!out.includes('ghp_0123456789abcdefghij'), `leaked token in: ${out}`);
  assert.match(out, /\[redacted\]/i);
});

test('sanitizeError returns friendly text for known error codes', () => {
  const err = new Error('spawn docker ENOENT');
  err.code = 'ENOENT';
  const out = sanitizeError(err);
  assert.match(out, /not found/i);
});

test('sanitizeError truncates very long messages', () => {
  const err = new Error('x'.repeat(5000));
  const out = sanitizeError(err);
  assert.ok(out.length <= 320, `expected <=320 chars, got ${out.length}`);
});

test('sanitizeError handles non-Error input (string, object, null)', () => {
  assert.equal(typeof sanitizeError('plain string failure'), 'string');
  assert.equal(typeof sanitizeError({ weird: true }), 'string');
  assert.equal(typeof sanitizeError(null), 'string');
  assert.equal(typeof sanitizeError(undefined), 'string');
});

test('sanitizeText redacts secrets from arbitrary strings', () => {
  const out = sanitizeText('connect with password=hunter2 and key AIza0123456789abcdefghijklmnop');
  assert.ok(!out.includes('hunter2'), `leaked password in: ${out}`);
  assert.ok(!out.includes('AIza0123456789abcdefghijklmnop'), `leaked key in: ${out}`);
});
