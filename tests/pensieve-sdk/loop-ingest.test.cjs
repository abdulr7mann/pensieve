'use strict';
/**
 * loop-ingest.test.cjs — Phase 29 Plan 02 (LOOP-02), RED-first spec.
 *
 * `loop.ingest-discoveries --engagement <dir> --file <path> [--json]` is the
 * worker-discovery WRITEBACK at the wave boundary: workers record discovered
 * hosts/services in their scratch (SPAWN-PROTOCOL rule 6) and RETURN the file
 * path; the ORCHESTRATOR — only — ingests it here, BEFORE `loop.candidates`
 * derives the next wave's adaptive candidates (LOOP-01).
 *
 * DOOR-LEVEL refusal (the core contract): recon.recordHost validates FORMAT
 * (empty host, unsafe chars, ports) but not scope — the scope gate lives at
 * consumption (graph.build / loop.candidates). Worker discoveries enter
 * through THIS door instead: every entry is validated against scope
 * (scope.parse + scope.check verdict allow) BEFORE any write. In-scope
 * entries are recorded via the existing recon.recordHost; out-of-scope
 * entries are REFUSED per-entry — the host is named in the result, recorded
 * NOWHERE, never silently dropped.
 *
 * Fail-closed, two layers:
 *   - ATOMIC: malformed file / non-array / invalid entry shape → ok:false,
 *     NOTHING recorded (validation of EVERY entry precedes ANY write);
 *   - per-entry: a mixed file reports [{host, accepted|refused, reason}].
 *
 * The chain truth: an in-scope ingested host subsequently appears as a
 * new-host candidate in loop.candidates (the 29-01 derivation).
 *
 * The evidence hash chain is untouched by ingest (the ledger is not
 * involved); the existing tripwire tests stay green regardless.
 *
 * RED today: loop.ingestDiscoveries does not exist.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SDK_BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
const loop = require('../../src/pensieve-sdk/lib/loop.cjs');
const init = require('../../src/pensieve-sdk/lib/init.cjs');

// Test isolation (2026-12-03): in-process initEngagement registers the
// engagement in $PENSIEVE_HOME/engagements.json (default ~/.pensieve) — isolate
// so the suite never writes to the real user home.
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-loopi-home-'));
const recon = require('../../src/pensieve-sdk/lib/recon.cjs');
const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const paths = require('../../src/pensieve-sdk/lib/paths.cjs');

/* ---------------------------------------------------------------------------
 * Fixtures (the loop-candidates.test.cjs pattern: scratch engagement from the
 * init skeleton + a scratch packs root with one web-applicable pack).
 * ------------------------------------------------------------------------- */

function buildPacks() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ingest-packs-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content, 'utf8');
  };
  write(
    'webloop/pack.yaml',
    [
      'name: "Loop fixture web pack"',
      'slug: webloop',
      'version: "1.0"',
      'tier: DEFAULT',
      'applies_to:',
      '  - web',
      'checklist: checklist.md',
    ].join('\n')
  );
  write(
    'webloop/checklist.md',
    [
      '| ID | title | status |',
      '|----|-------|--------|',
      '| WLP-01 | Newly recorded host recon sweep | - |',
      '| WLP-02 | Second uncovered web check | - |',
      '| WLP-DISC-548 | Directory listing exposure check (CWE-548) | - |',
    ].join('\n') + '\n'
  );
  return root;
}

/**
 * Scratch engagement. init's default scope: AST-001 api.example.com in scope
 * (subdomains allowed by scope.check's subdomain rule); everything else
 * default-denied — evil.example.net is out of scope.
 */
function mkEng(packsRoot) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ingest-eng-'));
  const { path: dir } = init.initEngagement({
    client: 'example', target: 'api.example.com', methodology: 'web', cwd: tmp,
  });
  pack.enable(dir, 'webloop');
  return dir;
}

/** write a discovery file: a JSON array (or raw string for malformed cases) */
function writeDisc(dir, name, entries) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(
    file,
    typeof entries === 'string' ? entries : JSON.stringify(entries, null, 2) + '\n',
    'utf8'
  );
  return file;
}

/** the recorded hosts of recon/surface.json (absent file = empty surface) */
function surfaceHosts(dir) {
  return recon.readSurface(dir).hosts.map((h) => h.host).sort();
}

function sdkRun(packsRoot, argv) {
  const res = spawnSync(process.execPath, [SDK_BIN, ...argv], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_PACKS_DIR: packsRoot },
  });
  return JSON.parse(res.stdout);
}

/* ---------------------------------------------------------------------------
 * In-scope entries are recorded (via the existing recon.recordHost).
 * ------------------------------------------------------------------------- */

test('in-scope: an accepted entry is recorded into the recon surface with its port', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', [
    { host: 'api.example.com', port: 443, source: 'PLAN-004/worker' },
  ]);

  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.results.length, 1);
  assert.equal(r.data.results[0].host, 'api.example.com', 'the entry host is named');
  assert.equal(r.data.results[0].status, 'accepted');
  assert.match(r.data.results[0].reason, /in scope/, 'reason carries the scope verdict');
  assert.deepEqual(r.data.counts, { accepted: 1, refused: 0 });

  // recorded through recon.recordHost: host + service port land in surface.json
  const surface = recon.readSurface(dir);
  assert.deepEqual(
    surface.hosts.map((h) => ({ host: h.host, services: h.services })),
    [{ host: 'api.example.com', services: [{ port: 443 }] }],
    'the accepted host is in the surface with its port service'
  );

  // idempotent re-ingest: recordHost dedupes — no duplicate host, no dup ports
  const again = loop.ingestDiscoveries(dir, file);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(recon.readSurface(dir).hosts.length, 1, 're-ingest does not duplicate the host');
  assert.deepEqual(
    recon.readSurface(dir).hosts[0].services,
    [{ port: 443 }],
    'port services merge without duplicates'
  );
});

/* ---------------------------------------------------------------------------
 * Out-of-scope entries: refused per-entry, host named, recorded NOWHERE.
 * ------------------------------------------------------------------------- */

test('out-of-scope: refused per-entry with the host named — recorded nowhere (default-deny)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', [
    { host: 'evil.example.net', port: 8080, source: 'worker-007' },
  ]);

  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, true, 'a valid file of only-refused entries is ok:true — refusal is per-entry, not a file error');
  assert.deepEqual(
    r.data.results,
    [{ host: 'evil.example.net', status: 'refused', reason: 'not in scope (default-deny)' }],
    'the out-of-scope host is named, refused, with the scope reason'
  );
  assert.deepEqual(r.data.counts, { accepted: 0, refused: 1 });

  // recorded NOWHERE: the surface file was never even created
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'surface.json never written');
  assert.deepEqual(surfaceHosts(dir), [], 'the refused host is absent from the surface');
});

test('out-of-scope: an EXPLICIT out-of-scope asset is refused with that reason (door-level, not just default-deny)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    [
      '# Scope',
      '',
      '## In Scope',
      '',
      '- AST-001 api.example.com (primary target, ports 80,443)',
      '',
      '## Out of Scope',
      '',
      '- OOS-001 forbidden.example.net',
      '',
    ].join('\n') + '\n'
  );
  const file = writeDisc(dir, 'discoveries.json', [
    { host: 'forbidden.example.net' },
    { host: 'api.example.com' },
  ]);

  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.results[0].status, 'refused');
  assert.match(r.data.results[0].reason, /explicitly out of scope/, 'the explicit OOS reason names the scope entry');
  assert.equal(r.data.results[1].status, 'accepted');
  assert.deepEqual(surfaceHosts(dir), ['api.example.com'], 'only the in-scope host was recorded');
});

/* ---------------------------------------------------------------------------
 * Mixed file: per-entry split results.
 * ------------------------------------------------------------------------- */

test('mixed file: per-entry split — in-scope recorded, out-of-scope refused and absent from surface', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', [
    { host: 'evil.example.net', port: 443, source: 'PLAN-004/worker-a' },
    { host: 'api.example.com', port: 443, source: 'PLAN-004/worker-a' },
    { host: 'staging.api.example.com', port: 8443, source: 'PLAN-005/worker-b' },
    { host: 'mail.example.net', source: 'PLAN-005/worker-b' },
  ]);

  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, true, JSON.stringify(r));

  // per-entry results, file order, every entry answered (none silently dropped)
  assert.deepEqual(
    r.data.results.map((x) => [x.host, x.status]),
    [
      ['evil.example.net', 'refused'],
      ['api.example.com', 'accepted'],
      ['staging.api.example.com', 'accepted'],
      ['mail.example.net', 'refused'],
    ],
    'mixed file -> per-entry accepted|refused, in file order'
  );
  assert.match(r.data.results[2].reason, /subdomain of in-scope/, 'subdomain of an in-scope asset is in scope');
  assert.deepEqual(r.data.counts, { accepted: 2, refused: 2 });

  // the surface carries ONLY the accepted hosts
  assert.deepEqual(
    surfaceHosts(dir),
    ['api.example.com', 'staging.api.example.com'],
    'out-of-scope hosts are absent from surface.json'
  );
});

/* ---------------------------------------------------------------------------
 * Atomic fail-closed: malformed file / non-array / invalid entry shape.
 * ------------------------------------------------------------------------- */

test('atomic: a malformed (non-JSON) file refuses with NOTHING recorded', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', '{oops, not json');

  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, false);
  assert.match(r.error, /not valid JSON/);
  assert.equal(r.data, null);
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'nothing recorded');
});

test('atomic: a non-array JSON file refuses with NOTHING recorded', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', { host: 'api.example.com' });

  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, false);
  assert.match(r.error, /array/);
  assert.equal(r.data, null);
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'nothing recorded');
});

test('atomic: an invalid entry shape refuses the WHOLE file — even the in-scope sibling is not recorded', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);

  const badFiles = [
    ['api.example.com'],                          // entry not an object
    [{ port: 443 }],                              // host missing
    [{ host: '' }],                               // host empty
    [{ host: 42 }],                               // host not a string
    [{ host: 'api.example.com', port: 'https' }], // port not numeric
    [{ host: 'api.example.com', port: 0 }],       // port out of range
    [{ host: 'api.example.com', port: 70000 }],   // port out of range
    [{ host: 'api.example.com', source: 7 }],     // source not a string
    [{ host: 'api.example.com', note: 'x' }],     // unknown key
    [{ host: 'ev|l.example.com' }],               // unsafe chars (report-injection guard)
    [{ host: '' }, { host: 'api.example.com' }],  // THE atomic case: bad first, in-scope second
  ];
  for (const entries of badFiles) {
    const file = writeDisc(dir, 'discoveries.json', entries);
    const r = loop.ingestDiscoveries(dir, file);
    assert.equal(r.ok, false, `entries ${JSON.stringify(entries)} must refuse atomically`);
    assert.match(r.error, /index 0|not valid JSON|array/, `the refusal names the problem: ${r.error}`);
    assert.equal(r.data, null);
    assert.equal(
      fs.existsSync(paths.reconSurfaceFile(dir)),
      false,
      `NOTHING recorded for ${JSON.stringify(entries)} — validation precedes ANY write`
    );
  }
});

/* ---------------------------------------------------------------------------
 * The chain truth: an in-scope ingested host becomes a new-host candidate.
 * ------------------------------------------------------------------------- */

test('chain: an in-scope ingested host appears as a new-host candidate in loop.candidates', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);

  // empty surface -> zero candidates (nothing enables new-host work)
  const before = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(before.ok, true);
  assert.deepEqual(before.data.candidates, []);

  // a worker discovered the primary target mid-wave and returned the file
  const file = writeDisc(path.join(dir, 'runs', 'scratch', 'PLAN-004'), 'discoveries.json', [
    { host: 'api.example.com', port: 443, source: 'PLAN-004/worker-a' },
    { host: 'evil.example.net', port: 443, source: 'PLAN-004/worker-a' },
  ]);
  const ing = loop.ingestDiscoveries(dir, file);
  assert.equal(ing.ok, true, JSON.stringify(ing));
  assert.deepEqual(ing.data.counts, { accepted: 1, refused: 1 });

  // the boundary THEN derives candidates — the ingested host enables them
  const after = loop.candidates({ engagementDir: dir, packsRoot });
  assert.equal(after.ok, true, JSON.stringify(after));
  const got = after.data.candidates.map((c) => ({ source: c.source, item: c.items[0], host: c.rationale.host }));
  assert.deepEqual(
    got,
    [
      { source: 'new-host', item: 'WLP-01', host: 'api.example.com' },
      { source: 'new-host', item: 'WLP-02', host: 'api.example.com' },
      { source: 'new-host', item: 'WLP-DISC-548', host: 'api.example.com' },
    ],
    'the in-scope ingested host feeds the 29-01 new-host derivation'
  );
  assert.equal(after.data.counts['new-host'], 3);
});

/* ---------------------------------------------------------------------------
 * Hash chain untouched: the evidence ledger is not involved in ingest.
 * ------------------------------------------------------------------------- */

test('ledger untouched: ingest writes no evidence — the hash chain is not involved', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const evSrc = path.join(dir, 'probe.txt');
  fs.writeFileSync(evSrc, '=== GET / ===\n200 OK\n');
  evidence.store(dir, evSrc, { note: 'pre-ingest baseline' });

  const snapEvidence = () => {
    const out = {};
    const walk = (d) => {
      for (const f of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const p = path.join(d, f.name);
        if (f.isDirectory()) walk(p);
        else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
      }
    };
    walk(paths.evidenceDir(dir));
    return out;
  };
  const before = snapEvidence();

  const file = writeDisc(dir, 'discoveries.json', [
    { host: 'api.example.com', port: 443 },
    { host: 'evil.example.net', port: 443 },
  ]);
  const r = loop.ingestDiscoveries(dir, file);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(snapEvidence(), before, 'ingest changes nothing under evidence/ — the ledger is untouched');
});

/* ---------------------------------------------------------------------------
 * Fail-closed engagement + missing file (the loop.candidates conventions).
 * ------------------------------------------------------------------------- */

test('fail-closed: missing/invalid engagement and missing file are ok:false, never a guess', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', [{ host: 'api.example.com' }]);

  const noDir = loop.ingestDiscoveries('', file);
  assert.equal(noDir.ok, false, 'no engagement dir -> ok:false');
  assert.match(noDir.error, /engagement dir/);
  assert.equal(noDir.data, null);

  const notEng = loop.ingestDiscoveries(fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ingest-noeng-')), file);
  assert.equal(notEng.ok, false, 'a plain dir without STATE.md -> ok:false');
  assert.match(notEng.error, /engagement not found/i);
  assert.equal(notEng.data, null);

  const noFile = loop.ingestDiscoveries(dir, '');
  assert.equal(noFile.ok, false, 'no --file -> ok:false');
  assert.match(noFile.error, /file/);

  const missing = loop.ingestDiscoveries(dir, path.join(dir, 'nope-does-not-exist.json'));
  assert.equal(missing.ok, false, 'a nonexistent discovery file -> ok:false');
  assert.match(missing.error, /not found|unreadable/);
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'nothing recorded in any refusal path');
});

/* ---------------------------------------------------------------------------
 * CLI wiring: verb + strict-args (the 19-02 pattern).
 * ------------------------------------------------------------------------- */

test('CLI: loop.ingest-discoveries --engagement --file returns the same split (JSON envelope)', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(path.join(dir, 'runs', 'scratch', 'PLAN-004'), 'discoveries.json', [
    { host: 'evil.example.net', port: 443, source: 'PLAN-004/worker-a' },
    { host: 'api.example.com', port: 443, source: 'PLAN-004/worker-a' },
  ]);

  const r = sdkRun(packsRoot, ['loop.ingest-discoveries', '--engagement', dir, '--file', file, '--json']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(
    r.data.results.map((x) => [x.host, x.status]),
    [['evil.example.net', 'refused'], ['api.example.com', 'accepted']],
    'CLI output matches the lib ingest'
  );
  assert.deepEqual(r.data.counts, { accepted: 1, refused: 1 });

  // the on-disk surface carries the accepted host and NOT the refused one
  const raw = fs.readFileSync(paths.reconSurfaceFile(dir), 'utf8');
  assert.ok(raw.includes('api.example.com'), 'accepted host is in surface.json');
  assert.ok(!raw.includes('evil.example.net'), 'refused host is ABSENT from surface.json');
});

test('CLI: strict-args — a typo\'d flag is refused BEFORE any state is touched', () => {
  const packsRoot = buildPacks();
  const dir = mkEng(packsRoot);
  const file = writeDisc(dir, 'discoveries.json', [{ host: 'api.example.com' }]);

  const r = sdkRun(packsRoot, ['loop.ingest-discoveries', '--engagement', dir, '--file', file, '--fille', 'x']);
  assert.equal(r.ok, false, 'a typo\'d flag must be refused, not silently dropped');
  assert.match(r.error, /unknown option --fille/, 'the refusal names the flag');
  assert.match(r.error, /--engagement/, 'the refusal lists the accepted flags');
  assert.match(r.error, /--file/, 'the accepted set includes --file');
  assert.match(r.error, /--json/, 'the accepted set includes --json');
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'fail-closed BEFORE any state touched');
});

test('CLI: fails closed on a non-engagement dir and on missing --engagement/--file', () => {
  const packsRoot = buildPacks();

  const notEng = sdkRun(packsRoot, [
    'loop.ingest-discoveries',
    '--engagement', fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-ingest-nope-')),
    '--file', 'whatever.json',
  ]);
  assert.equal(notEng.ok, false);
  assert.match(notEng.error, /engagement not found/i);

  const noEng = sdkRun(packsRoot, ['loop.ingest-discoveries', '--file', 'whatever.json']);
  assert.equal(noEng.ok, false);
  assert.match(noEng.error, /engagement/);

  const dir = mkEng(packsRoot);
  const noFile = sdkRun(packsRoot, ['loop.ingest-discoveries', '--engagement', dir]);
  assert.equal(noFile.ok, false);
  assert.match(noFile.error, /file/);
  assert.equal(fs.existsSync(paths.reconSurfaceFile(dir)), false, 'nothing recorded');
});
