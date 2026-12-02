import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attendancePageAllowed,
  canMutateAttendance,
  canMutateCorrection,
  canMutateLocations,
  canMutateMarks,
  canMutateProblems,
  correctionPageAllowed,
  gpsTrackingPageAllowed,
  isAttendanceStaffRole,
  latestPageAllowed,
  locationTrackingPageAllowed,
  locationsPageAllowed,
  marksPageAllowed,
  marksReadAllowed,
  problemsPageAllowed,
} from './attendance-access';

test('attendance journal: bypass, /attendance, or nested attendance grant', () => {
  assert.equal(attendancePageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    attendancePageAllowed({ bypass: false, allowed: ['/attendance'] }),
    true,
  );
  // covers is bidirectional — child grant unlocks parent API surface
  assert.equal(
    attendancePageAllowed({ bypass: false, allowed: ['/attendance/marks'] }),
    true,
  );
  assert.equal(
    attendancePageAllowed({ bypass: false, allowed: ['/catalog/locations'] }),
    false,
  );
});

test('marks + shared read: marks/latest/attendance grants', () => {
  assert.equal(marksPageAllowed({ bypass: false, allowed: ['/attendance/marks'] }), true);
  assert.equal(marksReadAllowed({ bypass: false, allowed: ['/attendance/latest'] }), true);
  assert.equal(marksReadAllowed({ bypass: false, allowed: ['/attendance/problems'] }), true);
  assert.equal(marksReadAllowed({ bypass: false, allowed: ['/catalog/locations'] }), false);
});

test('problems / latest / correction page grants', () => {
  assert.equal(
    problemsPageAllowed({ bypass: false, allowed: ['/attendance/problems'] }),
    true,
  );
  assert.equal(latestPageAllowed({ bypass: false, allowed: ['/attendance/latest'] }), true);
  assert.equal(
    correctionPageAllowed({ bypass: false, allowed: ['/attendance/correction'] }),
    true,
  );
  assert.equal(
    correctionPageAllowed({ bypass: false, allowed: ['/attendance/marks'] }),
    true,
  );
});

test('locations: catalog, location-types alias, or journal grant', () => {
  assert.equal(
    locationsPageAllowed({ bypass: false, allowed: ['/catalog/locations'] }),
    true,
  );
  assert.equal(
    locationsPageAllowed({ bypass: false, allowed: ['/catalog/location-types'] }),
    true,
  );
  assert.equal(
    locationsPageAllowed({ bypass: false, allowed: ['/attendance'] }),
    true,
  );
  assert.equal(
    locationsPageAllowed({ bypass: false, allowed: ['/positions'] }),
    false,
  );
});

test('location-tracking + gps-tracking', () => {
  assert.equal(
    locationTrackingPageAllowed({
      bypass: false,
      allowed: ['/attendance/location-tracking'],
    }),
    true,
  );
  assert.equal(
    gpsTrackingPageAllowed({ bypass: false, allowed: ['/attendance/gps-tracking'] }),
    true,
  );
  assert.equal(
    gpsTrackingPageAllowed({ bypass: false, allowed: ['/catalog/locations'] }),
    false,
  );
});

test('mutate: HR yes, manager no; staff includes manager', () => {
  assert.equal(canMutateAttendance('hr'), true);
  assert.equal(canMutateAttendance('manager'), false);
  assert.equal(canMutateMarks('hr'), true);
  assert.equal(canMutateMarks('manager'), false);
  assert.equal(canMutateProblems('tenant_admin'), true);
  assert.equal(canMutateProblems('manager'), false);
  assert.equal(canMutateCorrection('hr'), true);
  assert.equal(canMutateCorrection('manager'), false);
  assert.equal(canMutateLocations('hr'), true);
  assert.equal(canMutateLocations('manager'), false);
  assert.equal(isAttendanceStaffRole('manager'), true);
  assert.equal(isAttendanceStaffRole('employee'), false);
});
