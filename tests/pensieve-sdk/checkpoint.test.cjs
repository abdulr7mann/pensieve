'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const state = require('../../src/pensieve-sdk/lib/state.cjs');
const approvals = require('../../src/pensieve-sdk/lib/approvals.cjs');

function tmpRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-checkpoint-'));
  process.env.PENSIEVE_HOME = path.join(dir, 'pensieve-home');
  return dir;
}

function mkEng(dir, name, status) {
  const eng = path.join(dir, name);
  fs.mkdirSync(eng, { recursive: true });
  fs.writeFileSync(path.join(eng, 'STATE.md'), `---\nstatus: ${status}\n---\n# State\n`);
  // v0.6 05-02 (BOX-02/03): scoped -> recon now requires a box level; black
  // passes with no source/creds, keeping these checkpoint tests green.
  fs.writeFileSync(path.join(eng, 'config.yaml'), 'box: black\n');
  return eng;
}

function approveScope(eng, by = 'tester') {
  if (!fs.existsSync(path.join(eng, 'SCOPE.md'))) {
    fs.writeFileSync(path.join(eng, 'SCOPE.md'), '---\nname: "scope"\n---\n\n# Scope\n');
  }
  const r = approvals.approve(eng, { artifact: 'scope', by });
  assert.equal(r.ok, true, r.error || 'scope approval recorded');
  return r;
}

test('checkpoint: every real transition gets a monotonic id + a STATE_HISTORY.jsonl record', () => {
  const dir = tmpRoot();
  const eng = mkEng(dir, 'e1', 'initialized');
  state.setStatus(eng, 'scoped');                        // cp 1
  let text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /checkpoint: 1\b/);
  approveScope(eng);
  state.setStatus(eng, 'recon');                         // cp 2
  text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /checkpoint: 2\b/);

  const hist = state.readHistory(eng);
  assert.equal(hist.length, 2);
  assert.deepEqual(hist.map((h) => h.checkpoint), [1, 2]);
  assert.equal(hist[0].from, 'initialized');
  assert.equal(hist[0].to, 'scoped');
  assert.equal(hist[1].from, 'scoped');
  assert.equal(hist[1].to, 'recon');
  assert.ok(hist[0].at && hist[1].at, 'records carry an ISO timestamp');
});

test('checkpoint: a REFUSED transition does not advance the id nor append history', () => {
  const dir = tmpRoot();
  const eng = mkEng(dir, 'e1', 'initialized');
  state.setStatus(eng, 'scoped');                        // cp 1
  // scoped -> recon WITHOUT the recorded scope approval -> refuses
  assert.throws(() => state.setStatus(eng, 'recon'), /checkpoint gate/);
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /checkpoint: 1\b/, 'counter stays at the last good transition');
  assert.equal(state.readHistory(eng).length, 1, 'no audit record for a refused move');
});

test('checkpoint: idempotent re-set of the same status does NOT create a checkpoint', () => {
  const dir = tmpRoot();
  const eng = mkEng(dir, 'e1', 'initialized');
  state.setStatus(eng, 'scoped');                        // transition -> cp 1
  state.setStatus(eng, 'scoped');                        // idempotent -> no new checkpoint
  const hist = state.readHistory(eng);
  assert.equal(hist.length, 1, 'no record for a no-op re-set');
  const text = fs.readFileSync(path.join(eng, 'STATE.md'), 'utf8');
  assert.match(text, /checkpoint: 1\b/);
});

test('checkpoint: ids are monotonic even across a pause/resume cycle (resume reads the id)', () => {
  const dir = tmpRoot();
  const eng = mkEng(dir, 'e1', 'initialized');
  state.setStatus(eng, 'scoped');                        // cp 1
  approveScope(eng);
  state.setStatus(eng, 'recon');                         // cp 2
  const info = state.resumeInfo(eng);
  assert.equal(info.checkpoint, 2, 'resumeInfo surfaces the current checkpoint id');
});
