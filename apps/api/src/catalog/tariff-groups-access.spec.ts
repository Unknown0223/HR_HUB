import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateTariffGroups,
  isTariffGroupsStaffRole,
  tariffGroupsPageAllowed,
} from './tariff-groups-access';

test('tariff-groups page grant: bypass or /catalog/tariff-groups', () => {
  assert.equal(tariffGroupsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    tariffGroupsPageAllowed({ bypass: false, allowed: ['/catalog/tariff-groups'] }),
    true,
  );
  assert.equal(
    tariffGroupsPageAllowed({ bypass: false, allowed: ['/catalog/tariff-approvals'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateTariffGroups('hr'), true);
  assert.equal(canMutateTariffGroups('manager'), false);
  assert.equal(isTariffGroupsStaffRole('manager'), true);
  assert.equal(isTariffGroupsStaffRole('employee'), false);
});
