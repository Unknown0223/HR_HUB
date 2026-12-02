/**
 * Pure ACL helpers for /catalog/absences (/api/hr/absences).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const ABSENCES_PAGE = '/catalog/absences';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function absencesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, ABSENCES_PAGE));
}

export function isAbsencesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / post / unpost / cancel / delete — HR/admins only (managers read-only). */
export function canMutateAbsences(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
