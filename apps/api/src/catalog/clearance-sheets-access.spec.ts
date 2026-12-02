import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateClearanceSheets,
  clearanceSheetsPageAllowed,
  isClearanceSheetsStaffRole,
} from './clearance-sheets-access';

test('clearance-sheets page grant: bypass or /catalog/clearance-sheets', () => {
  assert.equal(clearanceSheetsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    clearanceSheetsPageAllowed({ bypass: false, allowed: ['/catalog/clearance-sheets'] }),
    true,
  );
  assert.equal(
    clearanceSheetsPageAllowed({ bypass: false, allowed: ['/catalog/clearance-templates'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateClearanceSheets('hr'), true);
  assert.equal(canMutateClearanceSheets('manager'), false);
  assert.equal(canMutateClearanceSheets('employee'), false);
  assert.equal(isClearanceSheetsStaffRole('manager'), true);
  assert.equal(isClearanceSheetsStaffRole('employee'), false);
});
