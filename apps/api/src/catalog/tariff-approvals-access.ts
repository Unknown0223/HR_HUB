/**
 * Pure ACL helpers for /catalog/tariff-approvals.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const TARIFF_APPROVALS_PAGE = '/catalog/tariff-approvals';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function tariffApprovalsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, TARIFF_APPROVALS_PAGE));
}

export function isTariffApprovalsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Approve / post / reject / bulk — HR/admins only (managers read-only). */
export function canMutateTariffApprovals(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
