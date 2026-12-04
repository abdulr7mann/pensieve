'use strict';
// RED-first spec for Phase 16 Plan 02 (SWARM-01): the pensieve-planner contract
// must emit ONE plan per in-scope CHECKLIST ITEM (not per objective/hop), and
// every emitted plan's frontmatter must carry `pack:` plus a length-1
// `checklist:` list with that item's id. We read the real agent contract from
// disk and assert the intent (not brittle exact wording). These fail against
// today's per-objective planner.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// tests/ is at <repo>/tests/pensieve-sdk/ ; repo root is two levels up.
const AGENTS = path.join(__dirname, '..', '..', 'agents');
const planner = () => fs.readFileSync(path.join(AGENTS, 'pensieve-planner.md'), 'utf8');

// 1. The contract mandates ONE plan per in-scope checklist item.
test('pensieve-planner mandates one plan per in-scope checklist item', () => {
  const src = planner();
  const perItem = /per checklist item/i.test(src) || /one plan per .*checklist item/i.test(src);
  assert.ok(
    perItem,
    'pensieve-planner must state the emission unit is ONE plan per checklist item ' +
      '(match /per checklist item/i or /one plan per .*checklist item/i); ' +
      'today it emits one plan "per objective/hop"'
  );
});

// 2. Each emitted plan's frontmatter must carry `pack:` AND a length-1 `checklist:` item id.
test('pensieve-planner requires each plan to carry both pack: and a checklist: item id', () => {
  const src = planner();
  assert.ok(
    /pack:/.test(src),
    'pensieve-planner contract must require each emitted plan to write a `pack:` frontmatter key ' +
      '(the full packs/ slug) — consumed by checklist.gate on mapped->planned'
  );
  assert.ok(
    /checklist:/.test(src),
    'pensieve-planner contract must require each emitted plan to write a `checklist:` frontmatter ' +
      'list carrying the single item id this plan covers (length-1 per-item plan)'
  );
});

// 3. The per-item rule is PRESENT (it is no longer solely "per objective/hop").
//    We deliberately do NOT require the word "objective" to vanish — attack-path
//    ORDER is still kept — only that the per-item emission rule now exists.
test('pensieve-planner emission rule is per-item, not solely per objective/hop', () => {
  const src = planner();
  const perItem = /per checklist item/i.test(src) || /one plan per .*checklist item/i.test(src);
  assert.ok(
    perItem,
    'the sole emission rule must no longer be "per objective/hop"; the per-item rule ' +
      '(one plan per checklist item) must be present. Attack-path order may still mention objectives.'
  );
});
