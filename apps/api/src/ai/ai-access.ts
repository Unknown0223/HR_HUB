/**
 * Page grants (TenantSetting.extras.roleAccess) are enforced only by the web UI, so the
 * assistant enforces them itself: an API call or data tool is allowed only if the user
 * may open a page that uses it.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

/** Endpoints every signed-in user may use (their own profile, notifications, team kiosk). */
const ALWAYS = ['me', 'notifications', 'team'];

const FIXED_ALWAYS_PATHS: Record<string, string[]> = {
  dashboard: ['/dashboard'],
};

const FIXED: Record<string, string[]> = {
  employees: ['/employees', '/catalog/persons'],
  persons: ['/catalog/persons', '/employees'],
  'employee-form': ['/employees'],
  'mobile-accounts': ['/settings/mobile-access', '/employees'],
  organization: ['/divisions', '/positions', '/catalog/locations'],
  attendance: ['/attendance', '/dashboard'],
  tracking: ['/attendance'],
  'advance-requests': ['/payroll/advance-requests'],
  recruitment: ['/catalog/vacancies', '/catalog/applications', '/catalog/candidates', '/catalog/recruitment-analytics'],
  news: ['/news'],
  feedback: ['/feedback'],
  broadcasts: ['/broadcasts'],
  reports: ['/reports'],
  settings: ['/settings'],
  users: ['/settings/users'],
  access: ['/access'],
  tenure: ['/tenure'],
  'hire-document-exceptions': ['/catalog/hire-document-exceptions'],
};

/** Page prefixes that justify a call to `apiPath` (`/api/...`), or 'always'. */
export function pagesForApi(apiPath: string): string[] | 'always' {
  const segs = apiPath.split('/').filter(Boolean).slice(1);
  const [first, second] = segs;
  if (!first) return [];
  if (first === 'me' && second === 'learning') {
    const third = segs[2];
    if (third === 'certificates') return ['/learning/my-certificates'];
    if (third === 'schedule') return ['/learning/my-schedule'];
    if (third === 'files') return ['/learning/my-courses', '/learning/my-certificates'];
    return ['/learning/my-courses'];
  }
  if (first === 'me' && second === 'attestation') return ['/attestation/my'];
  if (ALWAYS.includes(first)) return 'always';
  if (first === 'learning') {
    if (second === 'progress') return ['/learning/progress'];
    if (second === 'students' || second === 'assignments') return ['/learning/students'];
    if (second === 'certificates' || second === 'certificate-settings') return ['/learning/certificates'];
    if (second === 'schedule') return ['/learning/schedule'];
    return ['/learning/courses'];
  }
  if (first === 'attestation') {
    if (second === 'assign') return ['/attestation/assign'];
    if (second === 'results') return ['/attestation/results'];
    return ['/attestation/exams'];
  }
  if (FIXED_ALWAYS_PATHS[first]) return FIXED_ALWAYS_PATHS[first];
  if (first === 'recruitment') {
    if (second === 'analytics') return ['/catalog/recruitment-analytics'];
    if (second === 'candidates') return ['/catalog/applications', '/catalog/candidates'];
    if (second === 'vacancies' || second === 'career-token' || second === 'default-questions') {
      return FIXED.recruitment;
    }
    if (second === 'meta') return FIXED.recruitment;
    return FIXED.recruitment;
  }
  if (first === 'catalog') {
    if (second === 'analytics') return ['/catalog/dismissal-analytics', '/offboarding/turnover', '/catalog/year-summary', '/catalog/division-stats', '/reports'];
    if (second === 'reports') return ['/reports'];
    return second ? [`/catalog/${second}`, '/reports'] : ['/catalog'];
  }
  if (first === 'hr') return second ? [`/catalog/${second}`] : [];
  if (first === 'payroll') return second ? [`/payroll/${second}`, `/catalog/${second}`, '/payroll'] : ['/payroll'];
  return FIXED[first] ?? [];
}

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  return g === prefix || g.startsWith(`${prefix}/`) || prefix.startsWith(`${g}/`);
}

export function pageAllowed(access: MyAccess, prefixes: string[] | 'always'): boolean {
  if (access.bypass || prefixes === 'always') return true;
  return prefixes.some((p) => access.allowed.some((g) => covers(g, p)));
}

export function apiAllowed(access: MyAccess, apiPath: string): boolean {
  return pageAllowed(access, pagesForApi(apiPath));
}

/** UI + API must both require the AI assistant page grant (bypass roles excepted). */
export const AI_PAGE = '/ai-assistant';

export function aiPageAllowed(access: MyAccess): boolean {
  return pageAllowed(access, [AI_PAGE]);
}

/** Unattended write mode — only HR/admins, never managers/employees. */
export function canAutoApproveAi(role?: string | null): boolean {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

/** Pages behind each analytics tool; the tool is offered only if one of them is open. */
export const TOOL_PAGES: Record<string, string[] | 'always'> = {
  list_divisions: ['/divisions', '/employees'],
  headcount_snapshot: ['/employees'],
  find_employees: ['/employees'],
  attendance_today: ['/attendance', '/dashboard'],
  attendance_period: ['/attendance', '/reports'],
  hires_dismissals: ['/employees', '/catalog/dismissal-analytics', '/catalog/personnel-changes'],
  manager_turnover: ['/catalog/dismissal-analytics', '/offboarding/turnover'],
  year_summary: ['/catalog/year-summary'],
  recruitment_funnel: ['/catalog/recruitment-analytics'],
  tenure_overview: ['/tenure'],
  payroll_summary: ['/payroll'],
};
