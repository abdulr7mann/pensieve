'use strict';
/**
 * collision.test.cjs — v1.2.3: the npx installer over a pre-existing
 * .sh-era ~/.pensieve whose bin/pensieve-sdk is a SYMLINK into a repo
 * checkout. Found live on the owner's machine: writeFileSync followed the
 * link and overwrote the repo's SDK bin with the launcher shim, then the
 * smoke test ran the corrupted file and the install died with "the copied
 * SDK is not runnable". The shim must REPLACE the link, never write
 * through it — and the link target must survive byte-identical.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { buildSharedHome } = require('../../src/installer/home.cjs');

test('COLL-T2 the registry is RESTORED from the newest uninstall backup on a fresh home, never overwritten', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-registry-'));
  try {
    const regFile = path.join(home, '.pensieve', 'engagements.json');
    const backupName = path.resolve(regFile).replace(/^\/+/, '').replace(/\//g, '__');
    const backupsRoot = path.join(home, '.local', 'share', 'pensieve-backups');
    // An old backup and a NEWER one — the newest must win (old gets a past
    // mtime; the newer one keeps its just-written current mtime).
    fs.mkdirSync(path.join(backupsRoot, '20260101-000000-1'), { recursive: true });
    fs.writeFileSync(path.join(backupsRoot, '20260101-000000-1', backupName), '{"old":true}');
    fs.utimesSync(path.join(backupsRoot, '20260101-000000-1', backupName), new Date('2026-01-01'), new Date('2026-01-01'));
    fs.mkdirSync(path.join(backupsRoot, '20260102-000000-2'), { recursive: true });
    fs.writeFileSync(path.join(backupsRoot, '20260102-000000-2', backupName), '{"new":true}');

    buildSharedHome(home, { version: 'test', log: () => {} });
    assert.strictEqual(fs.readFileSync(regFile, 'utf8'), '{"new":true}',
      'the newest backup registry was restored');

    // A pre-existing registry is never touched.
    fs.writeFileSync(regFile, '{"live":true}');
    buildSharedHome(home, { version: 'test', log: () => {} });
    assert.strictEqual(fs.readFileSync(regFile, 'utf8'), '{"live":true}',
      'the live registry was left alone');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('COLL-T3 no backup + fresh home: no registry is invented, nothing crashes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-nobackup-'));
  try {
    buildSharedHome(home, { version: 'test', log: () => {} });
    assert.ok(!fs.existsSync(path.join(home, '.pensieve', 'engagements.json')),
      'no registry was fabricated');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('COLL-T1 the launcher shim REPLACES a pre-existing bin symlink, target untouched', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-collision-'));
  try {
    // A .sh-style install: ~/.pensieve exists, bin/pensieve-sdk symlinks
    // into a (fake) repo checkout.
    const fakeRepo = path.join(home, 'fake-repo');
    fs.mkdirSync(path.join(fakeRepo, 'src', 'pensieve-sdk', 'bin'), { recursive: true });
    const repoBin = path.join(fakeRepo, 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
    const SENTINEL = '#!/usr/bin/env node\n// the real 1045-line SDK bin lives here\nconsole.log("real bin");\n';
    fs.writeFileSync(repoBin, SENTINEL);
    fs.mkdirSync(path.join(home, '.pensieve', 'bin'), { recursive: true });
    fs.symlinkSync(repoBin, path.join(home, '.pensieve', 'bin', 'pensieve-sdk'));

    // The npx install over it.
    const r = buildSharedHome(home, { version: 'test', log: () => {} });
    assert.ok(r.sdkBin, 'buildSharedHome returns the sdk bin path');

    // The repo bin must be byte-identical — NOT overwritten with the shim.
    assert.strictEqual(fs.readFileSync(repoBin, 'utf8'), SENTINEL,
      'the pre-existing symlink target was written through — repo bin corrupted');

    // The shim is now a REAL file at ~/.pensieve/bin, not a symlink.
    const p = path.join(home, '.pensieve', 'bin', 'pensieve-sdk');
    assert.ok(fs.existsSync(p), 'the shim exists at ~/.pensieve/bin/pensieve-sdk');
    assert.ok(!fs.lstatSync(p).isSymbolicLink(), 'the shim replaced the symlink');
    assert.match(fs.readFileSync(p, 'utf8'), /sdk\/bin\/pensieve-sdk\.cjs/, 'it is the launcher shim');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
