'use strict';
/**
 * max-parallel-clamp.test.cjs — CFG-01 (phase 16, plan 01). NEW CODE, RED now.
 *
 * Requirement (owner-locked, 16-CONTEXT.md "Wave sizing (CFG-01)"):
 *   - config.yaml carries `max_parallel_items` (default 3) and `test_intensity`
 *     (default 'normal').
 *   - The effective wave size is clamped IN THE SDK by the engagement intensity
 *     tier, ceilings: low -> 1, normal -> 3, high -> 5. A hand-edited config
 *     value can NEVER exceed the tier ceiling (ROE no-DoS cap).
 *
 * These assertions are derived from that requirement, not from current code.
 * They are RED today because `config.SCHEMA` has neither key and
 * `config.maxParallelItems` does not exist (calling it throws TypeError).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = require('../../src/pensieve-sdk/lib/config.cjs');

// write a flat config.yaml (the exact format init writes) into a bare dir
function engWith(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-maxpar-'));
  if (lines) fs.writeFileSync(path.join(dir, 'config.yaml'), lines.join('\n') + '\n');
  return dir;
}

test('CFG-01(a): defaults are max_parallel_items=3 and test_intensity=normal when no config.yaml', () => {
  const dir = engWith(null);
  const { cfg } = config.load(dir);
  assert.equal(cfg.max_parallel_items, 3, 'default wave size is 3');
  assert.equal(cfg.test_intensity, 'normal', 'default intensity tier is normal');
});

test('CFG-01(b): a 99 hand-edit on a low-intensity engagement is clamped to the tier ceiling 1 (NOT 99)', () => {
  const dir = engWith(['max_parallel_items: 99', 'test_intensity: "low"']);
  const { cfg } = config.load(dir);
  assert.equal(config.maxParallelItems(cfg), 1, 'low tier caps the wave at 1 regardless of the config value');
});

test('CFG-01(c): a value below the tier ceiling passes through unchanged', () => {
  const dir = engWith(['max_parallel_items: 2', 'test_intensity: "high"']);
  const { cfg } = config.load(dir);
  assert.equal(config.maxParallelItems(cfg), 2, 'high tier ceiling is 5, so 2 is unchanged');
});

test('CFG-01(d): high intensity ceiling is 5', () => {
  const dir = engWith(['max_parallel_items: 99', 'test_intensity: "high"']);
  const { cfg } = config.load(dir);
  assert.equal(config.maxParallelItems(cfg), 5, 'high tier caps the wave at 5');
});

test('CFG-01(e): a garbage/absent max_parallel_items falls back to 3 and is still clamped by the tier', () => {
  // garbage value on a low tier: fall back to default 3, then clamp to 1
  const garbage = engWith(['max_parallel_items: "banana"', 'test_intensity: "low"']);
  assert.equal(config.maxParallelItems(config.load(garbage).cfg), 1,
    'garbage value -> default 3 -> clamped to low ceiling 1');
  // absent value on a high tier: fall back to default 3, under the ceiling -> 3
  const absent = engWith(['test_intensity: "high"']);
  assert.equal(config.maxParallelItems(config.load(absent).cfg), 3,
    'absent value -> default 3, below high ceiling 5 -> 3');
});
