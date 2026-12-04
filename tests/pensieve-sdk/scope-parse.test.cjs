'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const scope = require('../../src/pensieve-sdk/lib/scope.cjs');

// ---------- 36-02 / TD-05: fail-closed parseAsset ----------
//
// The live release-test finding (live engagement): a hand-edited
// In-Scope line with trailing prose after the (...) group matched NEITHER the
// canonical grammar NOR a host-shaped first token — the bare-token fallback
// silently took the FIRST token ('AST-001') as the host and the squid
// allowlist emitted 'AST-001'. Fail-closed contract: such a line now THROWS a
// named error quoting the line and the expected grammar, at parse/egressConf/
// scope.check time (they all funnel through parse).
//
// ---------- 36-02 / TD-06: host-shaped-only check-command extraction ----------
//
// The live finding: workers were denied as 'not in scope' for commands merely
// TOUCHING plans/ and recon/ files (the guard read 'plans/PATH.md' as a host
// token). Hosts come ONLY from host-shaped operands — URL-shaped tokens and
// bare dot-bearing hostname-like tokens — never file paths, extension-bearing
// filenames, or flag tokens. SECURITY INVARIANT: real host operands still
// deny (pinned below); the network layer (squid) stays the final word.

// the exact malformed line shape observed live (trailing prose after the
// parenthesised group); the exact canonical line the live SCOPE.md carries now
const LIVE_MALFORMED = '- AST-001 example-live.test (web, https/443) — trailing prose';
const LIVE_CANONICAL = '- AST-001 example-live.test (web, ports 443)';

function inScope(line) {
  return `# Scope — demo\n\n## In Scope\n\n${line}\n\n## Out of Scope\n\n- everything not named above\n`;
}

function assertParseThrows(line) {
  let err = null;
  try { scope.parse(inScope(line)); } catch (e) { err = e; }
  assert.ok(err, `line must refuse to parse: ${line}`);
  assert.equal(err.name, 'ScopeParseError', 'a NAMED parse error');
  // the error quotes the line as the parser sees it (bullet stripped)
  const stripped = line.replace(/^-\s+/, '');
  const lineRe = new RegExp(stripped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  assert.match(err.message, lineRe, 'the refusal quotes the offending line verbatim');
  assert.match(err.message, /AST-NNN/, 'the refusal states the expected grammar');
}

test('TD-05: malformed In-Scope line (trailing prose) throws a named error quoting the line + grammar', () => {
  assertParseThrows(LIVE_MALFORMED);
});

test('TD-05: ID-first line with unparenthesised prose refuses (no silent first-token host)', () => {
  assertParseThrows('- AST-001 example-live.test is the production site');
});

test('TD-05: an id-only line refuses (the fallback is not for prose ids)', () => {
  assertParseThrows('- AST-001');
});

test('TD-05: the bare-token fallback stays open for host-shaped first tokens', () => {
  const dotted = scope.parse(inScope('- api.acme.com (production)'));
  assert.equal(dotted.assets[0].host, 'api.acme.com');
  assert.equal(dotted.assets[0].id, null);

  const cidr = scope.parse(inScope('- 10.20.0.0/24 (DMZ segment)'));
  assert.equal(cidr.assets[0].host, '10.20.0.0/24');

  const wildcard = scope.parse(inScope('- *.example-gate.test (app, ports 443)'));
  assert.equal(wildcard.assets[0].host, '*.example-gate.test');

  const hostPort = scope.parse(inScope('- acme.com:8443 (api)'));
  assert.equal(hostPort.assets[0].host, 'acme.com');
  assert.deepEqual(hostPort.assets[0].ports, [8443]);
});

test('TD-05 non-regression: the live engagement\'s canonical scope parses unchanged (id + host + ports)', () => {
  const ast = scope.parse(inScope(LIVE_CANONICAL));
  assert.equal(ast.assets.length, 1);
  const a = ast.assets[0];
  assert.equal(a.id, 'AST-001');
  assert.equal(a.host, 'example-live.test');
  assert.deepEqual(a.ports, [443]);
  // the live SCOPE.md shape: prose Out-of-Scope bullets parse alongside it
  assert.equal(ast.outOfScope.length, 1);
});

test('TD-05 non-regression: the live scope\'s allowlist and verdicts are unchanged', () => {
  const ast = scope.parse(inScope(LIVE_CANONICAL));
  const conf = scope.egressConf(ast);
  assert.ok(conf.split('\n').includes('example-live.test'), 'allowlist emits the real host');
  assert.ok(!conf.includes('AST-001'), 'the asset id is never an allowlist host');
  assert.match(conf, /^# safe_ports: 443$/m, 'declared ports stay the enforced ports');
  assert.equal(scope.check(ast, 'https://example-live.test/').verdict, 'allow');
  assert.equal(scope.check(ast, 'https://evil.example.org').verdict, 'deny');
  assert.equal(scope.checkCommand(ast, 'curl -k https://example-live.test/').verdict, 'allow');
});

// ---------- TD-06: host-shaped-only extraction (unit contracts) ----------

const ASSET_SCOPE = inScope(LIVE_CANONICAL);

test('TD-06: file paths and directories are not host operands (verdict unknown)', () => {
  const ast = scope.parse(ASSET_SCOPE);
  for (const cmd of [
    'cat plans/PATH.md',
    'ls recon/',
    'grep TODO plans/PLAN-001.md',
    'mkdir -p recon && touch recon/live.txt',
    'nmap 10.20.0.0/24', // a CIDR fragment is a network operand, not a host token
  ]) {
    const r = scope.checkCommand(ast, cmd);
    assert.equal(r.verdict, 'unknown', `${cmd} must not be read as a host operand (got ${JSON.stringify(r)})`);
  }
});

test('TD-06: a scheme-less token containing "/" defers to the network layer (squid is final)', () => {
  const ast = scope.parse(ASSET_SCOPE);
  assert.equal(scope.checkCommand(ast, 'curl example.com/index.html').verdict, 'unknown',
    'scheme-less host/path tokens are not host operands — layer 1 sees the real destination');
});

test('TD-06: extension-bearing filenames are not host operands even when the file does not exist', () => {
  // run from the repo root: none of these exist there — the live failure mode
  // (the agent was ABOUT to create the file; existsSync could not save it)
  const ast = scope.parse(ASSET_SCOPE);
  for (const cmd of [
    'cat PLAN-001.md',
    'python3 exploit.py --port 3000',
    'cat wordlist.txt',
    'jq . findings.json',
    'cat data.2026',
  ]) {
    const r = scope.checkCommand(ast, cmd);
    assert.equal(r.verdict, 'unknown', `${cmd} must not be read as a host operand (got ${JSON.stringify(r)})`);
  }
});

test('TD-06: flag tokens are not host operands; a host-shaped flag VALUE is', () => {
  const ast = scope.parse(ASSET_SCOPE);
  assert.equal(scope.checkCommand(ast, 'ffuf -w wordlist.txt -u https://evil.example.org').verdict, 'deny',
    'the URL operand of -u is a real host and must deny');
  assert.equal(scope.checkCommand(ast, 'nmap -sV -p 80,443 3000').verdict, 'unknown',
    'flags and bare port lists are not hosts');
});

test('TD-06 SECURITY INVARIANT: real host operands still deny when out of scope', () => {
  const ast = scope.parse(ASSET_SCOPE);
  for (const cmd of [
    'curl https://evil.example.org',          // URL with host
    'curl https://evil.example.org/path/x',   // URL with path
    'curl http://evil.com:8080/x',            // URL with host:port and path
    'curl evil.com',                          // bare dotted hostname
    'nmap -sV evil.example.org',              // bare multi-label hostname
    'curl evil.com:8443',                     // bare host:port
    'curl 10.9.9.9',                          // bare IPv4
  ]) {
    const r = scope.checkCommand(ast, cmd);
    assert.equal(r.verdict, 'deny', `${cmd} must still be denied (got ${JSON.stringify(r)})`);
  }
});

test('TD-06: in-scope host operands still allow (URL and bare forms)', () => {
  const ast = scope.parse(ASSET_SCOPE);
  assert.equal(scope.checkCommand(ast, 'curl -k https://example-live.test/').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'nmap -sV example-live.test').verdict, 'allow');

  const lab = scope.parse(inScope('- AST-001 juice-shop (lab, ports 3000)'));
  assert.equal(scope.checkCommand(lab, 'curl http://juice-shop:3000/').verdict, 'allow',
    'URL-shaped single-label lab hosts still resolve through check()');
  assert.equal(scope.checkCommand(lab, 'curl http://other-svc:3000/').verdict, 'deny');
});

// ---------- 36-03 / TD-10: network-operand host extraction ----------
//
// The live recurring false-positive class (live units 003/004/016/
// 020/024): dot-bearing CAPTURE FILENAMES in cat/grep/python command text —
// tokens whose last label is NOT a known extension ('capture.session.raw') —
// were read as hosts and the guard denied the run as 'not in scope'. TD-10:
// a bare dot-bearing token is a host candidate ONLY as an operand of a
// NETWORK TOOL verb (curl, wget, dig, nslookup, nmap, nc/ncat, ping,
// traceroute, httpx, ffuf, nuclei, katana, arjun, gau, sqlmap, nikto,
// whatweb, ssh, scp, sftp, ftp, telnet, adb; git clone/fetch/pull/push/
// ls-remote; docker pull/run/build; node/npm install/fetch; pip install;
// openssl s_client) OR when URL-shaped (scheme:// — URLs extract ANYWHERE;
// they are unambiguous). Dotted filenames/paths/versions anywhere else
// defer to the network layer (verdict unknown — squid is default-deny and
// stays the final word).

test('TD-10: dotted capture filenames in cat/grep/python text are not hosts (live 003/004/016/020/024 class)', () => {
  const ast = scope.parse(ASSET_SCOPE);
  for (const cmd of [
    'cat capture.session.raw',
    'grep -i set-cookie headers.response.raw',
    'python3 decode.token.raw --mode jwt',
    'jq . cookiejar.session.raw',
    'cat driverspec.v2.3.txt',
  ]) {
    const r = scope.checkCommand(ast, cmd);
    assert.equal(r.verdict, 'unknown', `${cmd} must not be read as a host operand (got ${JSON.stringify(r)})`);
  }
});

test('TD-10: non-gated subcommands of conditional verbs are not network operands', () => {
  const ast = scope.parse(ASSET_SCOPE);
  for (const cmd of [
    'git checkout feature.session.fix',  // git: only clone/fetch/pull/push/ls-remote
    'git merge release.candidate',
    'docker logs app.metrics.cache',     // docker: only pull/run/build
    'npm test site.banner.ad',           // npm: only install/fetch
  ]) {
    const r = scope.checkCommand(ast, cmd);
    assert.equal(r.verdict, 'unknown', `${cmd} must defer to the network layer (got ${JSON.stringify(r)})`);
  }
});

test('TD-10 SECURITY INVARIANT: network-tool operands still deny when out of scope (incl. user@host)', () => {
  const ast = scope.parse(ASSET_SCOPE);
  for (const cmd of [
    'curl https://example.com',
    'curl example.com',
    'dig example.com',
    'nmap -p 443 example.com',
    'wget http://example.com/x',
    'ssh user@example.com',
    'traceroute evil.example.org',
    'nc evil.com 4444',
  ]) {
    const r = scope.checkCommand(ast, cmd);
    assert.equal(r.verdict, 'deny', `${cmd} must still deny (got ${JSON.stringify(r)})`);
  }
});

test('TD-10: in-scope network operands still allow; user@host forms resolve through check()', () => {
  const ast = scope.parse(ASSET_SCOPE);
  assert.equal(scope.checkCommand(ast, 'dig example-live.test').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'ssh user@example-live.test').verdict, 'allow');
  assert.equal(scope.checkCommand(ast, 'nmap -p 443 example-live.test').verdict, 'allow');
});

test('TD-10: URL-shaped tokens extract ANYWHERE; bare tokens outside network verbs do not', () => {
  const ast = scope.parse(ASSET_SCOPE);
  assert.equal(scope.checkCommand(ast, 'echo https://evil.example.org').verdict, 'deny',
    'a URL in an echo argument still denies — URLs are unambiguous');
  assert.equal(scope.checkCommand(ast, 'echo see https://evil.example.org/x').verdict, 'deny');
  assert.equal(scope.checkCommand(ast, 'echo user@example.com').verdict, 'unknown',
    'a bare user@host in a non-network command is not a host candidate');
  assert.equal(scope.checkCommand(ast, 'printf %s capture.session.raw').verdict, 'unknown');
});

test('TD-10: compound commands keep per-segment verbs (a curl after && still denies)', () => {
  const ast = scope.parse(ASSET_SCOPE);
  assert.equal(scope.checkCommand(ast, 'cat notes.session.raw && curl example.com').verdict, 'deny',
    'the curl segment still extracts its host operand');
  assert.equal(scope.checkCommand(ast, 'sort capture.headers.raw | wget http://evil.com/x').verdict, 'deny');
  assert.equal(scope.checkCommand(ast, 'cat capture.headers.raw && cat notes.session.raw').verdict, 'unknown',
    'file-only compound commands defer to the network layer');
});
