/**
 * Pure ACL helpers for /divisions (+ /catalog/division-groups tab).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const DIVISIONS_PAGE = '/divisions';
export const DIVISION_GROUPS_PAGE = '/catalog/division-groups';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function divisionsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some(
    (g) => covers(g, DIVISIONS_PAGE) || covers(g, DIVISION_GROUPS_PAGE),
  );
}

export function isDivisionsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / import / delete / groups — HR/admins only (managers read-only). */
export function canMutateDivisions(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
