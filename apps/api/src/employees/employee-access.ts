/**
 * Pure ACL helpers for the Employees section — tested without Nest DI.
 */

const STAFF_ROLES = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN_ROLES = new Set(['platform_admin', 'tenant_admin', 'hr']);

/** Tenant-wide report settings must not be editable by managers. */
export function canMutateTenantEmployeeReportSettings(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN_ROLES.has(role));
}

/** HR/admin write actions (create, import, dismiss, bank, …). */
export function canMutateEmployees(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN_ROLES.has(role));
}

export function isEmployeesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF_ROLES.has(role));
}

/**
 * Employees may only open their own card; staff roles keep list/detail access.
 */
export function employeeMayViewCard(opts: {
  role?: string | null;
  viewerEmployeeId?: string | null;
  targetEmployeeId: string;
}): boolean {
  if (isEmployeesStaffRole(opts.role)) return true;
  if (opts.role !== 'employee') return false;
  return Boolean(opts.viewerEmployeeId && opts.viewerEmployeeId === opts.targetEmployeeId);
}

/**
 * Google Form ingest: empty EMPLOYEE_FORM_INGEST_KEY is closed unless explicitly opted in.
 */
export function ingestOpenWithoutKey(allowInsecureFlag: string | undefined | null): boolean {
  const v = (allowInsecureFlag ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}
