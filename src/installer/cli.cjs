'use strict';
/**
 * cli.cjs — NPX-02 (v1.2): the installer's UX — GSD-style interactive
 * runtime picker (detection badges; one, several, or all), global/local,
 * flags for CI and tests (--hermes --claude --codex --opencode --cursor
 * --gemini --all), --uninstall in the same bin, --dry-run, --profile.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const home = require('./home.cjs');
const { wireHermes, wireClaude, wireThin, THIN, which } = require('./runtimes.cjs');
const { uninstall } = require('./uninstall.cjs');

const VERSION = (() => {
  try { return fs.readFileSync(path.join(home.ROOT, 'VERSION'), 'utf8').trim(); } catch { return 'dev'; }
})();

const FULL_RUNTIMES = {
  hermes: { label: 'Hermes Agent', detect: () => which('hermes') },
  claude: { label: 'Claude Code', detect: () => which('claude') },
};

// GSD-parity picker (checked against get-shit-done-cc's promptRuntime):
// numbered options with their target homes, a numbered All, multi-select
// hint, a default in the prompt, graceful Ctrl-D cancel, and PURE prompt
// builders/parsers exported for tests.
const RUNTIME_ORDER = ['hermes', 'claude', 'codex', 'opencode', 'cursor', 'gemini'];
const HOME_PREVIEW = {
  hermes: '~/.hermes', claude: '~/.claude', codex: '~/.codex',
  opencode: '~/.config/opencode', cursor: '~/.cursor', gemini: '~/.gemini',
};

function runtimeEntries() {
  const meta = { ...FULL_RUNTIMES, ...THIN };
  return RUNTIME_ORDER
    .filter((id) => meta[id])
    .map((id) => ({ id, label: meta[id].label, home: HOME_PREVIEW[id], detected: meta[id].detect ? meta[id].detect() : false }));
}

function buildRuntimePromptText(entries) {
  const detected = entries.filter((e) => e.detected);
  const lines = ['', '  Which runtime(s) would you like to install for?', ''];
  entries.forEach((e, i) => {
    lines.push(`    ${i + 1}) ${e.label.padEnd(14)} ${e.detected ? '[detected]  ' : '            '}${HOME_PREVIEW[e.id]}`);
  });
  lines.push(`    ${entries.length + 1}) All${detected.length ? ` (detected: ${detected.map((d) => d.label).join(', ')})` : ''}`);
  lines.push('');
  lines.push('    Select multiple: 1,2 or 1 2');
  lines.push('');
  return lines.join('\n');
}

/** Pure input parser (GSD's parseRuntimeInput shape, our all-detected default). */
function parseRuntimeInput(answer, entries) {
  const detected = entries.filter((e) => e.detected).map((e) => e.id);
  const allOption = String(entries.length + 1);
  const input = (answer == null ? '' : String(answer)).trim();
  if (!input) return detected;                       // enter = all detected
  const choices = input.split(/[\s,]+/).filter(Boolean);
  if (choices.includes(allOption) || input.toLowerCase() === 'all') return detected;
  const selected = [];
  for (const c of choices) {
    const n = parseInt(c, 10);
    const e = Number.isInteger(n) && n >= 1 && n <= entries.length ? entries[n - 1] : null;
    if (e && !selected.includes(e.id)) selected.push(e.id);
  }
  return selected;                                    // [] = invalid → caller re-asks
}

function parseArgs(argv) {
  const o = { runtimes: [], profile: '', local: false, uninstall: false, dryRun: false, home: '', help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--hermes' || a === '--claude' || a === '--codex' || a === '--opencode' || a === '--cursor' || a === '--gemini') {
      o.runtimes.push(a.slice(2));
    } else if (a === '--all') o.all = true;
    else if (a === '-g' || a === '--global') o.local = false;
    else if (a === '-l' || a === '--local') o.local = true;
    else if (a === '-u' || a === '--uninstall') o.uninstall = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--legacy-strike') o.legacy = true;
    else if (a === '--purge-image') o.purgeImage = true;
    else if (a === '--no-backup') o.noBackup = true;
    else if (a === '--home') o.home = argv[++i];
    else if (a === '--profile') o.profile = argv[++i];
    else if (a === '-h' || a === '--help') o.help = true;
    else { console.error(`unknown flag: ${a}`); process.exit(2); }
  }
  return o;
}

function help() {
  console.log(`PENSIEVE ${VERSION} — installer / uninstaller (npx @abdulr7mann/pensieve)

Usage: npx @abdulr7mann/pensieve [options]

Runtime (interactive picker when omitted; --all = all detected):
  --hermes    Hermes Agent      (full wiring: skills, hooks, config surgery)
  --claude    Claude Code       (full wiring: commands, agents, hooks, settings)
  --codex     OpenAI Codex      (markdown wiring)
  --opencode  OpenCode          (markdown wiring)
  --cursor    Cursor            (markdown wiring)
  --gemini    Gemini CLI        (markdown wiring, TOML commands)
  --all       every runtime detected on this machine

Scope:   -g/--global (default) | -l/--local (this project's ./.hermes / ./.claude)
Hermes:  --profile <name>   install into that profile (never defaulted)
Other:   -u/--uninstall | --legacy-strike | --purge-image | --no-backup
         --dry-run | --home <dir> | -h/--help

Examples:
  npx @abdulr7mann/pensieve                 # interactive: pick runtime(s)
  npx @abdulr7mann/pensieve --hermes        # Hermes, global
  npx @abdulr7mann/pensieve --claude -l     # Claude Code, this project only
  npx @abdulr7mann/pensieve --all           # everything detected
  npx @abdulr7mann/pensieve --uninstall     # the inverse of all of it`);
}

/** Interactive picker — GSD-parity: question, numbered options, multi-select,
 *  default in the prompt, graceful Ctrl-D cancel. Non-TTY: all detected. */
async function pickRuntimes() {
  const entries = runtimeEntries();
  const detected = entries.filter((e) => e.detected);
  console.log(buildRuntimePromptText(entries));
  if (!process.stdin.isTTY) {
    console.log('  no TTY — installing for every DETECTED runtime (pass --hermes/--claude/... to pin)\n');
    return detected.map((d) => d.id);
  }
  for (;;) {
    const answer = await new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      let answered = false;
      rl.on('close', () => {
        if (!answered) { answered = true; console.log('\n  Installation cancelled\n'); process.exit(0); }
      });
      rl.question(`  Choice [${detected.length ? 'all detected' : '1'}]: `, (a) => { answered = true; rl.close(); resolve(a); });
    });
    const picks = parseRuntimeInput(answer, entries);
    if (picks.length) return picks;
    console.log('  no valid selection — try 1, 1,2, or the All option');
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { help(); return; }

  const HOME = opts.home ? path.resolve(opts.home) : os.homedir();

  if (opts.uninstall) {
    const scope = opts.runtimes.length ? opts.runtimes : ['hermes', 'claude'];
    uninstall(HOME, {
      hermes: scope.includes('hermes'), claude: scope.includes('claude'),
      profile: opts.profile, legacy: opts.legacy, purgeImage: opts.purgeImage,
      noBackup: opts.noBackup, dryRun: opts.dryRun, home: opts.local ? path.join(process.cwd(), '.hermes') : '',
    });
    return;
  }

  console.log(`\n  PENSIEVE ${VERSION} — installer\n`);

  let runtimes = opts.runtimes;
  if (!runtimes.length) runtimes = await pickRuntimes();
  if (opts.all) runtimes = Object.keys({ ...FULL_RUNTIMES, ...THIN }).filter((id) => (FULL_RUNTIMES[id] || THIN[id]).detect());
  if (!runtimes.length) {
    console.error('no runtime selected/detected — pass --hermes, --claude, --codex, --opencode, --cursor, --gemini, or --all');
    process.exit(1);
  }
  console.log(`  runtimes: ${runtimes.join(', ')}    scope: ${opts.local ? 'local' : 'global'}    home: ${HOME}\n`);

  if (opts.dryRun) {
    console.log('  DRY: would preflight + build toolbox + write ~/.pensieve + wire the runtimes above');
    return;
  }
  home.preflight();

  home.toolbox(HOME, (m) => console.log('  ' + m));
  const shared = home.buildSharedHome(HOME, { version: VERSION, log: (m) => console.log('  ✔ ' + m) });
  const manifest = home.newManifest(VERSION);

  const results = [];
  for (const id of runtimes) {
    try {
      if (id === 'hermes') {
        const base = opts.local ? path.join(process.cwd(), '.hermes') : path.join(HOME, '.hermes');
        results.push(wireHermes(HOME, { base, profile: opts.profile, skillsDir: shared.skillsDir, manifest, log: (m) => console.log('  ✔ ' + m) }));
      } else if (id === 'claude') {
        results.push(wireClaude(HOME, { skillsDir: shared.skillsDir, manifest, log: (m) => console.log('  ✔ ' + m) }));
      } else {
        results.push(wireThin(HOME, id, { skillsDir: shared.skillsDir, manifest, log: (m) => console.log('  ✔ ' + m) }));
      }
    } catch (e) {
      console.error(`  ✘ ${id}: ${e.message}`);
      process.exit(1);
    }
  }
  manifest.runtimes = results;
  home.saveManifest(HOME, manifest);

  console.log(`\n  == PENSIEVE ${VERSION} installed (${runtimes.join(', ')}, ${opts.local ? 'local' : 'global'} scope)\n`);
  if (runtimes.includes('hermes')) console.log(`     ${opts.profile ? `hermes -p ${opts.profile}` : 'hermes'}  →  /pensieve-new-engagement`);
  if (runtimes.includes('claude')) console.log('     claude (in an engagement dir)  →  /pensieve-new-engagement');
  console.log('     to uninstall: npx @abdulr7mann/pensieve --uninstall\n');
}

module.exports = { main, parseArgs, pickRuntimes, buildRuntimePromptText, parseRuntimeInput, runtimeEntries, VERSION };
if (require.main === module) main();
