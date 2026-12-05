#!/usr/bin/env node
'use strict';
/**
 * pensieve-sdk — the deterministic bridge between agents and engagement state.
 * Every command prints ONE JSON envelope to stdout:
 *   {"ok": true,  "data": ...}
 *   {"ok": false, "error": "sanitized message"}
 *
 * Usage: pensieve-sdk <command> [positional] [--key value ...]
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const security = require('../lib/security.cjs');
const scope = require('../lib/scope.cjs');
const liveness = require('../lib/liveness.cjs');
const fm = require('../lib/frontmatter.cjs');
const config = require('../lib/config.cjs');
const state = require('../lib/state.cjs');
const target = require('../lib/target.cjs');
const paths = require('../lib/paths.cjs');
const ids = require('../lib/ids.cjs');
const evidence = require('../lib/evidence.cjs');
const cvss = require('../lib/cvss.cjs');
const findings = require('../lib/findings.cjs');
const init = require('../lib/init.cjs');
const env = require('../lib/env.cjs');
const fs = require('node:fs');
const pack = require('../lib/pack.cjs');
const sarif = require('../lib/sarif.cjs');
const tools = require('../lib/tools.cjs');
const monitor = require('../lib/monitor.cjs');
const report = require('../lib/report.cjs');
const pdf = require('../lib/pdf.cjs');
const approvals = require('../lib/approvals.cjs');
const graph = require('../lib/graph.cjs');
const closeLib = require('../lib/close.cjs');
const migrateLib = require('../lib/migrate.cjs');
const auditLib = require('../lib/audit.cjs');
const subagent = require('../lib/subagent.cjs');
const checklist = require('../lib/checklist.cjs');
const clientlist = require('../lib/clientlist.cjs');
const recon = require('../lib/recon.cjs');
const skills = require('../lib/skills.cjs');
const runbook = require('../lib/runbook.cjs');
const vault = require('../lib/vault.cjs');
// Phase 29 (LOOP-01): the adaptive-candidate derivation. Its own lib home —
// see lib/loop.cjs for why (state derivation over pack/checklist/graph/recon/
// clientlist accessors, not a subagent spawn-bridge concern).
const loop = require('../lib/loop.cjs');

// 31-01 / SCOP-03: the repo packs root is the resolver's PRIMARY root — the
// user root ($PENSIEVE_HOME/packs) merges in inside pack.cjs (ONE resolver).
const PACKS_ROOT = pack.repoRoot();

function parseArgs(argv) {
  const positional = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opts[key] = argv[++i];
      else opts[key] = true;
    } else positional.push(a);
  }
  return { positional, opts };
}

function readScopeFile(dir) {
  return scope.parse(fs.readFileSync(paths.scopeFile(dir), 'utf8'));
}

function requireEngagement(opts) {
  const dir = opts.engagement;
  if (!dir) throw new Error('missing --engagement <dir>');
  // flat-layout marker (v0.6 01-01): STATE.md with a status frontmatter field.
  // Legacy .pentest/ engagements must go through engagement.migrate first.
  if (!state.isEngagement(dir)) {
    throw new Error(`engagement not found (no STATE.md with status frontmatter) at the given path`);
  }
  return dir;
}

// target profiles take --host (a bare asset), not an engagement dir.
function requireHost(opts) {
  if (!opts || !opts.host) throw new Error('missing --host <host>');
  return opts.host;
}

// positional `key=value` pairs -> object (token_names is comma-separated -> list)
function parseFields(pairs) {
  const out = {};
  for (const p of pairs) {
    const eq = p.indexOf('=');
    if (eq === -1) continue;
    const k = p.slice(0, eq).trim();
    let v = p.slice(eq + 1);
    if (k === 'token_names') v = v.split(',').map((s) => s.trim()).filter(Boolean);
    out[k] = v;
  }
  return out;
}

const ENGAGEMENT_COMMANDS = new Set([
  'scope.check', 'scope.check-command', 'scope.egress-conf', 'scope.set-box', 'scope.set-checklists', 'config.load',
  // NPX-05 (v1.2): the autonomy dial recorder — scoping-interview answer.
  'scope.set-autonomy',
  // REACH-01 (v1.1): the contained reachability pre-check — engagement-scoped
  // (reads SCOPE.md, probes through the engagement's own compose network).
  'scope.liveness',
  'state.set-status', 'state.pause', 'state.resume', 'state.history', 'evidence.put', 'evidence.verify', 'evidence.verify-chain',
  'findings.add', 'findings.status', 'findings.list', 'findings.gate', 'findings.ingest', 'findings.attest-clean',
  'findings.retest-request', 'findings.retest-record', 'findings.update', 'report.compile', 'report.verify', 'report.pdf',
  // ADR-025: objective-driven attack graph (MAP/PLAN/REPORT wiring).
  'graph.build', 'graph.shortest', 'graph.simulate',
  'engagement.close',
  'approve', 'ai-approve', 'plans.approved', 'engagement.audit',
  'env.render', 'env.up', 'env.down', 'env.status', 'env.proxy-env', 'monitor.scan',
  'tools.check', 'tools.install',
  'pack.enabled', 'pack.enable', 'pack.disable',
  // Wave 3 (GSD subagent orchestration): record + verify need a real
  // engagement dir (receipts go under <engagement>/runs/delegations/).
  // list + brief are registry-level (operate on the repo agents/ dir).
  'subagent.record', 'subagent.verify',
  // Phase 27 (HERM-01): the next-wave derivation reads engagement state
  // (approvals + receipts + config clamp).
  'subagent.wave',
  // checklist.coverage inspects plans/ inside the engagement dir.
  'checklist.coverage',
  // client checklist engine (Phase 19): all verbs operate on engagement
  // state (<engagement>/clientlist/) — import copies the client workbook in,
  // the rest read/write the snapshot.
  'clientlist.import', 'clientlist.list', 'clientlist.write', 'clientlist.export', 'clientlist.status',
  // GRAPH-06: reconner records in-scope discovered hosts into recon/surface.json.
  'recon.add-host',
  // Phase 22 (RETEST-01): recon-time marker baseline + retest-time diff.
  'recon.fingerprint', 'recon.fingerprint-diff',
  // Phase 23 (VAULT-01): the credential vault verbs — they operate on the
  // engagement's gitignored 0600 <engagement>/.env slot file.
  'vault.set', 'vault.get', 'vault.list', 'vault.verify',
  // Phase 29 (LOOP-01): the adaptive plan-candidate derivation reads
  // engagement state (enabled packs + scope + recon surface + graph +
  // clientlist + plans/) and, with --emit, writes plans/ inside the
  // engagement dir.
  'loop.candidates',
  // Phase 29 (LOOP-02): the worker-discovery writeback — ingests a worker's
  // scratch discoveries.json scope-validated at the door and records the
  // in-scope entries into the engagement's recon surface.
  'loop.ingest-discoveries',
  // Phase 30 (LOOP-03): the deterministic goal verifier reads engagement
  // state (graph.shortest path + the live findings register) and answers a
  // coverage verdict — read-only, zero LLM.
  'goal.verify',
]);

// Phase 19 19-02 (task 6) — fail-closed argument surface for the clientlist
// verbs. parseArgs collects EVERY --flag; handlers read only the ones they
// know, so a typo'd flag (--blocker instead of --blocker-note) used to be
// silently DROPPED while the verb reported ok — a write that "succeeded"
// without recording the operator's input. Unknown flags are now refused with
// the flag named and the accepted set listed. Phase 20 (EVID-01, plan 20-01):
// evidence.put joins the whitelist — its --screenshot/--caption linkage must
// not silently drop a typo'd figure or caption flag.
const STRICT_FLAG_VERBS = {
  'clientlist.import': ['engagement', 'slug'],
  'clientlist.list': ['engagement', 'slug'],
  'clientlist.write': ['engagement', 'slug', 'id', 'tier', 'done', 'reason',
    'finding-id', 'evidence', 'notes', 'blocker-note'],
  'clientlist.export': ['engagement', 'slug', 'out'],
  'clientlist.status': ['engagement', 'slug'],
  'evidence.put': ['engagement', 'finding_id', 'note', 'screenshot', 'caption'],
  // REACH-03 (v1.1): engagement.close joins the whitelist — a typo'd
  // --reason/--by must refuse, not silently close the wrong way.
  'engagement.close': ['engagement', 'note', 'reason', 'by'],
  // REACH-01 (v1.1): liveness takes no flags beyond the engagement dir.
  'scope.liveness': ['engagement'],
  // Phase 20 (EVID-01, plan 20-02): report.compile joins the whitelist —
  // --deliverable-dir must not be silently dropped on a typo.
  'report.compile': ['engagement', 'variant', 'deliverable-dir'],
  // Phase 22 (RETEST-01, plan 22-01): marker pairs are positional (the
  // repeatable form); --json / --live carry a single JSON object alternative.
  // A typo'd --marke/--liv must refuse, not silently drop the baseline input.
  'recon.fingerprint': ['engagement', 'json'],
  'recon.fingerprint-diff': ['engagement', 'live'],
  // Phase 33 (REP-01): findings.add joins the whitelist — the structured
  // standard flags are WRITE inputs; a typo'd --desciption must refuse BEFORE
  // any register file is written, not silently record a finding without the
  // standard fields the operator believed they had supplied.
  'findings.add': ['engagement', 'title', 'cwe', 'cvss', 'cvss_vector', 'assets', 'summary',
    'evidence', 'json', 'description', 'poc', 'poc-evidence',
    'impact-demonstrated', 'impact-potential', 'impact-technical', 'impact-business',
    'remediation', 'references-owasp'],
  // 36-01 (TD-01): findings.update joins the whitelist — the SAME standard
  // field flags as findings.add (write inputs), so a typo'd --desciption must
  // refuse BEFORE any register file is written, not silently "succeed" without
  // the fields the operator believed they had supplied. --cvss/--cvss_vector
  // are deliberately ACCEPTED by the whitelist but REFUSED by the lib's
  // immutability rule (the refusal points at registering a new finding);
  // --status is NOT an accepted flag at all — transitions belong to
  // findings.status, whose gates update must never bypass.
  'findings.update': ['engagement', 'cvss', 'cvss_vector', 'assets', 'evidence', 'description', 'poc', 'poc-evidence',
    'impact-demonstrated', 'impact-potential', 'impact-technical', 'impact-business',
    'remediation', 'references-owasp'],
  // 34-02 (REP-04): findings.status joins the whitelist — --by/--note are the
  // owner gate of risk_accepted, WRITE inputs. A typo'd --bu must refuse
  // BEFORE any register file is written, not silently record an acceptance
  // without the accountable owner the operator believed they had supplied.
  'findings.status': ['engagement', 'by', 'note'],
  // Phase 23 (VAULT-01): the vault verbs join the whitelist. vault.set takes
  // the KEY positionally and the VALUE ON STDIN — there is deliberately no
  // --value flag, so a secret can never land in argv (shell history /
  // transcripts). vault.get has NO flag that prints a value, ever.
  'vault.set': ['engagement'],
  'vault.get': ['engagement', 'key'],
  'vault.list': ['engagement'],
  'vault.verify': ['engagement', 'key'],
  // Phase 27 (HERM-01, 27-01): the wave derivation is read-only engagement
  // state — a typo'd flag (--engagment) must refuse, not silently produce a
  // wave from the wrong dir (or none). --json is the explicit envelope form
  // (output is ALWAYS the JSON envelope, like every verb).
  'subagent.wave': ['engagement', 'json'],
  // Phase 29 (LOOP-01): the adaptive-candidate derivation. Read-only surface
  // except --emit; a typo'd flag (--emitt) must refuse BEFORE any state is
  // touched — never silently derive (or, worse, emit) from a wrong flag.
  'loop.candidates': ['engagement', 'emit', 'json'],
  // Phase 29 (LOOP-02): the worker-discovery ingest writes recon state (the
  // in-scope entries only); a typo'd flag (--fil) must refuse BEFORE any
  // state is touched — never silently record a partial discovery file.
  'loop.ingest-discoveries': ['engagement', 'file', 'json'],
  // Phase 30 (LOOP-03): the goal verifier is read-only; a typo'd flag
  // (--jsonn) must refuse rather than silently verify from a wrong dir.
  'goal.verify': ['engagement', 'json'],
  // 31-02 / SCOP-02: the scaffold verb — a WRITE (mint) into one of the pack
  // roots; a typo'd flag (--repoo) must refuse BEFORE anything is minted.
  // --json is the explicit envelope form (output is ALWAYS the envelope).
  'pack.scaffold': ['repo', 'json'],
  // 32-01 / SCOP-01: the checklist-selection recorder — a WRITE into
  // config.yaml (enabled_packs), SCOPE.md (## Checklists) and clientlist/.
  // A typo'd flag (--pack, --client_workbook) must refuse BEFORE any state is
  // touched. --json is the explicit envelope form (output is ALWAYS the
  // envelope, like every verb).
  'scope.set-checklists': ['engagement', 'packs', 'client-workbook', 'json'],
};

function refuseUnknownFlags(cmd, opts) {
  const allowed = STRICT_FLAG_VERBS[cmd];
  if (!allowed) return;
  const unknown = Object.keys(opts).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    throw new Error(
      `unknown option --${unknown[0]} for ${cmd} — accepted: `
      + allowed.map((f) => `--${f}`).join(' ')
    );
  }
}

// `--port 80,443` -> [{ port: 80 }, { port: 443 }]. Undefined/bare flag -> [].
function parsePortsOpt(port) {
  if (!port || port === true) return [];
  return String(port).split(',').map((s) => s.trim()).filter(Boolean)
    .map((s) => ({ port: parseInt(s, 10) }));
}

// REP-01 helpers for findings.add: comma-split ordered lists ('a,b' -> [a,b]).
function splitListOpt(v) {
  if (v == null || v === true) return [];
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

// '--poc-evidence 1=E-aaa,2=E-bbb+E-ccc' -> { '1': ['E-aaa'], '2': ['E-bbb','E-ccc'] }
// (steps are 1-based positions in --poc; + separates several artifacts of one step)
function parsePocEvidenceOpt(v) {
  if (v == null || v === true) return {};
  const map = {};
  for (const pair of splitListOpt(v)) {
    const eq = pair.indexOf('=');
    if (eq <= 0) {
      throw new Error(`--poc-evidence expects step=evidence pairs ("1=E-aaa,2=E-bbb") — got "${pair}"`);
    }
    const step = pair.slice(0, eq).trim();
    const ids = pair.slice(eq + 1).split('+').map((s) => s.trim()).filter(Boolean);
    if (!/^\d+$/.test(step) || !ids.length) {
      throw new Error(`--poc-evidence expects step=evidence pairs ("1=E-aaa,2=E-bbb") — got "${pair}"`);
    }
    map[step] = ids;
  }
  return map;
}

const COMMANDS = {
  // target profiles (v0.6 05-02): cross-engagement, registry-level (NOT in
  // ENGAGEMENT_COMMANDS — they do not need an engagement dir, they need --host).
  'target.get': ({ opts }) => {
    const t = target.get(requireHost(opts));
    return t ? { known: true, host: t.host, file: t.file, profile: { ...t.data, body: t.body } } : { known: false, host: target.sanitizeHost(opts.host) };
  },
  'target.put': ({ positional, opts }) => target.put(requireHost(opts), parseFields(positional)),
  'target.list': () => ({ targets: target.list() }),
  'target.recognize': ({ opts }) => target.recognize(requireHost(opts)),
  'target.remove': ({ opts }) => ({ removed: target.remove(requireHost(opts)) }),

  'scope.check': ({ positional, opts }) =>
    scope.check(readScopeFile(opts.engagement), positional[0]),
  'scope.check-command': ({ positional, opts }) =>
    scope.checkCommand(readScopeFile(opts.engagement), positional.join(' ')),
  // REACH-01 (v1.1): contained reachability pre-check — probes every
  // in-scope host through the engagement proxy, classifies the squid
  // error ids, writes the ledger + the recon/LIVENESS.md verdict.
  'scope.liveness': ({ opts }) => liveness.liveness(opts.engagement),
  'scope.egress-conf': ({ opts }) =>
    ({ conf: env.renderAllowlist(opts.engagement) }),

  // BOX-01: scoper records box level (+ optional waivers) into config.yaml.
  // agent-skills (Phase 8, SKILL-01): resolve an agent's runbooks into a verbatim
  // <agent_skills> block. NOT in ENGAGEMENT_COMMANDS — it degrades to an empty
  // block when no --engagement is given (skills.agentSkills guards undefined).
  // Returns {data, format:'text'} so main() writes it raw (not JSON-wrapped).
  'agent-skills': ({ positional, opts }) =>
    skills.agentSkills(positional[0], opts.engagement, { packsRoot: PACKS_ROOT }),

  // RUNBOOK-01 presence gate. Not an ENGAGEMENT_COMMAND (lints a path or pack slug).
  // ok -> { linted: N } (exit 0); any incomplete runbook -> throw (respond ok:false,
  // exitCode 1) with a message naming each incomplete file and its missing parts.
  'runbook-lint': ({ positional }) => {
    const { ok, results } = runbook.collect(positional[0], { packsRoot: PACKS_ROOT });
    if (!ok) {
      const report = results
        .filter((r) => r.missing.length)
        .map((r) => `${r.path}: missing ${r.missing.join(', ')}`)
        .join('; ');
      throw new Error(`runbook-lint failed — ${report}`);
    }
    return { linted: results.length };
  },

  // runbook-item (QUICK-01): resolve one checklist item ID to its active-pack
  // runbook path. NOT in ENGAGEMENT_COMMANDS (needs only --engagement to read
  // enabled packs). Hit -> {data:path, format:'text'} raw path exit 0. Miss ->
  // throw naming the ID + searched packs; main()'s catch -> ok:false + exit 1
  // (SC4: unknown ID changes nothing — find is read-only).
  'runbook-item': ({ positional, opts }) => {
    const hit = runbook.find(positional[0], { engagementDir: opts.engagement, packsRoot: PACKS_ROOT });
    if (hit) return { data: hit.path, format: 'text' };
    const packs = pack.enabled(opts.engagement);
    throw new Error(
      `runbook-item: unknown item ${positional[0]} — not found in enabled packs: ${packs.join(', ') || '(none)'}`
    );
  },

  'scope.set-box': ({ positional, opts }) =>
    scope.recordBox(opts.engagement, {
      box: positional[0] || opts.box,
      sourceWaiver: opts['source-waiver'] === true,
      credentialsWaiver: opts['credentials-waiver'],
    }),

  // NPX-05 (v1.2): the autonomy dial recorder. Validated then written to
  // config.yaml (the dial's source of truth — never STATE.md).
  'scope.set-autonomy': ({ positional, opts }) =>
    scope.recordAutonomy(opts.engagement, { level: positional[0] || opts.level }),

  // 32-01 / SCOP-01: the scoping interview's checklist-selection recorder.
  // VALIDATE-THEN-WRITE (see lib/scope.cjs setChecklists): every slug resolves
  // across BOTH pack roots and the client workbook imports BEFORE any
  // engagement state is written. Refusals pass through RAW (report.pdf
  // convention): the unknown-slug envelope names the searched ROOTS and the
  // collision envelope names BOTH paths — sanitizeError would redact every
  // one of them to "[path]", and the paths ARE the remedy.
  'scope.set-checklists': ({ opts }) => {
    if (!opts.packs) throw new Error('scope.set-checklists requires --packs <slugs,comma-separated>');
    const r = scope.setChecklists(opts.engagement, {
      packs: opts.packs,
      clientWorkbook: opts['client-workbook'] || null,
      packsRoot: PACKS_ROOT,
    });
    return r.ok ? (({ ok, ...data }) => data)(r) : r;
  },

  'frontmatter.get': ({ positional }) => ({ value: fm.get(fs.readFileSync(positional[0], 'utf8'), positional[1]) }),
  'frontmatter.set': ({ positional }) => {
    const out = fm.set(fs.readFileSync(positional[0], 'utf8'), positional[1], positional[2]);
    fs.writeFileSync(positional[0], out);
    return { written: positional[0] };
  },

  'config.load': ({ opts }) => config.load(opts.engagement),

  // GRAPH-06: record an in-scope discovered host (+ optional --port list) into
  // the per-engagement recon surface (recon/surface.json) the attack graph reads.
  'recon.add-host': ({ positional, opts }) =>
    recon.recordHost(opts.engagement, {
      host: positional[0] || opts.host,
      services: parsePortsOpt(opts.port),
    }),

  // Phase 22 (RETEST-01, plan 22-01): capture the recon marker baseline
  // (recon/FINGERPRINT.md) and diff live markers against it at retest time.
  // Marker pairs come as repeatable positional key=value args, or as one JSON
  // object via --json (write) / --live (diff). The SDK never fetches — the
  // reconner extracts headers/cookies/build strings and supplies the pairs.
  'recon.fingerprint': ({ positional, opts }) =>
    recon.fingerprint(opts.engagement,
      [...positional, ...(opts.json !== undefined ? [String(opts.json)] : [])]),
  'recon.fingerprint-diff': ({ positional, opts }) =>
    recon.fingerprintDiff(opts.engagement,
      [...positional, ...(opts.live !== undefined ? [String(opts.live)] : [])]),

  // --engagement wins over cwd traversal (v0.6 01-02, brief 1.1): validate
  // the marker, then use the dir directly — never silently fall back to cwd.
  'state.current': ({ opts }) => {
    if (opts.engagement) {
      const dir = path.resolve(opts.engagement);
      if (!state.isEngagement(dir)) {
        throw new Error('engagement not found (no STATE.md with status frontmatter) at the given path');
      }
      return { engagement: dir };
    }
    return { engagement: state.current(process.cwd()) };
  },
  'state.list': () => state.list(),
  'state.set-status': ({ positional, opts }) => ({ status: state.setStatus(opts.engagement, positional[0]) }),
  // NOT in ENGAGEMENT_COMMANDS: sync exists to REPAIR engagements whose
  // STATE.md lost its status frontmatter — requireEngagement would reject
  // exactly the dirs this command fixes. It validates the dir itself.
  'state.sync': ({ opts }) => state.sync(opts.engagement),
  // registry-level op (not engagement-dependent): reports both lists
  'state.prune': () => state.prune(),
  'state.pause': ({ positional, opts }) => ({ file: state.pause(opts.engagement, positional.join(' ') || opts.note || '') }),
  'state.resume': ({ opts }) => state.resumeInfo(opts.engagement),
  // checkpoint audit trail (v0.6 05-01): the monotonic STATE_HISTORY.jsonl
  'state.history': ({ opts }) => ({ history: state.readHistory(opts.engagement) }),

  // v0.6 03-01 (VIZ-04 / brief 3.4): unlinked evidence is a convention
  // warning, not a refusal — evidence with no --finding_id cannot be traced
  // to a claim. The store still succeeds; data.warnings flags it so the
  // operator/agent links it (or confirms it backs an attest-clean verdict).
  'evidence.put': ({ positional, opts }) => {
    const rec = evidence.store(opts.engagement, positional[0], opts);
    // REACH-06 (v1.1): the unlinked-evidence warning is phase-gated — before
    // testing there are no findings for recon evidence to trace to yet
    // (the live walkthrough was warned on every recon artifact). Fail-open
    // on an unreadable status: the warning is a convention, not a gate.
    let warnUnlinked = true;
    try {
      warnUnlinked = ['testing', 'validating', 'validated-static', 'reporting', 'retesting']
        .includes(state.readStatus(opts.engagement));
    } catch { /* unreadable state — keep the warning */ }
    const warnings = opts.finding_id ? [] : (warnUnlinked ? [
      `unlinked evidence: ${rec.id} stored without --finding_id — every artifact should trace to a finding `
      + '(re-cite it via findings.add --evidence, or link it at findings.retest-record / findings.attest-clean)',
    ] : []);
    // Phase 23 (VAULT-01): warn (stderr, non-fatal) when a vault KEY NAME leaks
    // into the note or the raw-file basename. Names the key only — the value
    // is never logged; the operator decides whether the evidence is safe.
    const vaultLeak = evidence.vaultKeyLeakWarning(opts.engagement,
      [opts.note || '', positional[0] ? path.basename(positional[0]) : '']);
    if (vaultLeak) {
      warnings.push(vaultLeak);
      process.stderr.write(`warning: ${vaultLeak}\n`);
    }
    return { ...rec, warnings };
  },
  'evidence.verify': ({ positional, opts }) => evidence.verify(opts.engagement, positional[0]),
  'evidence.verify-chain': ({ opts }) => evidence.verifyChain(opts.engagement),

  'cvss.score': ({ positional }) => cvss.score(positional[0]),

  // Phase 33 (REP-01): the structured standard fields. Repeatable/ordered
  // values follow the house comma-split convention (--evidence/--assets/
  // --remediation/--impact-*); --poc splits on '|' instead because steps
  // naturally contain commas ("GET /x, which returns y"); --poc-evidence maps
  // 1-based step numbers to evidence ids ("1=E-aaa,2=E-bbb+E-ccc"); every
  // cited id — --evidence, inline '[E-id]' in poc steps, --poc-evidence
  // values — is ledger-verified in findings.add (fail-closed).
  'findings.add': ({ opts }) => findings.add(opts.engagement, {
    title: opts.title, cwe: opts.cwe, cvss_vector: opts.cvss || opts.cvss_vector,
    assets: opts.assets ? String(opts.assets).split(',') : [], summary: opts.summary || '',
    evidence: opts.evidence ? String(opts.evidence).split(',').map((s) => s.trim()).filter(Boolean) : [],
    description: opts.description || '',
    poc: opts.poc ? String(opts.poc).split('|').map((s) => s.trim()).filter(Boolean) : [],
    pocEvidence: parsePocEvidenceOpt(opts['poc-evidence']),
    impact: {
      demonstrated: splitListOpt(opts['impact-demonstrated']),
      potential: splitListOpt(opts['impact-potential']),
      technical: splitListOpt(opts['impact-technical']),
      business: splitListOpt(opts['impact-business']),
    },
    remediation: splitListOpt(opts.remediation),
    referencesOwasp: opts['references-owasp'] != null ? splitListOpt(opts['references-owasp']) : null,
  }),
  // 36-01 (TD-01): findings.update <id> — complete/edit an EXISTING record in
  // place. Same field flags as findings.add (provided fields REPLACE stored
  // ones; unprovided untouched); --cvss is accepted by the whitelist but
  // REFUSED by the lib (id + cvss vector/score/severity letter are immutable —
  // register a new finding instead); status is NOT settable here (the
  // findings.status gates still own the draft->validated transition).
  'findings.update': ({ positional, opts }) => findings.update(opts.engagement, positional[0], {
    cvss: opts.cvss || opts.cvss_vector || null,
    description: opts.description !== undefined ? opts.description : undefined,
    poc: opts.poc !== undefined ? String(opts.poc).split('|').map((s) => s.trim()).filter(Boolean) : undefined,
    pocEvidence: opts['poc-evidence'] !== undefined ? parsePocEvidenceOpt(opts['poc-evidence']) : undefined,
    impact: {
      demonstrated: opts['impact-demonstrated'] !== undefined ? splitListOpt(opts['impact-demonstrated']) : undefined,
      potential: opts['impact-potential'] !== undefined ? splitListOpt(opts['impact-potential']) : undefined,
      technical: opts['impact-technical'] !== undefined ? splitListOpt(opts['impact-technical']) : undefined,
      business: opts['impact-business'] !== undefined ? splitListOpt(opts['impact-business']) : undefined,
    },
    remediation: opts.remediation !== undefined ? splitListOpt(opts.remediation) : undefined,
    assets: opts.assets !== undefined ? String(opts.assets).split(',') : undefined,
    referencesOwasp: opts['references-owasp'] !== undefined ? splitListOpt(opts['references-owasp']) : undefined,
    evidence: opts.evidence !== undefined ? String(opts.evidence).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
  }),
  // 34-01 (REP-02): a gate refusal (findings-standard) passes through as its
  // own ok:false envelope — gate name + the full every-missing-section-at-once
  // message, UNSANITIZED (sanitizeError would truncate it at 300 chars; this
  // is the same pass-through main() already gives report.pdf envelopes).
  'findings.status': ({ positional, opts }) => {
    try {
      // 34-02 (REP-04): --by/--note ride the verb into the owner gate —
      // refused fail-closed by the lib when risk_accepted lacks either.
      return findings.setStatus(opts.engagement, positional[0], positional[1], {
        by: opts.by, note: opts.note,
      });
    } catch (e) {
      if (e && e.gate) return { ok: false, gate: e.gate, error: e.message };
      throw e;
    }
  },
  // 34-02 (REP-04): the register read renders the closure vocabulary next to
  // the machine status (closure_status), so every consumer of the list output
  // sees the standard's wording without re-deriving it.
  'findings.list': ({ opts }) => findings
    .list(opts.engagement, opts.status ? { status: opts.status } : {})
    .map((r) => ({ ...r, closure_status: findings.closureStatus(r.status) })),
  'findings.gate': ({ opts }) => findings.gate(opts.engagement),
  // v0.6 02-01 follow-up: register the 01-03 zero-findings attestation gate
  // (lib shipped in 0b2eaca but the CLI command was never wired — caught by
  // the 02-01 executor). Same --evidence parsing as findings.add.
  'findings.attest-clean': ({ opts }) =>
    findings.attestClean(opts.engagement,
      opts.evidence ? String(opts.evidence).split(',').map((s) => s.trim()).filter(Boolean) : []),
  'findings.retest-request': ({ positional, opts }) => findings.retestRequest(opts.engagement, positional[0]),
  'findings.retest-record': ({ positional, opts }) => findings.retestRecord(opts.engagement, positional[0], {
    verdict: opts.verdict,
    evidence: opts.evidence ? String(opts.evidence).split(',') : [],
    note: opts.note || '',
    // 36-01 (TD-02): the standard's section-9 closure fields (free text,
    // rendered in the document + RETEST.md; '_not recorded_' when absent)
    endpoint: opts.endpoint || '',
    steps: opts.steps || '',
  }),
  'report.compile': ({ opts }) => report.compile(opts.engagement, {
    variant: opts.variant || 'client',
    // 20-02: assemble the client deliverable folder (README + workbook +
    // sheets + figures, COPY semantics) next to the normal compile.
    deliverableDir: opts['deliverable-dir'] || null,
  }),
  // v0.6 01-03 (brief 1.6): the report gate. compile() deliberately leaves
  // reporter _TODO: placeholders in REPORT.md/EXEC.md, so verify is a distinct
  // command the reporter must clear before the engagement may be delivered:
  //   - rejects any remaining placeholder (TODO/FIXME/REDACTED) in report/*
  //   - rejects any findings-table row that is missing from the register
  //     (findings/INDEX.md), extra relative to it, or with a severity that
  //     differs from the sdk-computed register severity.
  'report.verify': ({ opts }) => {
    const v = report.verifyReport(opts.engagement);
    if (v.ok === false) {
      // The CLI wrapper catches this and produces the {ok:false, error} envelope.
      // report.verifyReport itself returns {ok, error, checks} per the spec
      // contract; the CLI command's JSON output must be top-level ok:false
      // when the report gate refuses.
      throw new Error(v.error);
    }
    return { checks: v.checks };
  },
  'engagement.close': ({ opts }) => closeLib.close(opts.engagement, {
    note: opts.note || '',
    reason: opts.reason || 'completed',
    by: opts.by || '',
  }),

  // Phase 23 (VAULT-01): the credential vault verbs. vault.set reads the VALUE
  // FROM STDIN (never argv — values must not land in shell history or
  // transcripts); one trailing newline is stripped so `echo`/heredoc piping is
  // ergonomic. Every response surface is MASKED (key, length, sha8) — there is
  // deliberately no flag anywhere that prints a value.
  'vault.set': ({ positional, opts }) => {
    if (positional.length < 1) throw new Error('vault.set requires <key> (value arrives on stdin)');
    let raw;
    try {
      raw = fs.readFileSync(0, 'utf8'); // fd 0 = stdin (piped)
    } catch {
      throw new Error('vault.set could not read the value from stdin — pipe it (e.g. printf %s "value" | pensieve-sdk vault.set KEY --engagement DIR)');
    }
    const value = raw.replace(/\r?\n$/, ''); // strip ONE trailing newline (echo/heredoc)
    return vault.set(opts.engagement, positional[0], value);
  },
  'vault.get': ({ opts }) => {
    if (!opts.key) throw new Error('vault.get requires --key <name> (masked read-back: length + sha8 prefix — values are never printed)');
    return vault.getMasked(opts.engagement, opts.key);
  },
  'vault.list': ({ opts }) => ({ keys: vault.list(opts.engagement) }),
  'vault.verify': ({ opts }) => {
    if (!opts.key) throw new Error('vault.verify requires --key <name>');
    return vault.verify(opts.engagement, opts.key);
  },
  // v0.6 03-01 (VIZ-01 + VIZ-02 / brief 3.1–3.2): deterministic compliance
  // report — drift becomes one command away instead of invisible. Envelope
  // stays ok:true (the audit RAN); compliance verdict lives in data.ok and
  // the failed check names in data.drift.
  'engagement.audit': ({ opts }) => auditLib.audit(opts.engagement),
  // v0.6 01-04 (brief 1.11 / ADR-014 lane-B): formal PDF export. Gated on
  // report.verify pass + recorded report approval; the Python/ReportLab
  // renderer is probed on the host and a miss returns exact setup
  // instructions (ok:false envelope). The envelope is passed through UNTHROWN
  // (see main): routing the instructions through security.sanitizeError would
  // strip the venv paths and truncate the message.
  'report.pdf': ({ opts }) => {
    const r = pdf.render(opts.engagement, { out: opts.out || null });
    return r.ok ? r.data : r;
  },
  // ADR-025: objective-driven attack graph (MAP/PLAN/REPORT wiring).
  // graph.build (MAP): emits surface/graph.json + ATTACK-GRAPH.md from
  // SCOPE + validated findings + evidence + PROJECT objective/crown.
  // Failures (empty scope) throw so the CLI emits a top-level ok:false.
  'graph.build': ({ positional, opts }) => {
    const r = graph.build(opts.engagement);
    if (!r.ok) throw new Error(r.error);
    return r;
  },
  // graph.shortest (PLAN): Dijkstra from each in-scope foothold to the
  // objective; <objective> arg resolves by kind, label, or crown artifact.
  'graph.shortest': ({ positional, opts }) => {
    const r = graph.shortest(opts.engagement, positional[0]);
    if (!r.ok) throw new Error(r.error);
    return r;
  },
  // graph.simulate (REPORT): chokepoints + per-node pivot impact.
  'graph.simulate': ({ positional, opts }) => graph.simulate(opts.engagement),
  // v0.6 01-03 item 5 (ADR-023): the checkpoint writer. Humans never hand-edit
  // approval frontmatter — this command records the checkpoint deterministically
  // (approved/approved_by/approved_at) on SCOPE.md, plans/PLAN-<id>.md, or
  // report/REPORT.md. state.set-status refuses boundary transitions without it.
  'approve': ({ opts }) => {
    const r = approvals.approve(opts.engagement, { artifact: opts.artifact, by: opts.by });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
  // SWARM-02: the test swarm's approved-only work list { approved, unapproved, total }.
  // A convenience list, not the ROE gate (planned->testing already refuses unapproved).
  'plans.approved': ({ opts }) => approvals.approvedPlans(opts.engagement),
  // AI-as-approver (v0.6 05-04): guardrailed, verdict-recording approval.
  // escalate is a normal outcome (ok:true, verdict:'escalate'); only a true
  // error (rubber stamp, bad input) throws.
  'ai-approve': ({ opts }) => {
    const r = approvals.aiApprove(opts.engagement, {
      artifact: opts.artifact,
      by: opts.by,
      confidence: opts.confidence !== undefined ? parseFloat(opts.confidence) : undefined,
      reasoning: opts.reasoning,
      evidence: opts.evidence ? String(opts.evidence).split(',').map((s) => s.trim()).filter(Boolean) : [],
    });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
  // NOT in ENGAGEMENT_COMMANDS: migrate exists to convert LEGACY .pentest/
  // engagements, which the flat-marker requireEngagement would reject. It
  // validates the dir itself.
  'engagement.migrate': ({ opts }) => migrateLib.migrate(opts.engagement),
  'pack.learn': ({ opts }) => pack.learn(PACKS_ROOT, opts.pack, { item: opts.item, source: opts.source }),
  'pack.learnings': ({ positional }) => pack.learnings(PACKS_ROOT, positional[0]),
  'pack.promote': ({ positional }) => pack.promote(PACKS_ROOT, positional[0], positional[1]),
  // autonomous learning (v0.6 05-03): confirm = applied-and-worked provenance;
  // auto-promotes at the threshold. revert = the human veto (pulls it back out).
  'pack.confirm': ({ positional, opts }) => pack.confirm(PACKS_ROOT, positional[0], positional[1], { by: opts.by || opts.source || '', note: opts.note || '' }),
  'pack.revert': ({ positional }) => pack.revert(PACKS_ROOT, positional[0], positional[1]),
  'findings.sarif': ({ opts }) => {
    const rows = findings.list(opts.engagement, opts.status ? { status: opts.status } : { status: 'validated' });
    const log = sarif.buildSarif(rows, { engagement: path.basename(opts.engagement) });
    const out = opts.out || path.join(paths.reportDir(opts.engagement), 'findings.sarif');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(log, null, 2) + '\n');
    return { written: out, results: log.runs[0].results.length };
  },
  'findings.ingest': ({ opts }) => {
    if (!opts.file) throw new Error('findings.ingest requires --file <sarif>');
    const log = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
    const drafts = sarif.parseSarif(log).map((row) => findings.add(opts.engagement, row));
    return { imported: drafts.length, ids: drafts.map((d) => d.id) };
  },

  // Wave 3 (GSD v1.43.0-rc2 subagent orchestration): the deterministic bridge
  // between the orchestrator and the nine agents/pensieve-*.md contracts. list/
  // brief are registry-level (no engagement); record/verify need a real
  // engagement dir.
  'subagent.list': () => subagent.list({ agentsDir: process.env.PENSIEVE_AGENT_DIR }),
  'subagent.brief': ({ positional, opts }) => {
    if (positional.length < 1) throw new Error("subagent.brief requires <agent>");
    // Mirror agent-skills graceful-empty: absent --engagement -> no injected block.
    // Return the composed prompt raw ({format:'text'}) so the spawn gets it verbatim.
    const result = subagent.brief({
      agent: positional[0],
      unit: opts.unit || '',
      agentsDir: process.env.PENSIEVE_AGENT_DIR,
      engagementDir: opts.engagement,
      packsRoot: PACKS_ROOT,
    });
    return { data: result.prompt, format: 'text' };
  },
  'subagent.record': ({ positional, opts }) => {
    if (positional.length < 1) throw new Error('subagent.record requires <agent>');
    return subagent.record({
      engagementDir: opts.engagement,
      agent: positional[0],
      unit: opts.unit || '',
      marker: opts.marker || null,
      summary: opts.summary || '',
      artifacts: opts.artifacts ? String(opts.artifacts).split(',').map((s) => s.trim()).filter(Boolean) : null,
      agentsDir: process.env.PENSIEVE_AGENT_DIR,
    });
  },
  'subagent.verify': ({ positional, opts }) => {
    if (positional.length < 1) throw new Error('subagent.verify requires <agent>');
    return subagent.verify({ engagementDir: opts.engagement, agent: positional[0], agentsDir: process.env.PENSIEVE_AGENT_DIR });
  },
  // Phase 27 (HERM-01): the NEXT capped wave — approved plans minus recorded
  // receipts, clamped by config.maxParallelItems. Read-only; fails closed.
  'subagent.wave': ({ opts }) => {
    const r = subagent.wave({ engagementDir: opts.engagement });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },

  // Phase 29 (LOOP-01): deterministic ADAPTIVE plan candidates — the current
  // engagement state diffed against existing plan coverage (new-host /
  // objective-edge / clientlist-row sources). --emit writes them as
  // plans/PLAN-<next>.md with origin: adaptive and NO approval: the approve
  // gate stays the only path into a wave. Read-only without --emit.
  'loop.candidates': ({ opts }) => {
    const r = loop.candidates({
      engagementDir: opts.engagement,
      emit: opts.emit === true,
      packsRoot: PACKS_ROOT,
    });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },

  // Phase 29 (LOOP-02): the worker-discovery writeback at the wave boundary.
  // Workers record discoveries under their scratch (SPAWN-PROTOCOL rule 6);
  // the ORCHESTRATOR — only — ingests them here: every entry is scope-checked
  // at the DOOR before any write, out-of-scope hosts are refused per-entry
  // (named, recorded nowhere), and a malformed file refuses atomically.
  'loop.ingest-discoveries': ({ opts }) => {
    const r = loop.ingestDiscoveries(opts.engagement, opts.file);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },

  // Phase 30 (LOOP-03): the deterministic goal verifier — a coverage
  // verdict over graph.shortest + the live findings register. `gap` is a
  // VERDICT, not an error (ok:true); the named gaps feed adaptive candidates.
  // Read-only, zero LLM.
  'goal.verify': ({ opts }) => {
    const r = loop.verifyGoal({ engagementDir: opts.engagement, packsRoot: PACKS_ROOT });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },

  init: ({ opts }) => init.initEngagement({ client: opts.client, target: opts.target, methodology: opts.methodology, cwd: opts.cwd }),

  'env.render': ({ opts }) => ({ dir: env.renderEnvFiles(opts.engagement) }),
  'env.up': ({ opts }) => ({ out: env.up(opts.engagement) }),
  'env.down': ({ opts }) => ({ out: env.down(opts.engagement) }),
  'env.status': ({ opts }) => {
    const s = env.status(opts.engagement);
    return { out: s.out, warnings: s.warnings };
  },
  'env.proxy-env': ({ opts }) => env.proxyEnv(opts.engagement),
  'monitor.scan': ({ opts }) => {
    const egress = findContainer(opts.engagement, 'egress');
    if (!egress) throw new Error('egress not running — env.up first');
    const log = spawnSync('docker', ['exec', egress, 'cat', '/var/log/squid/access.log'], { encoding: 'utf8' }).stdout || '';
    const stats = monitor.scanAccessLog(log);
    const alerts = monitor.detectAlerts(stats);
    if (alerts.length) {
      const file = path.join(paths.envDir(opts.engagement), 'waf-alerts.log');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, alerts.map((a) => `${new Date().toISOString()} [${a.signal}] ${a.detail}`).join('\n') + '\n');
    }
    // ADR-014 crash safety (v0.6 01-02, brief 1.7): warn when a stale
    // provisioning window is left open (marker + dead/no install pid), naming
    // the pre-window allowlist backup for restore.
    const windowWarn = env.windowWarning(opts.engagement);
    return {
      hosts: stats.length,
      requests: stats.reduce((n, s) => n + s.total, 0),
      alerts,
      warnings: windowWarn ? [windowWarn] : [],
    };
  },

  'pack.list': () => pack.list(PACKS_ROOT),
  'pack.load': ({ positional }) => pack.load(PACKS_ROOT, positional[0]),
  'pack.ingest': ({ positional }) => pack.ingest(PACKS_ROOT, positional[0], positional[1]),
  // 31-02 / SCOP-02: the authoring half — scaffold a COMPLETE, valid-as-is
  // pack skeleton (PACK-FORMAT v1.0 exactly + example checklist rows + a
  // lint-clean runbook stub). Default target is the USER root
  // ($PENSIEVE_HOME/packs/<area>/<name>/); --repo contributes into the repo
  // tree (an EXISTING top-level area, or custom/). Existing-slug and
  // collision refusals pass through RAW (report.pdf convention): the named
  // paths ARE the remedy, and security.sanitizeError would redact both to
  // "[path]".
  'pack.scaffold': ({ positional, opts }) => {
    if (!positional[0]) throw new Error('pack.scaffold requires <slug> — the area/name shape (e.g. custom/my-checks)');
    try {
      return pack.scaffold(PACKS_ROOT, positional[0], { repo: Boolean(opts.repo) });
    } catch (e) {
      if (e && e.collision) {
        return { ok: false, gate: 'pack-collision', error: e.message, ...e.collision };
      }
      if (e && e.existing) {
        return { ok: false, gate: 'pack-exists', error: e.message, ...e.existing };
      }
      throw e;
    }
  },
  'pack.enabled': ({ opts }) => pack.enabled(opts.engagement),
  // 31-01 / SCOP-03: a colliding slug is REFUSED ok:false naming BOTH
  // filesystem paths. Raw passthrough envelope (report.pdf convention): the
  // two paths ARE the remedy, and security.sanitizeError would redact both
  // to "[path]" — main() writes this envelope verbatim, exit 1.
  'pack.enable': ({ opts, positional }) => {
    try {
      return pack.enable(opts.engagement, positional[0], { packsRoot: PACKS_ROOT });
    } catch (e) {
      if (e && e.collision) {
        return { ok: false, gate: 'pack-collision', error: e.message, ...e.collision };
      }
      throw e;
    }
  },
  'pack.disable': ({ opts, positional }) => pack.disable(opts.engagement, positional[0]),

  // checklist: pick from a pack's checklist (registry-level: list) and
  // verify a plan's picks against its reference pack (engagement-level:
  // coverage). Mirrors the Wave 3 subagent.list/brief vs record/verify
  // split — list is registry-level; coverage needs a real engagement dir.
  'checklist.list': ({ opts }) => {
    if (!opts.pack) throw new Error('checklist.list requires --pack <slug>');
    return checklist.list(PACKS_ROOT, {
      slug: opts.pack,
      select: opts.select,
    });
  },
  'checklist.coverage': ({ opts }) => {
    return checklist.coverage(opts.engagement, {
      packsRoot: PACKS_ROOT,
      planFile: opts['plan-file'],
      pack: opts.pack,
    });
  },

  // client checklist engine (Phase 19, CHK-01): the client's tracker is the
  // contract. import copies the workbook byte-for-byte into the engagement
  // and freezes scenario hashes; write/list/export operate on the snapshot;
  // export renders an UPDATED COPY writing only verdict/evidence/notes cells
  // (drift-refused, atomic). status lands with plan task 5.
  'clientlist.import': ({ positional, opts }) => {
    if (positional.length < 1) throw new Error('clientlist.import requires <file.csv|xlsx>');
    const r = clientlist.importWorkbook(opts.engagement, { file: positional[0], slug: opts.slug });
    return r.ok ? (({ ok, ...data }) => data)(r) : r; // miss envelope passes through main()
  },
  'clientlist.write': ({ opts }) => clientlist.write(opts.engagement, {
    slug: opts.slug,
    id: opts.id,
    tier: opts.tier, // CLI cannot pass null; --tier '' / absent means "not set"
    done: opts.done,
    reason: opts.reason,
    finding_id: opts['finding-id'],
    evidence: opts.evidence,
    notes: opts.notes,
    blocker_note: opts['blocker-note'],
  }),
  'clientlist.list': ({ opts }) => clientlist.list(opts.engagement, { slug: opts.slug }),
  'clientlist.export': ({ opts }) => {
    const r = clientlist.exportWorkbook(opts.engagement, { slug: opts.slug, out: opts.out || null });
    return r.ok ? (({ ok, ...data }) => data)(r) : r;
  },
  'clientlist.status': ({ opts }) => clientlist.status(opts.engagement, { slug: opts.slug }),

  // ADR-014: JIT provisioning. check = probe toolbox for pack tools;
  // install = apt/pip into the RUNNING toolbox (lane A only), logged.
  'tools.check': ({ opts }) => {
    const slugs = [].concat(opts.pack || []);
    if (!slugs.length) throw new Error('tools.check needs --pack <slug> (repeatable)');
    const declared = slugs.flatMap((s) => tools.parseTools((pack.load(PACKS_ROOT, s).meta.tools) || []));
    const box = findToolbox(opts.engagement);
    const present = new Set();
    if (box) {
      for (const t of declared) {
        if (t.lane === 'B') continue;                       // host tools probed on host below
        const r = spawnSync('docker', ['exec', box, 'sh', '-c', `command -v ${t.name}`], { encoding: 'utf8' });
        if (r.status === 0) present.add(t.name);
      }
      for (const t of declared.filter((x) => x.lane === 'B')) {
        const r = spawnSync('sh', ['-c', `command -v ${t.name}`], { encoding: 'utf8' });
        if (r.status === 0) present.add(t.name);
      }
    }
    const plan = tools.planActions(declared, present);
    return { toolbox: box || null, env_up: Boolean(box), plan };
  },

  'tools.install': ({ opts }) => {
    if (!opts.tool) throw new Error('tools.install needs --tool <name>');
    const slugs = [].concat(opts.pack || []);
    const declared = slugs.flatMap((s) => tools.parseTools((pack.load(PACKS_ROOT, s).meta.tools) || []));
    const row = declared.find((t) => t.name === opts.tool);
    if (!row) throw new Error(`tool ${opts.tool} not declared by packs: ${slugs.join(', ')}`);
    const [action] = tools.planActions([row], new Set());
    if (action.action !== 'install') return { tool: row.name, action: action.action, instructions: action.instructions || action.note || null };
    const box = findContainer(opts.engagement, 'toolbox');
    if (!box) throw new Error('toolbox not running — env.up first');
    const egress = findContainer(opts.engagement, 'egress');
    const hosts = tools.provisioningHosts(row.kind);
    const [cmd] = tools.installCommands([action]);

    // PROVISIONING WINDOW (ADR-014 crash safety, v0.6 01-02 / brief 1.7; retargeted
    // by 13-CONTEXT): the toolbox has no route out and the target lane is SCOPE-only.
    // 80/443 live on the SEPARATE provision lane (provision.txt), EMPTY at rest. We
    // WIDEN provision.txt host-side with the pinned package-registry hosts (via the rw
    // bind mount), reconfigure squid to re-read it, install, then empty it again. The
    // target allowlist.txt is never touched. Before widening, openProvisioningWindow
    // records the pre-window state on the HOST — a byte-for-byte provision.txt backup
    // (env/provision.pre-provision.bak) plus a marker (env/provisioning-window.open)
    // naming our pid. If the process crashes mid-window, the marker survives and
    // env.status / monitor.scan warn; a human restores from the backup. On a clean
    // close the marker is removed and provision.txt emptied (backup kept for reference).
    const windowOpened = Boolean(egress) && hosts.length > 0;
    const provisionFile = path.join(paths.envDir(opts.engagement), 'provision.txt');
    if (egress && hosts.length > 0) {
      env.openProvisioningWindow(opts.engagement, hosts);   // host-side: widen provision.txt + marker
    } else if (!egress) {
      throw new Error('egress container not found — cannot open a provisioning window');
    }

    const win = (c) => spawnSync('docker', ['exec', egress, 'sh', '-c', c], { encoding: 'utf8' });
    if (egress && hosts.length) {
      // the host write already went through the rw bind mount; squid just re-reads it.
      const w = win('squid -k reconfigure');
      if (w.status !== 0) {
        try { fs.writeFileSync(provisionFile, ''); } catch { /* best-effort narrow */ }
        win('squid -k reconfigure 2>/dev/null');
        // NOTE: on window-open failure we deliberately do NOT close the host marker —
        // crash-safety (brief 1.7). env.status / monitor.scan keep warning until a
        // human restores (from env/provision.pre-provision.bak or re-running env.render).
        throw new Error(`provisioning window failed to open (squid reconfigure): ${w.stderr?.slice(-200)}`);
      }
    }
    let r;
    try {
      r = spawnSync('docker', ['exec', '-u', '0', box, 'sh', '-c', cmd], { encoding: 'utf8', timeout: 600000 });
    } finally {
      // Narrowing the provision lane ALWAYS runs (clean or crash) so egress is never
      // left wider than at rest. Empty provision.txt host-side (writes through the rw
      // bind mount) and reconfigure. The host marker (if left open) stays the
      // crash-safety warning source — we do NOT remove it here.
      if (egress && hosts.length) {
        try { fs.writeFileSync(provisionFile, ''); } catch { /* best-effort narrow */ }
        win('squid -k reconfigure');
      }
    }
    if (r.status !== 0) {
      // Install failed: the marker stays open (we do NOT call closeProvisioningWindow
      // here) so env.status / monitor.scan keep warning. The finally above already
      // restored the in-container allowlist. (crash-safety, brief 1.7)
      throw new Error(`install failed: ${r.stderr?.slice(-400)}`);
    }
    // Clean close: the window is done. Remove the marker only; the host-side
    // pre-window backup is kept for human reference.
    if (windowOpened) {
      env.closeProvisioningWindow(opts.engagement);
    }
    const log = path.join(paths.envDir(opts.engagement), 'provisioned.log');
    fs.appendFileSync(log, `${new Date().toISOString()} ${row.name} (${row.kind}: ${row.spec}) approved; window=[${hosts.join(',')}]; installed into ${box}\n`);
    const verify = spawnSync('docker', ['exec', box, 'sh', '-c', `command -v ${row.name}`], { encoding: 'utf8' });
    return { tool: row.name, action: 'installed', verified: verify.status === 0, window: hosts, log };
  },
};

// container for an engagement role (compose project = ids.composeProjectName —
// the SAME derivation env.renderCompose emits, so lookups and up never drift
// (v0.6 01-02, brief 1.8))
function findContainer(engagementDir, role) {
  const project = ids.composeProjectName(engagementDir);
  const r = spawnSync('docker', ['ps', '--filter', `name=${project}-${role}`, '--format', '{{.Names}}'], { encoding: 'utf8' });
  const name = (r.stdout || '').split('\n').filter(Boolean)[0];
  return name || null;
}
const findToolbox = (dir) => findContainer(dir, 'toolbox');

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const respond = (obj) => { process.stdout.write(JSON.stringify(obj) + '\n'); };

  if (!cmd || cmd === 'help' || cmd === '--help') {
    respond({ ok: true, data: { commands: Object.keys(COMMANDS) } });
    return;
  }
  const handler = COMMANDS[cmd];
  if (!handler) {
    respond({ ok: false, error: `unknown command: ${cmd}` });
    process.exitCode = 1;
    return;
  }
  try {
    const args = parseArgs(rest);
    refuseUnknownFlags(cmd, args.opts); // fail-closed BEFORE any state is touched
    if (ENGAGEMENT_COMMANDS.has(cmd)) requireEngagement(args.opts);
    const result = handler(args);
    // report.pdf returns its own {ok:false, gate, error, instructions}
    // envelope on refusal — passed through verbatim so the lane-B setup
    // instructions survive unsanitized (paths intact, not truncated).
    if (result && result.ok === false && result.gate) {
      respond(result);
      process.exitCode = 1;
      return;
    }
    // raw-text passthrough (SKILL-01): handlers returning {format:'text'} write
    // their verbatim data (possibly the empty string) directly, so a spawn prompt
    // can embed $(pensieve-sdk agent-skills …) raw — no JSON envelope.
    if (result && result.format === 'text') {
      process.stdout.write(String(result.data ?? '') + '\n');
      return;
    }
    respond({ ok: true, data: result ?? null });
  } catch (e) {
    respond({ ok: false, error: security.sanitizeError(e) });
    process.exitCode = 1;
  }
}

main();
