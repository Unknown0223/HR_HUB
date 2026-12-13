import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canReadLearningProgress,
  canReadLearningSchedule,
  canWriteLearning,
  learningGrantFallback,
  learningWriteDenied,
} from './learning-access';

test('write: HR and admins yes, manager and employee no', () => {
  assert.equal(canWriteLearning('hr'), true);
  assert.equal(canWriteLearning('tenant_admin'), true);
  assert.equal(canWriteLearning('platform_admin'), true);
  assert.equal(canWriteLearning('manager'), false);
  assert.equal(canWriteLearning('employee'), false);
  assert.equal(canWriteLearning(null), false);
  assert.equal(canWriteLearning(undefined), false);
});

test('read HR schedule API: HR and admins yes; manager and employee no', () => {
  assert.equal(canReadLearningSchedule('hr'), true);
  assert.equal(canReadLearningSchedule('tenant_admin'), true);
  assert.equal(canReadLearningSchedule('platform_admin'), true);
  assert.equal(canReadLearningSchedule('manager'), false);
  assert.equal(canReadLearningSchedule('employee'), false);
  assert.equal(canReadLearningSchedule(null), false);
});

test('read HR progress API: manager, HR, and admins yes; employee no', () => {
  assert.equal(canReadLearningProgress('manager'), true);
  assert.equal(canReadLearningProgress('hr'), true);
  assert.equal(canReadLearningProgress('tenant_admin'), true);
  assert.equal(canReadLearningProgress('platform_admin'), true);
  assert.equal(canReadLearningProgress('employee'), false);
  assert.equal(canReadLearningProgress(null), false);
  assert.equal(canReadLearningProgress(undefined), false);
});

test('a role grant saved before learning still opens the pages that role may use', () => {
  assert.deepEqual(learningGrantFallback('employee', ['/dashboard']), [
    '/learning/my-courses',
    '/learning/my-certificates',
    '/learning/my-schedule',
  ]);
  assert.deepEqual(learningGrantFallback('manager', ['/employees']), [
    '/learning/progress',
    '/learning/students',
    '/learning/my-courses',
    '/learning/my-certificates',
    '/learning/my-schedule',
  ]);
  assert.deepEqual(learningGrantFallback('hr', ['/dashboard']), [
    '/learning/courses',
    '/learning/students',
    '/learning/progress',
    '/learning/certificates',
    '/learning/schedule',
  ]);
  assert.deepEqual(learningGrantFallback('hr', ['/learning/courses']), []);
});

test('learningWriteDenied is the inverse of canWriteLearning', () => {
  for (const role of ['hr', 'tenant_admin', 'platform_admin', 'manager', 'employee'] as const) {
    assert.equal(learningWriteDenied(role), !canWriteLearning(role));
  }
  assert.equal(learningWriteDenied(null), !canWriteLearning(null));
});