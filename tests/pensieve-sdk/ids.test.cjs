'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { engagementId, findingId, validateEngagementId, nextFindingSeq, composeProjectName } = require('../../src/pensieve-sdk/lib/ids.cjs');

test('engagementId slugifies client and target, appends date', () => {
  assert.equal(
    engagementId('Acme Bank', 'api.acme-bank.com', new Date('2026-09-20')),
    'acme-bank-api-acme-bank-com-20260920'
  );
});

test('engagementId strips unsafe characters and collapses dashes', () => {
  const id = engagementId('  Mëta—Dots!! ', 'HTTPS://Example.COM/a path', new Date('2026-01-05'));
  assert.match(id, /^[a-z0-9-]+-20260105$/);
  assert.ok(!id.includes('--'));
});

test('validateEngagementId accepts generated ids and rejects junk', () => {
  assert.equal(validateEngagementId('acme-bank-api-acme-bank-com-20260920'), true);
  assert.equal(validateEngagementId('../etc/passwd'), false);
  assert.equal(validateEngagementId('UPPERCASE-20260920'), false);
  assert.equal(validateEngagementId('no-date-suffix'), false);
});

test('findingId formats zero-padded sequence', () => {
  assert.equal(findingId(1), 'F-001');
  assert.equal(findingId(12), 'F-012');
  assert.equal(findingId(123), 'F-123');
});

test('nextFindingSeq returns max existing + 1, 1 when empty', () => {
  assert.equal(nextFindingSeq([]), 1);
  assert.equal(nextFindingSeq(['F-001', 'F-003', 'F-002']), 4);
  assert.equal(nextFindingSeq(['garbage', 'F-010']), 11);
});

test('composeProjectName derives ONE sanitized compose project from the engagement dir basename (v0.6 01-02)', () => {
  // the single derivation env.renderCompose and bin findContainer must share:
  // lowercase, [a-z0-9_-] only (compose rules — underscores kept, unlike slug)
  assert.equal(composeProjectName('/eng/acme-api-20260920'), 'pensieve-acme-api-20260920');
  assert.equal(composeProjectName('/eng/Acme-API-20260920'), 'pensieve-acme-api-20260920', 'lowercased');
  assert.equal(composeProjectName('/eng/acme_api.2026 09'), 'pensieve-acme_api202609', 'dots/spaces stripped, underscore kept');
  assert.equal(composeProjectName('relative/dir/Client--X_20260920'), 'pensieve-client--x_20260920');
});
