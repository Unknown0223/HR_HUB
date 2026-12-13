import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignmentNotice, shouldNotifyAssignment } from './learning-assign';

test('an already active assignment does not notify again', () => {
  assert.equal(shouldNotifyAssignment({ active: true, notified: true }), false);
});

test('a removed assignment notifies again when it is restored', () => {
  assert.equal(shouldNotifyAssignment({ active: false, notified: true }), true);
});

test('assignment notice links to the employee course page', () => {
  const n = assignmentNotice('Охрана труда', '11111111-1111-1111-1111-111111111111');
  assert.match(n.title, /Охрана труда/);
  assert.equal(n.entity, 'learning');
  assert.equal(n.entityId, '11111111-1111-1111-1111-111111111111');
  assert.equal(n.href, '/learning/my-courses/11111111-1111-1111-1111-111111111111');
});