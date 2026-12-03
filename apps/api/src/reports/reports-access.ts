/**
 * Pure ACL helpers for Отчёты / reports nav pages (#65–#70).
 * Quick-report APIs (`/api/reports/*`) need exact `/reports` or `/reports?tab=*`.
 * Category hub tabs open client-side when any in-category report is granted.
 * Mutate (report settings): HR/admins only.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const REPORTS_PAGE = '/reports';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function normPath(href: string): { path: string; qs: string } {
  const raw = href.replace(/\/+$/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path: path || '/', qs };
}

/**
 * Quick reports + hub grant: exact `/reports` or `/reports?tab=…`.
 * `/reports?category=…` alone must NOT unlock quick APIs.
 */
export function reportsQuickPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => {
    const { path, qs } = normPath(g);
    if (path !== REPORTS_PAGE) return false;
    if (!qs) return true;
    return new URLSearchParams(qs).has('tab');
  });
}

/** Sidebar category item `/reports?category=X` — own grant or any deeper `/reports` grant with that category. */
export function reportsCategoryPageAllowed(access: MyAccess, category: string): boolean {
  if (access.bypass) return true;
  const want = category.trim();
  if (!want) return false;
  return access.allowed.some((g) => {
    const { path, qs } = normPath(g);
    if (path !== REPORTS_PAGE) return false;
    if (!qs) return false;
    return new URLSearchParams(qs).get('category') === want;
  });
}

/** Any reports-section page grant (hub, tab, category) or a concrete `/catalog/reports/*` report. */
export function reportsSectionPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => {
    const { path } = normPath(g);
    return path === REPORTS_PAGE || path === '/catalog/reports' || path.startsWith('/catalog/reports/');
  });
}

export function isReportsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

export function canMutateReports(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
