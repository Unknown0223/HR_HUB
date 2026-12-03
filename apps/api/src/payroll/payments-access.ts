/**
 * Pure ACL helpers for Начисления и выплаты / payments nav pages (#57–#64).
 * Managers: page-grant read. Mutate: HR/admins only.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const ONE_TIME_ACCRUALS_PAGE = '/catalog/one-time-accruals';
export const BONUS_ACCRUALS_PAGE = '/catalog/bonus-accruals';
export const SALES_ACCRUALS_PAGE = '/catalog/sales-accruals';
export const GPH_SERVICES_PAGE = '/catalog/gph-services';
export const SETTLEMENTS_PAGE = '/catalog/settlements';
export const PAYMENT_ORDERS_PAGE = '/catalog/payment-orders';
export const LOANS_PAGE = '/catalog/loans';
export const TRAVEL_EXPENSES_PAGE = '/catalog/travel-expenses';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

/**
 * Match grant to page without parent unlock.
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

export function oneTimeAccrualsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, ONE_TIME_ACCRUALS_PAGE);
}

export function bonusAccrualsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, BONUS_ACCRUALS_PAGE);
}

export function salesAccrualsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, SALES_ACCRUALS_PAGE);
}

export function gphServicesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, GPH_SERVICES_PAGE);
}

export function settlementsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, SETTLEMENTS_PAGE);
}

export function paymentOrdersPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, PAYMENT_ORDERS_PAGE);
}

export function loansPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, LOANS_PAGE);
}

export function travelExpensesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, TRAVEL_EXPENSES_PAGE);
}

export function isPaymentsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

export function canMutateOneTimeAccruals(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateBonusAccruals(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateSalesAccruals(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateGphServices(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateSettlements(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutatePaymentOrders(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateLoans(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateTravelExpenses(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
