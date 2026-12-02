/**
 * Pure ACL helpers for /catalog/tariff-groups.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const TARIFF_GROUPS_PAGE = '/catalog/tariff-groups';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function tariffGroupsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, TARIFF_GROUPS_PAGE));
}

export function isTariffGroupsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Tariff group CRUD — HR/admins only (managers read-only). */
export function canMutateTariffGroups(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
