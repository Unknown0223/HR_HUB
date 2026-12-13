import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aiPageAllowed,
  apiAllowed,
  canAutoApproveAi,
  pagesForApi,
  pageAllowed,
  TOOL_PAGES,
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

test('recruitment APIs follow the matching page grant', () => {
  assert.deepEqual(pagesForApi('/api/recruitment/analytics'), ['/catalog/recruitment-analytics']);
  assert.deepEqual(pagesForApi('/api/recruitment/candidates'), ['/catalog/applications', '/catalog/candidates']);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/catalog/applications'] }, '/api/recruitment/candidates'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/catalog/applications'] }, '/api/recruitment/analytics'), false);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/catalog/recruitment-analytics'] }, '/api/recruitment/candidates'), false);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/catalog/vacancies'] }, '/api/recruitment/vacancies'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/catalog/applications'] }, '/api/recruitment/vacancies'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/catalog/applications'] }, '/api/recruitment/meta'), true);
  assert.deepEqual(TOOL_PAGES.recruitment_funnel, ['/catalog/recruitment-analytics']);
  assert.equal(pageAllowed({ bypass: false, allowed: ['/catalog/applications'] }, TOOL_PAGES.recruitment_funnel), false);
  assert.equal(pageAllowed({ bypass: false, allowed: ['/catalog/recruitment-analytics'] }, TOOL_PAGES.recruitment_funnel), true);
});

test('learning and attestation APIs follow the matching page grant', () => {
  assert.deepEqual(pagesForApi('/api/learning/courses'), ['/learning/courses']);
  assert.deepEqual(pagesForApi('/api/learning/progress'), ['/learning/progress']);
  assert.deepEqual(pagesForApi('/api/learning/certificates'), ['/learning/certificates']);
  assert.deepEqual(pagesForApi('/api/learning/schedule'), ['/learning/schedule']);
  assert.deepEqual(pagesForApi('/api/learning/students'), ['/learning/students']);
  assert.deepEqual(pagesForApi('/api/learning/assignments'), ['/learning/students']);
  assert.notEqual(pagesForApi('/api/me/learning/courses'), 'always');
  assert.equal(apiAllowed({ bypass: false, allowed: [] }, '/api/me/learning/courses'), false);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/learning/courses'] }, '/api/learning/courses'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/learning/my-courses'] }, '/api/learning/courses'), false);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/learning/my-courses'] }, '/api/me/learning/courses'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/learning/my-certificates'] }, '/api/me/learning/certificates'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/learning/my-schedule'] }, '/api/me/learning/schedule'), true);
  assert.deepEqual(pagesForApi('/api/attestation/exams'), ['/attestation/exams']);
  assert.deepEqual(pagesForApi('/api/attestation/assign'), ['/attestation/assign']);
  assert.deepEqual(pagesForApi('/api/attestation/results/monthly'), ['/attestation/results']);
  assert.notEqual(pagesForApi('/api/me/attestation'), 'always');
  assert.equal(apiAllowed({ bypass: false, allowed: [] }, '/api/me/attestation'), false);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/attestation/my'] }, '/api/me/attestation'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/attestation/results'] }, '/api/attestation/exams'), false);
  assert.equal(
    apiAllowed({ bypass: false, allowed: ['/attestation/results'] }, '/api/attestation/results/monthly'),
    true,
  );
  assert.equal(pagesForApi('/api/me/profile'), 'always');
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
