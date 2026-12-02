/**
 * Pure ACL helpers for /catalog/clearance-templates.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const CLEARANCE_TEMPLATES_PAGE = '/catalog/clearance-templates';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function clearanceTemplatesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, CLEARANCE_TEMPLATES_PAGE));
}

export function isClearanceTemplatesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Template CRUD + items — HR/admins only (managers read-only). */
export function canMutateClearanceTemplates(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
