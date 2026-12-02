import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canMutateEmployees, canUseDashboardApi, homeHrefForRole } from './role-access';

describe('canUseDashboardApi', () => {
  it('allows hr/manager/admin roles that match the dashboard controller', () => {
    for (const role of ['platform_admin', 'tenant_admin', 'hr', 'manager']) {
      assert.equal(canUseDashboardApi(role), true);
    }
  });

  it('denies employees and empty roles', () => {
    assert.equal(canUseDashboardApi('employee'), false);
    assert.equal(canUseDashboardApi(null), false);
    assert.equal(canUseDashboardApi(undefined), false);
  });
});

describe('canMutateEmployees', () => {
  it('allows HR/admins and denies managers/employees', () => {
    assert.equal(canMutateEmployees('hr'), true);
    assert.equal(canMutateEmployees('tenant_admin'), true);
    assert.equal(canMutateEmployees('manager'), false);
    assert.equal(canMutateEmployees('employee'), false);
  });
});

describe('homeHrefForRole', () => {
  it('sends dashboard API roles to /dashboard', () => {
    assert.equal(homeHrefForRole('tenant_admin'), '/dashboard');
    assert.equal(homeHrefForRole('hr', ['/employees']), '/dashboard');
  });

  it('sends employees to the first allowed page, not /dashboard', () => {
    assert.equal(homeHrefForRole('employee', ['/dashboard', '/ai-assistant']), '/ai-assistant');
    assert.equal(homeHrefForRole('employee', ['/employees', '/attendance']), '/employees');
  });

  it('falls back to AI assistant when nothing else is allowed', () => {
    assert.equal(homeHrefForRole('employee', []), '/ai-assistant');
    assert.equal(homeHrefForRole('employee', ['/', '/dashboard']), '/ai-assistant');
  });
});
