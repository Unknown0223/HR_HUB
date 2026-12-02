import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  absenceRequestsPageAllowed,
  anyEmployeeRequestsPageAllowed,
  canMutateEmployeeRequests,
  canMutateInternalTrips,
  canMutateLocationRequests,
  canMutateOvertimeRequests,
  canMutateRosterChangeRequests,
  canMutateScheduleChangeRequests,
  employeeRequestTypePageAllowed,
  internalTripsPageAllowed,
  isEmployeeSelfServiceRole,
  isRequestsStaffRole,
  locationRequestsPageAllowed,
  overtimeRequestsPageAllowed,
  rosterChangeRequestsPageAllowed,
  scheduleChangeRequestsPageAllowed,
} from './requests-access';

test('absence-requests: page, absences catalog, or attendance journal', () => {
  assert.equal(absenceRequestsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    absenceRequestsPageAllowed({ bypass: false, allowed: ['/catalog/absence-requests'] }),
    true,
  );
  assert.equal(
    absenceRequestsPageAllowed({ bypass: false, allowed: ['/catalog/absences'] }),
    true,
  );
  assert.equal(
    absenceRequestsPageAllowed({ bypass: false, allowed: ['/attendance'] }),
    true,
  );
  assert.equal(
    absenceRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/schedule-change-requests'],
    }),
    false,
  );
});

test('typed request pages + attendance journal grant', () => {
  assert.equal(
    scheduleChangeRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/schedule-change-requests'],
    }),
    true,
  );
  assert.equal(
    rosterChangeRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/roster-change-requests'],
    }),
    true,
  );
  assert.equal(
    overtimeRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/overtime-requests'],
    }),
    true,
  );
  assert.equal(
    locationRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/location-requests'],
    }),
    true,
  );
  assert.equal(
    internalTripsPageAllowed({
      bypass: false,
      allowed: ['/catalog/internal-trips'],
    }),
    true,
  );
  assert.equal(
    scheduleChangeRequestsPageAllowed({ bypass: false, allowed: ['/attendance'] }),
    true,
  );
  assert.equal(
    overtimeRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/location-requests'],
    }),
    false,
  );
});

test('employeeRequestTypePageAllowed maps RequestType to page', () => {
  assert.equal(
    employeeRequestTypePageAllowed(
      { bypass: false, allowed: ['/catalog/schedule-change-requests'] },
      'schedule_change',
    ),
    true,
  );
  assert.equal(
    employeeRequestTypePageAllowed(
      { bypass: false, allowed: ['/catalog/overtime-requests'] },
      'location',
    ),
    false,
  );
  assert.equal(
    employeeRequestTypePageAllowed(
      { bypass: false, allowed: ['/catalog/hr-requests'] },
      'hr_change',
    ),
    true,
  );
  assert.equal(
    anyEmployeeRequestsPageAllowed({
      bypass: false,
      allowed: ['/catalog/internal-trips'],
    }),
    true,
  );
  assert.equal(
    employeeRequestTypePageAllowed(
      { bypass: false, allowed: ['/catalog/wage-changes'] },
      null,
    ),
    false,
  );
});

test('mutate: HR yes, manager no; staff includes manager; employee self-service', () => {
  assert.equal(canMutateScheduleChangeRequests('hr'), true);
  assert.equal(canMutateScheduleChangeRequests('manager'), false);
  assert.equal(canMutateRosterChangeRequests('hr'), true);
  assert.equal(canMutateRosterChangeRequests('manager'), false);
  assert.equal(canMutateOvertimeRequests('tenant_admin'), true);
  assert.equal(canMutateOvertimeRequests('manager'), false);
  assert.equal(canMutateLocationRequests('hr'), true);
  assert.equal(canMutateLocationRequests('manager'), false);
  assert.equal(canMutateInternalTrips('hr'), true);
  assert.equal(canMutateInternalTrips('manager'), false);
  assert.equal(canMutateEmployeeRequests('hr'), true);
  assert.equal(canMutateEmployeeRequests('manager'), false);
  assert.equal(isRequestsStaffRole('manager'), true);
  assert.equal(isRequestsStaffRole('employee'), false);
  assert.equal(isEmployeeSelfServiceRole('employee'), true);
  assert.equal(isEmployeeSelfServiceRole('manager'), false);
});
