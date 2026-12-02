import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateTariffApprovals,
  isTariffApprovalsStaffRole,
  tariffApprovalsPageAllowed,
} from './tariff-approvals-access';

test('tariff-approvals page grant: bypass or /catalog/tariff-approvals', () => {
  assert.equal(tariffApprovalsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    tariffApprovalsPageAllowed({ bypass: false, allowed: ['/catalog/tariff-approvals'] }),
    true,
  );
  assert.equal(
    tariffApprovalsPageAllowed({ bypass: false, allowed: ['/catalog/tariff-groups'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateTariffApprovals('hr'), true);
  assert.equal(canMutateTariffApprovals('manager'), false);
  assert.equal(isTariffApprovalsStaffRole('manager'), true);
  assert.equal(isTariffApprovalsStaffRole('employee'), false);
});
