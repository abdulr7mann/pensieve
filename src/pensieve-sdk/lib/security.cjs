'use strict';
/**
 * security.cjs — error/text sanitization (ADR-004).
 * Agent-facing strings must never leak absolute paths, home dirs, or secrets.
 */

const PATH_RE = /(?:\/[\w.@%+=:,~-]+){2,}\/?/g;          // /a/b[/c...] absolute paths
const HOME_RE = new RegExp(escapeRe(process.env.HOME || '/nonexistent'), 'g');

const SECRET_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:sk|pk|api|key|token|secret|password|passwd|pwd)[-_]?(?:=|:)\s*["']?[^\s"']{4,}/gi,
  /\bsk-[A-Za-z0-9]{12,}\b/g,                            // OpenAI-style
  /\bghp_[A-Za-z0-9]{20,}\b/g,                           // GitHub PAT
  /\bgho_[A-Za-z0-9]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,                         // Google API key
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,                   // Slack
  /\bAKIA[0-9A-Z]{16}\b/g,                               // AWS access key id
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, // JWT
];

const CODE_MESSAGES = {
  ENOENT: 'not found',
  EACCES: 'permission denied',
  EPERM: 'operation not permitted',
  ECONNREFUSED: 'connection refused',
  ETIMEDOUT: 'operation timed out',
  ENOTFOUND: 'name could not be resolved',
  EEXIST: 'already exists',
};

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeText(text) {
  let out = String(text);
  out = out.replace(HOME_RE, '~');
  out = out.replace(PATH_RE, '[path]');
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

function sanitizeError(err) {
  let raw;
  if (err == null) raw = 'unknown error';
  else if (typeof err === 'string') raw = err;
  else if (err instanceof Error) {
    raw = err.message || String(err);
    const friendly = err.code && CODE_MESSAGES[err.code];
    if (friendly && !raw.toLowerCase().includes(friendly)) raw = `${raw} (${friendly})`;
  } else {
    try { raw = JSON.stringify(err); } catch { raw = String(err); }
  }

  let out = sanitizeText(raw);
  if (out.length > 300) out = out.slice(0, 300) + '…';
  return out;
}

module.exports = { sanitizeError, sanitizeText };
