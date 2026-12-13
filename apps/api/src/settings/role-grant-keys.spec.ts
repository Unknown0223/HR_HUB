import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignedGrantKeys } from './role-grant-keys';

test('fallback keys come only from the signed-in role grants', () => {
  const grants = {
    hr: { '/learning/courses::*': true, '/dashboard::*': true },
    employee: { '/dashboard::*': true },
  };
  assert.deepEqual(assignedGrantKeys(grants, ['employee']), ['/dashboard::*']);
  assert.deepEqual(assignedGrantKeys(grants, ['hr', 'missing']), ['/learning/courses::*', '/dashboard::*']);
});
