'use strict';
/**
 * evidence-lock.test.cjs — SECURITY ATOMICITY (phase 17, RED-first).
 *
 * Requirement (17 security review, commit 6c27f71): the swarm opened a
 * concurrent-ledger-write race. evidence.store() reads the index, computes
 * seq = prior.length + 1, then appends — a non-atomic read→compute→append
 * critical section. Two concurrent stores read the SAME prior length, pick the
 * SAME seq, and append — forking the hash chain (duplicate seq / broken
 * prev_hash linkage). verifyChain then reports ok:false.
 *
 * The fix must serialize that critical section with an exclusive CROSS-PROCESS
 * lock: an atomic mkdir of a lock DIRECTORY at `evidenceIndex(dir) + '.lock'`,
 * a bounded wait (~5s) then a "busy"/"could not acquire" throw, and a steal of
 * a stale lock (~10s old).
 *
 * These assertions are derived from that REQUIREMENT, not from current code.
 * Against the unmodified evidence.cjs they are RED:
 *   (a) store() ignores any lock dir and appends immediately → does NOT throw.
 *   (b) lock-free concurrent appends race on seq → duplicate seq / forked
 *       chain → verifyChain ok:false or chained < N.
 *
 * Concurrency approach used: REAL cross-process — N child processes each call
 * the real evidence.store() (the exact function evidence.put wraps) in its own
 * OS process. The children synchronise on a start-barrier file so they all hit
 * the read->compute-seq->append critical section at the same instant; without
 * the barrier, node process startup stagger serialises the appends and masks
 * the race (verified: 0 collisions unsynchronised, 10/10 collisions with the
 * barrier against the unfixed code). No in-process stub fallback was needed.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const init = require('../../src/pensieve-sdk/lib/init.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

const EVIDENCE_LIB = require.resolve('../../src/pensieve-sdk/lib/evidence.cjs');

// Test isolation (2026-12-03): tmpEngagement() calls init.initEngagement
// IN-PROCESS — the engagement registry (engagements.json) resolves to
// $PENSIEVE_HOME (default ~/.pensieve), so without this the suite registers
// scratch engagements in the REAL user home. Same pattern as
// aiapprove/checkpoint/clientlist tests.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-evlock-home-'));

function tmpEngagement() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-evlock-'));
  const { path: dir } = init.initEngagement({
    client: 'example',
    target: 'api.example.com',
    methodology: 'api',
    cwd: tmp,
  });
  return dir;
}

// ---------------------------------------------------------------------------
// (a) LOCK-HONORED — the deterministic primary RED gate.
// A held lock directory MUST block store() from appending: it waits, then
// throws a "busy"/"lock"/"acquire" error. Releasing the lock lets it succeed.
// ---------------------------------------------------------------------------
test('store() refuses to append while the evidence lock is held, then succeeds once released',
  { timeout: 30000 }, () => {
    const dir = tmpEngagement();
    const src = path.join(dir, 'proof-a.txt');
    fs.writeFileSync(src, 'held-lock proof — must not append\n');

    // Manually hold the exclusive lock the fix will acquire.
    const lockDir = paths.evidenceIndex(dir) + '.lock';
    fs.mkdirSync(lockDir, { recursive: true });

    // While the lock is held, store() must throw (bounded wait ~5s, then give
    // up) rather than append into the shared ledger. RED now: current store()
    // ignores the lock and appends immediately — no throw.
    const started = Date.now();
    assert.throws(
      () => evidence.store(dir, src),
      /busy|lock|acquire/i,
      'store() must throw a busy/lock/acquire error while the lock dir is held (it must NOT append)',
    );
    const waited = Date.now() - started;
    assert.ok(waited < 20000, `store() must give up on a held lock within a bounded wait, waited ${waited}ms`);

    // Nothing was appended while the lock was held.
    assert.equal(evidence.readIndex(dir).length, 0, 'no record may be written while the lock is held');

    // Release the lock → the same store now succeeds and the chain verifies.
    fs.rmdirSync(lockDir);
    const rec = evidence.store(dir, src);
    assert.equal(rec.seq, 1, 'first record after release gets seq 1');
    const chain = evidence.verifyChain(dir);
    assert.equal(chain.ok, true, 'chain verifies after a clean, lock-released store');
    assert.equal(chain.chained, 1, 'exactly one chained record after release');
  });

// Child helper: barrier-wait on a GO file, then call the REAL evidence.store()
// in this own process. Written to a temp dir at runtime (not committed, not a
// *.test.cjs file, so the runner never executes it as a test).
const CHILD_SRC = `
'use strict';
const fs = require('node:fs');
const evidence = require(process.argv[2]);
const [, , , dir, file, go] = process.argv;
const start = Date.now();
while (!fs.existsSync(go)) { if (Date.now() - start > 15000) process.exit(2); }
try { const r = evidence.store(dir, file); process.stdout.write('OK ' + r.seq); }
catch (e) { process.stdout.write('ERR ' + e.message); }
`;

// ---------------------------------------------------------------------------
// (b) CONCURRENCY — realistic cross-process proof of the race the lock closes.
// N child PROCESSES all call evidence.store() at the same instant (start
// barrier), each with DISTINCT content (distinct sha -> distinct E-id -> a
// genuinely new ledger record). Serialized correctly by the lock, the result
// is a valid N-record chain with seqs exactly 1..N.
// RED now: lock-free, the simultaneous appends read the same prior length,
// pick the same seq, and fork the chain -> verifyChain ok:false / chained < N.
// ---------------------------------------------------------------------------
test('N concurrent store() processes firing at once produce a valid chain with distinct seqs 1..N (no race)',
  { timeout: 60000 }, async () => {
    const dir = tmpEngagement();
    const N = 8;

    const helper = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-evlock-child-')), 'child.cjs');
    fs.writeFileSync(helper, CHILD_SRC);
    const go = path.join(dir, 'GO-BARRIER');

    // Distinct source file + distinct content per child.
    const files = [];
    for (let i = 0; i < N; i++) {
      const f = path.join(dir, `concurrent-${i}.txt`);
      fs.writeFileSync(f, `distinct concurrent proof #${i} ${Math.random()}\n`);
      files.push(f);
    }

    // Launch all N children; each blocks on the barrier until we release it.
    const runs = files.map((f) => new Promise((resolve) => {
      execFile(
        process.execPath, [helper, EVIDENCE_LIB, dir, f, go],
        { encoding: 'utf8' },
        (err, stdout, stderr) => resolve({ err, stdout, stderr }),
      );
    }));
    // Give every child time to reach the barrier, then release them together.
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(go, '');
    const results = await Promise.all(runs);

    // Every child must have stored its record (no busy/lock error escaped).
    const outs = results.map((r) => (r.stdout || '').trim());
    const stored = outs.filter((o) => o.startsWith('OK'));
    assert.equal(stored.length, N, `all ${N} concurrent stores must succeed; got: ${JSON.stringify(outs)}`);

    // The shared ledger must still be a single intact chain.
    const chain = evidence.verifyChain(dir);
    assert.equal(chain.ok, true,
      `concurrent appends must not fork the chain (reason: ${chain.reason || 'n/a'}, broken_at: ${chain.broken_at})`);
    assert.equal(chain.chained, N, `all ${N} records must be chained, got ${chain.chained}`);

    // Seqs must be the distinct set 1..N — no duplicate, no gap.
    const seqs = evidence.readIndex(dir).map((r) => r.seq).sort((a, b) => a - b);
    const expected = Array.from({ length: N }, (_, i) => i + 1);
    assert.deepEqual(seqs, expected,
      `seqs must be exactly 1..${N} with no duplicate (race produces duplicates): got ${JSON.stringify(seqs)}`);
  });
