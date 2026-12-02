import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateEmployees,
  canMutateTenantEmployeeReportSettings,
  employeeMayViewCard,
  ingestOpenWithoutKey,
  isEmployeesStaffRole,
} from './employee-access';

test('tenant report settings: HR/admins only, not managers', () => {
  assert.equal(canMutateTenantEmployeeReportSettings('hr'), true);
  assert.equal(canMutateTenantEmployeeReportSettings('tenant_admin'), true);
  assert.equal(canMutateTenantEmployeeReportSettings('platform_admin'), true);
  assert.equal(canMutateTenantEmployeeReportSettings('manager'), false);
  assert.equal(canMutateTenantEmployeeReportSettings('employee'), false);
});

test('employee card: staff any id; employee only self', () => {
  assert.equal(
    employeeMayViewCard({ role: 'manager', viewerEmployeeId: 'm1', targetEmployeeId: 'e2' }),
    true,
  );
  assert.equal(
    employeeMayViewCard({ role: 'employee', viewerEmployeeId: 'e1', targetEmployeeId: 'e1' }),
    true,
  );
  assert.equal(
    employeeMayViewCard({ role: 'employee', viewerEmployeeId: 'e1', targetEmployeeId: 'e2' }),
    false,
  );
  assert.equal(
    employeeMayViewCard({ role: 'employee', viewerEmployeeId: null, targetEmployeeId: 'e1' }),
    false,
  );
});

test('ingest without key requires explicit insecure flag', () => {
  assert.equal(ingestOpenWithoutKey(undefined), false);
  assert.equal(ingestOpenWithoutKey(''), false);
  assert.equal(ingestOpenWithoutKey('true'), true);
  assert.equal(ingestOpenWithoutKey('1'), true);
});

test('HR write vs staff read roles', () => {
  assert.equal(canMutateEmployees('manager'), false);
  assert.equal(canMutateEmployees('hr'), true);
  assert.equal(isEmployeesStaffRole('manager'), true);
  assert.equal(isEmployeesStaffRole('employee'), false);
});
