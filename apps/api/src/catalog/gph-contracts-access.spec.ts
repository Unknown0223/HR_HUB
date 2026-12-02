import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateGphContracts,
  gphContractsPageAllowed,
  isGphContractsStaffRole,
} from './gph-contracts-access';

test('gph-contracts page grant: bypass or /catalog/gph-contracts', () => {
  assert.equal(gphContractsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(gphContractsPageAllowed({ bypass: false, allowed: ['/catalog/gph-contracts'] }), true);
  assert.equal(gphContractsPageAllowed({ bypass: false, allowed: ['/catalog/persons'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateGphContracts('hr'), true);
  assert.equal(canMutateGphContracts('tenant_admin'), true);
  assert.equal(canMutateGphContracts('manager'), false);
  assert.equal(canMutateGphContracts('employee'), false);
  assert.equal(isGphContractsStaffRole('manager'), true);
  assert.equal(isGphContractsStaffRole('employee'), false);
});