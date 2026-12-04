'use strict';
/**
 * evidence-merge.test.cjs — SWARM-03 (phase 16, plan 01). GUARD over the
 * existing evidence.cjs hash chain.
 *
 * Requirement (16 locked decisions): workers write to their own scratch dir and
 * return evidence; the orchestrator merges SERIALLY into the hash-chained
 * ledger (one evidence.store per worker file, never concurrent). After a wave
 * the chain must still verify.
 *
 * Positive: a serial wave of N distinct worker files produces a valid chain of
 * exactly N chained records. Negative companion: a forked/raced chain — a
 * record carrying a DUPLICATE seq — must be caught by verifyChain (ok:false,
 * broken_at set). This proves the tripwire the whole SWARM-03 claim relies on.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

function tmpEng() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-evmerge-'));
  fs.mkdirSync(paths.evidenceRawDir(dir), { recursive: true });
  return dir;
}

test('SWARM-03: a serial wave of N worker evidence files yields a valid chain of exactly N records', () => {
  const dir = tmpEng();
  const N = 4;
  for (let i = 0; i < N; i++) {
    const f = path.join(dir, `worker-${i}.txt`);
    fs.writeFileSync(f, `distinct proof from worker ${i}\n`);
    evidence.store(dir, f); // orchestrator merges one at a time
  }
  const chain = evidence.verifyChain(dir);
  assert.equal(chain.ok, true, 'serial-merged wave verifies');
  assert.equal(chain.chained, N, `all ${N} worker records are hash-chained`);
});

test('SWARM-03 negative: a forked chain with a duplicate seq is rejected by verifyChain', () => {
  const dir = tmpEng();
  for (let i = 0; i < 3; i++) {
    const f = path.join(dir, `w-${i}.txt`);
    fs.writeFileSync(f, `proof ${i}\n`);
    evidence.store(dir, f);
  }
  assert.equal(evidence.verifyChain(dir).ok, true, 'precondition: clean 3-record chain');

  // Simulate the race (Pitfall 1): a second concurrent store re-used an
  // already-taken seq. Hand-append a record carrying a DUPLICATE seq.
  const idxFile = paths.evidenceIndex(dir);
  const lines = fs.readFileSync(idxFile, 'utf8').split('\n');
  const recLines = lines.filter((l) => l.startsWith('{'));
  const forged = JSON.parse(recLines[recLines.length - 1]); // keeps a real entry_hash
  // forged already has seq 3; appended at position 4 it is a duplicate/gap
  fs.appendFileSync(idxFile, JSON.stringify(forged) + '\n');

  const chain = evidence.verifyChain(dir);
  assert.equal(chain.ok, false, 'a duplicate-seq forked chain must fail verification');
  assert.ok(chain.broken_at != null, 'verifyChain names where the chain broke');
});
