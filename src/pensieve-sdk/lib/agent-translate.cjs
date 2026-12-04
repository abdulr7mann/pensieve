'use strict';
// Neutral -> runtime agent frontmatter translator (zero dependency).
// One neutral agent contract is the single source of truth; the installer
// translates it per runtime. Only the 4 mapped tools and 2 tiers are grantable;
// any unknown token throws (no silent privilege grant — ISO-01 / T-15-01).

// neutral tool token -> Claude Code tool name. Kept in one place so the Hermes
// branch can reuse the seam later.
const TOOL_MAP = Object.freeze({
  read_file: 'Read',
  write_file: 'Write',
  terminal: 'Bash',
  patch: 'Edit',
});

// neutral model_tier -> Claude Code subagent `model:` alias (CC-valid values).
const MODEL_MAP = Object.freeze({
  DEFAULT: 'sonnet',
  DEEP: 'opus',
});

// Rewrite ONLY the frontmatter `tools:`/`model_tier:` lines; body stays byte-for-byte.
function translateAgent(neutralContent, runtime) {
  if (runtime !== 'claude-code') {
    throw new Error(`translateAgent: unsupported runtime "${runtime}"`);
  }
  const fm = neutralContent.match(/^(---\n)([\s\S]*?)(\n---\n)/);
  if (!fm) throw new Error('translateAgent: input has no frontmatter block');

  const lines = fm[2].split('\n').map((line) => {
    const tools = line.match(/^tools:\s*\[(.*)\]\s*$/);
    if (tools) {
      const mapped = tools[1].split(',').map((t) => t.trim()).filter(Boolean).map((tok) => {
        if (!(tok in TOOL_MAP)) throw new Error(`translateAgent: unknown tool token "${tok}"`);
        return TOOL_MAP[tok];
      });
      return `tools: [${mapped.join(', ')}]`;
    }
    const tier = line.match(/^model_tier:\s*(\S+)\s*$/);
    if (tier) {
      if (!(tier[1] in MODEL_MAP)) throw new Error(`translateAgent: unknown model_tier "${tier[1]}"`);
      return `model: ${MODEL_MAP[tier[1]]}`;
    }
    return line;
  });

  return fm[1] + lines.join('\n') + fm[3] + neutralContent.slice(fm[0].length);
}

module.exports = { translateAgent, TOOL_MAP, MODEL_MAP };
