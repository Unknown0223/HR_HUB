/**
 * Pure ACL helpers for /catalog/relatives — tested without Nest DI.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const RELATIVES_PAGE = '/catalog/relatives';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function relativesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, RELATIVES_PAGE));
}

export function isRelativesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / delete — HR/admins only (managers read-only). */
export function canMutateRelatives(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}