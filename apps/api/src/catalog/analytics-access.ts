/**
 * Pure ACL helpers for Аналитика nav pages (#71–#75).
 * Managers: page-grant read. Mutate (if any): HR/admins only.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const DIVISION_STATS_PAGE = '/catalog/division-stats';
export const YEAR_SUMMARY_PAGE = '/catalog/year-summary';
export const DISMISSAL_ANALYTICS_PAGE = '/catalog/dismissal-analytics';
export const TURNOVER_PAGE = '/offboarding/turnover';
export const PERSONNEL_CHANGES_PAGE = '/catalog/personnel-changes';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function pageAllowed(access: MyAccess, ...pages: string[]): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => {
    const grant = g.split('?')[0].replace(/\/+$/, '');
    return pages.some((p) => {
      const page = p.replace(/\/+$/, '');
      return grant === page || grant.startsWith(`${page}/`);
    });
  });
}

export function divisionStatsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, DIVISION_STATS_PAGE);
}

export function yearSummaryPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, YEAR_SUMMARY_PAGE);
}

export function dismissalAnalyticsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, DISMISSAL_ANALYTICS_PAGE);
}

/** Turnover page, and the existing dismissal-analytics grant, both open the overview and the manager matrix. */
export function turnoverPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, TURNOVER_PAGE, DISMISSAL_ANALYTICS_PAGE);
}

/** Base page and `?groupBy=position` (Кадровые перемещения) share this grant path. */
export function personnelChangesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, PERSONNEL_CHANGES_PAGE);
}

export function isAnalyticsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

export function canMutateAnalytics(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
