'use strict';
// RED-first unit tests for the neutral -> Claude Code agent translator.
// Spec: .planning/phases/15-agent-isolation-install-spawn/15-CONTEXT.md (translator decision)
//       15-01-PLAN.md reference tables (tool-name map + model_tier map).
// These assert the REQUIREMENT, not any implementation. They fail today because
// src/pensieve-sdk/lib/agent-translate.cjs does not exist yet (that is the RED state).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Agreed implementation path (from the task dispatch; file does not exist yet).
const { translateAgent } = require('../../src/pensieve-sdk/lib/agent-translate.cjs');

const AGENTS = path.join(__dirname, '..', '..', 'agents');
const CC = 'claude-code';

// Build a neutral agent file string with a chosen tools list, tier, and body.
function makeAgent({ tools, tier, body }) {
  return [
    '---',
    'name: pensieve-lab',
    'description: lab agent for example.com',
    `model_tier: ${tier}`,
    `tools: [${tools.join(', ')}]`,
    '---',
    body,
  ].join('\n');
}

// The body is everything AFTER the closing frontmatter `---` line.
function bodyOf(s) {
  const m = s.match(/^---\n[\s\S]*?\n---\n/);
  assert.ok(m, 'input has a well-formed frontmatter block');
  return s.slice(m[0].length);
}

test('maps all four neutral tool tokens to Claude Code names and preserves order', () => {
  // Deliberately shuffled order so a correct result cannot come from sorting.
  const src = makeAgent({ tools: ['terminal', 'read_file', 'patch', 'write_file'], tier: 'DEFAULT', body: '# body\n' });
  const out = translateAgent(src, CC);
  assert.match(out, /^tools: \[Bash, Read, Edit, Write\]$/m,
    'terminal->Bash, read_file->Read, patch->Edit, write_file->Write in original order');
  // Neutral tokens must be gone from the tools line.
  assert.doesNotMatch(out, /^tools:.*(read_file|write_file|terminal|patch)/m, 'no neutral token leaks into tools line');
});

test('pensieve-tester [read_file, write_file, patch, terminal] -> [Read, Write, Edit, Bash]', () => {
  const src = fs.readFileSync(path.join(AGENTS, 'pensieve-tester.md'), 'utf8');
  const out = translateAgent(src, CC);
  assert.match(out, /^tools: \[Read, Write, Edit, Bash\]$/m);
});

test('unknown tool token throws loudly and names the bad token (never silently dropped)', () => {
  const src = makeAgent({ tools: ['read_file', 'network'], tier: 'DEFAULT', body: '# body\n' });
  assert.throws(() => translateAgent(src, CC), /network/,
    'an unmapped tool must raise an error mentioning the offending token');
});

test('model_tier DEFAULT injects model: sonnet and removes model_tier', () => {
  const src = fs.readFileSync(path.join(AGENTS, 'pensieve-reconner.md'), 'utf8'); // DEFAULT
  const out = translateAgent(src, CC);
  assert.match(out, /^model: sonnet$/m, 'DEFAULT tier -> model: sonnet');
  assert.doesNotMatch(out, /^model_tier:/m, 'neutral model_tier line must be gone');
});

test('model_tier DEEP (planner) injects model: opus and removes model_tier', () => {
  const src = fs.readFileSync(path.join(AGENTS, 'pensieve-planner.md'), 'utf8'); // DEEP
  const out = translateAgent(src, CC);
  assert.match(out, /^model: opus$/m, 'DEEP tier -> model: opus');
  assert.doesNotMatch(out, /^model_tier:/m, 'neutral model_tier line must be gone');
});

test('emits a Claude-Code-valid model value', () => {
  const src = fs.readFileSync(path.join(AGENTS, 'pensieve-reconner.md'), 'utf8');
  const out = translateAgent(src, CC);
  const line = out.split('\n').find((l) => l.startsWith('model:'));
  assert.ok(line, 'a model: line is present');
  const value = line.slice('model:'.length).trim();
  assert.ok(['sonnet', 'opus', 'haiku', 'fable', 'inherit'].includes(value),
    `model value must be a CC-valid alias, got: ${value}`);
});

test('body after the frontmatter is preserved byte-for-byte (only frontmatter is rewritten)', () => {
  // Body intentionally contains the word "terminal" to prove the translator
  // rewrites ONLY the tools frontmatter, never prose in the body.
  const body = '# pensieve-lab\n\nYou run things in a terminal.\nread_file and write_file are words here.\n\n- trailing line\n';
  const src = makeAgent({ tools: ['read_file', 'terminal'], tier: 'DEFAULT', body });
  const out = translateAgent(src, CC);
  assert.equal(bodyOf(out), bodyOf(src), 'body must be identical before and after translation');
});
