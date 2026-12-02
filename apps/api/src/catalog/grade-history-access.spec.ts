import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateGradeHistory,
  gradeHistoryPageAllowed,
  isGradeHistoryStaffRole,
} from './grade-history-access';

test('grade-history page grant: bypass or /catalog/grade-history', () => {
  assert.equal(gradeHistoryPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    gradeHistoryPageAllowed({ bypass: false, allowed: ['/catalog/grade-history'] }),
    true,
  );
  assert.equal(
    gradeHistoryPageAllowed({
      bypass: false,
      allowed: ['/catalog/grade-history/recommendations'],
    }),
    true,
  );
  assert.equal(
    gradeHistoryPageAllowed({ bypass: false, allowed: ['/catalog/grades'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateGradeHistory('hr'), true);
  assert.equal(canMutateGradeHistory('manager'), false);
  assert.equal(isGradeHistoryStaffRole('manager'), true);
  assert.equal(isGradeHistoryStaffRole('employee'), false);
});
