/**
 * Pure ACL helpers for /catalog/career-paths (+ /catalog/career-steps alias).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const CAREER_PATHS_PAGE = '/catalog/career-paths';
export const CAREER_STEPS_PAGE = '/catalog/career-steps';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function careerPathsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some(
    (g) => covers(g, CAREER_PATHS_PAGE) || covers(g, CAREER_STEPS_PAGE),
  );
}

export function isCareerPathsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Career path / steps CRUD — HR/admins only (managers read-only). */
export function canMutateCareerPaths(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
