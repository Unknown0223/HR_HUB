/**
 * Pure ACL helpers for Заявки / requests nav pages (#42–#47).
 * Managers: page-grant read. Mutate: HR/admins only.
 * Shared /api/hr/requests also used by attendance journal tab.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const ABSENCE_REQUESTS_PAGE = '/catalog/absence-requests';
export const SCHEDULE_CHANGE_REQUESTS_PAGE = '/catalog/schedule-change-requests';
export const ROSTER_CHANGE_REQUESTS_PAGE = '/catalog/roster-change-requests';
export const OVERTIME_REQUESTS_PAGE = '/catalog/overtime-requests';
export const LOCATION_REQUESTS_PAGE = '/catalog/location-requests';
export const INTERNAL_TRIPS_PAGE = '/catalog/internal-trips';
/** Journal requests tab shares /api/hr/requests. */
export const ATTENDANCE_PAGE = '/attendance';
export const ABSENCES_PAGE = '/catalog/absences';
export const HR_REQUESTS_PAGE = '/catalog/hr-requests';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

const EMPLOYEE_REQUEST_PAGES = [
  ABSENCE_REQUESTS_PAGE,
  SCHEDULE_CHANGE_REQUESTS_PAGE,
  ROSTER_CHANGE_REQUESTS_PAGE,
  OVERTIME_REQUESTS_PAGE,
  LOCATION_REQUESTS_PAGE,
  INTERNAL_TRIPS_PAGE,
] as const;

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

function pageAllowed(access: MyAccess, ...pages: string[]): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => pages.some((p) => covers(g, p)));
}

export function absenceRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ABSENCE_REQUESTS_PAGE, ABSENCES_PAGE, ATTENDANCE_PAGE);
}

export function scheduleChangeRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, SCHEDULE_CHANGE_REQUESTS_PAGE, ATTENDANCE_PAGE);
}

export function rosterChangeRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ROSTER_CHANGE_REQUESTS_PAGE, ATTENDANCE_PAGE);
}

export function overtimeRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, OVERTIME_REQUESTS_PAGE, ATTENDANCE_PAGE);
}

export function locationRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, LOCATION_REQUESTS_PAGE, ATTENDANCE_PAGE);
}

export function internalTripsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, INTERNAL_TRIPS_PAGE, ATTENDANCE_PAGE);
}

/** Untyped staff list (attendance journal) — any employee-request page or journal. */
export function anyEmployeeRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ATTENDANCE_PAGE, ...EMPLOYEE_REQUEST_PAGES);
}

/** Map RequestType (or string) → page grant check for /api/hr/requests. */
export function employeeRequestTypePageAllowed(
  access: MyAccess,
  type?: string | null,
): boolean {
  if (!type) return anyEmployeeRequestsPageAllowed(access);
  switch (type) {
    case 'absence':
      return absenceRequestsPageAllowed(access);
    case 'schedule_change':
      return scheduleChangeRequestsPageAllowed(access);
    case 'roster_change':
      return rosterChangeRequestsPageAllowed(access);
    case 'overtime':
      return overtimeRequestsPageAllowed(access);
    case 'location':
      return locationRequestsPageAllowed(access);
    case 'hr_change':
      return pageAllowed(access, HR_REQUESTS_PAGE, ATTENDANCE_PAGE);
    default:
      return anyEmployeeRequestsPageAllowed(access);
  }
}

export function isRequestsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Employee self-service on /api/hr/requests (own rows) — no page grant. */
export function isEmployeeSelfServiceRole(role?: string | null): boolean {
  return role === 'employee';
}

export function canMutateAbsenceRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateScheduleChangeRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateRosterChangeRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateOvertimeRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateLocationRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateInternalTrips(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Staff create/review/bulk/delete on employee-request APIs — HR/admins. */
export function canMutateEmployeeRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
