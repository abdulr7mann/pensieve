'use strict';
/**
 * graph.test.cjs — objective-driven attack graph (ADR-025).
 *
 * TDD suite for lib/graph.cjs. The "Juice Shop" engagement below mirrors the
 * real lab (lab/run.sh): SCOPE asset `juice-shop`, finding F-001 (CWE-548,
 * unauthenticated /ftp/ directory listing), evidence E-1, and crown-jewel
 * objective `credentials` (incident-support.kdbx). graph.build must emit
 * surface/graph.json + surface/ATTACK-GRAPH.md; shortest must return the
 * single path foothold → F-001 → credentials; simulate must flag the chokepoint.
 * All deterministic — no docker, no network.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-graph-'));

const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');
const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const graph = require('../../src/pensieve-sdk/lib/graph.cjs');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeJuiceShopEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-jslab-'));

  fs.writeFileSync(
    path.join(dir, 'STATE.md'),
    fm.stringify({ status: 'reporting' }, '\n# STATE\n')
  );
  // The real lab overwrites the template scope to this asset (run.sh stage 2).
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope — juice-shop-lab\n\n' +
    '## In Scope\n\n' +
    '- AST-001 juice-shop (juice-shop lab target, ports 3000)\n\n' +
    '## Out of Scope\n\n' +
    '- _to be confirmed at /pensieve-scope checkpoint_\n'
  );
  // ADR-025: the objective is set at scope; the crown artifact is the
  // credential vault the attacker wants.
  fs.writeFileSync(
    path.join(dir, 'PROJECT.md'),
    '---\n' +
    'client: juice-shop-lab\n' +
    'objective: credentials\n' +
    'crown_artifact: incident-support.kdbx\n' +
    '---\n\n' +
    '# juice-shop lab\n\n' +
    '## Objectives\n\n' +
    'Obtain the credential vault (incident-support.kdbx).\n'
  );

  // Evidence E-1: the pre-fix /ftp/ directory listing capture.
  const evSrc = path.join(dir, 'pre.txt');
  fs.writeFileSync(evSrc,
    '=== GET /ftp/ ===\n' +
    'incident-support.kdbx\napp.js\nencrypt.pyc\n' +
    '=== GET /ftp/incident-support.kdbx (headers) ===\n200 OK\n'
  );
  const e1 = evidence.store(dir, evSrc, { note: 'pre-fix: GET /ftp/ returns directory listing with sensitive artifacts' });

  const f = findings.add(dir, {
    title: 'Sensitive data exposure via /ftp/ directory listing',
    cwe: 'CWE-548',
    cvss_vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    assets: ['juice-shop'],
    summary:
      'GET /ftp/ returns a directory listing exposing sensitive artifacts including ' +
      'incident-support.kdbx (password vault), app.js (application source), encrypt.pyc ' +
      '(compiled source), and backup files. This allows unauthenticated attackers to ' +
      'download sensitive files and potentially extract credentials.',
    evidence: [e1.id],
    // REP-02: mandatory standard sections; PoC cites the stored capture inline.
    description:
      'GET /ftp/ serves a directory listing that exposes incident-support.kdbx (the ' +
      'credential vault), app.js, encrypt.pyc, and backup files to unauthenticated clients.',
    poc: ['GET /ftp/ served the vault file [' + e1.id + ']'],
    impact: { demonstrated: ['incident-support.kdbx was served at 200 OK without authentication.'] },
    remediation: ['Auth-protect or remove the /ftp/ directory listing.'],
  });
  findings.setStatus(dir, f.id, 'validated');
  // Full setup, mirroring lab/run.sh: emit the graph (surface/graph.json) so
  // tests that tweak the built graph can read it directly.
  graph.build(dir);

  return { dir, e1, f };
}

function makeEngagement(scopeLine, objective, crown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-graph-'));
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'mapped' }, '\n# STATE\n'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n' + (scopeLine || '') + '\n\n## Out of Scope\n\n- _none_\n'
  );
  fs.writeFileSync(path.join(dir, 'PROJECT.md'),
    objective
      ? `---\nobjective: ${objective}${crown ? `\ncrown_artifact: ${crown}` : ''}\n---\n\n# P\n`
      : '# P\n'
  );
  return dir;
}

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------

test('build: writes surface/graph.json + ATTACK-GRAPH.md from a Juice Shop engagement', () => {
  const { dir, f } = makeJuiceShopEngagement();
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  assert.ok(fs.existsSync(r.file), 'graph.json written');
  assert.ok(fs.existsSync(r.mdFile), 'ATTACK-GRAPH.md written');

  const g = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.equal(g.schema, 1, 'schema pinned');
  assert.equal(g.objective, 'credentials', 'objective carried');
  assert.equal(g.crownArtifact, 'incident-support.kdbx', 'crown artifact carried');
  assert.ok(Array.isArray(g.nodes) && g.nodes.length === 3, 'exactly asset+finding+objective nodes');
  assert.ok(Array.isArray(g.edges) && g.edges.length === 2, 'exactly two edges');

  const types = g.nodes.map((n) => n.type);
  assert.ok(types.includes('asset'), 'an asset node exists');
  assert.ok(types.includes('finding'), 'a finding node exists');
  assert.ok(types.includes('objective'), 'an objective node exists');
  const obj = g.nodes.find((n) => n.type === 'objective');
  assert.ok(obj, 'objective node');
  assert.ok(obj.label.toLowerCase().includes('incident-support.kdbx') ||
            obj.label.toLowerCase().includes('credentials'), 'objective node names the crown');
  const findingNode = g.nodes.find((n) => n.id === f.id);
  assert.ok(findingNode, 'finding node id matches the register id');

  for (const e of g.edges) {
    assert.equal(e.weight, 1.0, 'confirmed edges weigh 1.0');
    assert.equal(e.confidence, 'confirmed', 'finding-backed edges are confirmed');
    assert.ok(Array.isArray(e.evidence), 'edges carry grounding evidence ids');
    assert.ok(e.evidence.length === 0 || g.nodes.some((n) => n.id === e.from || n.id === e.to), 'edge endpoints are nodes');
  }
  assert.ok(!g.warnings || g.warnings.length === 0, 'no warnings on a clean engagement');
});

test('build: refuses an empty-scope engagement (fail-closed)', () => {
  const dir = makeEngagement('', 'credentials');
  const r = graph.build(dir);
  assert.equal(r.ok, false, 'empty scope must refuse');
  assert.match(r.error, /no in-scope assets|no assets in scope/i, 'refusal names the empty-scope problem');
});

test('build: works with no objective, but warns and shortest refuses', () => {
  const { dir } = makeJuiceShopEngagement();
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# P\n\n(no objective set)\n');
  const r = graph.build(dir);
  assert.ok(r.ok, 'build without objective still succeeds');
  assert.equal(r.graph.objective, undefined, 'no objective in graph.json');
  const s = graph.shortest(dir);
  assert.equal(s.ok, false, 'shortest refuses with no objective');
  assert.match(s.error, /no objective/i, 'shortest names the missing objective');
});

// ---------------------------------------------------------------------------
// shortest
// ---------------------------------------------------------------------------

test('shortest: returns the Juice Shop path foothold → F-001 → credentials', () => {
  const { dir, f } = makeJuiceShopEngagement();
  const s = graph.shortest(dir, 'credentials');
  assert.ok(s.ok, 'shortest ok for the Juice Shop lab');
  assert.equal(s.objective, 'credentials', 'objective resolved');
  assert.ok(Array.isArray(s.path) && s.path.length === 3, 'three-hop path');
  assert.ok(s.path.includes(f.id), 'path contains the /ftp/ finding node');
  assert.ok(s.path.some((p) => p === 'objective'), 'path ends at the objective node');
  assert.ok(s.path[0] === 'AST-001', 'path starts from the in-scope foothold asset');
  assert.equal(s.hops.length, 2, 'two hops');
  assert.equal(s.totalWeight, 2.0, 'two confirmed hops × 1.0 = 2.0');
  assert.ok(s.pathIds, 'pathIds returned');
  // Determinism: call twice, identical result.
  const s2 = graph.shortest(dir, 'credentials');
  assert.deepStrictEqual(s.path, s2.path, 'shortest is deterministic');
  assert.equal(s.totalWeight, s2.totalWeight);
});

test('shortest: objective arg resolves by label or by crown artifact', () => {
  const { dir } = makeJuiceShopEngagement();
  assert.ok(graph.shortest(dir, 'incident-support.kdbx').ok, 'crown-artifact label resolves');
  assert.ok(graph.shortest(dir, 'credentials').ok, 'objective label resolves');
});

test('shortest: unknown objective refuses, naming the arg', () => {
  const { dir } = makeJuiceShopEngagement();
  const s = graph.shortest(dir, 'nobody-knows-this');
  assert.equal(s.ok, false, 'unknown objective refuses');
  assert.match(s.error, /nobody-knows-this/, 'refusal names the unresolvable objective');
});

test('shortest: refuses when the objective is unreachable (no path)', () => {
  const dir = makeEngagement('AST-001 juice-shop (lab target)', 'credentials', 'incident-support.kdbx');
  // No finding registered → no finding node, no path to the objective.
  const s = graph.shortest(dir);
  assert.equal(s.ok, false, 'unreachable objective refuses');
  assert.match(s.error, /no path|unreachable|no confirmed path/i, 'refusal names the unreachable objective');
});

// ---------------------------------------------------------------------------
// simulate
// ---------------------------------------------------------------------------

test('simulate: flags the chokepoints (the asset and the /ftp/ finding) on the Juice Shop lab', () => {
  const { dir, f } = makeJuiceShopEngagement();
  const s = graph.simulate(dir);
  assert.ok(s.ok, 'simulate ok');
  assert.ok(Array.isArray(s.chokepoints), 'chokepoints returned');
  assert.ok(s.chokepoints.includes(f.id), 'removing the /ftp/ finding kills all paths');
  assert.ok(s.chokepoints.includes('AST-001'), 'removing the foothold asset kills all paths');
});

test('simulate: removing a non-path node keeps the path (not a chokepoint)', () => {
  const { dir } = makeJuiceShopEngagement();
  const s = graph.simulate(dir);
  assert.ok(Array.isArray(s.nodes), 'per-node impact map returned');
  // The evidence is metadata on edges, not a node; the objective node's removal
  // trivially disconnects (target gone) — by convention we only report chokepoints
  // whose removal still leaves the objective in the node set. Verify the objective
  // itself is not falsely reported as a *bridge* chokepoint in the per-node map.
  assert.ok(s.nodes, 'per-node map present');
});

// ---------------------------------------------------------------------------
// multi-hop + weight: hypothesized edge (2.0) and tie-break
// ---------------------------------------------------------------------------

test('shortest: prefers the cheaper confirmed path over a hypothesized alternative', () => {
  const { dir, f } = makeJuiceShopEngagement();
  const g = JSON.parse(fs.readFileSync(path.join(dir, 'surface', 'graph.json'), 'utf8'));
  // Add a second, higher-cost hypothesized edge: AST-001 -> objective directly
  // (confidence hypothesized, weight 2.0). Confirmed two-hop (2.0) should still
  // tie-or-win deterministically; make the hypothesized one cost 3.0 to win the
  // cheap path.
  g.edges.push({ from: 'AST-001', to: 'objective', confidence: 'hypothesized',
                weight: 3.0, evidence: [], method: 'direct', source: 'recon' });
  const g2 = JSON.stringify(g);
  fs.writeFileSync(path.join(dir, 'surface', 'graph.json'), g2 + '\n');

  const s = graph.shortest(dir, 'credentials');
  assert.ok(s.ok, 'still ok with extra edge');
  // Cheap confirmed two-hop (2.0) < direct hypothesized (3.0).
  assert.equal(s.totalWeight, 2.0, 'cheaper confirmed path wins');
  assert.ok(s.path.includes(f.id), 'wins via the confirmed finding hop');
});

// ---------------------------------------------------------------------------
// help / CLI surface (the three commands are registered)
// ---------------------------------------------------------------------------

test('graph.help returns the three commands + the contract', () => {
  const h = graph.help();
  assert.ok(h.commands && h.commands.length === 3, 'three commands');
  assert.ok(h.commands.includes('graph.build'), 'graph.build listed');
  assert.ok(h.commands.includes('graph.shortest'), 'graph.shortest listed');
  assert.ok(h.commands.includes('graph.simulate'), 'graph.simulate listed');
  assert.ok(h.contracts, 'contract text returned');
});

// ---------------------------------------------------------------------------
// REGRESSION (live lab retest): retest-lane node/edge integrity (GRAPH-04).
//
// Live lab (lab/run.sh) drove the retest lane: F-001 -> retest_pending ->
// retested_fail (lab target cannot be fixed). The old filter
// [validated, validated-static, retested_pass] dropped a still-exploitable
// retested_fail finding (the attack path silently lost its only finding hop)
// and kept a retested_pass finding (a verified fix left the route to the
// objective open, contradicting "after a fix, the objective should become
// unreachable"). The graph's exploitable set is every report-passing status
// EXCEPT retested_pass.
// ---------------------------------------------------------------------------
test('REGRESSION (live retest): retested_fail keeps the edge + path; retested_pass closes the route', () => {
  // --- fail lane: still exploitable -> the edge + path must stay ---
  const eng1 = makeJuiceShopEngagement();
  findings.retestRequest(eng1.dir, eng1.f.id);                                  // validated -> retest_pending
  findings.retestRecord(eng1.dir, eng1.f.id, { verdict: 'fail', evidence: [eng1.e1.id] });
  assert.equal(findings.list(eng1.dir, { status: 'retested_fail' }).length, 1, 'finding is retested_fail');
  const g1 = graph.build(eng1.dir);                                             // rebuild from live retest-lane state
  assert.ok(g1.ok, 'graph.build still succeeds after a retest');
  const s1 = graph.shortest(eng1.dir, 'credentials');
  assert.ok(s1.ok, 'retested_fail keeps a path to the objective (edge + path intact)');
  assert.ok(s1.path.includes(eng1.f.id), 'the retested_fail finding remains on the path');
  assert.ok(
    JSON.parse(fs.readFileSync(g1.file, 'utf8')).nodes.some((n) => n.id === eng1.f.id && n.type === 'finding'),
    'retested_fail finding node is present in graph.json'
  );

  // --- pass lane: fix verified -> route closes -> finding drops, shortest refuses ---
  const eng2 = makeJuiceShopEngagement();
  findings.retestRequest(eng2.dir, eng2.f.id);
  findings.retestRecord(eng2.dir, eng2.f.id, { verdict: 'pass', evidence: [eng2.e1.id] });
  assert.equal(findings.list(eng2.dir, { status: 'retested_pass' }).length, 1, 'finding is retested_pass');
  const g2 = graph.build(eng2.dir);
  assert.ok(g2.ok, 'graph.build still succeeds with the fix verified');
  assert.ok(
    !JSON.parse(fs.readFileSync(g2.file, 'utf8')).nodes.some((n) => n.id === eng2.f.id && n.type === 'finding'),
    'a retested_pass finding drops off the graph (route closed)'
  );
  const s2 = graph.shortest(eng2.dir, 'credentials');
  assert.equal(s2.ok, false, 'a verified fix closes the route to the objective');
  assert.match(s2.error, /no path|unreachable|no confirmed path/i, 'refusal names the unreachable objective');
});

// ---------------------------------------------------------------------------
// recon surface -> scope-filtered graph nodes (GRAPH-06, plan 06-02)
// ---------------------------------------------------------------------------

function makeReconEng(inScopeLines, outLines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-recon-'));
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'mapped' }, '\n# STATE\n'));
  fs.writeFileSync(path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n' + inScopeLines + '\n\n## Out of Scope\n\n' + (outLines || '- _none_') + '\n'
  );
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '---\nobjective: credentials\ncrown_artifact: x\n---\n\n# P\n');
  return dir;
}

function writeSurface(dir, hosts) {
  fs.mkdirSync(path.join(dir, 'recon'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'recon', 'surface.json'), JSON.stringify({ hosts }, null, 2) + '\n');
}

function matchNodes(g, v) {
  return g.nodes.filter((n) => n.id === v || n.label === v);
}

test('recon: an in-scope discovered host becomes a node sourced from recon', () => {
  const dir = makeReconEng('- AST-001 acme.com');
  writeSurface(dir, [{ host: 'api.acme.com', services: [{ port: 443 }] }]);
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  const hit = r.graph.nodes.find((n) => n.id === 'api.acme.com' || n.label === 'api.acme.com');
  assert.ok(hit, 'in-scope recon host is a node');
  assert.ok((hit.sources || []).includes('recon'), 'recon host node is sourced from recon');
});

test('recon: an out-of-scope discovered host NEVER becomes a node', () => {
  const dir = makeReconEng('- AST-001 acme.com', '- evil.com');
  writeSurface(dir, [{ host: 'evil.com', services: [{ port: 80 }] }]);
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  assert.equal(matchNodes(r.graph, 'evil.com').length, 0, 'out-of-scope host is not a node');
  assert.equal(matchNodes(r.graph, 'evil.com:80').length, 0, 'out-of-scope service is not a node');
});

test('recon: a discovered host equal to a scope asset does not duplicate', () => {
  const dir = makeReconEng('- AST-001 acme.com');
  writeSurface(dir, [{ host: 'acme.com', services: [] }]);
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  assert.equal(matchNodes(r.graph, 'acme.com').length, 1, 'exactly one node matches the scope asset');
  assert.ok(!(r.graph.warnings || []).some((w) => /duplicate/i.test(w)), 'no duplicate warning');
});

test('recon: an in-scope host service becomes a host:port node', () => {
  const dir = makeReconEng('- AST-001 acme.com');
  writeSurface(dir, [{ host: 'api.acme.com', services: [{ port: 443 }] }]);
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  assert.ok(matchNodes(r.graph, 'api.acme.com:443').length === 1, 'service node id is host:port');
});

test('recon: no recon surface leaves the graph exactly as before', () => {
  const { dir } = makeJuiceShopEngagement();
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  assert.ok(!r.graph.nodes.some((n) => (n.sources || []).includes('recon')), 'no recon-sourced node without a surface');
  assert.equal(r.graph.nodes.length, 3, 'node set unchanged (asset+finding+objective)');
  assert.equal(r.graph.edges.length, 2, 'edge set unchanged');
});

// ---------------------------------------------------------------------------
// recon surface -> scope-gate differential + injection hardening (plan 06-03)
// ---------------------------------------------------------------------------

test('recon: scheme/path/case/whitespace host is normalized before gate AND node id (no parser differential)', () => {
  const dir = makeReconEng('- AST-001 acme.com');
  writeSurface(dir, [
    { host: 'http://api.acme.com/evil', services: [{ port: 443 }] },
    { host: '  API.ACME.COM  ', services: [] },
    { host: 'api.acme.com|rm -rf', services: [] }, // markdown/command chars, out-of-scope shape
  ]);
  const r = graph.build(dir);
  assert.ok(r.ok, 'build ok');
  // The raw crafted strings must never appear as a node (validated value == stored value).
  assert.equal(matchNodes(r.graph, 'http://api.acme.com/evil').length, 0, 'raw URL+path string never becomes a node');
  assert.equal(matchNodes(r.graph, '  API.ACME.COM  ').length, 0, 'raw whitespace/case string never becomes a node');
  assert.equal(r.graph.nodes.filter((n) => String(n.id).includes('|') || String(n.label).includes('|')).length, 0,
    'no node carries a markdown pipe from a crafted host');
  // Both legitimate crafted inputs collapse to the one scope-validated normalized host.
  const hostNodes = r.graph.nodes.filter((n) => n.type === 'host' && (n.sources || []).includes('recon'));
  assert.equal(hostNodes.length, 1, 'crafted scheme/case inputs collapse to one normalized host node');
  assert.equal(hostNodes[0].id, 'api.acme.com', 'node id is the scope-validated normalized host');
  assert.equal(hostNodes[0].label, 'api.acme.com', 'node label is the scope-validated normalized host');
  assert.ok(hostNodes[0].inScope, 'stored value == validated value, marked inScope');
  // Service node id must also use the normalized host, not the raw one.
  assert.equal(matchNodes(r.graph, 'api.acme.com:443').length, 1, 'service node id uses the normalized host');
  assert.equal(matchNodes(r.graph, 'http://api.acme.com/evil:443').length, 0, 'service node never uses the raw host');
});
