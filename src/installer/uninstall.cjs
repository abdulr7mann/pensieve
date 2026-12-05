'use strict';
/**
 * uninstall.cjs — NPX-04 (v1.2): uninstall in the same bin, node port of
 * uninstall.sh v2's semantics.
 *
 * Two removal sources, unioned:
 *  1. INSTALL-MANIFEST.json — every path the npm installer wrote (exact)
 *  2. the v2 heuristic sweep — for .sh-era installs and strays: pensieve-*
 *     symlinks (symlink-only; real dirs warned, never touched), hook files,
 *     config.yaml + settings.json surgery with foreign entries preserved,
 *     STRIKE artifacts only with --legacy-strike, rc PATH strip, backups
 *     tarred before removal. Owner-gated early-close reasons (SDK-side)
 *     are untouched here — this removes installs, never engagements.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { pensieveHome, loadManifest, manifestFile } = require('./home.cjs');

const DRY = { v: false };

function say(m) { console.log('  ' + m); }
function ok(m) { console.log('  ✔ ' + m); }
function warn(m) { console.log('  ! ' + m); }

function isLink(p) { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } }
function ex(p) { try { fs.accessSync(p); return true; } catch { return false; } }

function backupDir(HOME) {
  return path.join(HOME, '.local', 'share', 'pensieve-backups',
    new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + process.pid);
}

function backupFile(BK, src) {
  if (!DRY.v && BK && ex(src)) {
    fs.mkdirSync(BK, { recursive: true });
    fs.copyFileSync(src, path.join(BK, relName(src)));
  }
}
function backupTree(BK, dir) {
  if (!DRY.v && BK && ex(dir)) {
    fs.mkdirSync(path.dirname(BK), { recursive: true });
    spawnSync('tar', ['czf', path.join(BK, relName(dir) + '.tar.gz'), '-C', path.dirname(dir), path.basename(dir)]);
  }
}
function relName(p) { return p.replace(/^\/+/, '').replace(/\//g, '__'); }

function rm(p) { if (DRY.v) { say(`DRY: rm ${p}`); return; } fs.rmSync(p, { force: true }); }
function rmrf(p) { if (DRY.v) { say(`DRY: rm -rf ${p}`); return; } fs.rmSync(p, { recursive: true, force: true }); }

// ------------------------------------------------- config.yaml surgery ---
// Port of the hardened v2 python: entry/cont/subkey grammar, up-scan that
// stops at THIS entry's header (a foreign entry above survives), sub-keys
// dropped only when they HAD entries, block dropped only when fully empty.
function stripHermesConfig(cfgPath, hooksDir, BK) {
  const text = fs.readFileSync(cfgPath, 'utf8');
  const lines = text.split('\n').map((l, i) => ({ l: l + '\n', i }));
  const isEntry = (s) => /^\s+- (matcher|command):/.test(s);
  const isCont = (s) => /^\s+(matcher|command|timeout|fail_closed|type):/.test(s) && !isEntry(s);
  const isHooksKey = (s) => /^hooks:\s*$/.test(s);
  const isSubkey = (s) => /^\s{2}[A-Za-z_][A-Za-z0-9_]*:\s*$/.test(s);
  const isTop = (s) => /^[A-Za-z_#]/.test(s) && !isHooksKey(s);

  const bounds = (arr) => {
    const hi = arr.findIndex((x) => isHooksKey(x.l));
    if (hi < 0) return [null, null];
    let be = hi + 1;
    while (be < arr.length && !isTop(arr[be].l)) be += 1;
    return [hi, be];
  };
  const counts = (arr, hi, be) => {
    const c = {}; let cur = null;
    for (let k = hi + 1; k < be; k++) {
      const m = /^\s{2}([A-Za-z_][A-Za-z0-9_]*)/.exec(arr[k].l);
      if (m) { cur = m[1]; c[cur] = 0; } else if (isEntry(arr[k].l) && cur) c[cur] += 1;
    }
    return c;
  };

  let [hi, be] = bounds(lines);
  const orig = hi === null ? {} : counts(lines, hi, be);
  const remove = new Set();
  if (hi !== null) {
    for (let i = hi + 1; i < be; i++) {
      if (!lines[i].l.includes(hooksDir)) continue;
      remove.add(i);
      let j = i + 1;
      while (j < be && isCont(lines[j].l)) { remove.add(j); j += 1; }
      j = i - 1;
      while (j > hi && isCont(lines[j].l)) { remove.add(j); j -= 1; }
      if (j > hi && isEntry(lines[j].l)) remove.add(j);
    }
  }
  lines.forEach((x, i) => { if (/^hooks_auto_accept:\s*true\s*$/.test(x.l)) remove.add(i); });
  let out = lines.filter((x) => !remove.has(x.i)).map((x) => x.l);

  let [hi2, be2] = bounds(out.map((l) => ({ l })));
  if (hi2 !== null) {
    const now = counts(out.map((l) => ({ l })), hi2, be2);
    out = out.filter((l, k) => {
      const m = /^\s{2}([A-Za-z_][A-Za-z0-9_]*)/.exec(l);
      if (m && isSubkey(l) && (now[m[1]] || 0) === 0 && (orig[m[1]] || 0) > 0) return false;
      return true;
    });
    [hi2, be2] = bounds(out.map((l) => ({ l })));
    const hasEntry = out.slice(hi2 + 1, be2).some((l) => isEntry(l));
    if (!hasEntry) out = out.slice(0, hi2).concat(out.slice(be2));
  }

  backupFile(BK, cfgPath);
  if (DRY.v) { say(`DRY: would strip pensieve hook entries from ${cfgPath}`); return; }
  fs.writeFileSync(cfgPath, out.join(''));
  ok(`config.yaml: pensieve hook entries stripped (hooks_auto_accept too) — ${cfgPath}`);
}

// ------------------------------------------------ settings.json surgery ---
function stripClaudeSettings(settingsPath, BK) {
  let s;
  try { s = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); }
  catch (e) { throw new Error(`${settingsPath} is not valid JSON (${e.message}) — settings left untouched`); }
  if (!s || typeof s !== 'object' || !s.hooks || typeof s.hooks !== 'object') { ok('no hooks in settings.json — nothing to strip'); return; }
  let removed = 0;
  for (const event of Object.keys(s.hooks)) {
    const entries = s.hooks[event];
    if (!Array.isArray(entries)) continue;
    const kept = [];
    for (const e of entries) {
      if (e && Array.isArray(e.hooks)) {
        const kh = e.hooks.filter((h) => !h || typeof h !== 'object'
          || (!String(h.command || '').includes('scope-guard.py') && !String(h.command || '').includes('injection-scan.py')));
        removed += e.hooks.length - kh.length;
        if (kh.length) { e.hooks = kh; kept.push(e); }
      } else kept.push(e);
    }
    if (kept.length) s.hooks[event] = kept; else delete s.hooks[event];
  }
  if (!Object.keys(s.hooks).length) delete s.hooks;
  backupFile(BK, settingsPath);
  if (DRY.v) { say(`DRY: would strip ${removed} pensieve hook entries from ${settingsPath}`); return; }
  fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + '\n');
  ok(`settings.json: ${removed} pensieve hook entries removed (foreign entries kept)`);
}

// ------------------------------------------------------------ rc strip ---
function stripRc(HOME, legacy) {
  for (const rc of ['.profile', '.bashrc', '.zshrc', '.zprofile', '.zshenv']) {
    const p = path.join(HOME, rc);
    if (!ex(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    const pens = text.includes('.pensieve/bin');
    const strike = legacy && text.includes('.strike/bin');
    if (!pens && !strike) continue;
    const mode = pens && strike ? 'both' : (pens ? 'pensieve' : 'strike');
    const lines = text.split('\n');
    const drop = new Set();
    const nameOk = (n) => mode === 'both' || mode === n;
    lines.forEach((l, i) => {
      const pl = 'PATH=' in l && '.pensieve/bin' in l;
      const sl = 'PATH=' in l && '.strike/bin' in l;
      if ((mode === 'pensieve' && pl) || (mode === 'strike' && sl) || (mode === 'both' && (pl || sl))) drop.add(i);
      let m = /^\s*if \[ -d "\$HOME\/\.?(pensieve|strike)\/bin"/.exec(l);
      if (m && nameOk(m[1])) {
        drop.add(i);
        let j = i + 1;
        while (j < lines.length && !/^\s*fi\s*$/.test(lines[j])) {
          if ('PATH=' in lines[j] && ('.pensieve/bin' in lines[j] || '.strike/bin' in lines[j])) drop.add(j);
          j += 1;
        }
        if (j < lines.length) drop.add(j);
      }
      m = /^# (STRIKE|PENSIEVE)[:, ]/.exec(l);
      if (m && nameOk(m[1].toLowerCase())) drop.add(i);
    });
    const out = lines.filter((l, i) => !drop.has(i)).join('\n');
    const BK = backupDir(HOME);
    backupFile(BK, p);
    if (DRY.v) { say(`DRY: would strip ${mode} PATH lines from ${p}`); continue; }
    fs.writeFileSync(p, out);
    ok(`${p}: ${drop.size} line(s) stripped`);
  }
}

// --------------------------------------------------------- hermes sweep ---
function sweepHermesHome(PH, { legacy, BK }) {
  if (!ex(PH)) { ok(`no hermes home at ${PH}`); return; }
  if (ex(path.join(PH, 'skills'))) {
    const pats = [path.join(PH, 'skills', 'pensieve'), path.join(PH, 'skills', 'software-development', 'pensieve-*')];
    if (legacy) pats.push(path.join(PH, 'skills', 'strike'), path.join(PH, 'skills', 'software-development', 'strike-*'));
    for (const pat of pats) {
      for (const link of glob(pat)) {
        if (!isLink(link)) continue;
        const target = fs.readlinkSync(link);
        if (/\/\.pensieve\/|\/\.strike\//.test(target)) { rm(link); ok(`removed symlink ${path.basename(link)}`); }
        else warn(`kept ${path.basename(link)} — symlink, but not into a pensieve install`);
      }
    }
    for (const dir of [path.join(PH, 'skills', 'software-development', 'pensieve-*'), path.join(PH, 'skills', 'pensieve'),
      path.join(PH, 'skills', 'software-development', 'strike-*'), path.join(PH, 'skills', 'strike')]) {
      for (const d of glob(dir)) {
        if (ex(d) && !isLink(d)) warn(`kept ${path.basename(d)} — real directory, not created by the installer`);
      }
    }
  }
  for (const h of ['scope-guard.py', 'injection-scan.py']) {
    const p = path.join(PH, 'hooks', h);
    if (ex(p)) { rm(p); ok(`removed ${p}`); }
  }
  const cfg = path.join(PH, 'config.yaml');
  if (ex(cfg) && /scope-guard\.py|injection-scan\.py/.test(fs.readFileSync(cfg, 'utf8'))) {
    stripHermesConfig(cfg, path.join(PH, 'hooks'), BK);
  } else if (ex(cfg)) {
    ok(`no pensieve hook registrations in ${cfg}`);
  }
  const bdir = path.join(PH, 'backups', 'pensieve');
  if (ex(bdir)) { backupTree(BK, bdir); rmrf(bdir); ok(`removed ${bdir}`); }
}

function glob(pattern) {
  const idx = pattern.indexOf('*');
  if (idx < 0) return ex(pattern) ? [pattern] : [];
  const dir = pattern.slice(0, pattern.lastIndexOf('/', idx));
  const rest = pattern.slice(dir.length + 1);
  const [prefix, suffix] = rest.split('*');
  let out = [];
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(prefix) && name.endsWith(suffix)) out.push(path.join(dir, name));
    }
  } catch { /* dir absent */ }
  return out;
}

// --------------------------------------------------------- claude sweep ---
function sweepClaudeHome(CH, { legacy, BK }) {
  if (!ex(CH)) { ok(`no claude-code home at ${CH}`); return; }
  if (isLink(path.join(CH, 'pensieve'))) { rm(path.join(CH, 'pensieve')); ok(`removed ${CH}/pensieve reference symlink`); }
  for (const d of [path.join(CH, 'commands'), path.join(CH, 'agents')]) {
    let n = 0;
    for (const f of glob(path.join(d, 'pensieve-*.md'))) { rm(f); n += 1; }
    if (n) ok(`removed ${n} pensieve file(s) from ${d}`);
  }
  if (legacy) {
    let n = 0;
    for (const f of [...glob(path.join(CH, 'commands', 'strike-*.md')), ...glob(path.join(CH, 'agents', 'strike-*.md'))]) { rm(f); n += 1; }
    if (n) ok(`removed ${n} legacy STRIKE file(s)`);
    for (const m of ['.strike-installed.json', '.strike-installed.json.bak']) {
      const p = path.join(CH, m); if (ex(p)) { rm(p); ok(`removed ${p}`); }
    }
    for (const d of ['strike', '.strike-backup', 'backups/strike']) {
      const p = path.join(CH, d);
      if (ex(p)) { backupTree(BK, p); rmrf(p); ok(`removed ${p}`); }
    }
  }
  for (const h of ['scope-guard.py', 'injection-scan.py']) {
    const p = path.join(CH, 'hooks', h);
    if (ex(p)) { rm(p); ok(`removed ${p}`); }
  }
  const settings = path.join(CH, 'settings.json');
  if (ex(settings) && /scope-guard\.py|injection-scan\.py/.test(fs.readFileSync(settings, 'utf8'))) {
    stripClaudeSettings(settings, BK);
  } else if (ex(settings)) {
    ok(`no pensieve hook entries in ${settings}`);
  }
  const bdir = path.join(CH, 'backups', 'pensieve');
  if (ex(bdir)) { backupTree(BK, bdir); rmrf(bdir); ok(`removed ${bdir}`); }
}

// ---------------------------------------------------------------- main ---
function uninstall(HOME, opts = {}) {
  DRY.v = !!opts.dryRun;
  const BK = backupDir(HOME);
  const manifest = loadManifest(HOME);
  say(`uninstall scope: hermes=${opts.hermes ? 'yes' : 'no'} claude=${opts.claude ? 'yes' : 'no'}`
    + `${opts.legacy ? ' +legacy-strike' : ''}${opts.dryRun ? ' [dry run]' : ''}${manifest ? ' (manifest found)' : ' (heuristic sweep)'}`);

  // 1. registry backup + ~/.pensieve (wide hermes sweep only)
  if (opts.hermes && !opts.profile) {
    const home = pensieveHome(HOME);
    if (ex(home)) {
      backupFile(BK, path.join(home, 'engagements.json'));
      if (opts.noBackup) warn('backups disabled — ~/.pensieve/engagements.json will be lost');
      rmrf(home);
      ok('~/.pensieve removed (registry backed up first)');
    } else ok('~/.pensieve not present');
  } else if (opts.hermes && opts.profile && ex(pensieveHome(HOME))) {
    warn('~/.pensieve kept — shared home; re-run without --profile to remove it');
  }

  // 2. manifest paths (exact removal of what the npm installer wrote)
  if (manifest && manifest.paths) {
    for (const p of manifest.paths) {
      if (isLink(p) || (ex(p) && fs.statSync(p).isFile())) { rm(p); ok(`removed (manifest) ${p}`); }
      else if (ex(p)) warn(`kept ${p} — real directory, not touched`);
    }
    rm(manifestFile(HOME));
  }

  // 3. heuristic sweep (v2 semantics) — unioned with the manifest
  if (opts.hermes) {
    if (opts.home) sweepHermesHome(opts.home, { legacy: opts.legacy, BK });
    else if (opts.profile) sweepHermesHome(path.join(HOME, '.hermes', 'profiles', opts.profile), { legacy: opts.legacy, BK });
    else {
      sweepHermesHome(path.join(HOME, '.hermes'), { legacy: opts.legacy, BK });
      const profilesDir = path.join(HOME, '.hermes', 'profiles');
      if (ex(profilesDir)) {
        for (const p of fs.readdirSync(profilesDir).map((n) => path.join(profilesDir, n))) {
          if (ex(p)) sweepHermesHome(p, { legacy: opts.legacy, BK });
        }
      }
    }
  }
  if (opts.claude) sweepClaudeHome(path.join(HOME, '.claude'), { legacy: opts.legacy, BK });

  // 4. rc PATH strip
  stripRc(HOME, opts.legacy);

  // 5. legacy ~/.strike
  if (opts.legacy && opts.hermes && !opts.profile) {
    const s = path.join(HOME, '.strike');
    if (ex(s)) { backupFile(BK, path.join(s, 'engagements.json')); rmrf(s); ok('~/.strike (legacy STRIKE install) removed'); }
    else ok('~/.strike not present');
  } else if (ex(path.join(HOME, '.strike'))) {
    warn('~/.strike (legacy install) kept — pass --legacy-strike to remove it');
  }

  // 6. docker image
  if (opts.purgeImage) {
    const insp = spawnSync('docker', ['image', 'inspect', 'pensieve-toolbox:local'], { encoding: 'utf8' });
    if (insp.status === 0) {
      if (DRY.v) say('DRY: docker rmi pensieve-toolbox:local'); else spawnSync('docker', ['rmi', 'pensieve-toolbox:local'], { stdio: 'inherit' });
      ok('pensieve-toolbox:local image removed');
    } else ok('image not present (or docker unavailable)');
  }

  say('');
  say('done. never touched: engagement directories, real skill directories, foreign hooks/settings entries,');
  say(`and the docker image (unless --purge-image). backups${opts.dryRun ? ' (dry run / none)' : ` at ${BK}`}.`);
  say('reinstall any time: npx @abdulr7mann/pensieve');
}

module.exports = { uninstall };
