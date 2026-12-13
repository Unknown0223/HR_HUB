import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignmentListStatus } from './attestation-assign';

test('an assignment with no attempt waits until its deadline', () => {
  const now = new Date('2026-12-13T10:00:00+05:00');
  assert.equal(assignmentListStatus({ now }), 'waiting');
  assert.equal(
    assignmentListStatus({ deadline: '2026-12-13T23:59:59.999+05:00', now }),
    'waiting',
  );
  assert.equal(
    assignmentListStatus({ deadline: '2026-12-12T23:59:59.999+05:00', now }),
    'expired',
  );
});

test('the latest attempt sets the assignment status', () => {
  assert.equal(assignmentListStatus({ attemptStatus: 'in_progress' }), 'in_progress');
  assert.equal(assignmentListStatus({ attemptStatus: 'pending_review' }), 'review');
  assert.equal(assignmentListStatus({ attemptStatus: 'finished', passed: true }), 'passed');
  assert.equal(assignmentListStatus({ attemptStatus: 'finished', passed: false }), 'failed');
});
