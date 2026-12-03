/**
 * Pure ACL helpers for Справочники / dictionaries nav (#102+).
 * Catalog-backed pages: full page-grant read. Settings dict items: mutate needs page grant
 * (GET listDictionaries stays HR/manager lookup for forms; employees are role-denied).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const DOCUMENT_TYPES_PAGE = '/catalog/document-types';
export const HIRE_DOCUMENT_EXCEPTIONS_PAGE = '/catalog/hire-document-exceptions';
export const DISMISSAL_REASONS_PAGE = '/catalog/dismissal-reasons';
export const EMPLOYMENT_SOURCES_PAGE = '/catalog/employment-sources';
export const NATIONALITY_PAGE = '/catalog/nationality';
export const EDUCATION_TYPES_PAGE = '/catalog/education-types';
export const INSTITUTIONS_PAGE = '/catalog/institutions';
export const SPECIALTIES_PAGE = '/catalog/specialties';
export const ABSENCE_TYPES_PAGE = '/catalog/absence-types';
export const TIME_TYPES_PAGE = '/catalog/time-types';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const ADMIN = new Set(['platform_admin', 'tenant_admin']);

/** Dictionary code → nav href (catalog or settings?tab=…&dict=…). */
export const DICT_CODE_PAGES: Record<string, string> = {
  doc_types: DOCUMENT_TYPES_PAGE,
  employment_sources: EMPLOYMENT_SOURCES_PAGE,
  nationality: NATIONALITY_PAGE,
  edu: EDUCATION_TYPES_PAGE,
  institutions: INSTITUTIONS_PAGE,
  specialties: SPECIALTIES_PAGE,
  labor_functions: '/settings?tab=dictionaries&dict=labor_functions',
  certificates: '/settings?tab=dictionaries&dict=certificates',
  kinship: '/settings?tab=dictionaries&dict=kinship',
  marital: '/settings?tab=dictionaries&dict=marital',
  tenure: '/settings?tab=dictionaries&dict=tenure',
  awards: '/settings?tab=dictionaries&dict=awards',
  science: '/settings?tab=dictionaries&dict=science',
  languages: '/settings?tab=dictionaries&dict=languages',
  lang_levels: '/settings?tab=dictionaries&dict=lang_levels',
  inventory_types: '/settings?tab=dictionaries&dict=inventory_types',
  inventory: '/settings?tab=dictionaries&dict=inventory',
  cars: '/settings?tab=dictionaries&dict=cars',
  trip_reasons: '/settings?tab=extra&dict=trip_reasons',
  sick_reasons: '/settings?tab=extra&dict=sick_reasons',
};

function normPath(href: string): { path: string; qs: string } {
  const raw = (href.split('#')[0] || '/').replace(/\/+$/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path: path || '/', qs };
}

function pathOnly(href: string): string {
  return normPath(href).path;
}

function pageOrDeeper(access: MyAccess, page: string): boolean {
  if (access.bypass) return true;
  const p = pathOnly(page);
  return access.allowed.some((g) => {
    const grant = pathOnly(g);
    return grant === p || grant.startsWith(`${p}/`);
  });
}

function settingsDictAllowed(access: MyAccess, tab: string, dict: string): boolean {
  if (access.bypass) return true;
  const wantTab = tab.trim();
  const wantDict = dict.trim();
  return access.allowed.some((g) => {
    const { path, qs } = normPath(g);
    if (path !== '/settings' || !qs) return false;
    const params = new URLSearchParams(qs);
    return params.get('tab') === wantTab && params.get('dict') === wantDict;
  });
}

function hrefAllowed(access: MyAccess, href: string): boolean {
  if (access.bypass) return true;
  const { path, qs } = normPath(href);
  if (path === '/settings' && qs) {
    const params = new URLSearchParams(qs);
    const tab = params.get('tab') || '';
    const dict = params.get('dict') || '';
    if (dict) return settingsDictAllowed(access, tab, dict);
  }
  return pageOrDeeper(access, path);
}

export function documentTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, DOCUMENT_TYPES_PAGE);
}

export function hireDocumentExceptionsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, HIRE_DOCUMENT_EXCEPTIONS_PAGE);
}

export function dismissalReasonsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, DISMISSAL_REASONS_PAGE);
}

export function employmentSourcesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, EMPLOYMENT_SOURCES_PAGE);
}

export function nationalityPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, NATIONALITY_PAGE);
}

export function educationTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, EDUCATION_TYPES_PAGE);
}

export function institutionsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, INSTITUTIONS_PAGE);
}

export function specialtiesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, SPECIALTIES_PAGE);
}

export function absenceTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ABSENCE_TYPES_PAGE);
}

export function timeTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, TIME_TYPES_PAGE);
}

/** Codes owned by the Справочники nav — mutate requires that page grant. */
export function dictMutateRequiresPageGrant(code?: string | null): boolean {
  const c = (code || '').trim();
  return Boolean(c && DICT_CODE_PAGES[c]);
}

/** True if user may mutate items of this dictionary code (nav page grant). */
export function dictCodePageAllowed(access: MyAccess, code?: string | null): boolean {
  if (access.bypass) return true;
  const c = (code || '').trim();
  if (!c) return false;
  const href = DICT_CODE_PAGES[c];
  if (!href) return false;
  return hrefAllowed(access, href);
}

export function isDictionariesStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

export function canMutateDictionaries(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canDeleteDictionaryItems(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutateHireDocumentExceptions(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateAbsenceTypes(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateDismissalReasons(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateTimeTypes(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
