import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutatePersons,
  isPersonsStaffRole,
  personsPageAllowed,
  redactPersonPii,
} from './persons-access';

test('persons page grant: bypass, /catalog/persons, or /employees', () => {
  assert.equal(personsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(personsPageAllowed({ bypass: false, allowed: ['/catalog/persons'] }), true);
  assert.equal(personsPageAllowed({ bypass: false, allowed: ['/employees'] }), true);
  assert.equal(personsPageAllowed({ bypass: false, allowed: ['/tenure'] }), false);
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutatePersons('hr'), true);
  assert.equal(canMutatePersons('tenant_admin'), true);
  assert.equal(canMutatePersons('manager'), false);
  assert.equal(canMutatePersons('employee'), false);
  assert.equal(isPersonsStaffRole('manager'), true);
  assert.equal(isPersonsStaffRole('employee'), false);
});

test('redact PII for non-HR roles', () => {
  const row = {
    id: '1',
    firstName: 'A',
    pinfl: '123',
    passport: 'AA',
    inn: '1',
    inps: '2',
    addressResidence: 'x',
    addressRegistration: 'y',
  };
  const hr = redactPersonPii(row, 'hr');
  assert.equal(hr.pinfl, '123');
  const mgr = redactPersonPii(row, 'manager');
  assert.equal(mgr.pinfl, null);
  assert.equal(mgr.passport, null);
  assert.equal(mgr.addressResidence, null);
  assert.equal(mgr.firstName, 'A');
});
