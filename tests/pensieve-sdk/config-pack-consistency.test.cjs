'use strict';
/**
 * config-pack-consistency.test.cjs — REGRESSION (TDD RED).
 *
 * Bug being pinned: enabling a methodology pack must NOT destroy the
 * engagement's config. `pack.enable` writes `enabled_packs` through
 * `frontmatter.set`, which emits a leading `---` fence; `config.load` parses
 * flat YAML and throws on that fence, silently falling back to ALL DEFAULTS —
 * so the engagement's box level and operator waivers are lost.
 *
 * These assertions are derived from the requirement ("enabling a pack is
 * additive; it changes only enabled_packs and leaves every other config value
 * exactly as it was"), NOT from current behaviour. On the unmodified code the
 * AFTER assertions fail: box reads null and a fence/parse warning is present.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const init = require('../../src/pensieve-sdk/lib/init.cjs');

// Test isolation (2026-12-03): in-process initEngagement registers the
// engagement in $PENSIEVE_HOME/engagements.json (default ~/.pensieve) — isolate
// so the suite never writes to the real user home.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cpc-home-'));
const scope = require('../../src/pensieve-sdk/lib/scope.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const config = require('../../src/pensieve-sdk/lib/config.cjs');

// a warning that means the config file could not be read as written
const isFenceOrParseWarning = (w) => /unparseable|cannot parse|fence|^---|parse/i.test(w);
const isUnknownEnabledPacks = (w) => /unknown config key ignored:\s*enabled_packs/i.test(w);

test('enabling a pack preserves box + waivers (no config wipe)', () => {
  // 1. Flat config.yaml exactly as init writes it, then a scoped box + a
  //    non-default credentials waiver so a real (non-default) state exists.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-cfgpack-'));
  const { path: dir } = init.initEngagement({
    client: 'example',
    target: 'api.example.com',
    methodology: 'api',
    cwd: tmp,
  });
  scope.recordBox(dir, {
    box: 'gray',
    sourceWaiver: true,
    credentialsWaiver: 'self-provision',
  });

  // 2. Snapshot the loaded config BEFORE enabling a pack.
  const before = config.load(dir);
  assert.deepEqual(before.warnings, [], 'precondition: flat config loads clean');
  assert.equal(before.cfg.box, 'gray', 'precondition: box recorded as gray');
  assert.equal(before.cfg.box_source_waiver, true, 'precondition: source waiver set');
  assert.equal(before.cfg.box_credentials_waiver, 'self-provision', 'precondition: creds waiver set');
  assert.equal(before.cfg.methodology, 'api', 'precondition: methodology recorded');

  // 3. Enable a methodology pack.
  pack.enable(dir, 'owasp-api-v4');

  // 4. The engagement config must survive the pack write.
  const after = config.load(dir);
  assert.equal(after.cfg.box, 'gray', 'box must survive pack enable (bug: reads null)');
  assert.equal(after.cfg.box_source_waiver, true, 'source waiver must survive (bug: reverts to false)');
  assert.equal(after.cfg.box_credentials_waiver, 'self-provision', 'creds waiver must survive (bug: reverts to null)');
  assert.ok(
    !after.warnings.some(isFenceOrParseWarning),
    'no fence/parse warning allowed after pack enable: ' + JSON.stringify(after.warnings),
  );
  assert.ok(
    !after.warnings.some(isUnknownEnabledPacks),
    'enabled_packs must not be an unknown-key warning: ' + JSON.stringify(after.warnings),
  );

  // 5. The pack switch itself is recorded.
  assert.deepEqual(pack.enabled(dir), ['owasp-api-v4']);

  // 6. Full round-trip: every value present BEFORE is byte-identical AFTER.
  //    Pins the emitYaml round-trip of every value type the schema carries
  //    (string / bool / number / null). enabled_packs is the only allowed add.
  for (const key of Object.keys(before.cfg)) {
    assert.deepEqual(
      after.cfg[key],
      before.cfg[key],
      `config key "${key}" changed across pack enable (was ${JSON.stringify(before.cfg[key])}, now ${JSON.stringify(after.cfg[key])})`,
    );
  }
});
