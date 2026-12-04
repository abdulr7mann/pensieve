'use strict';
/**
 * monitor.cjs — WAF / rate-limit detection at the egress choke point (M2, ADR-017).
 * Squid sees every response the engagement produces; agents and tools cannot
 * bypass it. Parsing the proxy access log gives tool-agnostic detection:
 * no agent cooperation required, no per-tool plugins.
 *
 * Signals per origin host (status = origin status after '/' in squid code):
 *   - any 429                                   -> rate_limited
 *   - >=50% 403 over a window of >=10 requests  -> waf_blocking
 *   - 503 bursts (>=3)                          -> origin_overload (soft)
 * scanAccessLog returns per-host stats; detectAlerts turns stats into
 * actionable alerts. CLI writes them to env/waf-alerts.log (engagement root).
 */

const WINDOW_MIN_FOR_RATIO = 10;

/** parse one squid access.log line -> {host, status} | null */
function parseLine(line) {
  // squid native format: ts elapsed client code/status bytes method URL ident hierarchy type
  const m = /^\s*\d+\.\d+\s+\d+\s+\S+\s+([A-Z_]+)\/(\d{3})\s+\d+\s+\S+\s+(\S+)/.exec(line);
  if (!m) return null;
  const status = parseInt(m[2], 10);
  let host = null;
  try { host = new URL(m[3]).hostname || null; } catch { /* not a URL form */ }
  if (!host) {
    // CONNECT lines carry host:port instead of a URL
    const cm = /^([^:/]+)/.exec(m[3]);
    host = cm ? cm[1] : null;
  }
  return host ? { host, status } : null;
}

function scanAccessLog(text) {
  const stats = new Map();
  for (const line of String(text).split('\n')) {
    const r = parseLine(line);
    if (!r) continue;
    const s = stats.get(r.host) || { host: r.host, total: 0, statuses: {} };
    s.total++;
    s.statuses[r.status] = (s.statuses[r.status] || 0) + 1;
    stats.set(r.host, s);
  }
  return [...stats.values()];
}

function detectAlerts(stats) {
  const alerts = [];
  for (const s of stats) {
    const c429 = s.statuses['429'] || 0;
    const c403 = s.statuses['403'] || 0;
    const c503 = s.statuses['503'] || 0;
    if (c429 >= 1) {
      alerts.push({ host: s.host, signal: 'rate_limited', count: c429,
        detail: `${c429}x HTTP 429 from ${s.host} — back off (reduce concurrency, add delay); continuing risks IP burn` });
    }
    if (s.total >= WINDOW_MIN_FOR_RATIO && c403 / s.total >= 0.5) {
      alerts.push({ host: s.host, signal: 'waf_blocking', count: c403,
        detail: `${c403}/${s.total} responses are 403 from ${s.host} — WAF/signature block likely; change approach or pause` });
    }
    if (c503 >= 3) {
      alerts.push({ host: s.host, signal: 'origin_overload', count: c503,
        detail: `${c503}x HTTP 503 from ${s.host} — target may be rate-shedding or falling over; slow down` });
    }
  }
  return alerts;
}

module.exports = { scanAccessLog, detectAlerts, parseLine };
