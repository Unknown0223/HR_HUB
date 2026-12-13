import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canMutateEmployees, canUseDashboardApi, homeHrefForRole, isHrefAllowed } from './role-access';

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
  it('sends bypass admins and unconfigured HR to /dashboard', () => {
    assert.equal(homeHrefForRole('tenant_admin'), '/dashboard');
    assert.equal(homeHrefForRole('hr', []), '/dashboard');
  });

  it('sends HR to /dashboard only when the page is granted', () => {
    assert.equal(homeHrefForRole('hr', ['/dashboard', '/employees']), '/dashboard');
    assert.equal(homeHrefForRole('hr', ['/employees']), '/employees');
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

describe('isHrefAllowed personnel changes', () => {
  it('opens the page for the old position grant', () => {
    const allowed = ['/catalog/personnel-changes?groupBy=position'];
    assert.equal(isHrefAllowed('/catalog/personnel-changes', '', allowed, false), true);
    assert.equal(isHrefAllowed('/catalog/personnel-changes', '?groupBy=position', allowed, false), true);
    assert.equal(isHrefAllowed('/catalog/year-summary', '', allowed, false), false);
  });
});

describe('isHrefAllowed new pages', () => {
  it('opens turnover from the dismissal analytics grant and personnel changes from its own grant', () => {
    assert.equal(isHrefAllowed('/offboarding/turnover', '', ['/catalog/dismissal-analytics'], false, 'hr'), true);
    assert.equal(isHrefAllowed('/offboarding/turnover', '', ['/offboarding/turnover'], false, 'hr'), true);
    assert.equal(isHrefAllowed('/catalog/personnel-changes', '', ['/catalog/personnel-changes'], false, 'hr'), true);
    assert.equal(isHrefAllowed('/catalog/personnel-changes', '', ['/catalog/dismissal-analytics'], false, 'hr'), false);
  });
});

describe('isHrefAllowed learning', () => {
  it('allows a granted HR courses path when role is passed', () => {
    const allowed = ['/learning/courses'];
    assert.equal(
      isHrefAllowed('/learning/courses', '', allowed, false, 'hr'),
      true,
    );
    assert.equal(
      isHrefAllowed('/learning/courses/abc', '', allowed, false, 'hr'),
      true,
    );
  });

  it('denies a granted courses path for employee even with grant', () => {
    const allowed = ['/learning/courses'];
    assert.equal(
      isHrefAllowed('/learning/courses', '', allowed, false, 'employee'),
      false,
    );
  });

  it('keeps the learning role gate when page grants are bypassed', () => {
    assert.equal(isHrefAllowed('/learning/courses', '', [], true, 'employee'), false);
    assert.equal(isHrefAllowed('/learning/my-courses', '', [], true, 'employee'), true);
    assert.equal(isHrefAllowed('/learning/courses', '', [], true, 'hr'), true);
  });
});

describe('isHrefAllowed attestation', () => {
  it('keeps the attestation role gate when page grants are bypassed', () => {
    assert.equal(isHrefAllowed('/attestation/exams', '', [], true, 'employee'), false);
    assert.equal(isHrefAllowed('/attestation/my', '', [], true, 'employee'), true);
    assert.equal(isHrefAllowed('/attestation/exams', '', [], true, 'hr'), true);
    assert.equal(isHrefAllowed('/attestation/exams', '', [], true, 'manager'), false);
    assert.equal(isHrefAllowed('/attestation/results', '', [], true, 'manager'), true);
  });
});

describe('isHrefAllowed recruitment applications', () => {
  it('opens the applications table from a candidates grant', () => {
    assert.equal(isHrefAllowed('/catalog/applications', '', ['/catalog/candidates'], false), true);
    assert.equal(isHrefAllowed('/catalog/applications', '', ['/catalog/applications'], false), true);
    assert.equal(isHrefAllowed('/catalog/applications', '', ['/catalog/vacancies'], false), false);
    assert.equal(isHrefAllowed('/catalog/candidates', '?candidate=1', ['/catalog/applications'], false), true);
    assert.equal(isHrefAllowed('/catalog/applications', '?candidate=1', ['/catalog/applications'], false), true);
  });
});
