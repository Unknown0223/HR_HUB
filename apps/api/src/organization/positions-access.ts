/**
 * Pure ACL helpers for /positions (+ /catalog/position-groups tab).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const POSITIONS_PAGE = '/positions';
export const POSITION_GROUPS_PAGE = '/catalog/position-groups';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function positionsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some(
    (g) => covers(g, POSITIONS_PAGE) || covers(g, POSITION_GROUPS_PAGE),
  );
}

export function isPositionsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / import / delete / groups — HR/admins only (managers read-only). */
export function canMutatePositions(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
