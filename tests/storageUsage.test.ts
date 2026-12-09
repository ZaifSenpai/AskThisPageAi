import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatStorageUsage } from '../entrypoints/sidepanel/storageUsage.ts';

test('displays estimates below 20 KB without claiming they are zero', () => {
  assert.equal(formatStorageUsage(0), '< 20 KB');
  assert.equal(formatStorageUsage(20 * 1024 - 1), '< 20 KB');
  assert.equal(formatStorageUsage(20 * 1024), '20 KB');
  assert.equal(formatStorageUsage(1024 * 1024), '1 MB');
});
