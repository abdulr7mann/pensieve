'use strict';
/**
 * home.cjs — NPX-01 (v1.2): the self-contained ~/.pensieve shared home.
 *
 * Ported from install.sh's ~/.pensieve section with ONE structural change:
 * SELF-CONTAINED. The .sh installer symlinked pensieve-sdk into the source
 * checkout — fine for a git clone, dangling the moment an npx cache is
 * pruned. The npm installer COPIES the (zero-dependency) SDK into
 * ~/.pensieve so the install never references the package that produced it.
 *
 * Every path written OUTSIDE ~/.pensieve is recorded in the manifest
 * (INSTALL-MANIFEST.json) — the uninstall's authoritative removal list.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..'); // npm package root = repo layout

function pensieveHome(HOME) {
  return path.join(HOME || os.homedir(), '.pensieve');
}

function manifestFile(HOME) {
  return path.join(pensieveHome(HOME), 'INSTALL-MANIFEST.json');
}

function loadManifest(HOME) {
  try {
    return JSON.parse(fs.readFileSync(manifestFile(HOME), 'utf8'));
  } catch {
    return null;
  }
}

function saveManifest(HOME, manifest) {
  fs.mkdirSync(pensieveHome(HOME), { recursive: true });
  fs.writeFileSync(manifestFile(HOME), JSON.stringify(manifest, null, 2) + '\n');
}

function newManifest(version) {
  return {
    package: '@abdulr7man/pensieve',
    version,
    installed_at: new Date().toISOString(),
    runtimes: {},
    paths: [],   // every path written OUTSIDE ~/.pensieve (uninstall removes these)
  };
}

function record(manifest, p) {
  if (!manifest.paths.includes(p)) manifest.paths.push(p);
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

/** Preflight: node is running; verify python3 + docker with clear deaths. */
function preflight() {
  for (const tool of ['python3', 'docker']) {
    const r = spawnSync(tool, ['--version'], { encoding: 'utf8' });
    if (r.error || r.status !== 0) {
      throw new Error(`${tool} not found — PENSIEVE needs it ${tool === 'docker' ? 'for the contained toolbox' : 'for hook/settings wiring'}`);
    }
  }
}

/** Toolbox image: reuse if present, build once if missing (INSTALL-03 port). */
function toolbox(HOME, log) {
  const inspect = spawnSync('docker', ['image', 'inspect', 'pensieve-toolbox:local'], { encoding: 'utf8' });
  if (inspect.status === 0) {
    if (log) log('pensieve-toolbox:local present — reusing (not rebuilt)');
    return;
  }
  if (log) log('pensieve-toolbox:local missing — building from docker/Dockerfile.pensieve-toolbox');
  const build = spawnSync('docker',
    ['build', '-f', path.join(ROOT, 'docker', 'Dockerfile.pensieve-toolbox'), '-t', 'pensieve-toolbox:local', ROOT],
    { stdio: 'inherit' });
  if (build.status !== 0) {
    const base = spawnSync('docker', ['image', 'inspect', 'pentest-toolbox:full'], { encoding: 'utf8' });
    if (base.status !== 0) {
      throw new Error(
        'prerequisite missing: the base image pentest-toolbox:full is not present, so pensieve-toolbox:local cannot be built. '
        + 'Build or import the base toolbox image first (see the header of docker/Dockerfile.pensieve-toolbox), then re-run'
      );
    }
    throw new Error('toolbox build failed — see the docker output above, fix the cause, then re-run');
  }
  if (log) log('pensieve-toolbox:local built');
}

/**
 * ensureSdkPath (v1.2.7): put ~/.pensieve/bin on the user's PATH for NEW
 * shells. Found live: a fresh agent session opened with "pensieve-sdk isn't
 * on PATH" and had to hunt for the CLI — the uninstaller has ALWAYS known
 * how to strip this line (uninstall.cjs stripRc), the installer just never
 * wrote it. Idempotent: an rc file already carrying a .pensieve/bin PATH
 * line is left untouched. First existing rc wins (.zshrc > .bashrc >
 * .profile); with none present, a minimal .zshrc is created.
 */
function ensureSdkPath(HOME, log) {
  const block = [
    '# PENSIEVE: contained pentest framework (npx @abdulr7man/pensieve)',
    'export PATH="$HOME/.pensieve/bin:$PATH"',
    '',
  ].join('\n');
  for (const rc of ['.zshrc', '.bashrc', '.profile']) {
    const p = path.join(HOME, rc);
    if (!fs.existsSync(p)) continue;
    const has = fs.readFileSync(p, 'utf8').split('\n')
      .some((l) => l.includes('PATH=') && l.includes('.pensieve/bin'));
    if (has) {
      if (log) log(`${rc} already carries the pensieve PATH — no change`);
      return { file: p, added: false };
    }
    fs.appendFileSync(p, '\n' + block);
    if (log) log(`pensieve-sdk on PATH via ${rc} (takes effect in new shells)`);
    return { file: p, added: true };
  }
  const p = path.join(HOME, '.zshrc');
  fs.writeFileSync(p, block);
  if (log) log('pensieve-sdk on PATH via a new .zshrc (takes effect in new shells)');
  return { file: p, added: true };
}

/**
 * The shared home: SDK COPY (self-contained), skills real copies, registry
 * restored from the newest uninstall backup when this is a FRESH home.
 * Returns { home, sdkBin } for the wiring engines.
 */
function buildSharedHome(HOME, { version, log }) {
  const home = pensieveHome(HOME);
  fs.mkdirSync(home, { recursive: true });

  // REGISTRY RESTORE (v1.2.4): uninstall removes ~/.pensieve (backing the
  // registry up first under ~/.local/share/pensieve-backups/). A reinstall
  // must not silently lose the engagement records: when this is a FRESH home
  // (no engagements.json) and an uninstall backup exists, restore the newest
  // one. A pre-existing registry is NEVER touched.
  const regFile = path.join(home, 'engagements.json');
  if (!fs.existsSync(regFile)) {
    const backupsRoot = path.join(HOME, '.local', 'share', 'pensieve-backups');
    const backupName = path.resolve(regFile).replace(/^\/+/, '').replace(/\//g, '__');
    if (fs.existsSync(backupsRoot)) {
      const candidates = fs.readdirSync(backupsRoot)
        .map((d) => path.join(backupsRoot, d, backupName))
        .filter((p) => fs.existsSync(p))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      if (candidates.length) {
        fs.copyFileSync(candidates[0], regFile);
        fs.chmodSync(regFile, 0o600);
        if (log) log(`engagement registry restored from ${path.dirname(candidates[0])}`);
      }
    }
  }

  // SDK: COPY, never symlink (NPX-01: the npx cache is not a stable home)
  const sdkDst = path.join(home, 'sdk');
  fs.rmSync(sdkDst, { recursive: true, force: true });
  copyDir(path.join(ROOT, 'src', 'pensieve-sdk'), sdkDst);

  // CLI on the user's path: a launcher shim, NOT a copy — the SDK bin
  // resolves its lib modules relative to its own path, so the full tree stays
  // at ~/.pensieve/sdk and the shim just requires into it (self-contained:
  // both live in ~/.pensieve; nothing references the npx cache).
  const binDir = path.join(home, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const sdkBin = path.join(binDir, 'pensieve-sdk');
  // COLLISION FIX (v1.2.3): a pre-existing ~/.pensieve from the .sh installer
  // symlinks bin/pensieve-sdk INTO a repo checkout — writeFileSync would
  // FOLLOW that link and overwrite the repo's SDK bin with this shim (found
  // live on the owner's machine). Remove the path FIRST: the shim REPLACES
  // whatever is there (symlink or file), never writes through it.
  fs.rmSync(sdkBin, { force: true, recursive: true });
  fs.writeFileSync(sdkBin,
    '#!/usr/bin/env node\n'
    + "// PENSIEVE launcher — delegates to the self-contained copy at ~/.pensieve/sdk\n"
    + "require('../sdk/bin/pensieve-sdk.cjs');\n");
  fs.chmodSync(sdkBin, 0o755);
  const smoke = spawnSync(process.execPath, [sdkBin, 'help'], { encoding: 'utf8' });
  if (smoke.status !== 0) {
    throw new Error(
      'pensieve-sdk smoke test failed after copy — the copied SDK is not runnable'
      + (smoke.stderr ? `: ${String(smoke.stderr).split('\n')[0]}` : ` (exit ${smoke.status})`)
    );
  }
  if (log) log(`pensieve-sdk -> ${sdkBin} (self-contained copy, smoke OK)`);

  // Skills: real copies under ~/.pensieve/skills (profile wiring symlinks here).
  // The pensieve skill gets its references/ tree built at install time exactly
  // like install.sh does (SKILL.md + references/{agents,workflows,commands,
  // packs,templates,reference} + orchestrator-core.md from the package root).
  const skillsDir = path.join(home, 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  fs.rmSync(path.join(skillsDir, 'pensieve'), { recursive: true, force: true });
  const skillDir = path.join(skillsDir, 'pensieve');
  fs.mkdirSync(path.join(skillDir, 'references'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'skills', 'pensieve', 'SKILL.md'), path.join(skillDir, 'SKILL.md'));
  for (const d of ['agents', 'workflows', 'commands', 'packs', 'templates', 'reference']) {
    fs.rmSync(path.join(skillDir, 'references', d), { recursive: true, force: true });
    copyDir(path.join(ROOT, d), path.join(skillDir, 'references', d));
  }
  fs.copyFileSync(
    path.join(ROOT, 'prompts', 'orchestrator-core.md'),
    path.join(skillDir, 'references', 'orchestrator-core.md')
  );
  for (const name of fs.readdirSync(path.join(ROOT, 'skills'))) {
    if (!name.startsWith('pensieve-')) continue;
    fs.rmSync(path.join(skillsDir, name), { recursive: true, force: true });
    copyDir(path.join(ROOT, 'skills', name), path.join(skillsDir, name));
  }
  return { home, sdkBin, skillsDir };
}

module.exports = {
  ROOT, pensieveHome, manifestFile, loadManifest, saveManifest,
  newManifest, record, copyDir, preflight, toolbox, buildSharedHome, ensureSdkPath,
};
