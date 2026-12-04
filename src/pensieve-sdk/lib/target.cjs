'use strict';
/**
 * target.cjs — cross-engagement target profiles (v0.6 05-02).
 *
 * Home: $PENSIEVE_HOME/targets/<host>/TARGET-PROFILE.md (default ~/.pensieve/).
 * A profile captures what an engagement had to figure out the hard way about an
 * asset — the login flow, auth method, session/token handling, WAF signature —
 * so a later engagement against the same host REUSES it instead of
 * re-discovering it (saving time and tokens).
 *
 * Recognition is automatic, per the design: recon/map call recognize(host) on
 * every asset they identify; a known profile is auto-loaded (reuse_count
 * bumped, last_seen stamped) and the engagement skips login discovery. No
 * human pick. Learning is the reverse: when an engagement works out a login
 * flow, it saves it with target.put and the next engagement picks it up.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fm = require('./frontmatter.cjs');
const paths = require('./paths.cjs');

function pensieveHome() {
  return paths.pensieveHome();
}
function targetsDir() { return path.join(pensieveHome(), 'targets'); }

// Normalize to a bare host key: strip scheme, path, port; lowercase; safe chars.
//   https://Example-Gate.Test:8443/api/login -> example-gate.test
function sanitizeHost(host) {
  let h = String(host || '').trim().toLowerCase();
  h = h.replace(/^https?:\/\//, '');
  h = h.split('/')[0];
  h = h.split(':')[0];
  h = h.replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '');
  return h;
}

function targetDir(host) { return path.join(targetsDir(), sanitizeHost(host)); }
function targetFile(host) { return path.join(targetDir(host), 'TARGET-PROFILE.md'); }

/** get(host) — the parsed profile, or null when the host is unknown. */
function get(host) {
  const f = targetFile(host);
  if (!fs.existsSync(f)) return null;
  const text = fs.readFileSync(f, 'utf8');
  const { data, body } = fm.parse(text);
  return { file: f, host: sanitizeHost(host), data, body };
}

// Replace (or append) a "## <heading>" prose section in a markdown body.
function setSection(body, heading, text) {
  const lines = String(body).split('\n');
  const re = new RegExp('^##\\s+' + heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$');
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) { start = i; break; }
  }
  if (start === -1) {
    return String(body).replace(/\s*$/, '') + `\n\n## ${heading}\n\n${text}\n`;
  }
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { end = i; break; }
  }
  const before = lines.slice(0, start + 1);
  const after = lines.slice(end);
  return [...before, '', String(text), '', ...after].join('\n').replace(/\n{3,}/g, '\n\n');
}

/**
 * put(host, fields) — create or merge a target profile. Structured fields go
 * into frontmatter; the special keys login_flow and notes are prose and go into
 * the body's "## Login flow" / "## Notes" sections. Merge never clobbers a
 * field that is already set (pass an explicit value to change one).
 */
function put(host, fields = {}) {
  const h = sanitizeHost(host);
  if (!h) throw new Error('target.put requires a host');
  const existing = get(h);
  const now = new Date().toISOString();
  const { login_flow, notes, ...fmFields } = fields;

  const data = existing ? { ...existing.data } : { host: h, first_seen: now, reuse_count: 0 };
  for (const [k, v] of Object.entries(fmFields)) {
    if (v !== undefined && v !== null && v !== '') data[k] = v;
  }
  data.host = h;
  data.last_seen = now;
  if (typeof data.reuse_count !== 'number') data.reuse_count = 0;

  let body = existing
    ? existing.body
    : `# Target profile: ${h}\n\n## Login flow\n\n(not yet captured)\n\n## Notes\n\n(none)\n`;
  if (login_flow !== undefined) body = setSection(body, 'Login flow', login_flow);
  if (notes !== undefined) body = setSection(body, 'Notes', notes);

  fs.mkdirSync(targetDir(h), { recursive: true });
  fs.writeFileSync(targetFile(h), fm.stringify(data, body));
  return { file: targetFile(h), host: h, created: !existing, data };
}

/**
 * recognize(host) — the automatic reuse path. Unknown host -> {known:false}
 * (a miss, not a prompt). Known host -> the profile is auto-loaded AND the
 * reuse is recorded (reuse_count +1, last_seen stamped), so the audit trail
 * shows the profile was reused rather than rediscovered.
 */
function recognize(host) {
  const h = sanitizeHost(host);
  const existing = get(h);
  if (!existing) return { known: false, host: h, profile: null };
  const now = new Date().toISOString();
  const data = { ...existing.data, last_seen: now, reuse_count: (existing.data.reuse_count || 0) + 1 };
  fs.writeFileSync(existing.file, fm.stringify(data, existing.body));
  return { known: true, host: h, profile: { ...data, body: existing.body }, file: existing.file };
}

/** list() — every known target with the key reuse fields, sorted by host. */
function list() {
  const dir = targetsDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const p = get(d.name);
      if (!p) return null;
      return {
        host: p.host,
        auth_method: p.data.auth_method || null,
        login_endpoint: p.data.login_endpoint || null,
        waf: p.data.waf || null,
        reuse_count: p.data.reuse_count || 0,
        last_seen: p.data.last_seen || null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.host.localeCompare(b.host));
}

/** remove(host) — delete a profile (human veto / stale-asset cleanup). */
function remove(host) {
  const dir = targetDir(host);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

module.exports = { get, put, recognize, list, remove, sanitizeHost, targetsDir, targetFile };
