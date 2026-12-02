/**
 * Pure ACL helpers for Посещаемость / attendance nav pages (#28–#35).
 * Managers: page-grant read. Mutate: HR/admins only.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const ATTENDANCE_PAGE = '/attendance';
export const MARKS_PAGE = '/attendance/marks';
export const PROBLEMS_PAGE = '/attendance/problems';
export const LATEST_PAGE = '/attendance/latest';
export const CORRECTION_PAGE = '/attendance/correction';
export const LOCATIONS_PAGE = '/catalog/locations';
export const LOCATION_TYPES_PAGE = '/catalog/location-types';
export const LOCATION_TRACKING_PAGE = '/attendance/location-tracking';
export const GPS_TRACKING_PAGE = '/attendance/gps-tracking';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

function pageAllowed(access: MyAccess, ...pages: string[]): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => pages.some((p) => covers(g, p)));
}

export function attendancePageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ATTENDANCE_PAGE);
}

export function marksPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, MARKS_PAGE, ATTENDANCE_PAGE);
}

/** GET /marks is shared by marks list + latest-today view. */
export function marksReadAllowed(access: MyAccess): boolean {
  return pageAllowed(access, MARKS_PAGE, LATEST_PAGE, ATTENDANCE_PAGE);
}

export function problemsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, PROBLEMS_PAGE, ATTENDANCE_PAGE);
}

export function latestPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, LATEST_PAGE, ATTENDANCE_PAGE);
}

export function correctionPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, CORRECTION_PAGE, ATTENDANCE_PAGE);
}

/** Catalog locations, location-types alias, or journal locations tab. */
export function locationsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, LOCATIONS_PAGE, LOCATION_TYPES_PAGE, ATTENDANCE_PAGE);
}

export function locationTrackingPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, LOCATION_TRACKING_PAGE, ATTENDANCE_PAGE);
}

export function gpsTrackingPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, GPS_TRACKING_PAGE, ATTENDANCE_PAGE);
}

export function isAttendanceStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Journal / devices-tab / schedules-tab / QR mutate — HR/admins. */
export function canMutateAttendance(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Marks create/edit/import/copy/bulk/delete — HR/admins. */
export function canMutateMarks(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Resolve problem marks — HR/admins. */
export function canMutateProblems(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Correction matrix batch — HR/admins. */
export function canMutateCorrection(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Locations + location-types CRUD — HR/admins. */
export function canMutateLocations(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
