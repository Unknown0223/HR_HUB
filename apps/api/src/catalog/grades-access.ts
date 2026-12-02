/**
 * Pure ACL helpers for /catalog/grades.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const GRADES_PAGE = '/catalog/grades';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function gradesPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, GRADES_PAGE));
}

export function isGradesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Grade CRUD — HR/admins only (managers read-only). */
export function canMutateGrades(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
