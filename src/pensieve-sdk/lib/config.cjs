'use strict';
/**
 * config.cjs — engagement config: defaults < config.yaml (engagement root) < PENSIEVE_* env.
 * Unknown keys are ignored with warnings; invalid values fall back to defaults.
 */

const fs = require('node:fs');
const { parseYaml } = require('./frontmatter.cjs');
const paths = require('./paths.cjs');

const SCHEMA = {
  // engagement methodology (web/api/…) — real metadata asked at
  // /pensieve-new-engagement; free-form (the question suggests web/api, but a
  // network or hybrid engagement names its own). Written by init into both
  // config.yaml and STATE.md frontmatter (v0.6 03-01, VIZ-05 / brief 3.5).
  methodology: { def: 'web' },
  methodology_tier: { def: 'DEFAULT', valid: ['CORE', 'DEFAULT', 'DEEP'] },
  model_tier: { def: 'DEFAULT', valid: ['FAST', 'DEFAULT', 'DEEP'] },
  cvss_version: { def: '4.0', valid: ['3.1', '4.0'] },
  proxy: { def: 'http://egress:3128' },
  toolbox_image: { def: 'pensieve-toolbox:local' },
  report_language: { def: 'en' },
  // NPX-05 (v1.2): the autonomy dial, replacing the ADR-009 vocabulary
  // (interactive|semi|yolo — read-side aliased in load()). supervised =
  // every checkpoint is explicit (human or AI-approver) — the old default.
  // semi-autonomous = plan approvals go through the AI approver
  // (ai-approve); scope + report stay human. autonomous = FULL WALK-AWAY
  // (owner decision 2026-12-04, reversing the old non-goal): scope + plans
  // + report checkpoints are auto-RECORDED with provenance
  // approved_by: autonomous-mode — recorded, never skipped — while
  // mechanical gates (evidence chain, report.verify, containment,
  // liveness, close reasons) and blockers (missing creds, WAF,
  // unreachable) still stop and surface. Autonomy is not silence.
  autonomy: { def: 'supervised', valid: ['supervised', 'semi-autonomous', 'autonomous'] },
  // ADR-024 AI-as-approver: the confidence floor for ai-approve. A verdict at
  // or above this is auto-accepted (inside the guardrails); below it the
  // checkpoint escalates to the human (HUMAN-NEEDED.md). Range 0..1; validated
  // in approvals.floorFrom (numeric, so no `valid` list here).
  ai_confidence_floor: { def: 0.8 },
  // v0.6 01-04 (brief 1.11): report.pdf per-engagement overrides. The neutral
  // Pensieve defaults live in assets/branding/config.json; these keys let an
  // engagement rebrand / reclassify the formal PDF without touching code.
  // null brand overrides = "fall back to assets/branding/config.json".
  pdf_classification: { def: 'CONFIDENTIAL' },
  pdf_tlp: { def: 'AMBER' },
  pdf_brand_org: { def: null },
  pdf_brand_accent: { def: null },
  pdf_brand_footer: { def: null },
  // Phase 05 (BOX-01): engagement box level, set by the scoper at scope time.
  // def null = un-scoped; config.load falls back to null on a missing OR invalid
  // value, so the plan-02 scoped->recon gate blocks until a valid box is set.
  box: { def: null, valid: ['white', 'gray', 'black'] },
  // Explicit operator waivers the prerequisite gate (plan 02) reads.
  box_source_waiver: { def: false },
  box_credentials_waiver: { def: null, valid: ['self-provision', 'unauthenticated-only'] },
  // Per-engagement methodology pack switches (pack.enable/disable). First-class
  // so load() surfaces it (and stops the "unknown config key ignored" warning),
  // but `list: true` keeps it OUT of defaults() — it is an additive key present
  // only once a pack is enabled, never a defaulted scalar (SEED-002).
  enabled_packs: { def: [], list: true },
  // Phase 16 (CFG-01): test-swarm wave sizing. max_parallel_items = desired
  // parallel tester workers per wave; test_intensity = the ROE tier whose ceiling
  // CLAMPS it. Numeric max_parallel_items has no `valid` list — it is range-guarded
  // and clamped in maxParallelItems(cfg) (like ai_confidence_floor), never by load.
  max_parallel_items: { def: 3 },
  test_intensity: { def: 'normal', valid: ['low', 'normal', 'high'] },
};

function defaults() {
  const d = {};
  for (const [k, s] of Object.entries(SCHEMA)) {
    if (s.list) continue; // additive list keys (enabled_packs) are not defaulted into cfg
    d[k] = s.def;
  }
  return d;
}

const ENV_MAP = {
  PENSIEVE_PROXY: 'proxy',
  PENSIEVE_CVSS_VERSION: 'cvss_version',
  PENSIEVE_TOOLBOX_IMAGE: 'toolbox_image',
  PENSIEVE_METHODOLOGY_TIER: 'methodology_tier',
  PENSIEVE_AI_CONFIDENCE_FLOOR: 'ai_confidence_floor',
};

function load(engagementDir) {
  const cfg = defaults();
  const warnings = [];
  const file = paths.configFile(engagementDir);

  // NPX-05 (v1.2): pre-v1.2 autonomy vocabulary, read-side aliased so old
  // engagements load with the semantics their owner picked. yolo -> autonomous
  // is an EXPANSION (full walk-away) — the warning says so, loudly.
  const LEGACY_AUTONOMY = { interactive: 'supervised', semi: 'semi-autonomous', yolo: 'autonomous' };

  if (fs.existsSync(file)) {
    let parsed = {};
    try {
      parsed = parseYaml(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      warnings.push(`config.yaml unparseable, using defaults (${e.message})`);
    }
    for (const [k, v] of Object.entries(parsed || {})) {
      if (!(k in SCHEMA)) { warnings.push(`unknown config key ignored: ${k}`); continue; }
      const s = SCHEMA[k];
      if (k === 'autonomy' && v !== null && LEGACY_AUTONOMY[v]) {
        const alias = LEGACY_AUTONOMY[v];
        warnings.push(
          `autonomy=${v} is the pre-v1.2 vocabulary — read as ${alias}`
          + (v === 'yolo' ? ' (NOTE: autonomous is now FULL WALK-AWAY — plans AND report are auto-recorded, not scope-only)' : '')
          + '; update config.yaml to supervised | semi-autonomous | autonomous'
        );
        cfg.autonomy = alias;
        continue;
      }
      // null is the legitimate "unset" sentinel (e.g. box def null = un-scoped
      // => gate blocks). Let it fall through to the default silently; only a
      // non-null value outside the valid list is a real invalid-value warning.
      if (v !== null && s.valid && !s.valid.includes(String(v))) {
        warnings.push(`invalid ${k}=${JSON.stringify(v)} (valid: ${s.valid.join('|')}); using default ${s.def}`);
        continue;
      }
      cfg[k] = v === null ? s.def : v;
    }
  }

  for (const [env, key] of Object.entries(ENV_MAP)) {
    if (process.env[env]) {
      const s = SCHEMA[key];
      if (s.valid && !s.valid.includes(process.env[env])) {
        warnings.push(`invalid env ${env}=${process.env[env]} ignored`);
        continue;
      }
      cfg[key] = process.env[env];
    }
  }

  return { cfg, warnings };
}

// maxParallelItems(cfg) — CFG-01 ROE no-DoS wave cap. The engagement's desired
// max_parallel_items CLAMPED by the test_intensity tier ceiling (low->1, normal->3,
// high->5). Returns min(wanted, tierCap); a hand-edited value above the ceiling is
// silently capped, never raised (owner-LOCKED 2026-10-11). This is the ONLY reader
// of cfg.max_parallel_items — the swarm workflow must call this helper, never the
// raw key, so a hand-edit cannot bypass the cap (Pitfall 2).
const TIER_CAP = { low: 1, normal: 3, high: 5 };
function maxParallelItems(cfg) {
  const tier = (cfg && cfg.test_intensity) || 'normal';
  const cap = TIER_CAP[tier] !== undefined ? TIER_CAP[tier] : TIER_CAP.normal;
  const n = parseInt(cfg && cfg.max_parallel_items, 10);
  const wanted = (!Number.isNaN(n) && n >= 1) ? n : 3;
  return Math.min(wanted, cap);
}

module.exports = { defaults, load, SCHEMA, maxParallelItems };
