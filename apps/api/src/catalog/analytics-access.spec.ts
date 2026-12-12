import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateAnalytics,
  dismissalAnalyticsPageAllowed,
  turnoverPageAllowed,
  divisionStatsPageAllowed,
  isAnalyticsStaffRole,
  personnelChangesPageAllowed,
  yearSummaryPageAllowed,
} from './analytics-access';

test('analytics pages: own grant only; sibling does not unlock', () => {
  assert.equal(divisionStatsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    divisionStatsPageAllowed({ bypass: false, allowed: ['/catalog/division-stats'] }),
    true,
  );
  assert.equal(
    divisionStatsPageAllowed({ bypass: false, allowed: ['/catalog/year-summary'] }),
    false,
  );
  assert.equal(
    yearSummaryPageAllowed({ bypass: false, allowed: ['/catalog/year-summary'] }),
    true,
  );
  assert.equal(
    dismissalAnalyticsPageAllowed({
      bypass: false,
      allowed: ['/catalog/dismissal-analytics'],
    }),
    true,
  );
  assert.equal(turnoverPageAllowed({ bypass: false, allowed: ['/offboarding/turnover'] }), true);
  assert.equal(
    turnoverPageAllowed({ bypass: false, allowed: ['/catalog/dismissal-analytics'] }),
    true,
  );
  assert.equal(turnoverPageAllowed({ bypass: false, allowed: ['/catalog/year-summary'] }), false);
  assert.equal(
    dismissalAnalyticsPageAllowed({ bypass: false, allowed: ['/offboarding/turnover'] }),
    false,
  );
  assert.equal(
    personnelChangesPageAllowed({
      bypass: false,
      allowed: ['/catalog/personnel-changes'],
    }),
    true,
  );
  assert.equal(
    personnelChangesPageAllowed({
      bypass: false,
      allowed: ['/catalog/personnel-changes?groupBy=position'],
    }),
    true,
  );
  assert.equal(
    personnelChangesPageAllowed({
      bypass: false,
      allowed: ['/catalog/dismissal-analytics'],
    }),
    false,
  );
});

test('mutate: HR yes, manager no; staff includes manager', () => {
  assert.equal(canMutateAnalytics('hr'), true);
  assert.equal(canMutateAnalytics('manager'), false);
  assert.equal(isAnalyticsStaffRole('manager'), true);
  assert.equal(isAnalyticsStaffRole('employee'), false);
});
