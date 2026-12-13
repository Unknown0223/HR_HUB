import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attestationHrefAllowed,
  attestationNavForRole,
  attestationQuestionHref,
  attestationScoreTone,
} from './attestation-nav';

test('hr attestation nav has exams, assignment, and results', () => {
  const hrefs = attestationNavForRole('hr');
  assert.deepEqual(hrefs, [
    '/attestation/exams',
    '/attestation/assign',
    '/attestation/results',
  ]);
});

test('employee attestation nav is only own exams', () => {
  assert.deepEqual(attestationNavForRole('employee'), ['/attestation/my']);
  assert.equal(attestationHrefAllowed('/attestation/exams', 'employee'), false);
  assert.equal(attestationHrefAllowed('/attestation/my/a1', 'employee'), true);
});

test('monthly score colors follow the percent bands', () => {
  assert.equal(attestationScoreTone(null), 'empty');
  assert.equal(attestationScoreTone('skip'), 'skip');
  assert.equal(attestationScoreTone(80), 'high');
  assert.equal(attestationScoreTone(60), 'mid');
  assert.equal(attestationScoreTone(59.9), 'low');
});

test('manager reads results and own exams', () => {
  const hrefs = attestationNavForRole('manager');
  assert.ok(hrefs.includes('/attestation/results'));
  assert.ok(hrefs.includes('/attestation/my'));
  assert.equal(hrefs.includes('/attestation/exams'), false);
  assert.equal(attestationHrefAllowed('/attestation/exams/e1', 'manager'), false);
});

test('adding a question opens its own exam page', () => {
  assert.equal(
    attestationQuestionHref('e1', 'b1'),
    '/attestation/exams/e1/questions/new?block=b1',
  );
  assert.equal(
    attestationQuestionHref('e1', 'b1', 'q1'),
    '/attestation/exams/e1/questions/q1',
  );
  assert.equal(attestationHrefAllowed('/attestation/exams/e1/questions/new', 'hr'), true);
  assert.equal(attestationHrefAllowed('/attestation/exams/e1/questions/q1', 'tenant_admin'), true);
  assert.equal(attestationHrefAllowed('/attestation/exams/e1/questions/new', 'manager'), false);
  assert.equal(attestationHrefAllowed('/attestation/exams/e1/questions/new', 'employee'), false);
});
