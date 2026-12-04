'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const pack = require('../../src/pensieve-sdk/lib/pack.cjs');
const runbook = require('../../src/pensieve-sdk/lib/runbook.cjs');

const ROOT = path.join(__dirname, '..', '..', 'packs');

// ---- web/unauth-perimeter pack (21-02, UNAUTH-01) ---------------------------

const PERIM_SLUG = 'web/unauth-perimeter';
const PERIM_ITEMS = [
  'PERIM-01', 'PERIM-02', 'PERIM-03', 'PERIM-04', 'PERIM-05',
  'PERIM-06', 'PERIM-07', 'PERIM-08', 'PERIM-09', 'PERIM-10',
];

test('list discovers shipped packs with metadata', () => {
  const packs = pack.list(ROOT);
  const slugs = packs.map((p) => p.slug);
  assert.ok(slugs.includes('owasp-api-v4'), slugs.join(','));
  assert.ok(slugs.includes('web/owasp-testing-checklist'), slugs.join(','));
  const api = packs.find((p) => p.slug === 'owasp-api-v4');
  assert.equal(api.tier, 'DEFAULT');
});

test('load returns pack metadata plus checklist items', () => {
  const p = pack.load(ROOT, 'owasp-api-v4');
  assert.ok(p.checklist.length >= 10, 'API top-10 pack has >=10 items');
  const bola = p.checklist.find((i) => /API1/.test(i.id));
  assert.ok(bola, 'has API1 (BOLA) item');
  assert.match(bola.tests.join(' '), /object id/i);
});

test('ingest copies a source dir into custom/<slug> and validates pack.yaml', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-packs-'));
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-src-'));
  fs.writeFileSync(path.join(src, 'pack.yaml'), 'name: SAMA CSF Mapping\ntier: DEFAULT\nchecklist: checklist.md\n');
  fs.writeFileSync(path.join(src, 'checklist.md'), '| ID | Test | Status |\n|---|---|---|\n| SAMA-1 | thing | |\n');
  const dest = pack.ingest(tmp, src, 'sama-csf');
  assert.equal(dest.slug, 'custom/sama-csf');
  const loaded = pack.load(tmp, 'custom/sama-csf');
  assert.equal(loaded.meta.name, 'SAMA CSF Mapping');
});

test('ingest refuses a source without pack.yaml', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-packs2-'));
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-src2-'));
  assert.throws(() => pack.ingest(tmp, src, 'bogus'), /pack\.yaml/);
});

test('ingest refuses slug collisions', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-packs3-'));
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-src3-'));
  fs.writeFileSync(path.join(src, 'pack.yaml'), 'name: x\ntier: DEFAULT\nchecklist: checklist.md\n');
  fs.writeFileSync(path.join(src, 'checklist.md'), '| ID | Test | Status |\n|---|---|---|\n');
  pack.ingest(tmp, src, 'dupe');
  assert.throws(() => pack.ingest(tmp, src, 'dupe'), /exists/i);
});

test('enable/disable/enabled: per-engagement pack switches in config.yaml', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-packsw-'));
  fs.writeFileSync(path.join(dir, 'config.yaml'), '');
  assert.deepEqual(pack.enabled(dir), []);
  pack.enable(dir, 'owasp-api-v4');
  pack.enable(dir, 'fintech/practice-core');
  assert.deepEqual(pack.enabled(dir), ['owasp-api-v4', 'fintech/practice-core']);
  pack.enable(dir, 'owasp-api-v4');                       // idempotent
  assert.deepEqual(pack.enabled(dir), ['owasp-api-v4', 'fintech/practice-core']);
  pack.disable(dir, 'owasp-api-v4');
  assert.deepEqual(pack.enabled(dir), ['fintech/practice-core']);
});

test('parseChecklist reads table-format checklists (SAMA-style user checklists)', () => {
  const table = [
    '# Fintech Practice Core — Checklist',
    '',
    '| ID | Test | Status | Notes |',
    '|----|------|--------|-------|',
    '| FIN-OTP-01 | OTP brute-force: no rate limit on verify | - | |',
    '| FIN-OTP-02 | OTP predictability: sequential, short, reuse | - | |',
    '',
  ].join('\n');
  const items = pack.parseChecklist(table);
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'FIN-OTP-01');
  assert.match(items[0].title, /brute-force/);
});

test('all shipped packs parse to a non-empty checklist (M1 exit criterion)', () => {
  const packsRoot = path.join(__dirname, '..', '..', 'packs');
  for (const p of pack.list(packsRoot)) {
    const l = pack.load(packsRoot, p.slug);
    assert.ok(l.checklist.length > 0, `${p.slug} parsed 0 checklist items`);
  }
});

// ---- web/unauth-perimeter: pack consistency (21-02 task 1) ------------------

test('unauth-perimeter: listed as a DEFAULT web pack with curl primary + openssl offers', () => {
  const p = pack.list(ROOT).find((x) => x.slug === PERIM_SLUG);
  assert.ok(p, `${PERIM_SLUG} not listed by pack.list`);
  assert.equal(p.tier, 'DEFAULT');
  assert.ok(p.applies_to.includes('web'), 'applies to web');
  assert.ok(p.tools[0].startsWith('curl|'), `curl must be the primary tool, got ${p.tools[0]}`);
  assert.ok(p.tools.some((t) => t.startsWith('openssl|')), 'openssl needed for TLS-floor offers');
});

test('unauth-perimeter: checklist parses to exactly the ten stable IDs in order', () => {
  const p = pack.load(ROOT, PERIM_SLUG);
  assert.deepEqual(p.checklist.map((i) => i.id), PERIM_ITEMS);
  assert.equal(p.checklist.length, 10, 'exactly ten items');
});

test('unauth-perimeter: every item carries body verification; checklist states the rule', () => {
  const p = pack.load(ROOT, PERIM_SLUG);
  assert.equal(p.checklist.length, 10, 'precondition: ten items parsed');
  for (const i of p.checklist) {
    assert.match(`${i.title} ${i.tests.join(' ')}`, /body/i, `${i.id} must mention body verification`);
  }
  const raw = fs.readFileSync(path.join(ROOT, PERIM_SLUG, 'checklist.md'), 'utf8');
  assert.match(raw, /body verification/i, 'checklist states the body-verification rule explicitly');
  assert.match(raw, /status codes lie/i, 'checklist names the body-over-status rule');
});

// ---- web/unauth-perimeter: runbooks (21-02 task 2) ---------------------------

const perimRunbookPath = (id) => path.join(ROOT, PERIM_SLUG, 'runbooks', id, 'SKILL.md');

test('unauth-perimeter: all ten runbooks exist and lint clean', () => {
  const { ok, results } = runbook.collect(PERIM_SLUG, { packsRoot: ROOT });
  assert.equal(results.length, 10, `expected 10 runbooks, got ${results.length}`);
  assert.equal(ok, true, JSON.stringify(results.filter((r) => r.missing.length)));
});

test('unauth-perimeter: every runbook carries the body-over-status rule + timestamped capture', () => {
  for (const id of PERIM_ITEMS) {
    const text = fs.readFileSync(perimRunbookPath(id), 'utf8');
    assert.match(text, /status codes lie/i, `${id}: body-over-status rule must be explicit`);
    assert.match(text, /\$TS/, `${id}: expected-evidence must name a timestamped raw capture`);
    // false-positive trap called out per runbook
    assert.match(text, /false-positive|trap|negative/i, `${id}: must name its false-positive trap`);
  }
});

test('unauth-perimeter: docs/debug runbook pins the 200-with-friendly-error-body trap', () => {
  const text = fs.readFileSync(perimRunbookPath('PERIM-05'), 'utf8');
  assert.match(text, /friendly-error/i, 'PERIM-05 must name the endemic friendly-error trap');
  assert.match(text, /NEGATIVE/i, 'PERIM-05 must state 200-with-friendly-body is a NEGATIVE');
  for (const p of ['swagger.json', 'openapi.json', 'api-docs', 'WEB-INF/web.xml', '.git/HEAD']) {
    assert.ok(text.includes(p), `PERIM-05 must probe ${p}`);
  }
});

test('unauth-perimeter: probe targets are placeholders only (no real hostnames)', () => {
  const allowedHost = /^https?:\/\/(\$\{?TARGET\}?|<target>|example\.com|evil\.example|127\.0\.0\.1|localhost)/;
  for (const id of PERIM_ITEMS) {
    const text = fs.readFileSync(perimRunbookPath(id), 'utf8');
    const urls = text.match(/https?:\/\/[^\s'"`<>)]+/g) || [];
    for (const u of urls) {
      assert.match(u, allowedHost, `${id}: non-placeholder URL ${u}`);
    }
  }
});

test('unauth-perimeter: resolver finds every item id with the pack enabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-perim-eng-'));
  pack.enable(dir, PERIM_SLUG);
  for (const id of PERIM_ITEMS) {
    const r = runbook.find(id, { engagementDir: dir, packsRoot: ROOT });
    assert.ok(r, `${id} did not resolve`);
    assert.equal(r.pack, PERIM_SLUG);
    assert.equal(r.item, id);
    assert.ok(fs.existsSync(r.path));
  }
  assert.equal(runbook.find('PERIM-99', { engagementDir: dir, packsRoot: ROOT }), null, 'unknown id resolves to nothing');
});

test('unauth-perimeter: CLI runbook-item resolves every id; unknown id refuses (quick --item dry structure)', () => {
  const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-perim-cli-'));
  pack.enable(dir, PERIM_SLUG);
  const run = (id) => spawnSync('node', [BIN, 'runbook-item', id, '--engagement', dir], {
    encoding: 'utf8',
    env: { ...process.env, PENSIEVE_PACKS_DIR: ROOT },
  });
  for (const id of PERIM_ITEMS) {
    const r = run(id);
    assert.equal(r.status, 0, `${id} via CLI: ${r.stderr || r.stdout}`);
    assert.ok(r.stdout.trim().endsWith(path.join('runbooks', id, 'SKILL.md')), `${id} raw path: ${r.stdout}`);
  }
  // the --item lane STOP rule: unknown id -> non-zero, nothing resolved
  const miss = run('PERIM-99');
  assert.notEqual(miss.status, 0);
  assert.match(miss.stdout, /PERIM-99/);
});

// ---- 23-02: auth-surface runbook rules (AUTH-01) -----------------------------

const ASVS_SLUG = 'web/asvs-l2';
const AUTH_RUNBOOKS = ['V2-AUTH-LIVE', 'V2-AUTH-RATE', 'V2-AUTH-ENUM', 'V2-AUTH-MFA'];
const asvsRunbookPath = (id) => path.join(ROOT, ASVS_SLUG, 'runbooks', id, 'SKILL.md');

test('asvs-l2 auth lane: four auth-surface items parse from the checklist in order', () => {
  const p = pack.load(ROOT, ASVS_SLUG);
  const ids = p.checklist.map((i) => i.id);
  const lane = AUTH_RUNBOOKS.filter((id) => ids.includes(id));
  assert.deepEqual(lane, AUTH_RUNBOOKS, `expected all four auth-lane ids, found ${lane.join(',')}`);
  // they sit inside the checklist as a contiguous auth section (V2 chapter)
  const pos = AUTH_RUNBOOKS.map((id) => ids.indexOf(id));
  for (let i = 1; i < pos.length; i += 1) assert.equal(pos[i], pos[i - 1] + 1, 'auth lane must be contiguous');
  const live = p.checklist.find((i) => i.id === 'V2-AUTH-LIVE');
  assert.match(live.title, /liveness/i);
  const rate = p.checklist.find((i) => i.id === 'V2-AUTH-RATE');
  assert.match(rate.title, /rate/i);
  const enumItem = p.checklist.find((i) => i.id === 'V2-AUTH-ENUM');
  assert.match(enumItem.title, /enumeration/i);
  const mfa = p.checklist.find((i) => i.id === 'V2-AUTH-MFA');
  assert.match(mfa.title, /MFA/i);
  const raw = fs.readFileSync(path.join(ROOT, ASVS_SLUG, 'checklist.md'), 'utf8');
  assert.match(raw, /liveness/i, 'checklist states the liveness rule explicitly');
  assert.match(raw, /INVALID evidence/i, 'checklist names the invalid-evidence rule for naive POSTs');
});

test('asvs-l2 auth lane: all four runbooks exist and lint clean', () => {
  const { ok, results } = runbook.collect(ASVS_SLUG, { packsRoot: ROOT });
  assert.equal(results.length, 4, `expected 4 auth runbooks, got ${results.length}`);
  assert.equal(ok, true, JSON.stringify(results.filter((r) => r.missing.length)));
});

test('asvs-l2 auth lane: every auth runbook opens with the login-path liveness rule', () => {
  for (const id of AUTH_RUNBOOKS) {
    const text = fs.readFileSync(asvsRunbookPath(id), 'utf8');
    assert.match(text, /liveness/i, `${id}: must name the liveness rule`);
    assert.match(text, /auth-stage marker/i, `${id}: must name the auth-stage marker`);
    assert.match(text, /INVALID evidence/i, `${id}: must state a naive negative is INVALID evidence`);
    // liveness FIRST: inside ## Steps, the first numbered step comment is the gate
    const steps = text.split('## Steps')[1] || '';
    const stepComments = steps.match(/^\s*#\s+\d+\..*$/gm) || [];
    assert.ok(stepComments.length > 0, `${id}: steps must carry numbered comments`);
    assert.match(stepComments[0], /LIVENESS/i, `${id}: first step must be the liveness gate, got ${stepComments[0]}`);
    assert.match(text, /V2-AUTH-LIVE/, `${id}: must reference the V2-AUTH-LIVE gate runbook`);
  }
});

test('asvs-l2 auth lane: rule-specific content pinned (rate burst, byte differential, per-account MFA)', () => {
  const rate = fs.readFileSync(asvsRunbookPath('V2-AUTH-RATE'), 'utf8');
  assert.match(rate, /NONEXISTENT/i, 'V2-AUTH-RATE: nonexistent-username rule');
  assert.match(rate, /\b10\b/, 'V2-AUTH-RATE: ~10-attempt burst');
  assert.match(rate, /distinct status/i, 'V2-AUTH-RATE: count distinct statuses');
  assert.match(rate, /timing/i, 'V2-AUTH-RATE: timing escalation');
  assert.match(rate, /never.{0,40}real account/i, 'V2-AUTH-RATE: never a real account guardrail');
  assert.match(rate, /single-attempt-then-stop/i, 'V2-AUTH-RATE: single-attempt-then-stop rule');

  const enumRb = fs.readFileSync(asvsRunbookPath('V2-AUTH-ENUM'), 'utf8');
  assert.match(enumRb, /bytes/i, 'V2-AUTH-ENUM: response BYTES comparison');
  assert.match(enumRb, /not status codes/i, 'V2-AUTH-ENUM: bytes, not status codes');
  assert.match(enumRb, /body-quoted/i, 'V2-AUTH-ENUM: body-quoted differential requirement');

  const mfa = fs.readFileSync(asvsRunbookPath('V2-AUTH-MFA'), 'utf8');
  assert.match(mfa, /every (row|account)/i, 'V2-AUTH-MFA: every ACCOUNTS row tested');
  assert.match(mfa, /single-account verdict/i, 'V2-AUTH-MFA: single-account verdicts generalize wrongly');
  assert.match(mfa, /ACCOUNTS\.md/i, 'V2-AUTH-MFA: ties to the ACCOUNTS matrix');
});

test('asvs-l2 auth lane: probe targets are placeholders only (no real hostnames)', () => {
  const allowedHost = /^https?:\/\/(\$\{?TARGET\}?|<target>|example\.com|evil\.example|127\.0\.0\.1|localhost)/;
  for (const id of AUTH_RUNBOOKS) {
    const text = fs.readFileSync(asvsRunbookPath(id), 'utf8');
    const urls = text.match(/https?:\/\/[^\s'"`<>)]+/g) || [];
    for (const u of urls) assert.match(u, allowedHost, `${id}: non-placeholder URL ${u}`);
  }
});

test('owasp-api-v4 API2: the four auth rules land as explicit sections, liveness first', () => {
  const text = fs.readFileSync(path.join(ROOT, 'owasp-api-v4', 'runbooks', 'API2', 'SKILL.md'), 'utf8');
  assert.match(text, /auth-stage marker/i, 'API2: liveness marker rule present');
  assert.match(text, /INVALID evidence/i, 'API2: naive negative is INVALID evidence');
  assert.match(text, /NONEXISTENT/i, 'API2: nonexistent-user burst rule');
  assert.match(text, /distinct status/i, 'API2: distinct statuses + timing');
  assert.match(text, /bytes/i, 'API2: enumeration byte differential');
  assert.match(text, /single-account verdict/i, 'API2: per-account MFA rule');
  // liveness section precedes the rate-limit section (rule order: gate first)
  const liveAt = text.search(/LIVENESS/i);
  const rateAt = text.search(/rate-limit/i);
  assert.ok(liveAt >= 0 && rateAt >= 0, 'API2: both sections present');
  assert.ok(liveAt < rateAt, 'API2: the liveness gate must come before the rate-limit step');
  // the checklist lane carries the same four rules
  const cl = fs.readFileSync(path.join(ROOT, 'owasp-api-v4', 'checklist.md'), 'utf8');
  const api2 = cl.split('## API2')[1].split('## API3')[0];
  assert.match(api2, /liveness/i);
  assert.match(api2, /nonexistent/i);
  assert.match(api2, /enumeration/i);
  assert.match(api2, /per-account/i);
});

test('auth lane leaves the api and perimeter packs structurally untouched', () => {
  // api pack: still exactly ten runbooks (sections, not new items)
  const api = runbook.collect('owasp-api-v4', { packsRoot: ROOT });
  assert.equal(api.results.length, 10, `expected 10 api runbooks, got ${api.results.length}`);
  // perimeter pack: still exactly the ten PERIM ids, no auth-lane spillover
  const perim = pack.load(ROOT, PERIM_SLUG);
  assert.deepEqual(perim.checklist.map((i) => i.id), PERIM_ITEMS);
  for (const id of PERIM_ITEMS) {
    const text = fs.readFileSync(perimRunbookPath(id), 'utf8');
    assert.ok(!text.includes('V2-AUTH-'), `${id}: perimeter runbook must not gain auth-lane content`);
  }
});

test('resolver: the four auth items resolve from the asvs-l2 pack when enabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-asvs-eng-'));
  pack.enable(dir, ASVS_SLUG);
  for (const id of AUTH_RUNBOOKS) {
    const r = runbook.find(id, { engagementDir: dir, packsRoot: ROOT });
    assert.ok(r, `${id} did not resolve`);
    assert.equal(r.pack, ASVS_SLUG);
    assert.equal(r.item, id);
    assert.ok(fs.existsSync(r.path));
  }
  assert.equal(runbook.find('V2-AUTH-XX', { engagementDir: dir, packsRoot: ROOT }), null, 'unknown auth id resolves to nothing');
});

// ---- 23-02: RUNBOOK-FORMAT liveness requirement (AUTH-01, task 2) ------------

test('RUNBOOK-FORMAT: login-path liveness is a format-level requirement for auth-traffic runbooks', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'RUNBOOK-FORMAT.md'), 'utf8');
  assert.match(doc, /liveness/i, 'doc must name the login-path liveness rule');
  assert.match(doc, /auth-stage marker/i, 'doc must name the auth-stage marker');
  assert.match(doc, /INVALID evidence/i, 'doc must state the invalid-evidence rule for naive negatives');
  assert.match(doc, /auth-traffic/i, 'doc must scope the rule to auth-traffic runbooks');
  // the rule sits in the invariants list (format-level, not advisory prose)
  const invariants = doc.split('## PENSIEVE invariants')[1].split('##')[0];
  assert.match(invariants, /[Ll]iveness/, 'liveness must be an invariant, not a footnote');
});

// ---- 23-02: human-gated OTP relay (OTP-01, task 3) ---------------------------

const OTP_DOC = path.join(__dirname, '..', '..', 'reference', 'otp-relay.md');
const OTP_TOOL = path.join(__dirname, '..', '..', 'tools', 'otp_watch.py');

test('otp-relay.md: the five workflow rules + pre-verify-by-length + the no-automation invariant', () => {
  const doc = fs.readFileSync(OTP_DOC, 'utf8');
  // the hard invariant, stated explicitly
  assert.match(doc, /never automated/i, 'the no-automation invariant must be explicit');
  assert.match(doc, /SMS|IVR|email/, 'must name the delivery channels that are never read');
  assert.match(doc, /never (requests|reads|fetches)/i, 'must state tools never fetch codes');
  // the five rules
  assert.match(doc, /chain/i, 'rule 1: chain all steps before asking for a code');
  assert.match(doc, /one durable session/i, 'rule 2: one durable session');
  assert.match(doc, /same-opener/i, 'rule 3: same-opener replay');
  assert.match(doc, /consume each code exactly once/i, 'rule 4: consume each code exactly once');
  assert.match(doc, /second code/i, 'rule 5: never burn a second code on a re-prompt');
  // plus pre-verify by length
  assert.match(doc, /length/i, 'pre-verify typed credentials by field LENGTH');
  assert.match(doc, /otp_watch\.py/, 'must point at the consumption helper');
});

test('otp_watch.py: --help exits 0, names dependencies + the operator contract', () => {
  const r = spawnSync('python3', [OTP_TOOL, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `--help must exit 0: ${r.stderr}`);
  assert.match(r.stdout, /adb/, 'help names the adb dependency (device targets)');
  assert.match(r.stdout, /xdotool/, 'help names the xdotool dependency (X targets)');
  assert.match(r.stdout, /0\.5/, 'help states the 0.5s poll interval');
  assert.match(r.stdout, /operator/i, 'help states the operator-drops-the-code contract');
  assert.match(r.stdout, /never/i, 'help states the never-reads-channels invariant');
  assert.match(r.stdout, /--file/, 'help shows the code-file argument');
});

test('otp_watch.py: consumes ONLY a file — no network/sms/channel code, stdlib only', () => {
  const src = fs.readFileSync(OTP_TOOL, 'utf8');
  // no network or channel-reading imports, ever
  const badImport = /^\s*(?:import|from)\s+(urllib|socket|smtplib|imaplib|poplib|requests|http|ftplib|telnetlib|ssl)\b/m;
  assert.equal(badImport.exec(src), null, `network/channel import found: ${badImport.exec(src)}`);
  // no channel-fetching call shapes in the body
  for (const pat of [/urlopen/, /requests\./, /socket\./, /smtplib/, /imaplib/, /subprocess.*(?:curl|wget)/]) {
    assert.equal(pat.exec(src), null, `channel/network call pattern present: ${pat}`);
  }
  // no CLI option that could name a channel or network source — a file path only
  for (const opt of ['sms', 'email', 'ivr', 'channel', 'url', 'fetch', 'imap', 'smtp', 'voice', 'call']) {
    assert.ok(!new RegExp(`--${opt}`, 'i').test(src), `channel-shaped option --${opt} must not exist`);
  }
  assert.match(src, /--file/, 'the code source is a file argument');
  // entry commands pinned: adb input text (device) + xdotool type (X)
  assert.match(src, /input text/, 'device entry via adb input text');
  assert.match(src, /xdotool.*type/, 'X entry via xdotool type');
  // probe-and-instruct: dependency miss -> setup instructions + exit 3
  assert.match(src, /exit\(3\)|sys\.exit\(3\)/, 'missing dependency exits 3');
  assert.match(src, /platform-tools|apt-get/, 'setup instructions for the missing dependency');
});

test('tools/README documents otp_watch: probe-and-instruct + the human-gated contract', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'README.md'), 'utf8');
  assert.match(doc, /otp_watch\.py/, 'README has an otp_watch entry');
  assert.match(doc, /otp-relay\.md/, 'README links the relay reference doc');
  const section = doc.split('### `otp_watch.py`')[1];
  assert.ok(section, 'otp_watch has its own section');
  const head = section.split('###')[0];
  assert.match(head, /0\.5/, 'documents the 0.5s poll');
  assert.match(head, /operator/i, 'documents the operator-drops-the-code contract');
  assert.match(head, /never/i, 'documents the never-reads-channels invariant');
  assert.match(head, /adb.*xdotool|xdotool.*adb/s, 'documents both target dependencies');
  assert.match(head, /exit.{0,4}3/, 'documents probe-and-instruct exit 3');
});

// ---- 23-02: ACCOUNTS MFA columns (OTP-01, task 4) ----------------------------

test('ACCOUNTS template: MFA columns for OTP economy planning', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'ACCOUNTS.md'), 'utf8');
  const headerRow = doc.split('\n').find((l) => l.startsWith('| Account |'));
  assert.ok(headerRow, 'main identity table present');
  for (const col of ['MFA delivery channel', 'MFA code lifetime', 'MFA lockout policy']) {
    assert.ok(headerRow.includes(col), `MFA column missing: ${col} (header: ${headerRow})`);
  }
  // the template explains WHY (OTP economy) and links the relay + per-account rule
  assert.match(doc, /OTP economy/i, 'must explain the OTP-economy purpose');
  assert.match(doc, /otp-relay\.md/, 'must link the relay reference');
  assert.match(doc, /per-account/i, 'must tie to per-account MFA testing');
});
