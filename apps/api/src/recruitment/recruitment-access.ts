/**
 * Pure ACL helpers for Подбор: applications, candidates, vacancies, recruitment-analytics — tested without Nest DI.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const CANDIDATES_PAGE = '/catalog/candidates';
export const APPLICATIONS_PAGE = '/catalog/applications';
export const VACANCIES_PAGE = '/catalog/vacancies';
export const RECRUITMENT_ANALYTICS_PAGE = '/catalog/recruitment-analytics';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

function pageAllowed(access: MyAccess, page: string): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, page));
}

/** Кандидаты и заявки — одни записи: грант любой из двух страниц открывает обе. */
export function candidatesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, CANDIDATES_PAGE) || pageAllowed(access, APPLICATIONS_PAGE);
}

/** Заявки list: own grant, or the existing candidates grant (same records). */
export function applicationsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, APPLICATIONS_PAGE) || pageAllowed(access, CANDIDATES_PAGE);
}

export function vacanciesPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, VACANCIES_PAGE);
}

export function recruitmentAnalyticsPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, RECRUITMENT_ANALYTICS_PAGE);
}

/** Meta / shared lookups when any Подбор screen is open. */
export function anyRecruitmentPageAllowed(access: MyAccess): boolean {
  return (
    candidatesPageAllowed(access) ||
    applicationsPageAllowed(access) ||
    vacanciesPageAllowed(access) ||
    recruitmentAnalyticsPageAllowed(access)
  );
}

/** Vacancy list for filters on candidates / analytics. */
export function canReadVacancyCatalog(access: MyAccess): boolean {
  return anyRecruitmentPageAllowed(access);
}

export function isRecruitmentStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / hire / delete — HR and admins (managers read-only). */
export function canMutateRecruitment(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Managers see funnel without direct contact details. */
export function redactCandidatePii<T extends Record<string, unknown>>(
  row: T,
  role?: string | null,
): T {
  if (canMutateRecruitment(role)) return row;
  return {
    ...row,
    phone: null,
    email: null,
    telegramUserId: null,
    answers: null,
    aiSummary: null,
    aiReasoning: null,
  };
}

export function redactCandidateList<T extends Record<string, unknown>>(
  rows: T[],
  role?: string | null,
): T[] {
  if (canMutateRecruitment(role)) return rows;
  return rows.map((r) => redactCandidatePii(r, role));
}