/**
 * Pure ACL helpers for Зарплата / payroll nav pages (#48–#56).
 * Managers: page-grant read. Mutate: HR/admins only.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const PAYROLL_PAGE = '/payroll';
export const ADVANCE_REQUESTS_PAGE = '/payroll/advance-requests';
export const TIMESHEETS_PAGE = '/payroll/timesheets';
export const ACCRUALS_PAGE = '/payroll/accruals';
export const VEDOMOST_PAGE = '/payroll/vedomost';
export const MANUAL_PAGE = '/payroll/manual';
export const FINE_POLICIES_PAGE = '/payroll/fine-policies';
export const ALLOWANCE_POLICIES_PAGE = '/payroll/allowance-policies';
export const SALES_POLICIES_PAGE = '/catalog/sales-policies';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

/**
 * Match grant to page without parent unlock: /payroll must not open /payroll/timesheets.
 * Grant equals page, or is a deeper path under that page.
 */
function pageAllowed(access: MyAccess, ...pages: string[]): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => {
    const grant = g.split('?')[0].replace(/\/+$/, '');
    return pages.some((p) => {
      const page = p.replace(/\/+$/, '');
      return grant === page || grant.startsWith(`${page}/`);
    });
  });
}

/** Периоды и авансы hub — exact /payroll (nested pages have their own grants). */
export function payrollPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => {
    const path = g.split('?')[0].replace(/\/+$/, '');
    return path === PAYROLL_PAGE;
  });
}

export function advanceRequestsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ADVANCE_REQUESTS_PAGE);
}

export function timesheetsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, TIMESHEETS_PAGE);
}

export function accrualsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ACCRUALS_PAGE);
}

export function vedomostPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, VEDOMOST_PAGE);
}

export function manualPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, MANUAL_PAGE);
}

export function finePoliciesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, FINE_POLICIES_PAGE);
}

export function allowancePoliciesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ALLOWANCE_POLICIES_PAGE);
}

export function salesPoliciesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, SALES_POLICIES_PAGE);
}

export function isPayrollStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

export function canMutatePayroll(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateAdvanceRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateTimesheets(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateAccruals(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateVedomost(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateManual(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateFinePolicies(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateAllowancePolicies(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateSalesPolicies(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
