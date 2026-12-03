import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dashboardPageAllowed,
  isDashboardStaffRole,
} from './dashboard-access';

test('dashboard page grant', () => {
  assert.equal(dashboardPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    dashboardPageAllowed({ bypass: false, allowed: ['/dashboard'] }),
    true,
  );
  assert.equal(
    dashboardPageAllowed({ bypass: false, allowed: ['/employees'] }),
    false,
  );
  assert.equal(
    dashboardPageAllowed({ bypass: false, allowed: ['/ai-assistant'] }),
    false,
  );
});

test('dashboard staff roles', () => {
  assert.equal(isDashboardStaffRole('hr'), true);
  assert.equal(isDashboardStaffRole('manager'), true);
  assert.equal(isDashboardStaffRole('employee'), false);
});
