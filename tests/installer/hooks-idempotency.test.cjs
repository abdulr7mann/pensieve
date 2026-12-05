'use strict';
/**
 * hooks-idempotency.test.cjs — v1.2.6: reinstalling must not churn hook
 * files that did not change. Hermes records the script's mtime at consent
 * (hermes hooks doctor flags mtime drift as "modified since approval") —
 * the owner's reinstall tripped it with byte-identical hooks. Identical
 * bytes now keep the file untouched; only real changes rewrite.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { copyHookIfChanged } = require('../../src/installer/runtimes.cjs');

test('HOOK-T1 fresh destination: copied, executable, reports changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-hookidem-'));
  try {
    const src = path.join(dir, 'src.py');
    const dst = path.join(dir, 'dst.py');
    fs.writeFileSync(src, '#!/usr/bin/env python3\nprint("guard")\n');
    assert.strictEqual(copyHookIfChanged(src, dst), true, 'reports a change');
    assert.ok(fs.existsSync(dst));
    assert.strictEqual(fs.statSync(dst).mode & 0o111, 0o111, 'executable bit set');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HOOK-T2 identical content: file KEPT — mtime byte-identical, reports unchanged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-hookidem-'));
  try {
    const src = path.join(dir, 'src.py');
    const dst = path.join(dir, 'dst.py');
    fs.writeFileSync(src, '#!/usr/bin/env python3\nprint("guard")\n');
    copyHookIfChanged(src, dst);
    const before = fs.statSync(dst).mtimeMs;
    const beforeIno = fs.statSync(dst).ino;
    // an old approval timestamp pinned to the file, as Hermes does
    const old = new Date('2026-01-01');
    fs.utimesSync(dst, old, old);
    assert.strictEqual(copyHookIfChanged(src, dst), false, 'reports unchanged');
    assert.strictEqual(fs.statSync(dst).mtimeMs, old.getTime(), 'mtime EXACTLY preserved');
    assert.strictEqual(fs.statSync(dst).ino, beforeIno, 'the file was not replaced');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HOOK-T3 real content change: rewritten, reports changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-hookidem-'));
  try {
    const src = path.join(dir, 'src.py');
    const dst = path.join(dir, 'dst.py');
    fs.writeFileSync(src, '# v1\n');
    copyHookIfChanged(src, dst);
    fs.writeFileSync(src, '# v2 — a real change\n');
    assert.strictEqual(copyHookIfChanged(src, dst), true, 'reports a change');
    assert.strictEqual(fs.readFileSync(dst, 'utf8'), '# v2 — a real change\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
