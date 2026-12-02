import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateHrRequests,
  hrRequestsPageAllowed,
  isHrRequestsStaffRole,
} from './hr-requests-access';

test('hr-requests page grant: bypass or /catalog/hr-requests', () => {
  assert.equal(hrRequestsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(hrRequestsPageAllowed({ bypass: false, allowed: ['/catalog/hr-requests'] }), true);
  assert.equal(hrRequestsPageAllowed({ bypass: false, allowed: ['/catalog/hr-documents'] }), false);
  assert.equal(hrRequestsPageAllowed({ bypass: false, allowed: ['/catalog/transfers'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateHrRequests('hr'), true);
  assert.equal(canMutateHrRequests('tenant_admin'), true);
  assert.equal(canMutateHrRequests('manager'), false);
  assert.equal(canMutateHrRequests('employee'), false);
  assert.equal(isHrRequestsStaffRole('manager'), true);
  assert.equal(isHrRequestsStaffRole('employee'), false);
});
