import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutatePositionSchedules,
  canMutateProductionCalendars,
  canMutateRosters,
  canMutateScheduleOverrides,
  canMutateScheduleShifts,
  canMutateWorkSchedules,
  isSchedulesStaffRole,
  positionSchedulesPageAllowed,
  productionCalendarsPageAllowed,
  rostersPageAllowed,
  scheduleOverridesPageAllowed,
  scheduleShiftsPageAllowed,
  workSchedulesPageAllowed,
} from './schedules-access';

test('work-schedules: bypass, catalog page, or attendance journal grant', () => {
  assert.equal(workSchedulesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    workSchedulesPageAllowed({ bypass: false, allowed: ['/catalog/work-schedules'] }),
    true,
  );
  assert.equal(
    workSchedulesPageAllowed({ bypass: false, allowed: ['/attendance'] }),
    true,
  );
  assert.equal(
    workSchedulesPageAllowed({ bypass: false, allowed: ['/catalog/rosters'] }),
    false,
  );
});

test('production-calendars page grant', () => {
  assert.equal(
    productionCalendarsPageAllowed({
      bypass: false,
      allowed: ['/catalog/production-calendars'],
    }),
    true,
  );
  assert.equal(
    productionCalendarsPageAllowed({ bypass: false, allowed: ['/attendance'] }),
    false,
  );
});

test('schedule-overrides / position-schedules / rosters / schedule-shifts', () => {
  assert.equal(
    scheduleOverridesPageAllowed({
      bypass: false,
      allowed: ['/catalog/schedule-overrides'],
    }),
    true,
  );
  assert.equal(
    positionSchedulesPageAllowed({
      bypass: false,
      allowed: ['/catalog/position-schedules'],
    }),
    true,
  );
  assert.equal(
    rostersPageAllowed({ bypass: false, allowed: ['/catalog/rosters'] }),
    true,
  );
  assert.equal(
    scheduleShiftsPageAllowed({
      bypass: false,
      allowed: ['/catalog/schedule-shifts'],
    }),
    true,
  );
  assert.equal(
    scheduleShiftsPageAllowed({ bypass: false, allowed: ['/catalog/rosters'] }),
    false,
  );
});

test('mutate: HR yes, manager no; staff includes manager', () => {
  assert.equal(canMutateWorkSchedules('hr'), true);
  assert.equal(canMutateWorkSchedules('manager'), false);
  assert.equal(canMutateProductionCalendars('tenant_admin'), true);
  assert.equal(canMutateProductionCalendars('manager'), false);
  assert.equal(canMutateScheduleOverrides('hr'), true);
  assert.equal(canMutateScheduleOverrides('manager'), false);
  assert.equal(canMutatePositionSchedules('hr'), true);
  assert.equal(canMutatePositionSchedules('manager'), false);
  assert.equal(canMutateRosters('hr'), true);
  assert.equal(canMutateRosters('manager'), false);
  assert.equal(canMutateScheduleShifts('hr'), true);
  assert.equal(canMutateScheduleShifts('manager'), false);
  assert.equal(isSchedulesStaffRole('manager'), true);
  assert.equal(isSchedulesStaffRole('employee'), false);
});
