import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateTenureSettings,
  canOperateBitrixOutbound,
  redactBitrixDirectory,
  tenurePageAllowed,
  type MyAccess,
} from './tenure-access';

test('tenure page grant: bypass or /tenure::*', () => {
  assert.equal(tenurePageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(tenurePageAllowed({ bypass: false, allowed: ['/tenure'] }), true);
  assert.equal(tenurePageAllowed({ bypass: false, allowed: ['/tenure?tab=raises'] }), true);
  assert.equal(tenurePageAllowed({ bypass: false, allowed: ['/employees'] }), false);
  assert.equal(tenurePageAllowed({ bypass: false, allowed: [] }), false);
});

test('raise settings mutate: HR/admins only', () => {
  assert.equal(canMutateTenureSettings('hr'), true);
  assert.equal(canMutateTenureSettings('tenant_admin'), true);
  assert.equal(canMutateTenureSettings('platform_admin'), true);
  assert.equal(canMutateTenureSettings('manager'), false);
  assert.equal(canMutateTenureSettings('employee'), false);
});

test('Bitrix outbound (test/sync): admins only — portal credential', () => {
  assert.equal(canOperateBitrixOutbound('tenant_admin'), true);
  assert.equal(canOperateBitrixOutbound('platform_admin'), true);
  assert.equal(canOperateBitrixOutbound('hr'), false);
  assert.equal(canOperateBitrixOutbound('manager'), false);
});

test('Bitrix directory: strip employee emails', () => {
  const access: MyAccess = { bypass: false, allowed: ['/tenure'] };
  const raw = {
    employees: [
      { id: 'e1', name: 'A', tabNumber: '1', email: 'a@x.com', bitrixUserId: null },
      { id: 'e2', name: 'B', tabNumber: '2', email: null, bitrixUserId: '9' },
    ],
    users: [{ id: '9', name: 'Bx', email: 'bx@portal.com' }],
  };
  const out = redactBitrixDirectory(raw, { stripEmployeeEmail: true });
  assert.equal(out.employees[0].email, null);
  assert.equal(out.employees[1].email, null);
  assert.equal(out.users[0].email, 'bx@portal.com');
  void access;
});
