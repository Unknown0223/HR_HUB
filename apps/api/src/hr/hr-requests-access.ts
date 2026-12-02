/**
 * Pure ACL helpers for /catalog/hr-requests (/api/hr/change-requests).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const HR_REQUESTS_PAGE = '/catalog/hr-requests';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function hrRequestsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, HR_REQUESTS_PAGE));
}

export function isHrRequestsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / submit / review / cancel / delete — HR/admins only (managers read-only). */
export function canMutateHrRequests(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
