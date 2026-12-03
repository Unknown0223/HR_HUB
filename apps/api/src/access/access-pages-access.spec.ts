import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accessEmployeesPageAllowed,
  accessOverviewPageAllowed,
  accessSectionPageAllowed,
  auditPageAllowed,
  canMutateAccessGrants,
  canMutateMobileAccess,
  canMutateUsersAdmin,
  isAccessStaffRole,
  mobileAccessPageAllowed,
  roleAccessPageAllowed,
  rolesPageAllowed,
  usersPageAllowed,
} from './access-pages-access';

test('access overview: exact /access only; child grants do not unlock hub API exact check', () => {
  assert.equal(accessOverviewPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(accessOverviewPageAllowed({ bypass: false, allowed: ['/access'] }), true);
  assert.equal(
    accessOverviewPageAllowed({ bypass: false, allowed: ['/access/employees'] }),
    false,
  );
});

test('employees page: /access/employees or legacy alias', () => {
  assert.equal(
    accessEmployeesPageAllowed({ bypass: false, allowed: ['/access/employees'] }),
    true,
  );
  assert.equal(
    accessEmployeesPageAllowed({ bypass: false, allowed: ['/catalog/access-grants'] }),
    true,
  );
  assert.equal(accessEmployeesPageAllowed({ bypass: false, allowed: ['/access'] }), false);
});

test('users vs roles: nested roles grant does not unlock users list', () => {
  assert.equal(usersPageAllowed({ bypass: false, allowed: ['/settings/users'] }), true);
  assert.equal(
    usersPageAllowed({ bypass: false, allowed: ['/settings/users/roles'] }),
    false,
  );
  assert.equal(rolesPageAllowed({ bypass: false, allowed: ['/settings/users/roles'] }), true);
  assert.equal(
    rolesPageAllowed({ bypass: false, allowed: ['/settings/users/roles/products'] }),
    true,
  );
  assert.equal(
    rolesPageAllowed({ bypass: false, allowed: ['/settings/users/roles/access'] }),
    false,
  );
  assert.equal(
    roleAccessPageAllowed({ bypass: false, allowed: ['/settings/users/roles/access'] }),
    true,
  );
});

test('mobile + audit + section', () => {
  assert.equal(
    mobileAccessPageAllowed({ bypass: false, allowed: ['/settings/mobile-access'] }),
    true,
  );
  assert.equal(auditPageAllowed({ bypass: false, allowed: ['/settings/audit'] }), true);
  assert.equal(
    accessSectionPageAllowed({ bypass: false, allowed: ['/settings/audit'] }),
    true,
  );
  assert.equal(accessSectionPageAllowed({ bypass: false, allowed: ['/payroll'] }), false);
});

test('mutate roles', () => {
  assert.equal(canMutateAccessGrants('hr'), true);
  assert.equal(canMutateAccessGrants('manager'), false);
  assert.equal(canMutateUsersAdmin('tenant_admin'), true);
  assert.equal(canMutateUsersAdmin('hr'), false);
  assert.equal(canMutateMobileAccess('hr'), true);
  assert.equal(canMutateMobileAccess('manager'), false);
  assert.equal(isAccessStaffRole('manager'), true);
  assert.equal(isAccessStaffRole('employee'), false);
});
