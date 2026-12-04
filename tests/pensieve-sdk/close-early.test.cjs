'use strict';
/**
 * close-early.test.cjs — REACH-03 (v1.1): early close with owner-gated reasons.
 *
 * The completed path must stay byte-identical (delivered|retesting only).
 * Early reasons (unreachable|withdrawn|owner-abort) close from ANY status,
 * require --by, and unreachable additionally requires an evidence-backed
 * recon/LIVENESS.md verdict. close_reason lands in STATE.md, the registry,
 * and the retrospective. All deterministic — no docker, no network.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const init = require('../../src/pensieve-sdk/lib/init.cjs');
const close = require('../../src/pensieve-sdk/lib/close.cjs');
const state = require('../../src/pensieve-sdk/lib/state.cjs');
const liveness = require('../../src/pensieve-sdk/lib/liveness.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const SQUID_DNS = 'HTTP/1.1 503 Service Unavailable\r\nServer: squid\r\nX-Squid-Error: ERR_DNS_FAIL 0\r\n\r\n';
const LIVE = 'HTTP/1.1 200 OK\r\nServer: nginx\r\n\r\n';

function makeEng(status) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-close-'));
  process.env.PENSIEVE_HOME = path.join(root, 'pensieve-home');
  const r = init.initEngagement({ client: 'acme', target: 'https://t.acme.test', methodology: 'web', cwd: root });
  // pin the ladder position without walking the real gate chain
  fs.writeFileSync(path.join(r.path, 'STATE.md'),
    fm.set(fs.readFileSync(path.join(r.path, 'STATE.md'), 'utf8'), 'status', status));
  return r.path;
}

function makeUnreachable(dir) {
  return liveness.livenessFromProbes(dir, [
    { host: 't.acme.test', http: SQUID_DNS, https: SQUID_DNS },
  ]);
}

// ---------- the default path is unchanged ----------

test('close: completed from recon is still refused (default path untouched)', () => {
  const dir = makeEng('recon');
  assert.throws(() => close.close(dir, {}), /delivered\|retesting \(current: recon\)/);
});

test('close: completed from delivered still works and carries no close_reason', () => {
  const dir = makeEng('delivered');
  const r = close.close(dir, {});
  assert.equal(r.closed, path.basename(dir));
  const eng = state.list().find((e) => e.id === path.basename(dir));
  assert.equal(eng.close_reason, undefined);
});

// ---------- early close gates ----------

test('close: unknown reason refused with the accepted list', () => {
  const dir = makeEng('recon');
  assert.throws(() => close.close(dir, { reason: 'bored', by: 'x' }),
    /unknown close reason: bored/);
});

test('close: early close without --by refused (owner-gated, risk_accepted precedent)', () => {
  const dir = makeEng('recon');
  makeUnreachable(dir);
  assert.throws(() => close.close(dir, { reason: 'unreachable' }), /--by/);
});

test('close: unreachable without a liveness run refused with the fix-it hint', () => {
  const dir = makeEng('recon');
  assert.throws(() => close.close(dir, { reason: 'unreachable', by: 'owner' }), /scope\.liveness/);
});

test('close: unreachable with a LIVE verdict refused — the target answered', () => {
  const dir = makeEng('recon');
  liveness.livenessFromProbes(dir, [{ host: 't.acme.test', http: LIVE, https: LIVE }]);
  assert.throws(() => close.close(dir, { reason: 'unreachable', by: 'owner' }), /verdict is 'live'/);
});

test('close: unreachable with a fabricated evidence id refused (no fabrication lane)', () => {
  const dir = makeEng('recon');
  makeUnreachable(dir);
  // tamper: point the verdict at an id that is not in the ledger
  const file = path.join(dir, 'recon', 'LIVENESS.md');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, fm.set(text, 'evidence', ['E-deadbeef']));
  assert.throws(() => close.close(dir, { reason: 'unreachable', by: 'owner' }), /E-deadbeef/);
});

test('close: already-closed engagement refused (no double close)', () => {
  const dir = makeEng('closed');
  assert.throws(() => close.close(dir, { reason: 'withdrawn', by: 'x' }), /already closed/);
});

// ---------- early close success paths ----------

test('close: unreachable + by → closed FROM RECON, close_reason everywhere', () => {
  const dir = makeEng('recon');
  makeUnreachable(dir);
  const r = close.close(dir, { reason: 'unreachable', by: 'abdulr7man', note: 'dead target, owner chose early close' });
  assert.equal(r.closed, path.basename(dir));
  // STATE.md: closed + close_reason
  const st = fs.readFileSync(path.join(dir, 'STATE.md'), 'utf8');
  assert.equal(fm.get(st, 'status'), 'closed');
  assert.equal(fm.get(st, 'close_reason'), 'unreachable');
  assert.equal(fm.get(st, 'closed_by'), 'abdulr7man');
  // registry: closed_at + close_reason
  const eng = state.list().find((e) => e.id === path.basename(dir));
  assert.equal(eng.close_reason, 'unreachable');
  assert.ok(eng.closed_at);
  // retrospective records the reason
  const retro = fs.readFileSync(path.join(dir, 'RETROSPECTIVE.md'), 'utf8');
  assert.match(retro, /unreachable/);
});

test('close: withdrawn from scoped with by+note works (no liveness required)', () => {
  const dir = makeEng('scoped');
  const r = close.close(dir, { reason: 'withdrawn', by: 'client', note: 'client pulled the plug' });
  assert.equal(r.closed, path.basename(dir));
  const st = fs.readFileSync(path.join(dir, 'STATE.md'), 'utf8');
  assert.equal(fm.get(st, 'status'), 'closed');
  assert.equal(fm.get(st, 'close_reason'), 'withdrawn');
});

test('close: early close refuses on a broken evidence chain (ADR-016 still rules)', () => {
  const dir = makeEng('recon');
  makeUnreachable(dir);
  // fork the chain: append a bogus record to the JSONL ledger (INDEX.md)
  const idx = path.join(dir, 'evidence', 'INDEX.md');
  fs.appendFileSync(idx, '{"seq":99,"id":"E-bogus","sha256":"00","path":"x","entry_hash":"00","stored_at":"now","prev_hash":"00"}\n');
  assert.throws(() => close.close(dir, { reason: 'unreachable', by: 'owner' }), /chain/i);
});

// ---------- state machine close edge ----------

test('setStatus: closed from recon allowed ONLY via the closeReason option (internal close path)', () => {
  const dir = makeEng('recon');
  state.setStatus(dir, 'closed', { closeReason: 'unreachable' });
  assert.equal(fm.get(fs.readFileSync(path.join(dir, 'STATE.md'), 'utf8'), 'status'), 'closed');
});

test('setStatus: closed from recon WITHOUT the option still refused (public path stays gated)', () => {
  const dir = makeEng('recon');
  assert.throws(() => state.setStatus(dir, 'closed'), /invalid transition/);
});
