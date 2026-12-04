'use strict';
/**
 * graph.cjs — objective-driven attack graph (ADR-025).
 *
 * Deterministic SDK module, zero external deps. Models the engagement as
 * nodes (asset / finding / objective) and evidence-backed edges, then
 * solves for the shortest path to the objective and for chokepoints.
 *
 * Files: scope (assets + in-scope gate), findings (validated register),
 * evidence (hash-chained ledger + raw captures), PROJECT.md frontmatter
 * (objective + crown_artifact). Outputs surface/graph.json +
 * surface/ATTACK-GRAPH.md.
 */

const fs = require('node:fs');
const path = require('node:path');

const fm = require('./frontmatter.cjs');
const scope = require('./scope.cjs');
const paths = require('./paths.cjs');
const findings = require('./findings.cjs');
const evidence = require('./evidence.cjs');
const recon = require('./recon.cjs');

const OBJECTIVE_KINDS = new Set(['credentials', 'data', 'DA', 'privilege']);

function readIfExists(abs) {
  try {
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return '';
  }
}

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** objective + crown artifact: PROJECT.md frontmatter first (lab), SCOPE.md fallback (ADR-025). */
function readObjective(dir) {
  const proj = fm.parse(readIfExists(paths.projectFile(dir))).data || {};
  const scopeText = fm.parse(readIfExists(paths.scopeFile(dir))).data || {};
  const objective = proj.objective || scopeText.objective || null;
  const crownArtifact = proj.crown_artifact || proj.crownArtifact || scopeText.crown_artifact || null;
  return {
    objective: objective ? String(objective) : null,
    crownArtifact: crownArtifact ? String(crownArtifact) : null,
  };
}

/**
 * every *exploitable* finding, with raw file text for content linkage.
 *
 * A finding belongs on the attack graph only if it is a confirmed claim that
 * is STILL exploitable: a report-passing status EXCEPT retested_pass. retested_fail
 * is "STILL REPRODUCIBLE — the fix is ineffective", i.e. the vulnerability is live
 * and the route to the objective stays open (GRAPH-04: a retest (pass or fail)
 * keeps the edge + path). retested_pass is "FIX VERIFIED — the reproduction no
 * longer succeeds" — the route is closed, so the finding drops off the graph
 * (which is what makes "after a fix, the objective should become unreachable" true).
 */
function readPassingFindings(dir) {
  const rows = findings.list(dir);
  const out = [];
  for (const f of rows) {
    if (['validated', 'validated-static', 'retested_fail'].includes(f.status)) {
      let text = '';
      if (f.path) {
        try {
          text = fs.readFileSync(paths.resolve(dir, f.path), 'utf8');
        } catch {
          text = '';
        }
      }
      out.push({ ...f, text });
    }
  }
  return out;
}

/** all evidence content (concatenated) — raw captures where the crown artifact appears. */
function readEvidenceTexts(dir, ids = null) {
  const recs = evidence.readIndex(dir);
  const idsSet = ids ? new Set(ids.map((s) => String(s).trim()).filter(Boolean)) : null;
  const texts = [];
  for (const r of recs) {
    if (idsSet && !idsSet.has(r.id)) continue;
    try {
      const t = fs.readFileSync(paths.resolve(dir, r.path), 'utf8');
      if (t && t.length) texts.push(t);
    } catch {
      // missing capture: skip (verifyChain is the integrity gate, not here)
    }
  }
  return texts.join('\n');
}

/**
 * Build the in-memory graph from engagement files (no file writes).
 * Returns { graph, objectiveNode } where graph = { schema, objective?, crownArtifact?,
 * nodes[], edges[], warnings[] } (objective/crownArtifact only present when set).
 */
function computeGraph(dir) {
  const { objective, crownArtifact } = readObjective(dir);

  const warnings = [];
  const nodeMap = new Map();
  const nodes = [];

  function addNode(node) {
    if (node.id && nodeMap.has(node.id)) {
      warnings.push(`duplicate node id: ${node.id}`);
      return false;
    }
    nodeMap.set(node.id, node);
    nodes.push(node);
    return true;
  }

  // Scope assets -> asset nodes (in-scope gate source).
  let scopeText;
  try {
    scopeText = fm.parse(readIfExists(paths.scopeFile(dir))).body;
  } catch {
    scopeText = '';
  }
  let parsedAssets = [];
  try {
    parsedAssets = scope.parse(scopeText).assets || [];
  } catch (e) {
    warnings.push(`scope parse: ${e.message}`);
  }

  for (const a of parsedAssets) {
    const label = (a.label || a.name || a.host || '').replace(/^AST-\d+\s+/i, '').trim();
    const id = a.id || (label ? label : a.host);
    if (!id) continue;
    addNode({
      id,
      type: 'asset',
      label: label || (a.host || a.id),
      inScope: true,
      objectiveKind: null,
      isObjective: false,
      sources: ['scope'],
    });
  }

  // Objective node (only when both objective + crown_artifact are set).
  let objectiveNode = null;
  if (objective && crownArtifact) {
    if (OBJECTIVE_KINDS.has(objective)) {
      objectiveNode = {
        id: 'objective',
        type: 'objective',
        label: crownArtifact,
        inScope: true,
        objectiveKind: objective,
        isObjective: true,
        sources: ['project/objective', 'project/crown_artifact'],
      };
    } else {
      objectiveNode = {
        id: 'objective',
        type: 'objective',
        label: objective,
        inScope: true,
        objectiveKind: objective,
        isObjective: true,
        sources: ['project/objective'],
      };
    }
    addNode(objectiveNode);
  } else if (objective || crownArtifact) {
    warnings.push('objective is set but incomplete (need both objective and crown_artifact)');
  } else {
    warnings.push('no objective set in PROJECT.md frontmatter (objective: credentials|data|DA|privilege)');
  }

  // Findings -> finding nodes + confirmed edges.
  const findingNodes = readPassingFindings(dir);
  for (const f of findingNodes) {
    addNode({
      id: f.id,
      type: 'finding',
      label: f.title || f.id,
      inScope: true,
      objectiveKind: null,
      isObjective: false,
      sources: [`finding/${f.id}`],
    });
  }

  // ---- edges ----
  const edgeMap = new Map();
  const edges = [];

  function addEdge(edge) {
    const key = `${edge.from}->${edge.to}`;
    if (edgeMap.has(key)) return; // dedupe
    edgeMap.set(key, edge);
    edges.push(edge);
  }

  for (const f of findingNodes) {
    const fEvidenceText = readEvidenceTexts(dir, f.evidence);
    // asset -> finding: finding touches an in-scope asset.
    for (const a of parsedAssets) {
      const label = (a.label || a.name || a.host || '').replace(/^AST-\d+\s+/i, '').trim();
      const assetId = a.id || (label ? label : a.host);
      if (!assetId) continue;
      const assetNode = nodeMap.get(assetId);
      if (!assetNode) continue;
      const touch =
        norm(assetId) === norm(f.id) ||
        (f.assets || []).some((x) =>
          norm(x) === norm(assetId) ||
          norm(x) === norm(assetNode.label) ||
          norm(x) === norm(assetNode.id)
        );
      if (!touch) continue;
      addEdge({
        from: assetId,
        to: f.id,
        type: 'exploit',
        confidence: 'confirmed',
        weight: 1.0,
        cwe: f.cwe || null,
        methodology: 'finding evidence',
        evidence: (f.evidence || []).map(String),
        attackStep: `reach finding ${f.id} on asset ${assetNode.label} (${f.cwe || 'n/a'})`,
        pack: null,
        sources: [`finding/${f.id}`],
      });
    }
    // finding -> objective: finding (title/summary/evidence) references the crown artifact.
    if (objectiveNode && crownArtifact) {
      const hits =
        (f.title && norm(f.title).includes(norm(crownArtifact))) ||
        (f.summary && norm(f.summary).includes(norm(crownArtifact))) ||
        fEvidenceText.includes(crownArtifact);
      if (hits) {
        addEdge({
          from: f.id,
          to: objectiveNode.id,
          type: 'access',
          confidence: 'confirmed',
          weight: 1.0,
          cwe: f.cwe || null,
          methodology: 'finding evidence',
          evidence: (f.evidence || []).map(String),
          attackStep: `access ${crownArtifact} via ${f.id}`,
          pack: null,
          sources: [`finding/${f.id}`],
        });
      }
    }
  }

  // ---- scope gate: asset nodes came from scope, so in-scope by construction.
  // Recon surface -> host/service nodes (GRAPH-06). recon.readSurface is
  // per-engagement; every discovered host passes scope.check (default-deny)
  // before it can become a node, so out-of-scope discoveries never appear. A
  // host that already exists as a node (by id or label) is skipped, so recon
  // data never duplicates or overwrites the scope-asset node set.
  let scopeAst;
  try {
    scopeAst = scope.parse(scopeText);
  } catch {
    scopeAst = { assets: [], outOfScope: [] };
  }
  const nodeExists = (v) => nodes.some((n) => norm(n.id) === norm(v) || norm(n.label) === norm(v));

  for (const h of recon.readSurface(dir).hosts) {
    const raw = h && h.host;
    if (!raw) continue;
    const verdict = scope.check(scopeAst, raw);
    if (verdict.verdict !== 'allow') continue; // out-of-scope: never a node
    // Store the SAME normalized host that scope.check validated — not the raw
    // string. Otherwise a crafted host (scheme/path/case/whitespace) passes the
    // gate on its normalized form but renders a different value (parser
    // differential / markdown injection). verdict.host is extractHost(raw).
    const host = verdict.host;
    if (!nodeExists(host)) {
      addNode({
        id: host,
        type: 'host',
        label: host,
        inScope: true,
        objectiveKind: null,
        isObjective: false,
        sources: ['recon'],
      });
    }
    for (const svc of h.services || []) {
      const sid = `${host}:${svc.port}`;
      if (!nodeExists(sid)) {
        addNode({
          id: sid,
          type: 'service',
          label: sid,
          inScope: true,
          objectiveKind: null,
          isObjective: false,
          sources: ['recon'],
        });
      }
    }
  }

  // Assemble the graph object.
  const graph = { schema: 1, nodes, edges, warnings };
  if (objective) graph.objective = objective;
  if (crownArtifact) graph.crownArtifact = crownArtifact;

  return { graph, objectiveNode };
}

/** render the human-readable ATTACK-GRAPH.md (nodes + edges tables). */
function renderMarkdown(g) {
  const lines = [];
  lines.push('# Attack Graph');
  lines.push('');
  if (g.objective) lines.push(`**Objective:** ${g.objective} — crown artifact: ${g.crownArtifact || '(unset)'}\n`);
  lines.push('## Nodes');
  lines.push('');
  lines.push('| id | type | label | inScope | objectiveKind | isObjective |');
  lines.push('|----|------|-------|---------|---------------|-------------|');
  for (const n of g.nodes) {
    lines.push(
      `| ${n.id} | ${n.type} | ${String(n.label).replace(/\|/g, '\\|')} | ${n.inScope ? 'yes' : 'no'} | ${n.objectiveKind || ''} | ${n.isObjective ? 'yes' : ''} |`
    );
  }
  lines.push('');
  lines.push('## Edges');
  lines.push('');
  lines.push('| from | to | type | confidence | weight | cwe | methodology | evidence |');
  lines.push('|------|----|------|------------|--------|-----|-------------|----------|');
  for (const e of g.edges) {
    const evidence = Array.isArray(e.evidence) ? e.evidence.join(', ') : String(e.evidence || '');
    lines.push(
      `| ${e.from} | ${e.to} | ${e.type || ''} | ${e.confidence} | ${e.weight} | ${e.cwe || ''} | ${e.methodology || ''} | ${String(evidence).replace(/\|/g, '\\|')} |`
    );
  }
  return lines.join('\n');
}

/** graph.build: assemble, write surface/graph.json + surface/ATTACK-GRAPH.md. */
function build(dir) {
  const { graph, objectiveNode } = computeGraph(dir);

  // Fail-closed: an engagement with no in-scope assets has no attack surface.
  if (!graph.nodes.some((n) => n.type === 'asset')) {
    return { ok: false, error: 'no in-scope assets in SCOPE.md — map the engagement first' };
  }

  fs.mkdirSync(paths.surfaceDir(dir), { recursive: true });
  const file = paths.graphFile(dir);
  const mdFile = paths.attackGraphMdFile(dir);
  fs.writeFileSync(file, JSON.stringify(graph, null, 2) + '\n');
  fs.writeFileSync(mdFile, renderMarkdown(graph) + '\n');

  return {
    ok: true,
    file,
    mdFile,
    graph,
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    objectiveId: objectiveNode ? objectiveNode.id : null,
    objectiveKind: objectiveNode ? objectiveNode.objectiveKind : null,
    warnings: graph.warnings || [],
  };
}

// ---- shortest (Dijkstra, zero external package) ----
function dijkstra(nodes, edges, fromIds, toId) {
  const idSet = new Set(nodes.map((n) => n.id));
  if (!toId) return null;
  if (!fromIds || fromIds.length === 0) return null;

  const adj = new Map();
  for (const n of nodes) if (!adj.has(n.id)) adj.set(n.id, []);
  for (const e of edges) {
    if (idSet.has(e.from) && idSet.has(e.to) && adj.has(e.from)) {
      const w = typeof e.weight === 'number' && e.weight >= 0 ? e.weight : 2.0;
      adj.get(e.from).push({ id: e.to, w, edge: e });
    }
  }

  const dist = Object.fromEntries(nodes.map((n) => [n.id, Infinity]));
  const prev = Object.fromEntries(nodes.map((n) => [n.id, null]));
  for (const sid of fromIds) {
    if (dist[sid] > 0) dist[sid] = 0;
  }

  const visited = new Set();
  for (let k = 0; k < nodes.length; k++) {
    let u = null, best = Infinity;
    for (const n of nodes) {
      if (!visited.has(n.id) && dist[n.id] < best) {
        best = dist[n.id];
        u = n.id;
      }
    }
    if (u === null) break;
    visited.add(u);
    for (const { id, w, edge } of adj.get(u) || []) {
      if (!visited.has(id) && dist[u] + w < dist[id]) {
        dist[id] = dist[u] + w;
        prev[id] = { id: u, edge };
      }
    }
  }

  if (dist[toId] === Infinity) return null;

  const path = [];
  const hops = [];
  let cur = toId;
  while (cur !== null) {
    path.unshift(cur);
    const p = prev[cur];
    if (p && p.edge) hops.unshift(p.edge);
    cur = p ? p.id : null;
  }

  const startIdx = path.findIndex((id) => fromIds.includes(id));
  if (startIdx === -1) return null;
  return {
    path: path.slice(startIdx),
    hops: hops.slice(startIdx),
    totalWeight: dist[toId],
  };
}

function loadGraph(dir) {
  const file = paths.graphFile(dir);
  if (fs.existsSync(file)) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  const { graph } = computeGraph(dir);
  return graph;
}

function resolveObjectiveNode(g, arg) {
  const objectiveNode = g.nodes ? g.nodes.find((n) => n.isObjective) : null;
  if (!objectiveNode) {
    return arg ? { ok: false, error: `no objective matching: ${arg}` } : null;
  }
  const needle = norm(arg || '');
  const candidates = [
    objectiveNode.id,
    objectiveNode.objectiveKind,
    objectiveNode.label,
    g.crownArtifact || '',
  ];
  if (needle && candidates.some((c) => norm(c) === needle)) return { ok: true, node: objectiveNode };
  return { ok: false, error: `no objective matching: ${arg}` };
}

/** graph.shortest: Dijkstra from each in-scope foothold to the objective (PLAN). */
function shortest(dir, arg) {
  const g = loadGraph(dir);
  const nodes = g.nodes || [];
  const edges = g.edges || [];

  let toNode;
  if (arg) {
    const r = resolveObjectiveNode(g, arg);
    if (!r.ok) return { ok: false, error: r.error };
    toNode = r.node;
  } else {
    toNode = nodes.find((n) => n.isObjective);
    if (!toNode) return { ok: false, error: 'no objective' };
  }

  // footholds: in-scope asset nodes; fall back to any source (no incoming edge),
  // never the objective itself.
  let footholds = nodes.filter((n) => n.type === 'asset' && n.inScope);
  if (!footholds.length) {
    const incoming = new Set();
    for (const e of edges) incoming.add(e.from);
    const noIncoming = nodes.filter(
      (n) => n.id !== toNode.id && !incoming.has(n.id)
    );
    if (noIncoming.length) footholds = noIncoming;
    else return { ok: false, error: 'no path to objective' };
  }

  let best = null;
  for (const f of footholds) {
    const r = dijkstra(nodes, edges, [f.id], toNode.id);
    if (r && (!best || r.totalWeight < best.totalWeight)) best = r;
  }
  if (!best) return { ok: false, error: 'no path to objective' };

  return {
    ok: true,
    objective: toNode.objectiveKind || g.objective || toNode.label || null,
    path: best.path,
    pathIds: best.path,
    hops: best.hops,
    totalWeight: best.totalWeight,
    edges: best.hops.map((e) => ({ from: e.from, to: e.to, confidence: e.confidence, weight: e.weight })),
  };
}

// ---- simulate: reachability impact + chokepoints ----
function reachableExcluding(nodes, edges, excludedId, startId) {
  const idSet = new Set(nodes.map((n) => n.id).filter((id) => id !== excludedId));
  if (!idSet.has(startId)) return new Set();
  const adj = new Map();
  for (const e of edges) {
    if (idSet.has(e.from) && idSet.has(e.to)) {
      let list = adj.get(e.from);
      if (!list) { list = []; adj.set(e.from, list); }
      list.push(e.to);
    }
  }
  const seen = new Set();
  const stack = [startId];
  while (stack.length) {
    const u = stack.pop();
    if (seen.has(u)) continue;
    seen.add(u);
    for (const v of adj.get(u) || []) if (!seen.has(v)) stack.push(v);
  }
  return seen;
}

function objectiveReachable(nodes, edges, removedId, objectiveId, startIds) {
  for (const sid of startIds) {
    if (reachableExcluding(nodes, edges, removedId, sid).has(objectiveId)) return true;
  }
  return false;
}

/** graph.simulate: chokepoints (nodes that break all paths) + per-node pivot impact (REPORT). */
function simulate(dir) {
  const g = loadGraph(dir);
  const nodes = g.nodes || [];
  const edges = g.edges || [];
  const objectiveNode = nodes.find((n) => n.isObjective);
  const startIds = nodes.filter((n) => n.type === 'asset' && n.inScope).map((n) => n.id);

  const result = { ok: true, nodes: [], chokepoints: [] };

  // chokepoints: non-objective nodes whose removal leaves the objective unreachable.
  if (objectiveNode && startIds.length) {
    const fullReachable = objectiveReachable(nodes, edges, null, objectiveNode.id, startIds);
    if (fullReachable) {
      result.chokepoints = nodes
        .filter((n) => n.id !== objectiveNode.id && !objectiveReachable(nodes, edges, n.id, objectiveNode.id, startIds))
        .map((n) => n.id);
    }
  }

  // per-node impact map.
  const before = new Set();
  for (const sid of startIds) {
    for (const id of reachableExcluding(nodes, edges, null, sid)) before.add(id);
  }
  for (const n of nodes) {
    const after = new Set();
    for (const sid of startIds) {
      if (sid === n.id) continue;
      for (const id of reachableExcluding(nodes, edges, n.id, sid)) after.add(id);
    }
    const objectiveLost = objectiveNode
      ? !objectiveReachable(nodes, edges, n.id, objectiveNode.id, startIds)
      : false;
    result.nodes.push({
      id: n.id,
      label: n.label,
      reachableBefore: before.size,
      reachableAfter: after.size,
      objectiveLost,
    });
  }

  return result;
}

/** readGraph: return the graph object (surface/graph.json when present, else compute).
 *  Returns null if no graph can be computed (e.g. no objective / no assets). */
function readGraph(dir) {
  const g = loadGraph(dir);
  if (!g || !Array.isArray(g.nodes)) return null;
  return g;
}

module.exports = {
  build,
  shortest,
  simulate,
  readGraph,
  help: () => ({
    commands: ['graph.build', 'graph.shortest', 'graph.simulate'],
    contracts:
      'graph.build: build surface/graph.json + ATTACK-GRAPH.md from scope/findings/evidence (MAP).\n' +
      'graph.shortest: Dijkstra from each in-scope foothold to the objective (PLAN); ' +
      '  returns {ok, objective, path, pathIds, hops, totalWeight, edges}; refuses on unreachable objective.\n' +
      'graph.simulate: chokepoints (nodes that break all paths to the objective) ' +
      '+ per-node pivot impact {id, label, reachableBefore, reachableAfter, objectiveLost} (REPORT).',
  }),
};
