/**
 * Pure ACL helpers for Графики работы / schedules nav pages (#36–#41).
 * Managers: page-grant read. Mutate: HR/admins only.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const WORK_SCHEDULES_PAGE = '/catalog/work-schedules';
/** Journal schedules tab shares /api/attendance/schedules. */
export const ATTENDANCE_PAGE = '/attendance';
export const PRODUCTION_CALENDARS_PAGE = '/catalog/production-calendars';
export const SCHEDULE_OVERRIDES_PAGE = '/catalog/schedule-overrides';
export const POSITION_SCHEDULES_PAGE = '/catalog/position-schedules';
export const ROSTERS_PAGE = '/catalog/rosters';
export const SCHEDULE_SHIFTS_PAGE = '/catalog/schedule-shifts';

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

/** Dedicated work-schedules page or attendance journal schedules tab. */
export function workSchedulesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, WORK_SCHEDULES_PAGE, ATTENDANCE_PAGE);
}

export function productionCalendarsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, PRODUCTION_CALENDARS_PAGE);
}

export function scheduleOverridesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, SCHEDULE_OVERRIDES_PAGE);
}

export function positionSchedulesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, POSITION_SCHEDULES_PAGE);
}

export function rostersPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ROSTERS_PAGE);
}

export function scheduleShiftsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, SCHEDULE_SHIFTS_PAGE);
}

export function isSchedulesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

export function canMutateWorkSchedules(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateProductionCalendars(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateScheduleOverrides(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutatePositionSchedules(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateRosters(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateScheduleShifts(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
