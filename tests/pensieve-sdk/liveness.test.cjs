'use strict';
/**
 * liveness.test.cjs — REACH-01 (v1.1): the contained reachability pre-check.
 *
 * TDD suite for lib/liveness.cjs. classify() maps a proxied curl response
 * to a host state (X-Squid-Error ids vs a real app response);
 * livenessFromProbes() turns probe outputs into the engagement verdict,
 * the evidence ledger entries, and recon/LIVENESS.md (frontmatter verdict
 * the close gate reads). All deterministic — no docker, no network.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const liveness = require('../../src/pensieve-sdk/lib/liveness.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const SQUID_DNS = 'HTTP/1.1 503 Service Unavailable\r\nServer: squid\r\nMime-Version: 1.0\r\nX-Squid-Error: ERR_DNS_FAIL 0\r\nContent-Type: text/html\r\n\r\n';
const SQUID_CONN = 'HTTP/1.1 503 Service Unavailable\r\nServer: squid\r\nX-Squid-Error: ERR_CONNECT_FAIL 0\r\n\r\n';
const LIVE = 'HTTP/1.1 200 OK\r\nServer: nginx\r\nContent-Type: text/html\r\n\r\n<!DOCTYPE html>...';

function makeEng() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-liv-'));
}

function livenessFile(dir) {
  return path.join(dir, 'recon', 'LIVENESS.md');
}

// ---------- classify ----------

test('classify: a real app response (no X-Squid-Error) is live and resolved', () => {
  const c = liveness.classify(LIVE);
  assert.equal(c.live, true);
  assert.equal(c.resolved, true);
  assert.equal(c.squidError, null);
});

test('classify: ERR_DNS_FAIL means the host does not resolve', () => {
  const c = liveness.classify(SQUID_DNS);
  assert.equal(c.live, false);
  assert.equal(c.resolved, false);
  assert.equal(c.squidError, 'ERR_DNS_FAIL');
});

test('classify: ERR_CONNECT_FAIL means resolved but not answering', () => {
  const c = liveness.classify(SQUID_CONN);
  assert.equal(c.live, false);
  assert.equal(c.resolved, true);
  assert.equal(c.squidError, 'ERR_CONNECT_FAIL');
});

test('classify: empty/blank response text is not live (fail-closed)', () => {
  const c = liveness.classify('');
  assert.equal(c.live, false);
});

// ---------- livenessFromProbes ----------

test('livenessFromProbes: all-unreachable hosts → verdict unreachable, LIVENESS.md written, evidence recorded', () => {
  const dir = makeEng();
  const r = liveness.livenessFromProbes(dir, [
    { host: 'dead.example.com', http: SQUID_DNS, https: SQUID_DNS },
  ]);
  assert.equal(r.verdict, 'unreachable');
  assert.equal(r.hosts.length, 1);
  assert.equal(r.hosts[0].host, 'dead.example.com');
  assert.equal(r.hosts[0].resolved, false);
  assert.equal(r.hosts[0].live, false);
  assert.ok(fs.existsSync(livenessFile(dir)), 'recon/LIVENESS.md written');
  const text = fs.readFileSync(livenessFile(dir), 'utf8');
  assert.equal(fm.get(text, 'verdict'), 'unreachable');
  assert.ok(fm.get(text, 'checked_at'), 'checked_at frontmatter');
  // evidence recorded and verifiable
  const eid = r.hosts[0].evidence[0];
  assert.match(eid, /^E-/);
  const v = evidence.verify(dir, eid);
  assert.equal(v.ok, true);
  // the evidence ids ride the LIVENESS.md frontmatter (what the close gate reads)
  const ids = fm.get(text, 'evidence');
  assert.ok(Array.isArray(ids) ? ids.includes(eid) : String(ids).includes(eid));
});

test('livenessFromProbes: any live host → verdict live', () => {
  const dir = makeEng();
  const r = liveness.livenessFromProbes(dir, [
    { host: 'dead.example.com', http: SQUID_DNS, https: SQUID_DNS },
    { host: 'alive.example.com', http: LIVE, https: LIVE },
  ]);
  assert.equal(r.verdict, 'live');
  assert.equal(r.hosts.find((h) => h.host === 'alive.example.com').live, true);
  assert.equal(fm.get(fs.readFileSync(livenessFile(dir), 'utf8'), 'verdict'), 'live');
});

test('livenessFromProbes: resolved-but-silent host is unreachable with resolved=true detail', () => {
  const dir = makeEng();
  const r = liveness.livenessFromProbes(dir, [
    { host: 'silent.example.com', http: SQUID_CONN, https: SQUID_CONN },
  ]);
  assert.equal(r.verdict, 'unreachable');
  assert.equal(r.hosts[0].resolved, true, 'DNS resolved; the host just does not answer');
});

test('livenessFromProbes: re-run replaces the verdict (latest run is the record)', () => {
  const dir = makeEng();
  liveness.livenessFromProbes(dir, [{ host: 'a.example.com', http: SQUID_DNS, https: SQUID_DNS }]);
  const r = liveness.livenessFromProbes(dir, [{ host: 'a.example.com', http: LIVE, https: LIVE }]);
  assert.equal(r.verdict, 'live');
  assert.equal(fm.get(fs.readFileSync(livenessFile(dir), 'utf8'), 'verdict'), 'live');
});

// ---------- readLiveness (the close gate's input) ----------

test('readLiveness: missing file throws with the run-it hint', () => {
  const dir = makeEng();
  assert.throws(() => liveness.readLiveness(dir), /LIVENESS\.md/);
});

test('readLiveness: returns { verdict, evidence } from the frontmatter', () => {
  const dir = makeEng();
  liveness.livenessFromProbes(dir, [{ host: 'a.example.com', http: SQUID_DNS, https: SQUID_DNS }]);
  const liv = liveness.readLiveness(dir);
  assert.equal(liv.verdict, 'unreachable');
  assert.ok(liv.evidence.length >= 1);
});
