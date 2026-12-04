'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../../src/pensieve-sdk/lib/config.cjs');

function tmpEngagement(confYaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-conf-'));
  if (confYaml !== undefined) fs.writeFileSync(path.join(dir, 'config.yaml'), confYaml);
  return dir;
}

test('defaults are sane and complete', () => {
  const d = config.defaults();
  assert.equal(d.methodology_tier, 'DEFAULT');
  assert.equal(d.cvss_version, '4.0');
  assert.equal(d.proxy, 'http://egress:3128');
  assert.ok(d.toolbox_image);
});

test('load returns defaults when no config.yaml exists', () => {
  const dir = tmpEngagement(undefined);
  const { cfg, warnings } = config.load(dir);
  assert.deepEqual(cfg, config.defaults());
  assert.deepEqual(warnings, []);
});

test('load merges file values over defaults', () => {
  const dir = tmpEngagement('cvss_version: "3.1"\nproxy: "http://proxy:3128"\n');
  const { cfg } = config.load(dir);
  assert.equal(cfg.cvss_version, '3.1');
  assert.equal(cfg.proxy, 'http://proxy:3128');
  assert.equal(cfg.methodology_tier, 'DEFAULT');
});

test('load warns on unknown keys and ignores them', () => {
  const dir = tmpEngagement('bogus_key: 1\ncvss_version: "3.1"\n');
  const { cfg, warnings } = config.load(dir);
  assert.equal(cfg.bogus_key, undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /bogus_key/);
});

test('load rejects invalid cvss_version with warning, keeps default', () => {
  const dir = tmpEngagement('cvss_version: "2.0"\n');
  const { cfg, warnings } = config.load(dir);
  assert.equal(cfg.cvss_version, '4.0');
  assert.ok(warnings.some((w) => /cvss_version/.test(w)));
});

test('environment PENSIEVE_* overrides file values', () => {
  const dir = tmpEngagement('proxy: "http://file:3128"\n');
  process.env.PENSIEVE_PROXY = 'http://env:3128';
  try {
    const { cfg } = config.load(dir);
    assert.equal(cfg.proxy, 'http://env:3128');
  } finally {
    delete process.env.PENSIEVE_PROXY;
  }
});
