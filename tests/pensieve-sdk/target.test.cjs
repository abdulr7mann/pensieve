'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const target = require('../../src/pensieve-sdk/lib/target.cjs');

function tmpRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-target-'));
  process.env.PENSIEVE_HOME = path.join(dir, 'pensieve-home');
  return dir;
}

test('target.put creates targets/<host>/TARGET-PROFILE.md with frontmatter + prose body', () => {
  tmpRoot();
  const r = target.put('example-gate.test', {
    auth_method: 'password+mfa',
    login_endpoint: '/api/auth/login',
    waf: 'cloudflare',
    login_flow: 'POST creds -> /api/auth/login, then TOTP at /api/auth/mfa',
  });
  assert.equal(r.created, true);
  assert.ok(fs.existsSync(r.file));
  const got = target.get('example-gate.test');
  assert.equal(got.data.host, 'example-gate.test');
  assert.equal(got.data.auth_method, 'password+mfa');
  assert.equal(got.data.login_endpoint, '/api/auth/login');
  assert.match(got.body, /## Login flow/);
  assert.match(got.body, /TOTP/);
});

test('target host is normalized (scheme/port/path stripped, lowercased)', () => {
  tmpRoot();
  target.put('HTTPS://Example-Gate.Test:8443/api/login', { auth_method: 'sso' });
  const got = target.get('example-gate.test');
  assert.ok(got, 'normalized host resolves');
  assert.equal(got.data.host, 'example-gate.test');
});

test('target.recognize returns known:false for an unknown host (auto-miss, no human pick)', () => {
  tmpRoot();
  const r = target.recognize('never-seen.example');
  assert.equal(r.known, false);
  assert.equal(r.profile, null);
});

test('target.recognize auto-loads a known profile and bumps reuse_count (reuse, not rediscovery)', () => {
  tmpRoot();
  target.put('example-gate.test', { auth_method: 'password+mfa', login_endpoint: '/api/auth/login' });
  const first = target.recognize('example-gate.test');
  assert.equal(first.known, true);
  assert.equal(first.profile.auth_method, 'password+mfa');
  assert.equal(first.profile.reuse_count, 1, 'first reuse counted');
  const second = target.recognize('example-gate.test');
  assert.equal(second.profile.reuse_count, 2, 'reuse count increments');
});

test('target.put merges into an existing profile without clobbering set fields', () => {
  tmpRoot();
  target.put('example-gate.test', { auth_method: 'password+mfa', login_endpoint: '/api/auth/login' });
  target.put('example-gate.test', { waf: 'cloudflare' });   // add a field, keep the rest
  const got = target.get('example-gate.test');
  assert.equal(got.data.auth_method, 'password+mfa', 'kept');
  assert.equal(got.data.login_endpoint, '/api/auth/login', 'kept');
  assert.equal(got.data.waf, 'cloudflare', 'added');
});

test('target.list returns all profiles with key fields, sorted by host', () => {
  tmpRoot();
  target.put('example-gate.test', { auth_method: 'password+mfa' });
  target.put('juice.local', { auth_method: 'password' });
  const all = target.list();
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((t) => t.host), ['example-gate.test', 'juice.local']);
});

test('target.remove deletes the profile dir and reports it', () => {
  tmpRoot();
  target.put('example-gate.test', { auth_method: 'password+mfa' });
  assert.equal(target.remove('example-gate.test'), true);
  assert.equal(target.get('example-gate.test'), null);
  assert.equal(target.remove('example-gate.test'), false, 'second remove is a no-op');
});
