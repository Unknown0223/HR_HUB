import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateHrDocuments,
  hrDocumentsPageAllowed,
  isHrDocumentsStaffRole,
} from './hr-documents-access';

test('hr documents page grant: bypass, /catalog/hr-documents, or /catalog/transfers', () => {
  assert.equal(hrDocumentsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(hrDocumentsPageAllowed({ bypass: false, allowed: ['/catalog/hr-documents'] }), true);
  assert.equal(hrDocumentsPageAllowed({ bypass: false, allowed: ['/catalog/transfers'] }), true);
  assert.equal(hrDocumentsPageAllowed({ bypass: false, allowed: ['/catalog/persons'] }), false);
  assert.equal(hrDocumentsPageAllowed({ bypass: false, allowed: ['/catalog/absences'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateHrDocuments('hr'), true);
  assert.equal(canMutateHrDocuments('tenant_admin'), true);
  assert.equal(canMutateHrDocuments('manager'), false);
  assert.equal(canMutateHrDocuments('employee'), false);
  assert.equal(isHrDocumentsStaffRole('manager'), true);
  assert.equal(isHrDocumentsStaffRole('employee'), false);
});
