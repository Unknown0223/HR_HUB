import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  anyRecruitmentPageAllowed,
  canMutateRecruitment,
  applicationsPageAllowed,
  candidatesPageAllowed,
  isRecruitmentStaffRole,
  recruitmentAnalyticsPageAllowed,
  redactCandidatePii,
  vacanciesPageAllowed,
} from './recruitment-access';

test('page grants: bypass or matching href', () => {
  assert.equal(candidatesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(candidatesPageAllowed({ bypass: false, allowed: ['/catalog/candidates'] }), true);
  assert.equal(vacanciesPageAllowed({ bypass: false, allowed: ['/catalog/vacancies'] }), true);
  assert.equal(recruitmentAnalyticsPageAllowed({ bypass: false, allowed: ['/catalog/recruitment-analytics'] }), true);
  assert.equal(candidatesPageAllowed({ bypass: false, allowed: ['/employees'] }), false);
  assert.equal(anyRecruitmentPageAllowed({ bypass: false, allowed: ['/catalog/vacancies'] }), true);
  assert.equal(anyRecruitmentPageAllowed({ bypass: false, allowed: [] }), false);
  assert.equal(applicationsPageAllowed({ bypass: false, allowed: ['/catalog/applications'] }), true);
  assert.equal(applicationsPageAllowed({ bypass: false, allowed: ['/catalog/candidates'] }), true);
  assert.equal(applicationsPageAllowed({ bypass: false, allowed: ['/catalog/vacancies'] }), false);
  assert.equal(candidatesPageAllowed({ bypass: false, allowed: ['/catalog/applications'] }), true);
  assert.equal(candidatesPageAllowed({ bypass: false, allowed: ['/catalog/vacancies'] }), false);
  assert.equal(recruitmentAnalyticsPageAllowed({ bypass: false, allowed: ['/catalog/applications'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateRecruitment('hr'), true);
  assert.equal(canMutateRecruitment('tenant_admin'), true);
  assert.equal(canMutateRecruitment('manager'), false);
  assert.equal(canMutateRecruitment('employee'), false);
  assert.equal(isRecruitmentStaffRole('manager'), true);
  assert.equal(isRecruitmentStaffRole('employee'), false);
});

test('redact candidate contact for non-HR', () => {
  const row = {
    id: '1',
    fullName: 'A',
    phone: '+998',
    email: 'a@b.c',
    telegramUserId: '99',
    answers: [],
    aiScore: 30,
    aiSummary: 'Shahar mos',
    aiReasoning: 'Namangan',
  };
  const hr = redactCandidatePii(row, 'hr');
  assert.equal(hr.phone, '+998');
  const mgr = redactCandidatePii(row, 'manager');
  assert.equal(mgr.phone, null);
  assert.equal(mgr.email, null);
  assert.equal(mgr.answers, null);
  assert.equal(mgr.aiScore, 30);
  assert.equal(mgr.aiSummary, null);
  assert.equal(mgr.aiReasoning, null);
  assert.equal(mgr.fullName, 'A');
});