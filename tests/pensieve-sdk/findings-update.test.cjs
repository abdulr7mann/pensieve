'use strict';
/**
 * findings-update.test.cjs — Phase 36 (TD-01, plan 36-01): the deferred
 * findings.update verb — completing/editing an EXISTING record in place.
 *
 * The 34-01 deferral: completing an incomplete record required registering a
 * NEW finding (the add-time flags); the REP-02 gate refused the incomplete
 * original forever. This plan closes that friction WITHOUT weakening the gate:
 *
 *   - findings.update <id> takes the SAME field flags as findings.add
 *     (--description, --poc, --poc-evidence, --impact-demonstrated/
 *     --impact-potential +technical/business, --remediation, --assets,
 *     --references-owasp, --evidence for ledger links);
 *   - provided fields REPLACE the stored ones; unprovided fields are untouched;
 *   - IMMUTABLE on update: the finding ID and the cvss vector/score/severity
 *     letter (refuse --cvss pointing at registering a NEW finding — the id
 *     scheme is assigned once at registration);
 *   - status is NOT settable via update (a draft stays draft until
 *     findings.status runs the gates — update never changes status);
 *   - works on BOTH id formats (C-1 style and legacy F-###): a legacy record
 *     completed in place then passes the mandatory-sections gate;
 *   - after update the document re-renders (renderDocument) and repeated
 *     renders stay byte-stable;
 *   - the add-time evidence bar rides along: every cited [E-id] (— --evidence,
 *     inline in --poc, --poc-evidence values) is ledger-verified fail-closed
 *     BEFORE any write;
 *   - strict per-verb flag whitelist: unknowns refuse naming the accepted list.
 *
 * RED today: findings.cjs exports no update().
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// isolated PENSIEVE_HOME so registry touches never reach the real home
process.env.PENSIEVE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-update-'));

const findings = require('../../src/pensieve-sdk/lib/findings.cjs');
const evidence = require('../../src/pensieve-sdk/lib/evidence.cjs');
const cvss = require('../../src/pensieve-sdk/lib/cvss.cjs');
const fm = require('../../src/pensieve-sdk/lib/frontmatter.cjs');

const BIN = path.join(__dirname, '..', '..', 'src', 'pensieve-sdk', 'bin', 'pensieve-sdk.cjs');

const V = {
  crit: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',   // 9.8 Critical
  med:  'CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',   // 6.5 Medium
};

/* ---------------------------------------------------------------------------
 * Fixtures (findings-gate-standard.test.cjs / findings-standard.test.cjs
 * patterns — same shapes, no new conventions).
 * ------------------------------------------------------------------------- */

function tmpEngagement() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-findings-update-eng-'));
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'STATE.md'), fm.stringify({ status: 'reporting' }, '\n# STATE\n'));
  fs.writeFileSync(
    path.join(dir, 'SCOPE.md'),
    '# Scope\n\n## In Scope\n\n- AST-001 api.acme.com (api, ports 443)\n\n## Out of Scope\n\n- acme.com\n\n## Coverage notes\n\n- unauthenticated-only\n'
  );
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# X\n\n## Objectives\n\nAnswer the business question.\n');
  fs.writeFileSync(path.join(dir, 'ACCOUNTS.md'), '# Accounts\n\n- none (unauthenticated)\n');
  return dir;
}

function storeEvidence(dir, name) {
  const src = path.join(dir, name || `ev-${Math.random().toString(36).slice(2, 8)}.txt`);
  fs.writeFileSync(src, 'independent replay capture\n');
  return evidence.store(dir, src).id;
}

/** a COMPLETE standard finding (REP-02 gate satisfied) + independent evidence */
function addComplete(dir, spec = {}) {
  const e1 = storeEvidence(dir);
  return findings.add(dir, {
    title: 'SQL injection in login',
    cwe: 'CWE-89',
    cvss_vector: V.crit,
    assets: ['AST-001'],
    summary: 'UNION-based extraction.',
    evidence: [e1],
    description: 'The login resolver concatenates user input into the query.',
    poc: ['replay confirmed the condition [' + e1 + ']'],
    impact: { demonstrated: ['Independent replay extracted a foreign record.'] },
    remediation: ['Parameterize the login query.'],
    ...spec,
  });
}

/** hand-written LEGACY-format register file — the F-### history on disk */
function legacyFieldless(dir, id) {
  const data = {
    id, title: 'SQL injection in login', cwe: 'CWE-89',
    cvss_vector: V.med, cvss_score: cvss.score(V.med).score, severity: 'Medium',
    status: 'draft', assets: ['AST-001'], evidence: [], created: '2026-01-01',
  };
  const rel = path.join('findings', `${id}-sql-injection-in-login.md`);
  fs.writeFileSync(path.join(dir, rel),
    fm.stringify(data, '\n## Summary\n\nlegacy-format fixture.\n\n## Attack Narrative\n\n_pending_\n\n## Evidence\n\n_pending_\n\n## Remediation\n\n_pending_\n'));
  return rel;
}

function rowOf(dir, id) {
  return findings.list(dir, { id })[0];
}

/* ---------------------------------------------------------------------------
 * The complete-in-place contract (truth 1 + key_links: update -> the 34-01 gate).
 * ------------------------------------------------------------------------- */

test('update completes an INCOMPLETE record in place — the mandatory-sections gate then passes', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir);
  const rec = findings.add(dir, { title: 'BOLA on accounts', cwe: 'CWE-639', cvss_vector: V.crit });

  // the 34-01 pain: the incomplete record refuses validation, forever
  assert.throws(() => findings.setStatus(dir, rec.id, 'validated'), /findings-standard/);

  const r = findings.update(dir, rec.id, {
    description: 'The accounts resolver skips the object-ownership check on the path parameter.',
    poc: [`GET /api/v1/accounts/104 returns a foreign record [${e1}]`],
    impact: { demonstrated: ['Read access to 20 foreign account records.'] },
    remediation: ['Enforce object-level ownership in the accounts resolver.'],
    assets: ['app=Portal', 'endpoint=/api/v1/accounts/{id}'],
  });
  assert.equal(r.id, rec.id, 'the same record — no new registration');
  assert.deepEqual(r.updated,
    ['description', 'poc', 'impact-demonstrated', 'remediation', 'assets'],
    'the response names every replaced field, in flag order');

  // update itself NEVER changes status — a draft stays draft until findings.status
  assert.equal(rowOf(dir, rec.id).status, 'draft');

  // now the gate passes: complete-in-place closes the 34-01 deferral
  assert.equal(findings.setStatus(dir, rec.id, 'validated').status, 'validated');
  const g = findings.gate(dir);
  assert.deepEqual(g.draft, [], 'no drafts left');
  assert.ok(g.report_ready, 'the findings gate opens');

  // the record carries what the update wrote (33-01 field shapes)
  const row = rowOf(dir, rec.id);
  assert.equal(row.description, 'The accounts resolver skips the object-ownership check on the path parameter.');
  assert.deepEqual(row.poc, [`GET /api/v1/accounts/104 returns a foreign record [${e1}]`]);
  assert.deepEqual(row.impact.demonstrated, ['Read access to 20 foreign account records.']);
  assert.deepEqual(row.remediation, ['Enforce object-level ownership in the accounts resolver.']);
  assert.deepEqual(row.affected, { app: 'Portal', endpoint: '/api/v1/accounts/{id}' });
  assert.deepEqual(row.assets, ['Portal', '/api/v1/accounts/{id}']);
});

test('provided fields REPLACE the stored ones; unprovided fields are untouched', () => {
  const dir = tmpEngagement();
  const e2 = storeEvidence(dir, 'second.txt');
  const rec = addComplete(dir, {
    impact: {
      demonstrated: ['Independent replay extracted a foreign record.'],
      potential: ['Full table extraction if scripted.'],
      technical: ['Confidentiality breach of the account store.'],
      business: ['Regulatory exposure.'],
    },
    remediation: ['Parameterize the login query.', 'Add an allowlist for identifiers.'],
  });

  // description replaced, everything else untouched
  findings.update(dir, rec.id, { description: 'REPLACED root cause.' });
  let row = rowOf(dir, rec.id);
  assert.equal(row.description, 'REPLACED root cause.');
  assert.deepEqual(row.poc, rec.poc);
  assert.deepEqual(row.impact.potential, ['Full table extraction if scripted.']);
  assert.deepEqual(row.impact.technical, ['Confidentiality breach of the account store.']);
  assert.deepEqual(row.impact.business, ['Regulatory exposure.']);
  assert.deepEqual(row.remediation, ['Parameterize the login query.', 'Add an allowlist for identifiers.']);
  assert.deepEqual(row.evidence, rec.evidence);

  // a LIST replaces wholesale (no merge): two remediation items -> one
  findings.update(dir, rec.id, { remediation: ['Only the parameterized query.'] });
  row = rowOf(dir, rec.id);
  assert.deepEqual(row.remediation, ['Only the parameterized query.']);

  // impact sub-fields replace INDIVIDUALLY: demonstrated swaps, the rest survive
  findings.update(dir, rec.id, { impact: { demonstrated: ['Second replay: still injectable.'] } });
  row = rowOf(dir, rec.id);
  assert.deepEqual(row.impact.demonstrated, ['Second replay: still injectable.']);
  assert.deepEqual(row.impact.potential, ['Full table extraction if scripted.'], 'unprovided impact key untouched');

  // --evidence / --references-owasp replace their stored lists
  findings.update(dir, rec.id, { evidence: [e2], referencesOwasp: ['Custom override reference.'] });
  row = rowOf(dir, rec.id);
  assert.deepEqual(row.evidence, [e2]);
  assert.deepEqual(row.references_owasp, ['Custom override reference.']);
});

test('poc-evidence mapping replaces wholesale (the add-time shape)', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir, 'one.txt');
  const e2 = storeEvidence(dir, 'two.txt');
  const rec = addComplete(dir, { pocEvidence: { 1: [e1] } });
  assert.deepEqual(rowOf(dir, rec.id).poc_evidence, { 1: [e1] });

  findings.update(dir, rec.id, { pocEvidence: { 2: [e2] } });
  assert.deepEqual(rowOf(dir, rec.id).poc_evidence, { 2: [e2] },
    'the provided mapping replaces — no per-step merge');
});

/* ---------------------------------------------------------------------------
 * Immutability (truth 2) — id, cvss vector/score/severity letter; no status.
 * ------------------------------------------------------------------------- */

test('--cvss is REFUSED pointing at registering a NEW finding; the record is untouched', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  const file = path.join(dir, rec.path);
  const before = fs.readFileSync(file, 'utf8');

  assert.throws(
    () => findings.update(dir, rec.id, { cvss: V.med }),
    (e) => e.message.includes(rec.id)
      && /cvss/i.test(e.message)
      && /immutable/i.test(e.message)
      && /findings\.add/i.test(e.message)
      && /Nothing was changed/i.test(e.message),
    'the refusal points at registering a new finding'
  );
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'fail-closed: the file is byte-identical');
  assert.equal(rowOf(dir, rec.id).cvss_vector, V.crit, 'vector untouched');
});

test('every update leaves the id, cvss vector/score/severity letter and status untouched', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  for (const fields of [
    { description: 'edit 1' },
    { remediation: ['r'] },
    { impact: { demonstrated: ['d'] } },
    { assets: ['AST-001', 'host=api.acme.com'] },
    {},
  ]) {
    findings.update(dir, rec.id, fields);
  }
  const row = rowOf(dir, rec.id);
  assert.equal(row.id, 'C-1', 'the id is immutable');
  assert.equal(row.cvss_vector, V.crit, 'the cvss vector is immutable');
  assert.equal(row.cvss_score, 9.8, 'the SDK-computed score is immutable');
  assert.equal(row.severity, 'Critical', 'the severity letter is immutable');
  assert.equal(row.status, 'draft', 'update NEVER sets status (findings.status owns transitions)');

  // a validated record stays validated through an edit
  const rec2 = addComplete(dir, { title: 'Second finding' });
  findings.setStatus(dir, rec2.id, 'validated');
  findings.update(dir, rec2.id, { description: 'post-validation edit' });
  assert.equal(rowOf(dir, rec2.id).status, 'validated');
});

/* ---------------------------------------------------------------------------
 * Both id formats (truth 3) — the legacy record completes in place.
 * ------------------------------------------------------------------------- */

test('a legacy F-### record completes IN PLACE (unpadded F-1 resolves) and then passes the gate', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir);
  const rel = legacyFieldless(dir, 'F-001');

  // legacy history is not grandfathered (REP-02)
  assert.throws(() => findings.setStatus(dir, 'F-001', 'validated'), /findings-standard/);

  // the unpadded legacy form resolves through the same dual-format resolver
  findings.update(dir, 'F-1', {
    description: 'The Server header discloses the exact framework build.',
    poc: [`Banner response quotes the build string [${e1}]`],
    impact: { demonstrated: ['Framework version disclosed to unauthenticated clients.'] },
    remediation: ['Suppress the Server banner build string.'],
  });

  const row = rowOf(dir, 'F-001');
  assert.equal(row.id, 'F-001', 'the legacy id is never rewritten');
  assert.equal(row.status, 'draft', 'still draft — the gates still run via findings.status');
  assert.equal(row.assets[0], 'AST-001', 'the legacy asset record was untouched');
  assert.equal(findings.setStatus(dir, 'F-001', 'validated').status, 'validated',
    'completed in place, the legacy record validates — no new registration needed');

  // the document was upgraded to the standard 9-section shape on demand
  const { body } = fm.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
  assert.match(body, /^# F-001: SQL injection in login$/m);
  assert.match(body, /^## Retest \/ Validation$/m, 'the standard section-9 signature');
});

/* ---------------------------------------------------------------------------
 * The document layer (truth 4) — re-render + byte-stability.
 * ------------------------------------------------------------------------- */

test('the document re-renders after update; repeated renders (and a no-field update) stay byte-stable', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  findings.update(dir, rec.id, { description: 'REPLACED root cause.' });
  const file = path.join(dir, rec.path);
  const after = fs.readFileSync(file, 'utf8');

  assert.match(after, /## Description\n\nREPLACED root cause\./, 'the body carries the replaced field');

  findings.renderDocument(dir, rec.id);
  assert.equal(fs.readFileSync(file, 'utf8'), after, 'renderDocument is byte-stable');

  findings.update(dir, rec.id, {});
  assert.equal(fs.readFileSync(file, 'utf8'), after,
    'a no-field update is a pure re-render — byte-identical');
});

test('update on a legacy body upgrades it to the standard shape; the legacy Summary prose is not lost', () => {
  const dir = tmpEngagement();
  const e1 = storeEvidence(dir);
  const rel = legacyFieldless(dir, 'F-001');
  // give the legacy body a real Summary worth harvesting
  fs.writeFileSync(path.join(dir, rel), fm.stringify(
    fm.parse(fs.readFileSync(path.join(dir, rel), 'utf8')).data,
    '\n## Summary\n\nlegacy prose describing the condition.\n'
  ));

  findings.update(dir, 'F-001', { description: 'filled', poc: [`step [${e1}]`], impact: { demonstrated: ['d'] }, remediation: ['r'] });
  const { data, body } = fm.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
  assert.equal(data.summary, 'legacy prose describing the condition.', 'renderDocument harvests the legacy summary');
  assert.match(body, /^## Retest \/ Validation$/m, 'standard shape after the upgrade');
  assert.match(body, /legacy prose describing the condition\./, 'the summary renders');
});

/* ---------------------------------------------------------------------------
 * The evidence bar (the 33-01 contract rides update).
 * ------------------------------------------------------------------------- */

test('update keeps the add-time evidence bar: a bogus cited id refuses naming it, fail-closed', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  const file = path.join(dir, rec.path);
  const before = fs.readFileSync(file, 'utf8');

  // inline [E-id] in a provided poc step
  assert.throws(
    () => findings.update(dir, rec.id, { poc: ['step cites a bogus artifact [E-deadbeef]'] }),
    (e) => e.message.includes('E-deadbeef') && /findings\.update/.test(e.message)
  );
  // a provided --evidence list
  assert.throws(
    () => findings.update(dir, rec.id, { evidence: ['E-0000cafe'] }),
    (e) => e.message.includes('E-0000cafe')
  );
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'fail-closed: byte-identical');
  assert.equal(rowOf(dir, rec.id).poc[0], rec.poc[0], 'the stored poc is untouched');
});

test('update inherits the assets parser: key=value pairs, unknown structured keys refuse', () => {
  const dir = tmpEngagement();
  const rec = addComplete(dir);
  findings.update(dir, rec.id, { assets: ['app=Portal', 'host=api.acme.com', 'AST-001'] });
  const row = rowOf(dir, rec.id);
  assert.deepEqual(row.affected, { app: 'Portal', host: 'api.acme.com' });
  assert.deepEqual(row.assets, ['Portal', 'api.acme.com', 'AST-001'],
    'key=value values double as legacy array entries (graph linkage)');

  assert.throws(
    () => findings.update(dir, rec.id, { assets: ['ap=typo'] }),
    /unknown structured asset key "ap"/
  );
});

/* ---------------------------------------------------------------------------
 * CLI wiring: the verb, the strict flag whitelist, both id formats.
 * ------------------------------------------------------------------------- */

test('CLI: findings.update completes a draft through the verb, then validation passes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-update-cli-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-update-cwd-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const initR = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  assert.equal(initR.ok, true, JSON.stringify(initR));
  const dir = initR.data.path;
  fs.writeFileSync(path.join(cwd, 'replay.txt'), 'independent replay capture\n');
  const e1 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'replay.txt')]).data.id;

  const add = run(['findings.add', '--engagement', dir, '--title', 'BOLA on accounts',
    '--cwe', 'CWE-639', '--cvss', V.crit]);
  assert.equal(add.ok, true, JSON.stringify(add));
  const id = add.data.id;

  // the gate refuses the incomplete record
  const refused = run(['findings.status', '--engagement', dir, id, 'validated']);
  assert.equal(refused.ok, false);
  assert.equal(refused.gate, 'findings-standard');

  // the verb completes it in place
  const upd = run([
    'findings.update', '--engagement', dir, id,
    '--description', 'The resolver skips the ownership check on the path parameter.',
    '--poc', `GET /api/v1/accounts/104 returns a foreign record [${e1}]`,
    '--impact-demonstrated', 'Read access to 20 foreign account records',
    '--remediation', 'Enforce object-level ownership in the accounts resolver',
    '--assets', 'app=Portal,endpoint=/api/v1/accounts/{id}',
  ]);
  assert.equal(upd.ok, true, JSON.stringify(upd));
  assert.equal(upd.data.id, id);
  assert.equal(upd.data.status, 'draft', 'a draft stays draft through the CLI verb too');

  // ...and the gate now passes
  const ok = run(['findings.status', '--engagement', dir, id, 'validated']);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(run(['findings.list', '--engagement', dir, '--status', 'validated']).data[0].id, id);
});

test('CLI: strict flags — unknowns refuse naming the accepted list; --status is not an update input', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-update-cli2-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-update-cwd2-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const initR = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  const dir = initR.data.path;
  fs.writeFileSync(path.join(cwd, 'replay.txt'), 'independent replay capture\n');
  const e1 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'replay.txt')]).data.id;
  const id = run(['findings.add', '--engagement', dir, '--title', 'X', '--cwe', 'CWE-89', '--cvss', V.med]).data.id;

  // a typo'd --desciption must refuse BEFORE any register file is written
  const typo = run([
    'findings.update', '--engagement', dir, id,
    '--desciption', 'typo', '--description', 'real',
  ]);
  assert.equal(typo.ok, false, 'the whole verb refuses');
  assert.match(typo.error, /unknown option --desciption for findings\.update/);
  assert.match(typo.error, /--description/);
  assert.match(typo.error, /--poc /);
  assert.match(typo.error, /--poc-evidence/);
  assert.match(typo.error, /--impact-demonstrated/);
  assert.match(typo.error, /--remediation/);
  assert.match(typo.error, /--assets/);
  assert.match(typo.error, /--references-owasp/);
  assert.match(typo.error, /--evidence/);
  assert.equal(run(['findings.list', '--engagement', dir]).data[0].description, null,
    'fail-closed: the typo path wrote nothing');

  // status is NOT settable via update — it is not an accepted flag
  const st = run(['findings.update', '--engagement', dir, id, '--status', 'validated']);
  assert.equal(st.ok, false);
  assert.match(st.error, /unknown option --status/);
  assert.match(st.error, /--description/, 'the accepted list is named');

  // --cvss IS accepted by the whitelist but refused by the immutability rule
  const cvssRefused = run(['findings.update', '--engagement', dir, id, '--cvss', V.crit]);
  assert.equal(cvssRefused.ok, false);
  assert.match(cvssRefused.error, /immutable/i);
  assert.match(cvssRefused.error, /findings\.add/);
  assert.match(cvssRefused.error, new RegExp(id.replace(/-/g, '\\-')));
  assert.equal(run(['findings.list', '--engagement', dir]).data.length, 1, 'still one record');
  void e1;
});

test('CLI: a legacy F-### record completes in place through the verb, then validates', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-update-cli3-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pensieve-update-cwd3-'));
  const env = { ...process.env, PENSIEVE_HOME: home };
  const run = (args) => {
    try {
      return JSON.parse(execFileSync('node', [BIN, ...args], { encoding: 'utf8', env, cwd }));
    } catch (e) {
      if (e.stdout) return JSON.parse(e.stdout);
      throw e;
    }
  };

  const initR = run(['init', '--client', 'Acme', '--target', 'api.acme.com', '--cwd', cwd]);
  const dir = initR.data.path;
  fs.writeFileSync(path.join(cwd, 'replay.txt'), 'independent replay capture\n');
  const e1 = run(['evidence.put', '--engagement', dir, path.join(cwd, 'replay.txt')]).data.id;

  // hand-written legacy history (F-001, no structured fields)
  const data = {
    id: 'F-001', title: 'SQL injection in login', cwe: 'CWE-89',
    cvss_vector: V.med, cvss_score: cvss.score(V.med).score, severity: 'Medium',
    status: 'draft', assets: ['AST-001'], evidence: [], created: '2026-01-01',
  };
  fs.mkdirSync(path.join(dir, 'findings'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'findings', 'F-001-sql-injection-in-login.md'),
    fm.stringify(data, '\n## Summary\n\nlegacy-format fixture.\n'));

  // the unpadded legacy form completes in place through the verb
  const upd = run([
    'findings.update', '--engagement', dir, 'F-1',
    '--description', 'The Server header discloses the exact framework build.',
    '--poc', `Banner response quotes the build string [${e1}]`,
    '--impact-demonstrated', 'Framework version disclosed to unauthenticated clients',
    '--remediation', 'Suppress the Server banner build string',
  ]);
  assert.equal(upd.ok, true, JSON.stringify(upd));
  assert.equal(upd.data.id, 'F-001', 'the legacy id is preserved verbatim');

  const ok = run(['findings.status', '--engagement', dir, 'F-001', 'validated']);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.data, { id: 'F-001', status: 'validated' });
});
