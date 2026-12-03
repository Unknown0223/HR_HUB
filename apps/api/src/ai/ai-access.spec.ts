import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aiPageAllowed,
  apiAllowed,
  canAutoApproveAi,
  pagesForApi,
} from './ai-access';

test('ai page grant', () => {
  assert.equal(aiPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    aiPageAllowed({ bypass: false, allowed: ['/ai-assistant'] }),
    true,
  );
  assert.equal(aiPageAllowed({ bypass: false, allowed: ['/dashboard'] }), false);
});

test('auto-approve is HR/admins only', () => {
  assert.equal(canAutoApproveAi('hr'), true);
  assert.equal(canAutoApproveAi('tenant_admin'), true);
  assert.equal(canAutoApproveAi('manager'), false);
  assert.equal(canAutoApproveAi('employee'), false);
});

test('always-on APIs stay open; dashboard needs page grant', () => {
  assert.equal(pagesForApi('/api/me/profile'), 'always');
  assert.equal(
    apiAllowed({ bypass: false, allowed: [] }, '/api/dashboard/overview'),
    false,
  );
  assert.equal(
    apiAllowed({ bypass: false, allowed: ['/dashboard'] }, '/api/dashboard/overview'),
    true,
  );
});
