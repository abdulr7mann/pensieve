'use strict';
/**
 * homes.test.cjs — NPX-05b (v1.2.5): the Hermes HOMES picker.
 * Born live: the owner's install wired the DEFAULT home while his sessions
 * ran the `pentest` profile — /pen autocompleted nothing. The installer now
 * asks which home(s) when profiles exist, GSD-parity shape.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  hermesHomes, homesTargets, buildHomesPromptText, parseHomesInput,
} = require('../../src/installer/cli.cjs');

const HOMES = { hasDefault: true, profiles: ['alpha', 'beta', 'pentest'] };

test('HOMES-T1 detection: default + every profile dir carrying a config.yaml', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-homes-'));
  try {
    // No hermes home at all.
    assert.deepStrictEqual(hermesHomes(home), { hasDefault: false, profiles: [] });
    // Default home only.
    fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
    fs.writeFileSync(path.join(home, '.hermes', 'config.yaml'), '# cfg\n');
    assert.deepStrictEqual(hermesHomes(home), { hasDefault: true, profiles: [] });
    // Profiles: only dirs WITH config.yaml count (stray dirs ignored).
    for (const p of ['alpha', 'beta']) {
      fs.mkdirSync(path.join(home, '.hermes', 'profiles', p), { recursive: true });
      fs.writeFileSync(path.join(home, '.hermes', 'profiles', p, 'config.yaml'), '# cfg\n');
    }
    fs.mkdirSync(path.join(home, '.hermes', 'profiles', 'not-a-profile'), { recursive: true });
    assert.deepStrictEqual(hermesHomes(home), { hasDefault: true, profiles: ['alpha', 'beta'] });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('HOMES-T2 prompt: question, every home, All detected, multi-select hint', () => {
  const text = buildHomesPromptText(HOMES);
  assert.ok(text.includes('Which Hermes home(s)'), 'asks the question');
  assert.ok(text.includes('Default home'), 'lists the default home');
  for (const p of HOMES.profiles) assert.ok(text.includes(`Profile: ${p}`), `lists ${p}`);
  assert.ok(text.includes('All detected (default, alpha, beta, pentest)'), 'All option with the target list');
  assert.ok(text.includes('Select multiple: 1,2 or 1 2'), 'multi-select hint');
});

test('HOMES-T3 parse: single, multi, order, dedupe, profile NAME accepted', () => {
  assert.deepStrictEqual(parseHomesInput('1', HOMES), ['default']);
  assert.deepStrictEqual(parseHomesInput('4', HOMES), ['pentest']);
  assert.deepStrictEqual(parseHomesInput('4,1', HOMES), ['pentest', 'default']);
  assert.deepStrictEqual(parseHomesInput('1,1 1', HOMES), ['default']);
  assert.deepStrictEqual(parseHomesInput('pentest', HOMES), ['pentest'], 'typing the profile name works');
});

test('HOMES-T4 All option, the word all, and empty input default to every detected home', () => {
  const all = homesTargets(HOMES);
  assert.deepStrictEqual(parseHomesInput('5', HOMES), all);
  assert.deepStrictEqual(parseHomesInput('all', HOMES), all);
  assert.deepStrictEqual(parseHomesInput('', HOMES), all);
  assert.deepStrictEqual(parseHomesInput(null, HOMES), all);
});

test('HOMES-T5 invalid input returns [] so the picker re-asks (never silently picks)', () => {
  assert.deepStrictEqual(parseHomesInput('99', HOMES), []);
  assert.deepStrictEqual(parseHomesInput('bogus', HOMES), []);
  // A profile name that does not exist is NOT silently mapped to anything.
  assert.deepStrictEqual(parseHomesInput('nope', HOMES), []);
});

test('HOMES-T6 no default home: profiles only, numbering shifts, All still correct', () => {
  const noDefault = { hasDefault: false, profiles: ['pentest'] };
  assert.deepStrictEqual(homesTargets(noDefault), ['pentest']);
  assert.deepStrictEqual(parseHomesInput('1', noDefault), ['pentest']);
  assert.deepStrictEqual(parseHomesInput('2', noDefault), ['pentest'], '2 = All (only one home)');
  assert.deepStrictEqual(parseHomesInput('', noDefault), ['pentest']);
});
