import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateWageChanges,
  isWageChangesStaffRole,
  wageChangesPageAllowed,
} from './wage-changes-access';

test('wage-changes page grant: bypass or /catalog/wage-changes', () => {
  assert.equal(wageChangesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(wageChangesPageAllowed({ bypass: false, allowed: ['/catalog/wage-changes'] }), true);
  assert.equal(wageChangesPageAllowed({ bypass: false, allowed: ['/catalog/name-changes'] }), false);
  assert.equal(wageChangesPageAllowed({ bypass: false, allowed: ['/catalog/hr-documents'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateWageChanges('hr'), true);
  assert.equal(canMutateWageChanges('tenant_admin'), true);
  assert.equal(canMutateWageChanges('manager'), false);
  assert.equal(canMutateWageChanges('employee'), false);
  assert.equal(isWageChangesStaffRole('manager'), true);
  assert.equal(isWageChangesStaffRole('employee'), false);
});
