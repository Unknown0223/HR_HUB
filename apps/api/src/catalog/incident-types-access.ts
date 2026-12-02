/**
 * Pure ACL helpers for /catalog/incident-types.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const INCIDENT_TYPES_PAGE = '/catalog/incident-types';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function incidentTypesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, INCIDENT_TYPES_PAGE));
}

export function isIncidentTypesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Type CRUD — HR/admins only (managers read-only). */
export function canMutateIncidentTypes(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
