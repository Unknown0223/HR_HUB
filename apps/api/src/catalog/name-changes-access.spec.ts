import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateNameChanges,
  isNameChangesStaffRole,
  nameChangesPageAllowed,
} from './name-changes-access';

test('name-changes page grant: bypass or /catalog/name-changes', () => {
  assert.equal(nameChangesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(nameChangesPageAllowed({ bypass: false, allowed: ['/catalog/name-changes'] }), true);
  assert.equal(nameChangesPageAllowed({ bypass: false, allowed: ['/catalog/transfers'] }), false);
  assert.equal(nameChangesPageAllowed({ bypass: false, allowed: ['/catalog/hr-documents'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateNameChanges('hr'), true);
  assert.equal(canMutateNameChanges('tenant_admin'), true);
  assert.equal(canMutateNameChanges('manager'), false);
  assert.equal(canMutateNameChanges('employee'), false);
  assert.equal(isNameChangesStaffRole('manager'), true);
  assert.equal(isNameChangesStaffRole('employee'), false);
});
