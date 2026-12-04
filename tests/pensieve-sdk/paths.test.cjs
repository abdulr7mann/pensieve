'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

test('ROOT_FILES and DIRS define the flat engagement layout', () => {
  assert.deepEqual(paths.ROOT_FILES, [
    'STATE.md', 'SCOPE.md', 'ROE.md', 'PROJECT.md', 'ACCOUNTS.md', 'ATTACK-SURFACE.md', 'config.yaml',
  ]);
  assert.deepEqual(paths.DIRS, ['recon', 'plans', 'findings', 'evidence/raw', 'research', 'report', 'runs']);
});

test('named helpers resolve at the engagement root (the .pentest layer is gone)', () => {
  const root = path.join('/eng', 'acme-api-20260920');
  assert.equal(paths.stateFile(root), path.join(root, 'STATE.md'));
  assert.equal(paths.scopeFile(root), path.join(root, 'SCOPE.md'));
  assert.equal(paths.projectFile(root), path.join(root, 'PROJECT.md'));
  assert.equal(paths.accountsFile(root), path.join(root, 'ACCOUNTS.md'));
  assert.equal(paths.configFile(root), path.join(root, 'config.yaml'));
  assert.equal(paths.continueHereFile(root), path.join(root, 'continue-here.md'));
  assert.equal(paths.retrospectiveFile(root), path.join(root, 'RETROSPECTIVE.md'));
});

test('dir helpers resolve at the engagement root', () => {
  const root = path.join('/eng', 'x');
  assert.equal(paths.findingsDir(root), path.join(root, 'findings'));
  assert.equal(paths.findingsIndex(root), path.join(root, 'findings', 'INDEX.md'));
  assert.equal(paths.evidenceDir(root), path.join(root, 'evidence'));
  assert.equal(paths.evidenceRawDir(root), path.join(root, 'evidence', 'raw'));
  assert.equal(paths.evidenceIndex(root), path.join(root, 'evidence', 'INDEX.md'));
  assert.equal(paths.reconDir(root), path.join(root, 'recon'));
  assert.equal(paths.plansDir(root), path.join(root, 'plans'));
  assert.equal(paths.runsDir(root), path.join(root, 'runs'));
  assert.equal(paths.reportDir(root), path.join(root, 'report'));
  assert.equal(paths.researchDir(root), path.join(root, 'research'));
  assert.equal(paths.envDir(root), path.join(root, 'env'));
});

test('no resolved path ever contains a .pentest segment', () => {
  const root = path.join('/eng', 'x');
  const helpers = [
    paths.stateFile, paths.scopeFile, paths.projectFile, paths.accountsFile, paths.configFile,
    paths.continueHereFile, paths.retrospectiveFile, paths.findingsDir, paths.findingsIndex,
    paths.evidenceDir, paths.evidenceRawDir, paths.evidenceIndex, paths.reconDir, paths.plansDir,
    paths.runsDir, paths.reportDir, paths.researchDir, paths.envDir,
  ];
  for (const fn of helpers) {
    assert.ok(!fn(root).split(path.sep).includes('.pentest'), `${fn.name} leaked .pentest`);
  }
});

test('resolve joins engagement-relative segments against the root', () => {
  const root = path.join('/eng', 'x');
  assert.equal(paths.resolve(root, 'findings', 'F-001-x.md'), path.join(root, 'findings', 'F-001-x.md'));
  assert.equal(paths.resolve(root, 'evidence', 'raw', 'a.txt'), path.join(root, 'evidence', 'raw', 'a.txt'));
});
