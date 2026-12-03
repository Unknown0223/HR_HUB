import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateReports,
  isReportsStaffRole,
  reportsCategoryPageAllowed,
  reportsQuickPageAllowed,
  reportsSectionPageAllowed,
} from './reports-access';

test('quick reports: exact /reports or ?tab=; category grant alone does not unlock', () => {
  assert.equal(reportsQuickPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(reportsQuickPageAllowed({ bypass: false, allowed: ['/reports'] }), true);
  assert.equal(
    reportsQuickPageAllowed({ bypass: false, allowed: ['/reports?tab=overview'] }),
    true,
  );
  assert.equal(
    reportsQuickPageAllowed({ bypass: false, allowed: ['/reports?tab=t13'] }),
    true,
  );
  assert.equal(
    reportsQuickPageAllowed({ bypass: false, allowed: ['/reports?category=hr'] }),
    false,
  );
  assert.equal(
    reportsQuickPageAllowed({ bypass: false, allowed: ['/catalog/reports/staffing'] }),
    false,
  );
});

test('category page: own category grant only', () => {
  assert.equal(
    reportsCategoryPageAllowed({ bypass: false, allowed: ['/reports?category=hr'] }, 'hr'),
    true,
  );
  assert.equal(
    reportsCategoryPageAllowed(
      { bypass: false, allowed: ['/reports?category=attendance'] },
      'hr',
    ),
    false,
  );
  assert.equal(
    reportsCategoryPageAllowed({ bypass: false, allowed: ['/reports'] }, 'hr'),
    false,
  );
  assert.equal(
    reportsCategoryPageAllowed({ bypass: true, allowed: [] }, 'payroll'),
    true,
  );
});

test('section: hub, category, or catalog report grant', () => {
  assert.equal(
    reportsSectionPageAllowed({ bypass: false, allowed: ['/catalog/reports/fot'] }),
    true,
  );
  assert.equal(reportsSectionPageAllowed({ bypass: false, allowed: ['/payroll'] }), false);
});

test('mutate: HR yes, manager no; staff includes manager', () => {
  assert.equal(canMutateReports('hr'), true);
  assert.equal(canMutateReports('manager'), false);
  assert.equal(isReportsStaffRole('manager'), true);
  assert.equal(isReportsStaffRole('employee'), false);
});
