'use strict';
/**
 * liveness.cjs — REACH-01 (v1.1): the contained reachability pre-check.
 *
 * The dogfood walkthrough (2026-12-04) walked six phases and built a full
 * report to close an engagement whose target never existed — nobody checked
 * liveness first. scope.liveness probes every in-scope host THROUGH the
 * engagement proxy (the only lane that can resolve external names under
 * containment — spike 001c), classifies the squid error ids, writes the raw
 * exchanges into the evidence ledger, and records the verdict in
 * recon/LIVENESS.md. That file is the checkpoint input (unreachable → the
 * native question form: amend / close early / continue with a recorded
 * override) and the close gate's evidence-backed input for
 * engagement.close --reason unreachable — no fabrication lane: the verdict
 * must exist and its evidence ids must verify.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const scope = require('./scope.cjs');
const evidence = require('./evidence.cjs');
const paths = require('./paths.cjs');
const fm = require('./frontmatter.cjs');

function livenessFile(dir) {
  return path.join(paths.reconDir(dir), 'LIVENESS.md');
}

/**
 * Map one proxied curl header dump to a host state. Squid marks its own
 * error pages with an X-Squid-Error header; anything without it that
 * carries an HTTP status line is a real application response. Fail-closed:
 * empty/blank text is NOT live.
 */
function classify(headersText) {
  const text = String(headersText || '');
  const m = /X-Squid-Error:\s*([A-Za-z_]+)/i.exec(text);
  if (m) {
    const err = m[1].toUpperCase();
    return { live: false, resolved: err !== 'ERR_DNS_FAIL', squidError: err };
  }
  const answered = /^HTTP\/\d(?:\.\d)?\s+\d{3}/.test(text.trim());
  return { live: answered, resolved: answered, squidError: null };
}

function probeCmd(host, scheme) {
  // -D - dumps headers to stdout; body discarded; the toolbox env carries
  // the proxy vars (compose environment), so curl transits squid. The
  // trailing `; true` is load-bearing: an unreachable host makes curl exit
  // non-zero (e.g. CONNECT tunnel failure) and execFileSync would THROW on
  // the exit code — the failure IS the probe's data, never a runner error.
  return `curl -sS -D - -o /dev/null --max-time 15 -w '\\nCURL_HTTP=%{http_code}\\n' ${scheme}://${host}/ 2>&1; true`;
}

function composeExecToolbox(dir, cmd) {
  const composeFile = path.join(paths.envDir(dir), 'compose.pensieve-net.yml');
  if (!fs.existsSync(composeFile)) {
    throw new Error(
      'scope.liveness: no env/ compose file — run pensieve-sdk env.render + env.up first '
      + '(liveness probes through the contained network only, never the host)'
    );
  }
  try {
    return execFileSync(
      'docker',
      ['compose', '-f', composeFile, 'exec', '-T', 'toolbox', 'sh', '-c', cmd],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 60 * 1000 },
    );
  } catch (e) {
    throw new Error(
      'scope.liveness: toolbox exec failed — is the stack up? (pensieve-sdk env.up --engagement <dir>): '
      + String(e.message || e).split('\n')[0]
    );
  }
}

function inScopeHosts(dir) {
  const file = paths.scopeFile(dir);
  if (!fs.existsSync(file)) throw new Error('scope.liveness: SCOPE.md not found');
  const ast = scope.parse(fs.readFileSync(file, 'utf8'));
  const hosts = [...new Set(ast.assets.map((a) => a.host).filter((h) => !h.includes('/')))];
  if (!hosts.length) throw new Error('scope.liveness: no in-scope hosts in SCOPE.md');
  return hosts;
}

/** The live runner: probe every in-scope host through the contained proxy. */
function liveness(dir) {
  const probes = inScopeHosts(dir).map((host) => ({
    host,
    http: composeExecToolbox(dir, probeCmd(host, 'http')),
    https: composeExecToolbox(dir, probeCmd(host, 'https')),
  }));
  return livenessFromProbes(dir, probes);
}

/**
 * The deterministic core (probe outputs → verdict + ledger + LIVENESS.md).
 * Split from the runner so tests inject probe outputs with no docker.
 */
function livenessFromProbes(dir, probes) {
  if (!Array.isArray(probes) || !probes.length) {
    throw new Error('scope.liveness: no probes to classify');
  }
  const results = [];
  for (const p of probes) {
    const cH = classify(p.http);
    const cS = classify(p.https);
    const resolved = cH.resolved || cS.resolved;
    const live = cH.live || cS.live;
    const squidError = cH.squidError || cS.squidError || null;

    const raw = [
      `# scope.liveness probe — ${p.host}`,
      '',
      `## http://${p.host}/`,
      '```',
      String(p.http),
      '```',
      `## https://${p.host}/`,
      '```',
      String(p.https),
      '```',
      '',
    ].join('\n');
    const rawPath = path.join(paths.runsDir(dir), `liveness-${p.host.replace(/[^a-z0-9.-]/gi, '_')}.txt`);
    fs.mkdirSync(path.dirname(rawPath), { recursive: true });
    fs.writeFileSync(rawPath, raw);
    const rec = evidence.store(dir, rawPath, { note: `scope.liveness probe: ${p.host}` });
    results.push({ host: p.host, resolved, live, squidError, evidence: [rec.id] });
  }

  const verdict = results.some((r) => r.live) ? 'live' : 'unreachable';
  const checkedAt = new Date().toISOString();
  const lines = results.map((r) => {
    const state = r.live
      ? 'LIVE'
      : (r.resolved ? `NO-ANSWER (${r.squidError})` : `UNRESOLVED (${r.squidError || 'no answer'})`);
    return `- ${r.host} — ${state} — ${r.evidence.join(', ')}`;
  });
  const body = [
    `# Liveness — ${path.basename(dir)}`,
    '',
    ...lines,
    '',
    'Probes ran through the engagement proxy (squid) from the toolbox, per',
    'REACH-01. An unreachable verdict is the checkpoint input: present the',
    'unreachable options (amend target / close early / continue with a',
    'recorded override) — never probe on silently. engagement.close',
    '--reason unreachable trusts this verdict and verifies its evidence ids.',
    '',
  ].join('\n');
  fs.mkdirSync(path.dirname(livenessFile(dir)), { recursive: true });
  fs.writeFileSync(livenessFile(dir), fm.stringify(
    { verdict, checked_at: checkedAt, hosts: results.length, evidence: results.flatMap((r) => r.evidence) },
    body,
  ));
  return { verdict, checked_at: checkedAt, hosts: results };
}

/** The close gate's input: { verdict, evidence[] } from LIVENESS.md. */
function readLiveness(dir) {
  const file = livenessFile(dir);
  if (!fs.existsSync(file)) {
    throw new Error(
      'close --reason unreachable refused: scope.liveness has not run — recon/LIVENESS.md is absent '
      + '(run pensieve-sdk scope.liveness --engagement <dir> first; the reason must be evidence-backed)'
    );
  }
  const text = fs.readFileSync(file, 'utf8');
  const verdict = fm.get(text, 'verdict');
  let evidenceIds = fm.get(text, 'evidence') || [];
  if (!Array.isArray(evidenceIds)) evidenceIds = [evidenceIds];
  return { verdict, evidence: evidenceIds };
}

module.exports = { classify, liveness, livenessFromProbes, readLiveness };
