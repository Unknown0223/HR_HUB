import assert from 'node:assert/strict';
import { test } from 'node:test';
import { learningHrefAllowed, learningNavForRole } from './learning-nav';

test('hr learning nav', () => {
  const hrefs = learningNavForRole('hr');
  assert.ok(hrefs.includes('/learning/courses'));
  assert.ok(!hrefs.includes('/learning/my-courses'));
});

test('employee learning nav', () => {
  const hrefs = learningNavForRole('employee');
  assert.ok(hrefs.includes('/learning/my-courses'));
  assert.ok(!hrefs.includes('/learning/courses'));
});

test('hr can open a lesson page under courses', () => {
  assert.equal(
    learningHrefAllowed('/learning/courses/c1/lessons/l1', 'hr'),
    true,
  );
  assert.equal(
    learningHrefAllowed('/learning/courses/c1/lessons/l1', 'employee'),
    false,
  );
});

test('manager learning nav', () => {
  const hrefs = learningNavForRole('manager');
  assert.ok(hrefs.includes('/learning/progress'));
  assert.ok(hrefs.includes('/learning/students'));
  assert.ok(hrefs.includes('/learning/my-courses'));
  assert.ok(hrefs.includes('/learning/my-certificates'));
  assert.ok(hrefs.includes('/learning/my-schedule'));
  assert.ok(!hrefs.includes('/learning/certificates'));
});