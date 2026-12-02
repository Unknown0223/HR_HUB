/**
 * Pure ACL helpers for /catalog/name-changes — tested without Nest DI.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const NAME_CHANGES_PAGE = '/catalog/name-changes';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function nameChangesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, NAME_CHANGES_PAGE));
}

export function isNameChangesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / post / cancel / delete — HR/admins only (managers read-only). */
export function canMutateNameChanges(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
