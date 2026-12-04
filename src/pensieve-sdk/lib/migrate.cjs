'use strict';
/**
 * migrate.cjs — flatten a legacy .pentest/ engagement in place (v0.6 01-01).
 *
 * Pre-01-01 engagements keep every engagement file under <root>/.pentest/.
 * migrate moves ALL of .pentest's contents up to the engagement root and
 * removes the empty .pentest dir. Safety rules:
 *   - collision refusal: if ANY top-level name inside .pentest/ already
 *     exists at the root, NOTHING is moved and the error lists every
 *     colliding name (the human resolves, then re-runs).
 *   - idempotent: a flat engagement (STATE.md with status frontmatter, no
 *     .pentest) reports already_flat and changes nothing.
 *   - the registry needs no update: it stores the engagement root path,
 *     which does not change.
 */

const fs = require('node:fs');
const path = require('node:path');
const state = require('./state.cjs');

function migrate(engagementDir) {
  if (!engagementDir) throw new Error('migrate requires --engagement <dir>');
  const root = path.resolve(engagementDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`engagement dir not found: ${root}`);
  }
  const legacy = path.join(root, '.pentest');

  if (!fs.existsSync(legacy)) {
    if (state.isEngagement(root)) {
      return { migrated: false, already_flat: true, moved: [] };
    }
    throw new Error('not an engagement: no .pentest directory and no STATE.md status marker at the given path');
  }
  if (!fs.statSync(legacy).isDirectory()) {
    throw new Error('found .pentest but it is not a directory — refusing to migrate');
  }

  const entries = fs.readdirSync(legacy);
  const collisions = entries.filter((name) => fs.existsSync(path.join(root, name)));
  if (collisions.length) {
    throw new Error(
      `migrate refused — ${collisions.length} name collision(s) between .pentest/ and the engagement root: `
      + collisions.join(', ') + '. Resolve them (rename/remove the root copies), then re-run.'
    );
  }

  const moved = [];
  for (const name of entries) {
    fs.renameSync(path.join(legacy, name), path.join(root, name));
    moved.push(name);
  }
  fs.rmdirSync(legacy);   // empty by construction at this point
  return { migrated: true, already_flat: false, moved };
}

module.exports = { migrate };
