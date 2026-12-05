'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const paths = require('./paths.cjs');
const fm = require('./frontmatter.cjs');
const pack = require('./pack.cjs');
/**
 * scope.cjs — SCOPE.md parse, scope check, command host extraction (ADR-003/008).
 * Default-deny: empty scope or unknown host => deny. Layer-1 (squid) sees the
 * real destination; this module powers both the hook guard (layer 2) and the
 * egress allowlist generator.
 *
 * 32-01 / SCOP-01 home decision: setChecklists lives HERE (not a new lib)
 * because this module owns SCOPE.md mutation (the section write) and the verb
 * is scope.*; it ORCHESTRATES pack.cjs (the ONE 31-01 multi-root resolver +
 * pack.enable's merge) and clientlist.cjs (the EXISTING import engine) —
 * reuse, never re-implement.
 *
 * CYCLE NOTE: state.cjs → approvals.cjs → scope.cjs is a top-level require
 * cycle edge (approvals calls scope.parse at approval time). This module
 * REASSIGNS module.exports, so anything requiring it mid-cycle captures a
 * stale empty object. state.cjs and clientlist.cjs are therefore required
 * LAZILY inside setChecklists (state.cjs's own line-295 convention) — a
 * top-level require here would re-enter scope during its own load.
 */

function parseSection(text, header) {
  const lines = String(text).split('\n');
  const out = [];
  let inSection = false;
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      inSection = new RegExp(`^##\\s+${header}\\s*$`, 'i').test(line);
      continue;
    }
    if (inSection && /^\s*-\s+/.test(line)) out.push(line.replace(/^\s*-\s+/, '').trim());
  }
  return out;
}

function isCidr(s) { return /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(s); }

// 36-02 / TD-05: the In-Scope parser is FAIL-CLOSED. A line that neither
// matches the canonical grammar ('- [AST-NNN] host (desc, ports …)' / '- host')
// NOR starts with a host-shaped token (dotted hostname / IP / CIDR) used to
// fall through the bare-token fallback and silently emit its FIRST token as
// the host — live (release test): 'AST-001' landed in the squid allowlist.
// Such a line now throws a NAMED error quoting itself and the expected
// grammar, so parse / egressConf / scope.check all refuse loudly (they funnel
// through parse) and the containment stack cannot render from a garbage scope.
const SCOPE_GRAMMAR = '"- [AST-NNN] host (description, ports 80,443)" or "- host"';

class ScopeParseError extends Error {
  constructor(line, token) {
    super(
      `malformed In-Scope asset line: "${line}" — expected ${SCOPE_GRAMMAR}; `
      + `first token "${token}" is not host-shaped (expected: dotted hostname, IP, or CIDR)`
    );
    this.name = 'ScopeParseError';
    this.line = line;
    this.token = token;
  }
}

/** host-shaped = dotted hostname / IPv4 / CIDR (the IPv4 forms all carry dots).
 * A single-label, dotless token (an asset id like 'AST-001', a bare filename,
 * a flag value) is NOT host-shaped: the bare-token fallback must refuse it. */
function isHostShapedToken(tok) {
  return tok.includes('.') || isIp(tok) || isCidr(tok);
}

function stripUrlGarbage(s) {
  let h = s.replace(/^https?:\/\//, '');
  if (!isCidr(h)) h = h.replace(/\/.*$/, '');
  return h;
}

function parseAsset(line) {
  // "- AST-001 api.acme.com (production API, ports 80,443)" or bare "- api.acme.com"
  const m = /^([A-Z][A-Z0-9-]{1,15})\s+(\S+)(?:\s*\((.*)\))?$/.exec(line);
  let id = null, hostPort, desc = '';
  if (m) { id = m[1]; hostPort = m[2]; desc = m[3] || ''; }
  else {
    // TD-05: the bare-token fallback is ONLY for host-shaped first tokens.
    // Anything else (id + trailing prose, a bare id, prose words) is a
    // malformed line — refuse it instead of inventing a host.
    const first = line.split(/\s+/)[0];
    if (!isHostShapedToken(first)) throw new ScopeParseError(line, first);
    hostPort = first; desc = line;
  }

  const ports = [];
  const pm = /ports?\s+([0-9,\s]+)/i.exec(desc);
  if (pm) for (const p of pm[1].split(',')) { const n = parseInt(p, 10); if (n > 0 && n < 65536) ports.push(n); }

  // `init --target host:port` writes the asset as "host:port". The command side
  // always strips the port before matching (extractHost), so normalize it off the
  // asset host too — and keep the port — or the primary target never matches.
  let host = stripUrlGarbage(hostPort);
  if (!host.includes('/')) {
    // IPv6 literals (e.g. ::1) carry multiple colons; the host:port stripper
    // would mangle `::1` into `:`. Only strip a trailing :port off a single-colon
    // host (hostname / IPv4); leave bare IPv6 literals intact (SEED-004/HARDEN-04).
    if ((host.match(/:/g) || []).length === 1) {
      const hp = /^(.+):(\d{1,5})$/.exec(host);
      if (hp) { host = hp[1]; const n = parseInt(hp[2], 10); if (n > 0 && n < 65536 && !ports.includes(n)) ports.push(n); }
    }
  }

  return { id, host, ports, raw: line };
}

function parse(scopeText) {
  const assets = parseSection(scopeText, 'In Scope').map(parseAsset);
  const outOfScope = parseSection(scopeText, 'Out of Scope').map((l) => {
    const m = /^([A-Z][A-Z0-9-]{1,15})\s+(\S+)/.exec(l);
    return stripUrlGarbage(m ? m[2] : l.split(/\s+/)[0]);
  }).filter(Boolean);
  return { assets, outOfScope };
}

function extractHost(hostOrUrl) {
  let s = String(hostOrUrl).trim();
  const um = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(s);
  if (um) s = um[1];
  s = s.replace(/^[^@/]*@/, '');          // userinfo
  s = s.replace(/:\d+$/, '');             // :port
  return s.toLowerCase();
}

function isIp(s) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(s); }

function ipToInt(ip) {
  return ip.split('.').reduce((acc, o) => (acc << 8) + parseInt(o, 10) >>> 0, 0);
}

function ipInCidr(ip, cidr) {
  const [base, bitsStr] = cidr.split('/');
  const bits = parseInt(bitsStr, 10);
  if (!isIp(ip) || !isIp(base) || isNaN(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipToInt(ip) & mask) === (ipToInt(base) & mask);
}

function hostMatches(host, pattern) {
  const p = pattern.toLowerCase();
  if (p.startsWith('*.')) return host === p.slice(2) || host.endsWith('.' + p.slice(2));
  return host === p || host.endsWith('.' + p);
}

function assetMatchesExact(host, asset) {
  if (asset.host.includes('/')) return isIp(host) && ipInCidr(host, asset.host);
  return host === asset.host.toLowerCase();
}

function check(ast, hostOrUrl) {
  const host = extractHost(hostOrUrl);
  if (!host) return { verdict: 'deny', host, reason: 'no host recognizable' };
  // 1. exact asset match wins over out-of-scope patterns
  //    (api.acme.com in-scope must survive acme.com being out-of-scope)
  for (const asset of ast.assets) {
    if (assetMatchesExact(host, asset)) {
      return { verdict: 'allow', host, reason: `in scope${asset.id ? ` (${asset.id})` : ''}` };
    }
  }
  // 2. explicit out-of-scope (covers its subdomains)
  for (const oos of ast.outOfScope) {
    if (hostMatches(host, oos)) return { verdict: 'deny', host, reason: `explicitly out of scope (${oos})` };
  }
  // 3. subdomain of an in-scope host asset
  for (const asset of ast.assets) {
    if (!asset.host.includes('/') && hostMatches(host, asset.host)) {
      return { verdict: 'allow', host, reason: `subdomain of in-scope ${asset.host}` };
    }
  }
  return { verdict: 'deny', host, reason: 'not in scope (default-deny)' };
}

// 36-02 / TD-06: hosts come ONLY from host-shaped operands (live finding:
// 'plans/PATH.md' and 'recon/' tokens were read as hosts and the guard denied
// file-touching commands as 'not in scope' — 3 runs needed heredoc workarounds).
// A host-shaped operand is either
//   - URL-shaped:   scheme://host… (the tail may carry :port and /path),
//   - bare:         a dot-bearing hostname-like token (labels split by '.',
//                   each a hostname label, last label alphabetic — an IPv4
//                   operand qualifies; a trailing :port is tolerated).
// NOT host operands: file paths (any '/' without a scheme), extension-bearing
// filenames (last label a known file extension), flag tokens, single labels.
// 36-03 / TD-10 adds the OPERAND-CONTEXT rule on top (see below): the BARE
// form is a host candidate only as an operand of a NETWORK TOOL verb; the
// URL form is unambiguous and extracts anywhere.
// Layer 2 deliberately narrows to plausibly-real host operands; squid (layer 1)
// sees the real destination and stays the final word on everything else.
const URL_TOKEN_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

// filename extensions: a bare token whose last dot-label is one of these is a
// FILE, not a hostname ('PLAN-001.md', 'exploit.py', 'wordlist.txt').
const FILE_EXTS = new Set([
  'md', 'txt', 'py', 'sh', 'bash', 'zsh', 'json', 'jsonl', 'ndjson', 'csv', 'tsv', 'log',
  'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'env', 'html', 'htm', 'xml', 'js', 'mjs',
  'cjs', 'ts', 'css', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp', 'zip',
  'tar', 'gz', 'bz2', 'xz', '7z', 'rar', 'sql', 'db', 'sqlite', 'sqlite3', 'pem', 'key',
  'crt', 'csr', 'pub', 'bak', 'swp', 'tmp', 'orig', 'patch', 'diff', 'lock', 'map',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'rtf', 'epub', 'mp4', 'mp3',
  'wav', 'avi', 'mov', 'war', 'jar', 'class', 'php', 'asp', 'aspx', 'jsp', 'rb', 'go',
  'rs', 'c', 'h', 'cpp', 'hpp', 'java', 'pl', 'lua', 'r', 'ps1', 'bat', 'cmd', 'awk',
  'ipynb', 'har',
]);

/** bare host-shaped operand? dotted hostname-like token (IPv4 included,
 * trailing :port tolerated) — never a path fragment or extension filename. */
function isBareHostnameLike(t) {
  let s = t;
  const pm = /^(.+):(\d{1,5})$/.exec(s);
  if (pm && !pm[1].includes(':')) s = pm[1];   // host:port (leave IPv6 ::1 alone)
  if (isIp(s)) return true;                    // bare IPv4 operand
  if (s.includes('/')) return false;           // path fragment — not a host
  const labels = s.split('.');
  if (labels.length < 2) return false;         // no dot: not host-shaped
  for (const l of labels) {
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(l)) return false;
  }
  const last = labels[labels.length - 1].toLowerCase();
  if (!/^[a-z]{2,}$/.test(last)) return false;  // TLD-ish: alphabetic last label
  if (FILE_EXTS.has(last)) return false;        // extension-bearing filename
  return true;
}

// ---- 36-03 / TD-10: network-operand host extraction ----
//
// TD-06 narrowed host candidates to host-shaped OPERANDS; the live
// the live engagement still hit a recurring false-positive class
// (units 003/004/016/020/024): dot-bearing capture filenames
// ('capture.session.raw') whose last label is NOT a known extension passed
// the TD-06 shape test, and the guard denied cat/grep/python runs as 'not
// in scope'. TD-10 adds the OPERAND-CONTEXT rule: a bare dot-bearing token
// is a host candidate ONLY when it is an operand of a NETWORK TOOL verb —
// URL-shaped tokens (scheme://) stay unambiguous and extract ANYWHERE.
// Dotted filenames/paths/versions outside a network-operand position defer
// to the network layer (verdict unknown — layer 1, squid, is default-deny
// and stays the final word on everything layer 2 declines to decide).

// verbs whose non-flag operands are plausibly network destinations
const NETWORK_TOOLS = new Set([
  'curl', 'wget', 'dig', 'nslookup', 'nmap', 'nc', 'ncat', 'ping', 'traceroute',
  'httpx', 'ffuf', 'nuclei', 'katana', 'arjun', 'gau', 'sqlmap', 'nikto',
  'whatweb', 'ssh', 'scp', 'sftp', 'ftp', 'telnet', 'adb',
]);
// conditional verbs: network ONLY for these subcommands (a dotted arg to
// 'git checkout' / 'docker logs' / 'npm test' is a file/branch/tag, not a host)
const NETWORK_SUBCOMMANDS = {
  git: ['clone', 'fetch', 'pull', 'push', 'ls-remote'],
  docker: ['pull', 'run', 'build'],
  node: ['install', 'fetch'],
  npm: ['install', 'fetch'],
  pip: ['install'],
  pip3: ['install'],
  openssl: ['s_client'],
};
// wrapper prefixes that never hide the segment's real verb (sudo nmap …)
const VERB_WRAPPERS = new Set(['sudo', 'nohup', 'env', 'command', 'time', 'nice', 'watch', 'strace']);

// shell separators: a compound command is a sequence of SEGMENTS, each with
// its own verb — a bare token is judged against ITS segment's verb
// ('cat x.raw && curl example.com': x.raw is a cat operand (file),
// example.com is a curl operand (host)).
const SHELL_SEGMENT_RE = /\|\||&&|\n|;|&|\|/;

function tokenizeSegment(text) {
  const tokens = String(text).split(/\s+/).filter(Boolean);
  // POSIX env-assignment prefixes (FOO=bar cmd …) are not the command
  while (tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
  return tokens;
}

/** does this segment's verb plausibly take network-destination operands? */
function segmentIsNetwork(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i].toLowerCase();
    if (VERB_WRAPPERS.has(t) || /^[a-z_][a-z0-9_]*=/.test(t)) { i += 1; continue; }
    break;
  }
  // basename: '/usr/bin/curl' and './tool' resolve to their last segment
  const verb = (tokens[i] || '').toLowerCase().replace(/^.*\//, '');
  if (NETWORK_TOOLS.has(verb)) return true;
  const subs = NETWORK_SUBCOMMANDS[verb];
  return !!subs && subs.includes((tokens[i + 1] || '').toLowerCase());
}

/** bare host operand in a NETWORK position — user@host (ssh/scp) forms
 * included; extractHost() strips the userinfo before matching. */
function isBareNetworkOperand(t) {
  let s = t;
  const at = s.indexOf('@');
  if (at > 0 && !s.slice(0, at).includes('/')) s = s.slice(at + 1);
  return isBareHostnameLike(s);
}

function checkCommand(ast, command) {
  const segments = String(command).split(SHELL_SEGMENT_RE).map(tokenizeSegment);
  // pensieve-sdk self-enforces scope internally where relevant; dotted
  // subcommands (findings.status, state.current) would otherwise read as
  // hostnames and the guard would block its own tooling (live M1 finding).
  const head = segments[0] || [];
  if (head[0] === 'pensieve-sdk' || /(?:^|\/)pensieve-sdk(?:\.cjs)?$/.test(head[0] || '')
      || (head[0] === 'node' && /pensieve-sdk\.cjs$/.test(head[1] || ''))) {
    return { verdict: 'unknown', reason: 'pensieve-sdk self-enforces scope internally', asset: null, token: head[0] };
  }
  const network = segments.map(segmentIsNetwork);
  for (let s = 0; s < segments.length; s++) {
    const toks = segments[s];
    for (let i = 0; i < toks.length; i++) {
      let t = toks[i];
      if ((t === '-u' || t === '--url' || t === '-target' || t === '--target' || t === '-h') && toks[i + 1]) {
        t = toks[i + 1];   // host-bearing flag: the VALUE is the operand
      }
      if (/^-/.test(t)) continue;                 // flag tokens are never hosts
      // a token that names an existing local file is a FILE, not a host —
      // hosts don't exist on disk (belt-and-braces to the extension rule)
      if (fs.existsSync(path.resolve(process.cwd(), t))) continue;
      if (URL_TOKEN_RE.test(t)) {
        // URL-shaped operands are unambiguous: they extract ANYWHERE
        // (a URL in an echo or a script argument still scope-checks)
      } else if (!network[s] || !isBareNetworkOperand(t)) {
        // TD-10: bare dot-bearing tokens are host candidates ONLY as
        // operands of a NETWORK TOOL verb — dotted filenames/versions in
        // cat/grep/python/checkout text defer to the network layer
        continue;
      }
      const host = extractHost(t);
      // Skip loopback-addressed command tokens: incidental toolbox-local tool
      // chatter (a tool talking to its own loopback) is never an in-scope TARGET
      // — loopback targets are rejected at scope time (SEED-004/HARDEN-04), so this
      // broadened skip opens no target path (T-14-03, accepted).
      if (!host || isLocalhost(host)) continue;
      return { ...check(ast, host), token: t };
    }
  }
  return { verdict: 'unknown', reason: 'no remote host recognized in command' };
}

// isLocalhost(host) — loopback predicate covering the WHOLE 127.0.0.0/8 range
// (reusing ipInCidr/isIp) plus localhost and ::1 (SEED-004/HARDEN-04).
function isLocalhost(host) {
  if (host === 'localhost' || host === '::1') return true;
  return isIp(host) && ipInCidr(host, '127.0.0.0/8');
}

// loopbackTargets(ast) — in-scope asset hosts that are loopback addresses. A
// loopback target can never run under containment (inside pensieve-net it resolves
// to the toolbox itself, not the real target), so these are rejected fail-closed
// at scope finalization. Empty for a service-name lab-attach target.
function loopbackTargets(ast) {
  const assets = (ast && Array.isArray(ast.assets)) ? ast.assets : [];
  return assets.map((a) => a.host).filter((h) => h && isLocalhost(String(h).toLowerCase()));
}

/**
 * egressConf(ast) — squid dstdomain allowlist text + safe-ports comment.
 * CIDR assets are NOT emitted (they join pensieve-net by network membership).
 * Empty scope => empty allowlist (squid default-deny blocks everything).
 */
function egressConf(ast) {
  const hosts = [];
  const ports = new Set();
  for (const a of ast.assets) {
    if (a.host.includes('/')) continue;          // CIDR: network membership lane
    // squid dstdomain has no '*' wildcard — its subdomain+apex form is a
    // LEADING DOT (.foo.com). Translate our scope syntax (live M2 finding:
    // '*.foo.com' matched nothing; every wildcard asset was squid-403'd).
    const h = a.host.startsWith('*.') ? '.' + a.host.slice(2) : a.host;
    if (!hosts.includes(h)) hosts.push(h);
    for (const p of a.ports) ports.add(p);
  }
  // BLOCKER-1 (13-CONTEXT): the enforced ports are the scope's asset ports
  // (squid target_ports). Do NOT fabricate a 80/443 default — that was the drift
  // the ROE-checker caught (comment said 3001, squid enforced 80/443/3001). 80/443
  // live on the separate provision lane now, never on the target.
  const portList = [...ports].sort((x, y) => x - y).join(',');
  return `# generated by pensieve-sdk scope.egress-conf — do not hand-edit
# safe_ports: ${portList}
${hosts.join('\n')}${hosts.length ? '\n' : ''}`;
}

const BOX_LEVELS = ['white', 'gray', 'black'];
const CREDENTIALS_WAIVERS = ['self-provision', 'unauthenticated-only'];

/**
 * recordBox — persist the engagement box level (+ optional waivers) into
 * config.yaml at scope time (BOX-01). Fail-closed: an invalid box level or
 * credentials waiver throws and writes nothing. Preserves all pre-existing
 * config keys, rewriting them in init.cjs's flat `k: JSON.stringify(v)` form so
 * config.load validates box/waivers on read and the plan-02 gate can trust them.
 */
function recordBox(engagementDir, { box, sourceWaiver, credentialsWaiver } = {}) {
  if (!BOX_LEVELS.includes(box)) {
    throw new Error(`invalid box level: ${box} (expected white|gray|black)`);
  }
  if (credentialsWaiver !== undefined && credentialsWaiver !== null
      && !CREDENTIALS_WAIVERS.includes(credentialsWaiver)) {
    throw new Error(`invalid credentials waiver: ${credentialsWaiver} (expected self-provision|unauthenticated-only)`);
  }
  const file = paths.configFile(engagementDir);
  const current = fs.existsSync(file) ? fm.parseYaml(fs.readFileSync(file, 'utf8')) : {};
  current.box = box;
  if (sourceWaiver !== undefined) current.box_source_waiver = !!sourceWaiver;
  if (credentialsWaiver !== undefined && credentialsWaiver !== null) current.box_credentials_waiver = credentialsWaiver;
  const out = Object.entries(current).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n';
  fs.writeFileSync(file, out);
  return { box, box_source_waiver: current.box_source_waiver, box_credentials_waiver: current.box_credentials_waiver };
}

// ---- NPX-05 (v1.2): the autonomy dial recorder ----
//
// The scoping interview's autonomy answer lands here, in config.yaml — the
// dial's single source of truth (read by approvals.autoRecord* and the
// state boundary gates). Levels: supervised (every checkpoint explicit),
// semi-autonomous (plans via the AI approver; scope + report human),
// autonomous (full walk-away — checkpoints auto-RECORDED with provenance
// approved_by: autonomous-mode; mechanical gates + blockers still stop).
const AUTONOMY_LEVELS = ['supervised', 'semi-autonomous', 'autonomous'];

function recordAutonomy(engagementDir, { level } = {}) {
  if (!AUTONOMY_LEVELS.includes(level)) {
    throw new Error(`invalid autonomy level: ${level} (expected ${AUTONOMY_LEVELS.join('|')})`);
  }
  const file = paths.configFile(engagementDir);
  const current = fs.existsSync(file) ? fm.parseYaml(fs.readFileSync(file, 'utf8')) : {};
  current.autonomy = level;
  const out = Object.entries(current).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n';
  fs.writeFileSync(file, out);
  return { autonomy: level, levels: AUTONOMY_LEVELS };
}

// ---- 32-01 / SCOP-01: the scoping interview's checklist-selection recorder ----
//
// Which checklist(s) will this engagement run? The scoper answers that ONCE,
// here, and the single scope approval covers it: the selection lands in
// SCOPE.md's `## Checklists` section (the existing approved artifact), the
// packs are enabled in config.yaml (MERGED via pack.enable — never clobbered),
// and a client-supplied workbook imports through the EXISTING clientlist
// engine. VALIDATE-THEN-WRITE: every slug resolves across BOTH pack roots and
// the workbook imports BEFORE any engagement state is written — a refusal
// leaves SCOPE.md, config.yaml AND clientlist/ untouched.
//
// Refusals carry RAW envelopes (report.pdf convention) because the remedy IS
// the path: the searched roots (unknown slug) and both colliding paths name
// filesystem locations security.sanitizeError would redact to "[path]".

const CHECKLISTS_HEADING_RE = /^##\s+Checklists\s*$/;

/** root label for a resolved pack dir — pack.list's repo|user convention */
function rootLabel(rootList, dir) {
  for (let i = 0; i < rootList.length; i++) {
    if (dir === rootList[i] || dir.startsWith(rootList[i] + path.sep)) {
      return i === 0 ? 'repo' : 'user';
    }
  }
  return 'user';
}

/** the deterministic `## Checklists` section body (NO timestamps: a re-run is
 *  byte-identical) */
function renderChecklistsSection(selected, clInfo) {
  const lines = [
    '## Checklists', '',
    '_Checklist selection recorded via `scope.set-checklists` — covered by the single scope approval (nothing new to approve)._', '',
  ];
  for (const s of selected) {
    lines.push(`- pack: ${s.slug} (root: ${s.root}, version: ${s.version})`);
  }
  if (clInfo) {
    lines.push(`- client workbook: ${clInfo.slug} (snapshot: ${clInfo.snapshot}, sha256: ${clInfo.sha256}, rows: ${clInfo.total_rows})`);
  }
  return lines.join('\n');
}

/** splice the section into SCOPE.md: an existing `## Checklists` section is
 *  REPLACED in place (up to the next ## heading / EOF); otherwise it is
 *  appended at the end. Output always ends with exactly one newline. */
function replaceChecklistsSection(scopeText, sectionBody) {
  const lines = String(scopeText).split('\n');
  const start = lines.findIndex((l) => CHECKLISTS_HEADING_RE.test(l));
  const body = sectionBody.split('\n');
  let out;
  if (start === -1) {
    out = `${String(scopeText).replace(/\n+$/, '')}\n\n${sectionBody}`;
  } else {
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i])) { end = i; break; }
    }
    if (end < lines.length) body.push(''); // blank line before the next heading
    out = lines.slice(0, start).concat(body, lines.slice(end)).join('\n');
  }
  return out.endsWith('\n') ? out : `${out}\n`;
}

/** idempotent re-import: clientlist.import refuses a slug that is already
 *  imported. When the workbook on disk is the SAME (same slug, same bytes —
 *  sha256 proof) the existing snapshot IS the import result, so the re-run
 *  reuses it instead of failing; different bytes keep the refusal verbatim. */
function reuseSnapshot(dir, file, refusal) {
  try {
    const clientlist = require('./clientlist.cjs'); // lazy — see CYCLE NOTE above
    const slug = clientlist._internals.slugify(path.basename(file));
    const snap = JSON.parse(fs.readFileSync(path.join(dir, 'clientlist', `${slug}.json`), 'utf8'));
    const bytes = fs.readFileSync(file);
    const same = snap.source
      && snap.source.file === path.basename(file)
      && snap.source.sha256 === crypto.createHash('sha256').update(bytes).digest('hex');
    if (!same) return null;
    return {
      ok: true,
      slug: snap.slug,
      snapshot: path.join('clientlist', `${slug}.json`),
      sha256: snap.source.sha256,
      total_rows: snap.sheets.reduce((n, s) => n + (s.rows || []).length, 0),
      reused: true,
      refusal_note: refusal.error,
    };
  } catch {
    return null; // unreadable snapshot -> the refusal stands, verbatim
  }
}

/**
 * setChecklists(engagementDir, { packs, clientWorkbook?, packsRoot? })
 *
 * `packs` is the comma-separated slug list as the CLI receives it. Returns
 * { ok: true, packs, enabled_packs, clientlist, scope } on success, or a raw
 * ok:false refusal envelope (gate + paths/searched, unsanitized) on any
 * validation failure — with NO engagement state written either way.
 */
function setChecklists(engagementDir, { packs, clientWorkbook = null, packsRoot } = {}) {
  const state = require('./state.cjs');        // lazy — see CYCLE NOTE above
  const clientlist = require('./clientlist.cjs'); // lazy — see CYCLE NOTE above
  if (!engagementDir || !state.isEngagement(engagementDir)) {
    throw new Error(
      'scope.set-checklists requires an engagement dir (no STATE.md with status frontmatter at the given path)'
    );
  }
  const dir = path.resolve(engagementDir);
  const slugs = [...new Set(String(packs || '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (slugs.length === 0) {
    throw new Error('scope.set-checklists requires --packs <slugs,comma-separated>');
  }
  const scopePath = paths.scopeFile(dir);
  if (!fs.existsSync(scopePath)) {
    throw new Error(`SCOPE.md not found in the engagement dir — the selection records into the existing approved artifact (run init first)`);
  }

  // ---- VALIDATE (nothing below writes until every check passes) ----
  const rootList = pack.roots(packsRoot);
  const selected = [];
  for (const slug of slugs) {
    const dirs = pack.resolveDirs(packsRoot, slug);
    if (dirs.length === 0) {
      return {
        ok: false, gate: 'scope-checklists',
        error: `pack not found (unknown pack): ${slug} — searched: ${rootList.join(', ')}`,
        searched: rootList,
      };
    }
    if (dirs.length > 1) {
      const e = pack.collisionError(slug, dirs); // the pack-collision envelope, verbatim
      return { ok: false, gate: 'pack-collision', error: e.message, slug, paths: dirs };
    }
    let meta;
    try {
      meta = pack.load(packsRoot, slug).meta; // pack.yaml must load (version comes from it)
    } catch (e) {
      return { ok: false, gate: 'scope-checklists', error: e.message, slug };
    }
    selected.push({ slug, root: rootLabel(rootList, dirs[0]), version: String(meta.version || ''), path: dirs[0] });
  }

  // ---- client workbook: the EXISTING import engine (its refusals surface
  // verbatim; it parses content BEFORE writing any state, so a bad workbook
  // still leaves the engagement untouched) ----
  let clInfo = null;
  if (clientWorkbook) {
    let imp;
    try {
      imp = clientlist.importWorkbook(dir, { file: clientWorkbook });
    } catch (e) {
      return { ok: false, gate: 'clientlist-import', error: e.message };
    }
    if (imp.ok === false) {
      if (imp.gate === 'clientlist-import' && /already imported/.test(imp.error)) {
        const reuse = reuseSnapshot(dir, clientWorkbook, imp);
        if (reuse) imp = reuse; // same workbook re-selected: idempotent
        else return imp;        // different bytes under the same slug: refusal verbatim
      } else {
        return imp;             // bridge miss etc.: refusal verbatim
      }
    }
    clInfo = {
      slug: imp.slug,
      snapshot: imp.snapshot,
      sha256: imp.sha256,
      total_rows: imp.total_rows,
      ...(imp.reused ? { reused: true } : {}),
    };
  }

  // ---- WRITE (full validation passed) ----
  for (const s of selected) pack.enable(dir, s.slug, { packsRoot }); // merge, never clobber
  const enabled = pack.enabled(dir);
  const next = replaceChecklistsSection(
    fs.readFileSync(scopePath, 'utf8'),
    renderChecklistsSection(selected, clInfo)
  );
  fs.writeFileSync(scopePath, next, 'utf8');

  return { ok: true, packs: selected, enabled_packs: enabled, clientlist: clInfo, scope: { file: scopePath } };
}

module.exports = { parse, check, checkCommand, extractHost, ipInCidr, isLocalhost, loopbackTargets, egressConf, recordBox, recordAutonomy, setChecklists, ScopeParseError };
