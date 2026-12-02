import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  absencesPageAllowed,
  canMutateAbsences,
  isAbsencesStaffRole,
} from './absences-access';

test('absences page grant: bypass or /catalog/absences', () => {
  assert.equal(absencesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(absencesPageAllowed({ bypass: false, allowed: ['/catalog/absences'] }), true);
  assert.equal(absencesPageAllowed({ bypass: false, allowed: ['/catalog/hr-documents'] }), false);
  assert.equal(absencesPageAllowed({ bypass: false, allowed: ['/catalog/clearance-sheets'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateAbsences('hr'), true);
  assert.equal(canMutateAbsences('tenant_admin'), true);
  assert.equal(canMutateAbsences('manager'), false);
  assert.equal(canMutateAbsences('employee'), false);
  assert.equal(isAbsencesStaffRole('manager'), true);
  assert.equal(isAbsencesStaffRole('employee'), false);
});
