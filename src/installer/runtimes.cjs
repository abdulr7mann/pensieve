'use strict';
/**
 * runtimes.cjs — NPX-02/03 (v1.2): the runtime registry + wiring engines.
 *
 * hermes + claude-code are FULL parity ports of install.sh's engines
 * (skills, commands/agents, hooks, config/settings surgery, smoke tests).
 * codex / opencode / cursor / gemini are THIN markdown wiring: command
 * files in each runtime's native convention (md where the runtime reads
 * md, generated TOML where it reads TOML), all pointing at the
 * self-contained ~/.pensieve — labeled honestly: no runtime-layer
 * scope-guard hooks; engagement containment stays enforced by the SDK +
 * the toolbox network for every runtime.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { ROOT, copyDir, record } = require('./home.cjs');

function which(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  return !(r.error && r.error.code === 'ENOENT') && r.status !== null;
}

function rmLink(p) { if (fs.existsSync(p) || fs.lstatSync(p).isLink?.() || isLink(p)) fs.rmSync(p, { force: true }); }
function isLink(p) { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } }

/**
 * copyHookIfChanged (v1.2.6): hooks are content-APPROVED by the runtime
 * (Hermes pins the script's mtime at consent). Reinstalling used to rewrite
 * identical hook files → mtime drift → "modified since approval" warnings and
 * a re-consent dance on every install. Now: identical bytes ⇒ the file (and
 * its mtime/approval) is kept untouched; only real changes rewrite.
 */
function copyHookIfChanged(src, dst) {
  if (fs.existsSync(dst)) {
    try {
      if (fs.readFileSync(src).equals(fs.readFileSync(dst))) return false;
    } catch { /* fall through to rewrite */ }
  }
  fs.copyFileSync(src, dst);
  fs.chmodSync(dst, 0o755);
  return true;
}

// ---------------------------------------------------------------- hermes ---
function wireHermes(HOME, { base, profile, skillsDir, manifest, log }) {
  const hermesBase = base || path.join(HOME, '.hermes');
  const profileHome = profile ? path.join(hermesBase, 'profiles', profile) : hermesBase;
  if (!fs.existsSync(path.join(profileHome, 'config.yaml'))) {
    throw new Error(
      `hermes home config not found: ${path.join(profileHome, 'config.yaml')} `
      + `(create the profile first: hermes profile create ${profile || '<default>'}, or run hermes once to initialize the home)`
    );
  }

  // skill + command skills: symlink into the shared home (Hermes follows links)
  const linkPensieve = path.join(profileHome, 'skills', 'pensieve');
  fs.rmSync(linkPensieve, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(linkPensieve), { recursive: true });
  fs.symlinkSync(path.join(skillsDir, 'pensieve'), linkPensieve);
  record(manifest, linkPensieve);

  const sd = path.join(profileHome, 'skills', 'software-development');
  fs.mkdirSync(sd, { recursive: true });
  let n = 0;
  for (const name of fs.readdirSync(skillsDir)) {
    if (!name.startsWith('pensieve-')) continue;
    const link = path.join(sd, name);
    fs.rmSync(link, { recursive: true, force: true });
    fs.symlinkSync(path.join(skillsDir, name), link);
    record(manifest, link);
    n += 1;
  }
  if (log) log(`skill -> ${linkPensieve} (symlink); ${n} command skills -> ${sd}`);

  // hooks: the guard pair (v1.2.6: unchanged files are KEPT — mtime and the
  // runtime's content approval survive reinstalls)
  const hooksDir = path.join(profileHome, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  for (const h of ['scope-guard.py', 'injection-scan.py']) {
    const dst = path.join(hooksDir, h);
    const changed = copyHookIfChanged(path.join(ROOT, 'runtimes', 'hermes', 'hooks', h), dst);
    record(manifest, dst);
    if (!changed && log) log(`hook ${h} unchanged — kept (approval preserved)`);
  }

  // config.yaml surgery — the install.sh four cases, ported
  const cfgPath = path.join(profileHome, 'config.yaml');
  const cfg = fs.readFileSync(cfgPath, 'utf8');
  const block = [
    '',
    'hooks:',
    '  pre_tool_call:',
    '    - matcher: "terminal"',
    `      command: "${hooksDir}/scope-guard.py"`,
    '      timeout: 10',
    '      fail_closed: true',
    '  post_tool_call:',
    '    - matcher: "terminal|web_extract|web_search|browser_exec"',
    `      command: "${hooksDir}/injection-scan.py"`,
    '      timeout: 10',
    '  pre_llm_call:',
    `    - command: "${hooksDir}/injection-scan.py"`,
    '      timeout: 10',
    'hooks_auto_accept: true',
    '',
  ].join('\n');
  if (/injection-scan\.py/.test(cfg)) {
    if (log) log('hooks already registered (scope-guard + injection-scan) — no change');
  } else if (/scope-guard\.py/.test(cfg)) {
    const anchor = 'hooks_auto_accept:';
    if (!cfg.includes(anchor)) throw new Error('hooks_auto_accept anchor missing — merge the injection-scan events manually (see docs)');
    fs.mkdirSync(path.join(profileHome, 'backups', 'pensieve'), { recursive: true });
    const bak = path.join(profileHome, 'backups', 'pensieve', `config.yaml.pre-injection-scan.${stamp()}`);
    fs.copyFileSync(cfgPath, bak);
    const splice = [
      '  post_tool_call:',
      '    - matcher: "terminal|web_extract|web_search|browser_exec"',
      `      command: "${hooksDir}/injection-scan.py"`,
      '      timeout: 10',
      '  pre_llm_call:',
      `    - command: "${hooksDir}/injection-scan.py"`,
      '      timeout: 10',
    ].join('\n');
    fs.writeFileSync(cfgPath, cfg.replace(anchor, splice + '\n' + anchor, 1));
    if (log) log(`injection-scan registered into the existing hooks block (backup: ${bak})`);
  } else if (/^hooks:/m.test(cfg)) {
    throw new Error(
      'config.yaml already has a hooks: block — merge manually '
      + '(scope-guard pre_tool_call fail_closed + injection-scan post_tool_call/pre_llm_call)'
    );
  } else {
    fs.mkdirSync(path.join(profileHome, 'backups', 'pensieve'), { recursive: true });
    const bak = path.join(profileHome, 'backups', 'pensieve', `config.yaml.pre-pensieve.${stamp()}`);
    fs.copyFileSync(cfgPath, bak);
    fs.writeFileSync(cfgPath, cfg + block);
    if (log) log(`hooks registered (backup: ${bak})`);
  }

  // smoke: the guard allows outside-engagement traffic and hermes sees it
  const payload = '{"tool_name":"terminal","tool_input":{"command":"curl http://example.com"},"cwd":"/tmp"}';
  const guard = spawnSync('python3', [path.join(hooksDir, 'scope-guard.py')], { input: payload, encoding: 'utf8' });
  if (guard.status !== 0) throw new Error(`guard smoke test failed (outside engagement must allow): ${guard.stderr || guard.status}`);
  const see = spawnSync('hermes', ['hooks', 'list'], { env: { ...process.env, HERMES_HOME: profileHome }, encoding: 'utf8' });
  if (!String(see.stdout || '').includes('scope-guard')) {
    throw new Error('hermes does not see the scope-guard hook — the config surgery did not land');
  }
  if (log) log('guard registered and behaves (smoke OK)');
  return { runtime: 'hermes', home: profileHome };
}

// ---------------------------------------------------------------- claude ---
function wireClaude(HOME, { skillsDir, manifest, log }) {
  const claudeHome = path.join(HOME, '.claude');
  if (!which('claude')) throw new Error('claude CLI not found — install Claude Code first, or check PATH');

  // agents: delegate to the translator (single source of truth) like install.sh
  const tr = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'pensieve'), 'install', '--runtime', 'claude-code'],
    { env: { ...process.env, HOME }, stdio: 'inherit' });
  if (tr.status !== 0) throw new Error('agent translation failed (bin/pensieve install --runtime claude-code)');

  // commands with the workflow path rewritten to the installed reference tree
  const CT = path.join(HOME, '.pensieve', 'claude', 'pensieve');
  fs.rmSync(CT, { recursive: true, force: true });
  fs.mkdirSync(CT, { recursive: true });
  for (const d of ['workflows', 'templates', 'packs', 'prompts', 'reference']) {
    copyDir(path.join(ROOT, d), path.join(CT, d));
  }
  const cmdsDir = path.join(claudeHome, 'commands');
  fs.mkdirSync(cmdsDir, { recursive: true });
  let nCmd = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'commands'))) {
    if (!f.startsWith('pensieve-') || !f.endsWith('.md')) continue;
    const text = fs.readFileSync(path.join(ROOT, 'commands', f), 'utf8')
      .split('workflows/').join(`${CT}/workflows/`);
    fs.writeFileSync(path.join(cmdsDir, f), text);
    record(manifest, path.join(cmdsDir, f));
    nCmd += 1;
  }
  const refLink = path.join(claudeHome, 'pensieve');
  fs.rmSync(refLink, { recursive: true, force: true });
  fs.symlinkSync(CT, refLink);
  record(manifest, refLink);
  if (log) log(`commands (${nCmd}) + reference -> ${CT} (symlink)`);

  // hooks + settings.json surgery (native JSON; idempotent; backup)
  // (v1.2.6: unchanged hook files are KEPT — Claude's hook approvals and
  // mtimes survive reinstalls exactly like Hermes's)
  const hooksDir = path.join(claudeHome, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  for (const h of ['scope-guard.py', 'injection-scan.py']) {
    const dst = path.join(hooksDir, h);
    const changed = copyHookIfChanged(path.join(ROOT, 'runtimes', 'hermes', 'hooks', h), dst);
    record(manifest, dst);
    if (!changed && log) log(`hook ${h} unchanged — kept (approval preserved)`);
  }
  const settingsPath = path.join(claudeHome, 'settings.json');
  if (!fs.existsSync(settingsPath)) fs.writeFileSync(settingsPath, '{}\n');
  let settings;
  try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); }
  catch (e) { throw new Error(`settings.json is not valid JSON (${e.message}) — merge manually`); }
  const guard = `"${path.join(hooksDir, 'scope-guard.py')}"`;
  const inj = `"${path.join(hooksDir, 'injection-scan.py')}"`;
  const registered = (entries, needle) =>
    (entries || []).some((e) => (e.hooks || []).some((h) => String(h.command || '').includes(needle)));
  const hooks = (settings.hooks = settings.hooks || {});
  const pre = (hooks.PreToolUse = hooks.PreToolUse || []);
  const post = (hooks.PostToolUse = hooks.PostToolUse || []);
  const changed = [];
  if (!registered(pre, 'scope-guard.py')) {
    let m = pre.find((e) => e.matcher === 'Bash');
    if (!m) { m = { matcher: 'Bash', hooks: [] }; pre.push(m); }
    m.hooks.push({ type: 'command', command: guard, timeout: 10 });
    changed.push('scope-guard(PreToolUse:Bash)');
  }
  if (!registered(post, 'injection-scan.py')) {
    let m = post.find((e) => e.matcher === 'Bash|WebFetch|WebSearch');
    if (!m) { m = { matcher: 'Bash|WebFetch|WebSearch', hooks: [] }; post.push(m); }
    m.hooks.push({ type: 'command', command: inj, timeout: 10 });
    changed.push('injection-scan(PostToolUse:Bash|WebFetch|WebSearch)');
  }
  if (changed.length) {
    fs.mkdirSync(path.join(claudeHome, 'backups', 'pensieve'), { recursive: true });
    const bak = path.join(claudeHome, 'backups', 'pensieve', `settings.json.pre-pensieve.${stamp()}`);
    fs.copyFileSync(settingsPath, bak);
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
    if (log) log(`settings merged (backup: ${bak}): ${changed.join(', ')}`);
  } else if (log) log('hooks already registered — no change (no new backup)');

  // smoke: the guard allows outside-engagement traffic
  const payload = '{"tool_name":"Bash","tool_input":{"command":"curl http://example.com"},"cwd":"/tmp"}';
  const g = spawnSync('python3', [path.join(hooksDir, 'scope-guard.py')], { input: payload, encoding: 'utf8' });
  if (g.status !== 0) throw new Error(`guard smoke test failed: ${g.stderr || g.status}`);
  JSON.parse(fs.readFileSync(settingsPath, 'utf8')); // still valid JSON
  if (log) log('hooks behave; settings valid');
  return { runtime: 'claude', home: claudeHome };
}

// ----------------------------------------------------------------- thin ---
const THIN = {
  codex: {
    label: 'OpenAI Codex', home: (H) => path.join(H, '.codex'),
    commandsDir: (H) => path.join(H, '.codex', 'prompts'), format: 'md',
  },
  opencode: {
    label: 'OpenCode', home: (H) => path.join(H, '.config', 'opencode'),
    commandsDir: (H) => path.join(H, '.config', 'opencode', 'command'), format: 'md',
  },
  cursor: {
    label: 'Cursor', home: (H) => path.join(H, '.cursor'),
    commandsDir: (H) => path.join(H, '.cursor', 'commands'), format: 'md',
  },
  gemini: {
    label: 'Gemini CLI', home: (H) => path.join(H, '.gemini'),
    commandsDir: (H) => path.join(H, '.gemini', 'commands'), format: 'toml',
  },
};

function wireThin(HOME, id, { skillsDir, manifest, log }) {
  const spec = THIN[id];
  if (!spec) throw new Error(`unknown thin runtime: ${id}`);
  const dir = spec.commandsDir(HOME);
  fs.mkdirSync(dir, { recursive: true });
  const wfRoot = path.join(HOME, '.pensieve', 'skills', 'pensieve', 'references');
  let n = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'commands'))) {
    if (!f.startsWith('pensieve-') || !f.endsWith('.md')) continue;
    const name = f.replace(/\.md$/, '');
    const text = fs.readFileSync(path.join(ROOT, 'commands', f), 'utf8')
      .split('workflows/').join(`${wfRoot}/workflows/`);
    const dst = path.join(dir, spec.format === 'toml' ? `${name}.toml` : f);
    if (spec.format === 'toml') {
      const first = text.split('\n').find((l) => l.trim()) || name;
      fs.writeFileSync(dst, `description = "pensieve: ${first.slice(0, 80).replace(/"/g, "'")}"\n`
        + `prompt = "Read and follow ${wfRoot}/workflows/${workflowFor(name)}.md exactly."\n`);
    } else {
      fs.writeFileSync(dst, `> PENSIEVE /${name} — thin wiring: no runtime-layer guard hooks; containment stays with the SDK + toolbox network.\n\n${text}`);
    }
    record(manifest, dst);
    n += 1;
  }
  if (log) log(`${spec.label}: ${n} command files -> ${dir} (markdown wiring; SDK at ~/.pensieve)`);
  return { runtime: id, home: spec.home(HOME) };
}

function workflowFor(commandName) {
  // commands/pensieve-<x>.md -> workflows/<x>.md (same stem)
  return commandName.replace(/^pensieve-/, '');
}

function stamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15).replace(/(\d{8})(\d{6})/, '$1-$2');
}

module.exports = { which, wireHermes, wireClaude, wireThin, THIN, copyHookIfChanged };
