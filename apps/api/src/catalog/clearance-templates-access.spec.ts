import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateClearanceTemplates,
  clearanceTemplatesPageAllowed,
  isClearanceTemplatesStaffRole,
} from './clearance-templates-access';

test('clearance-templates page grant: bypass or /catalog/clearance-templates', () => {
  assert.equal(clearanceTemplatesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    clearanceTemplatesPageAllowed({ bypass: false, allowed: ['/catalog/clearance-templates'] }),
    true,
  );
  assert.equal(
    clearanceTemplatesPageAllowed({ bypass: false, allowed: ['/catalog/clearance-sheets'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateClearanceTemplates('hr'), true);
  assert.equal(canMutateClearanceTemplates('manager'), false);
  assert.equal(isClearanceTemplatesStaffRole('manager'), true);
  assert.equal(isClearanceTemplatesStaffRole('employee'), false);
});
