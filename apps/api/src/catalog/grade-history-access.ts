/**
 * Pure ACL helpers for /catalog/grade-history (+ recommendations sub-page).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const GRADE_HISTORY_PAGE = '/catalog/grade-history';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function gradeHistoryPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, GRADE_HISTORY_PAGE));
}

export function isGradeHistoryStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Fill / create / post / delete — HR/admins only (managers read-only). */
export function canMutateGradeHistory(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
