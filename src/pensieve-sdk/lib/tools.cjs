'use strict';
/**
 * tools.cjs — just-in-time tool provisioning (ADR-014).
 * Install-time footprint is the Kali toolbox image ONLY. Anything else is
 * provisioned per-engagement, after explicit user approval, and recorded.
 *
 * Pack manifests declare tools as pipe-delimited strings (survives the
 * frontmatter subset parser):
 *   tools:
 *     - "httpx|A|builtin|httpx"
 *     - "nbtscan|A|apt|nbtscan"
 *     - "jwt_tool|A|pip|jwt_tool"
 *     - "joern|B|host-manual|see https://joern.io"
 *   name | lane(A=toolbox, B=host) | kind(builtin|apt|pip|host-manual) | spec
 *
 * Safety: lane B is NEVER auto-installed — planActions returns 'manual' with
 * instructions; the human runs it (and the plan checkpoint approves it).
 */

function parseTools(lines) {
  if (!Array.isArray(lines)) return [];
  const rows = [];
  for (const raw of lines) {
    const s = String(raw || '').trim().replace(/^["']|["']$/g, '');
    if (!s) continue;
    const [name, lane, kind, ...rest] = s.split('|').map((x) => x.trim());
    rows.push({
      name,
      lane: lane === 'B' ? 'B' : 'A',
      kind: kind || 'builtin',
      spec: rest.join('|') || name,
    });
  }
  return rows;
}

function planActions(rows, presentSet) {
  return rows.map((t) => {
    if (presentSet.has(t.name)) return { name: t.name, action: 'present' };
    if (t.lane === 'B' || t.kind === 'host-manual') {
      return { name: t.name, action: 'manual', lane: 'B', instructions: t.spec };
    }
    if (t.kind === 'apt' || t.kind === 'pip') {
      return { name: t.name, action: 'install', how: t.kind, spec: t.spec };
    }
    return { name: t.name, action: 'missing-builtin', note: `${t.name} expected in toolbox image but not found — rebuild or add an apt/pip entry` };
  });
}

const PROXY = 'http://egress:3128';

function provisioningHosts(kind) {
  if (kind === 'apt') return ['archive.ubuntu.com', 'security.ubuntu.com', 'ports.ubuntu.com', 'kali.download', 'http.kali.org'];
  if (kind === 'pip') return ['pypi.org', 'files.pythonhosted.org'];
  return [];
}

function installCommands(plan) {
  return plan
    .filter((p) => p.action === 'install')
    .map((p) => (p.how === 'apt'
      ? `apt-get update -o Acquire::http::Proxy=${PROXY} -o Acquire::https::Proxy=${PROXY} && apt-get install -y -o Acquire::http::Proxy=${PROXY} -o Acquire::https::Proxy=${PROXY} ${p.spec}`
      : `pip install ${p.spec} --break-system-packages || pip install ${p.spec}`));
}

module.exports = { parseTools, planActions, installCommands, provisioningHosts };
