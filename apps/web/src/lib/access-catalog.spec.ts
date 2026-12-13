import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accessCatalog } from './app-users';

const NEW_PAGES = [
  '/catalog/applications',
  '/catalog/vacancies',
  '/ai-assistant',
  '/offboarding/turnover',
  '/catalog/personnel-changes',
  '/learning/courses',
  '/learning/students',
  '/learning/progress',
  '/learning/certificates',
  '/learning/schedule',
  '/learning/my-courses',
  '/learning/my-certificates',
  '/learning/my-schedule',
  '/attestation/exams',
  '/attestation/assign',
  '/attestation/results',
  '/attestation/my',
];

describe('accessCatalog', () => {
  it('lists the newly added pages as role grants', () => {
    const keys = new Set(accessCatalog().map((row) => row.key));
    for (const href of NEW_PAGES) {
      assert.equal(keys.has(`${href}::*`), true, href);
    }
  });
});
