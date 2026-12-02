import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateRelatives,
  isRelativesStaffRole,
  relativesPageAllowed,
} from './relatives-access';

test('relatives page grant: bypass or /catalog/relatives', () => {
  assert.equal(relativesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(relativesPageAllowed({ bypass: false, allowed: ['/catalog/relatives'] }), true);
  assert.equal(relativesPageAllowed({ bypass: false, allowed: ['/employees'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateRelatives('hr'), true);
  assert.equal(canMutateRelatives('tenant_admin'), true);
  assert.equal(canMutateRelatives('manager'), false);
  assert.equal(canMutateRelatives('employee'), false);
  assert.equal(isRelativesStaffRole('manager'), true);
  assert.equal(isRelativesStaffRole('employee'), false);
});