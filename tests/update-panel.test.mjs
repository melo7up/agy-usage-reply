import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldAutoOpenUpdatePanel } from '../src/ui/update-panel.mjs';

const update = { status: 'available', hasUpdate: true, canSelfUpdate: true, hasAsset: true, latestVersion: '1.3.1' };

test('automatically opens a newly installable version once per page', () => {
  const openedVersions = new Set();
  assert.equal(shouldAutoOpenUpdatePanel(update, openedVersions), true);
  assert.equal(shouldAutoOpenUpdatePanel(update, openedVersions), false, 'rechecks do not undo a collapse');
  assert.equal(shouldAutoOpenUpdatePanel({ ...update, latestVersion: '1.3.2' }, openedVersions), true);
  assert.equal(shouldAutoOpenUpdatePanel(update, openedVersions), false, 'late responses for the first version do not reopen the panel');
});

test('does not open for ignored, failed or non-installable updates', () => {
  const openedVersions = new Set();
  for (const patch of [
    { isDismissed: true }, { status: 'error' }, { status: 'checking' }, { status: 'offline' },
    { hasUpdate: false }, { latestVersion: null }, { hasAsset: false }, { canSelfUpdate: false }, { requiresRestart: true }
  ]) {
    assert.equal(shouldAutoOpenUpdatePanel({ ...update, ...patch }, openedVersions), false);
  }
  assert.equal(shouldAutoOpenUpdatePanel(update, openedVersions), true, 'an update can open once it becomes installable');
});
