'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const monitor = require('../../src/pensieve-sdk/lib/monitor.cjs');

const LINE = (code, status, url) => `1758451200.000 42 172.29.0.3 ${code}/${status} 1234 GET ${url} - HIER_DIRECT/1.2.3.4 text/plain`;

test('parseLine reads squid native access-log lines (URL and CONNECT forms)', () => {
  assert.deepEqual(monitor.parseLine(LINE('TCP_MISS', 200, 'http://juice-shop:3000/')),
    { host: 'juice-shop', status: 200 });
  assert.deepEqual(monitor.parseLine(LINE('TCP_TUNNEL', 200, 'api.example.com:443')),
    { host: 'api.example.com', status: 200 });
  assert.equal(monitor.parseLine('garbage line'), null);
});

test('scanAccessLog aggregates per-host status counts', () => {
  const log = [
    LINE('TCP_MISS', 200, 'http://juice-shop:3000/'),
    LINE('TCP_MISS', 200, 'http://juice-shop:3000/rest/products'),
    LINE('TCP_MISS', 429, 'http://juice-shop:3000/rest/login'),
    LINE('TCP_DENIED', 403, 'http://example.com/'),
  ].join('\n');
  const stats = monitor.scanAccessLog(log);
  const js = stats.find((s) => s.host === 'juice-shop');
  assert.equal(js.total, 3);
  assert.equal(js.statuses['429'], 1);
});

test('detectAlerts: 429 -> rate_limited; 403 majority over window -> waf_blocking', () => {
  const many = [];
  for (let i = 0; i < 10; i++) many.push(LINE('TCP_MISS', i < 6 ? 403 : 200, 'http://target.example/'));
  const stats = monitor.scanAccessLog(many.join('\n'));
  const alerts = monitor.detectAlerts(stats);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].signal, 'waf_blocking');
  assert.equal(alerts[0].host, 'target.example');

  const rl = monitor.detectAlerts(monitor.scanAccessLog(LINE('TCP_MISS', 429, 'http://t.example/')));
  assert.equal(rl[0].signal, 'rate_limited');
});

test('detectAlerts: quiet traffic yields no alerts; squid-denied 403s do not count as WAF', () => {
  const log = [LINE('TCP_MISS', 200, 'http://a.example/'), LINE('TCP_MISS', 404, 'http://a.example/x')].join('\n');
  assert.deepEqual(monitor.detectAlerts(monitor.scanAccessLog(log)), []);
  // 3 denied out-of-scope requests (TCP_DENIED/403) under the window minimum -> no alert
  const denied = [1, 2, 3].map(() => LINE('TCP_DENIED', 403, 'http://out.example/')).join('\n');
  assert.deepEqual(monitor.detectAlerts(monitor.scanAccessLog(denied)), []);
});
