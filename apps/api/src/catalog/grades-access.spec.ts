import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canMutateGrades, gradesPageAllowed, isGradesStaffRole } from './grades-access';

test('grades page grant: bypass or /catalog/grades', () => {
  assert.equal(gradesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(gradesPageAllowed({ bypass: false, allowed: ['/catalog/grades'] }), true);
  assert.equal(
    gradesPageAllowed({ bypass: false, allowed: ['/catalog/grade-history'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateGrades('hr'), true);
  assert.equal(canMutateGrades('manager'), false);
  assert.equal(isGradesStaffRole('manager'), true);
  assert.equal(isGradesStaffRole('employee'), false);
});
