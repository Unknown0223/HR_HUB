/**
 * Pure ACL helpers for /catalog/incidents.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const INCIDENTS_PAGE = '/catalog/incidents';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function incidentsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, INCIDENTS_PAGE));
}

export function isIncidentsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / investigate / resolve / close / delete — HR/admins only. */
export function canMutateIncidents(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
