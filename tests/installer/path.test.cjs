'use strict';
/**
 * path.test.cjs — v1.2.7: pensieve-sdk on PATH for new shells.
 * Found live: a fresh agent session reported "pensieve-sdk isn't on PATH"
 * and hunted for the CLI — the uninstaller always knew how to strip the rc
 * line; the installer never wrote it.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ensureSdkPath } = require('../../src/installer/home.cjs');

const hasPathLine = (p) =>
  fs.readFileSync(p, 'utf8').split('\n')
    .some((l) => l.includes('PATH=') && l.includes('.pensieve/bin'));

test('PATH-T1 appends the guarded block to the first existing rc, idempotently', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-path-'));
  try {
    fs.writeFileSync(path.join(home, '.bashrc'), '# bash\n');
    fs.writeFileSync(path.join(home, '.zshrc'), '# zsh\n');
    const r1 = ensureSdkPath(home, () => {});
    assert.strictEqual(r1.added, true);
    assert.strictEqual(path.basename(r1.file), '.zshrc', 'first existing rc wins (.zshrc > .bashrc > .profile)');
    assert.ok(hasPathLine(path.join(home, '.zshrc')), 'the PATH line landed');
    assert.ok(fs.readFileSync(path.join(home, '.zshrc'), 'utf8').includes('npx @abdulr7man/pensieve'), 'carries the marker comment');
    assert.ok(!hasPathLine(path.join(home, '.bashrc')), 'other rc files untouched');
    const before = fs.readFileSync(path.join(home, '.zshrc'), 'utf8');
    const r2 = ensureSdkPath(home, () => {});
    assert.strictEqual(r2.added, false, 'second run is a no-op');
    assert.strictEqual(fs.readFileSync(path.join(home, '.zshrc'), 'utf8'), before, 'byte-identical on re-run');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('PATH-T2 an rc that already carries a pensieve PATH line is never duplicated', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-path-'));
  try {
    const zshrc = path.join(home, '.zshrc');
    const pre = '# zsh\nexport PATH="$HOME/.pensieve/bin:$PATH"\n';
    fs.writeFileSync(zshrc, pre);
    const r = ensureSdkPath(home, () => {});
    assert.strictEqual(r.added, false);
    assert.strictEqual(fs.readFileSync(zshrc, 'utf8'), pre, 'untouched');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('PATH-T3 no rc exists: a minimal .zshrc is created with the block', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-path-'));
  try {
    const r = ensureSdkPath(home, () => {});
    assert.strictEqual(r.added, true);
    assert.ok(hasPathLine(path.join(home, '.zshrc')));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
