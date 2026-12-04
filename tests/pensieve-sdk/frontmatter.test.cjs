'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

test('parse reads flat scalars with correct types', () => {
  const text = '---\nid: acme-api-20260920\nstatus: draft\ncvss: 7.5\nretest: false\ntags: null\n---\n# Body\n';
  const { data, body } = fm.parse(text);
  assert.equal(data.id, 'acme-api-20260920');
  assert.equal(data.status, 'draft');
  assert.equal(data.cvss, 7.5);
  assert.equal(data.retest, false);
  assert.equal(data.tags, null);
  assert.equal(body.trim(), '# Body');
});

test('parse reads nested maps and scalar lists', () => {
  const text = '---\nscope:\n  box: gray\n  assets:\n    - api.example.com\n    - app.example.com\n  ports: "80,443"\n---\nbody here\n';
  const { data } = fm.parse(text);
  assert.equal(data.scope.box, 'gray');
  assert.deepEqual(data.scope.assets, ['api.example.com', 'app.example.com']);
  assert.equal(data.scope.ports, '80,443');
});

test('parse handles quoted strings containing colons and hashes', () => {
  const text = '---\nnotes: "CWE-862: missing authz #critical"\n---\nx\n';
  const { data } = fm.parse(text);
  assert.equal(data.notes, 'CWE-862: missing authz #critical');
});

test('parse returns empty data and full body when no frontmatter present', () => {
  const { data, body } = fm.parse('# Just markdown\nno fence here\n');
  assert.deepEqual(data, {});
  assert.match(body, /Just markdown/);
});

test('stringify round-trips through parse', () => {
  const data = { id: 'x-20260920', nested: { a: 1, list: ['p', 'q'] }, flag: true };
  const text = fm.stringify(data, 'hello body\n');
  const back = fm.parse(text);
  assert.deepEqual(back.data, data);
  assert.equal(back.body, 'hello body\n');
});

test('get reads by dot path', () => {
  const text = '---\nreport:\n  gate: blocked\n---\nb\n';
  assert.equal(fm.get(text, 'report.gate'), 'blocked');
  assert.equal(fm.get(text, 'report.missing'), undefined);
});

test('set writes by dot path, preserves body and other keys', () => {
  const text = '---\nstatus: draft\nid: keepme\n---\nTHE BODY\n';
  const out = fm.set(text, 'status', 'validated');
  const parsed = fm.parse(out);
  assert.equal(parsed.data.status, 'validated');
  assert.equal(parsed.data.id, 'keepme');
  assert.equal(parsed.body, 'THE BODY\n');
});

test('set creates nested paths that do not exist', () => {
  const text = '---\nstatus: draft\n---\nb\n';
  const out = fm.set(text, 'validation.replayed_by', 'validator-1');
  const parsed = fm.parse(out);
  assert.equal(parsed.data.validation.replayed_by, 'validator-1');
  assert.equal(parsed.data.status, 'draft');
});
