/**
 * Pure ACL helpers for Настройки / settings nav (#125+).
 * Dedicated settings/catalog pages: page-grant read. Shared lookups (org, system GET,
 * dictionaries list) stay staff-role; mutate uses page grant where mapped.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const SYSTEM_SETTINGS_PAGE = '/settings?tab=main';
export const QUICKSTART_PAGE = '/settings/quickstart';
export const TENANTS_PAGE = '/tenants';
export const HR_ACCOUNTING_PAGE = '/settings?tab=org';
export const ORGANIZATIONS_PAGE = '/settings/organizations';
export const COUNTRIES_PAGE = '/settings/countries';
export const BANKS_PAGE = '/settings/banks';
export const PAYROLL_CALC_PAGE = '/settings/payroll-calc';
export const ACCOUNT_SETTINGS_PAGE = '/settings/account-settings';
export const ACCRUAL_TYPES_PAGE = '/catalog/accrual-types';
export const DEDUCTION_TYPES_PAGE = '/catalog/deduction-types';
export const ACCOUNT_PAIRS_PAGE = '/catalog/account-pairs';
export const COA_PAGE = '/catalog/coa';
export const CASHBOXES_PAGE = '/catalog/cashboxes';
export const CURRENCIES_PAGE = '/catalog/currencies';
export const AVG_SALARIES_PAGE = '/catalog/avg-salaries';
export const INDICATORS_PAGE = '/catalog/indicators';
export const REPORT_TEMPLATES_PAGE = '/catalog/report-templates';
export const POSITION_TEMPLATES_PAGE = '/catalog/position-templates';
export const FACTS_PAGE = '/catalog/facts';
export const FACT_TYPES_PAGE = '/catalog/fact-types';
export const DYNAMIC_FIELDS_PAGE = '/catalog/dynamic-fields';
export const DYNAMIC_OBJECTS_PAGE = '/catalog/dynamic-objects';
export const DYNAMIC_FACTS_PAGE = '/catalog/dynamic-facts';
export const PHOTOS_PAGE = '/settings/photos';
export const PERSON_DOCS_PAGE = '/settings/person-docs';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const ADMIN = new Set(['platform_admin', 'tenant_admin']);

/** Settings-section dictionary codes → nav href (mutate gate). */
export const SETTINGS_DICT_CODE_PAGES: Record<string, string> = {
  orgs: ORGANIZATIONS_PAGE,
  regions: COUNTRIES_PAGE,
  countries: COUNTRIES_PAGE,
  banks: BANKS_PAGE,
  coa: COA_PAGE,
  cashboxes: CASHBOXES_PAGE,
  currencies: CURRENCIES_PAGE,
  avg_salary: AVG_SALARIES_PAGE,
  indicators: INDICATORS_PAGE,
  indicator_groups: INDICATORS_PAGE,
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

function settingsTabAllowed(access: MyAccess, tab: string): boolean {
  if (access.bypass) return true;
  const want = tab.trim();
  return access.allowed.some((g) => {
    const { path, qs } = normPath(g);
    if (path !== '/settings') return false;
    if (!qs) return want === 'main'; // bare /settings → system
    const params = new URLSearchParams(qs);
    const t = params.get('tab');
    if (!t && want === 'main') return true;
    return t === want;
  });
}

function hrefAllowed(access: MyAccess, href: string): boolean {
  if (access.bypass) return true;
  const { path, qs } = normPath(href);
  if (path === '/settings' && qs) {
    const tab = new URLSearchParams(qs).get('tab');
    if (tab && !new URLSearchParams(qs).get('dict')) {
      return settingsTabAllowed(access, tab);
    }
  }
  return pageOrDeeper(access, path);
}

export function systemSettingsPageAllowed(access: MyAccess): boolean {
  return settingsTabAllowed(access, 'main');
}

/** Employees keep system read; staff need page grant. */
export function systemSettingsReadAllowed(access: MyAccess, role?: string | null): boolean {
  if (access.bypass) return true;
  if (role === 'employee') return true;
  return systemSettingsPageAllowed(access);
}

export function quickstartPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, QUICKSTART_PAGE);
}

export function tenantsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, TENANTS_PAGE);
}

export function hrAccountingPageAllowed(access: MyAccess): boolean {
  return settingsTabAllowed(access, 'org');
}

export function organizationsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ORGANIZATIONS_PAGE);
}

export function countriesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, COUNTRIES_PAGE);
}

export function banksPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, BANKS_PAGE);
}

export function payrollCalcPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, PAYROLL_CALC_PAGE);
}

export function accountSettingsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ACCOUNT_SETTINGS_PAGE);
}

export function accrualTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ACCRUAL_TYPES_PAGE);
}

export function deductionTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, DEDUCTION_TYPES_PAGE);
}

export function accountPairsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ACCOUNT_PAIRS_PAGE);
}

/** Lookups from settlements / payroll-calc keep read without account-pairs grant. */
export function accountPairsReadAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return (
    accountPairsPageAllowed(access) ||
    pageOrDeeper(access, '/catalog/settlements') ||
    pageOrDeeper(access, PAYROLL_CALC_PAGE)
  );
}

export function coaPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, COA_PAGE);
}

export function cashboxesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, CASHBOXES_PAGE);
}

export function currenciesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, CURRENCIES_PAGE);
}

export function avgSalariesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, AVG_SALARIES_PAGE);
}

export function indicatorsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, INDICATORS_PAGE);
}

export function reportTemplatesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, REPORT_TEMPLATES_PAGE);
}

export function positionTemplatesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, POSITION_TEMPLATES_PAGE);
}

export function factsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, FACTS_PAGE);
}

export function factTypesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, FACT_TYPES_PAGE);
}

export function dynamicFieldsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, DYNAMIC_FIELDS_PAGE);
}

export function dynamicObjectsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, DYNAMIC_OBJECTS_PAGE);
}

export function dynamicFactsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, DYNAMIC_FACTS_PAGE);
}

/** dynamic-objects API serves both objects and facts UIs. */
export function dynamicObjectsApiAllowed(access: MyAccess): boolean {
  return dynamicObjectsPageAllowed(access) || dynamicFactsPageAllowed(access);
}

export function photosPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, PHOTOS_PAGE);
}

export function personDocsPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, PERSON_DOCS_PAGE);
}

export function settingsDictMutateRequiresPageGrant(code?: string | null): boolean {
  const c = (code || '').trim();
  return Boolean(c && SETTINGS_DICT_CODE_PAGES[c]);
}

export function settingsDictCodePageAllowed(access: MyAccess, code?: string | null): boolean {
  if (access.bypass) return true;
  const c = (code || '').trim();
  const href = SETTINGS_DICT_CODE_PAGES[c];
  if (!href) return false;
  return hrefAllowed(access, href);
}

export function isSettingsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** HR/admins mutate most settings catalogs; patches for system/payroll often admin-only at @Roles. */
export function canMutateSettingsCatalog(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canMutateSettingsAdmin(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutateQuickstart(role?: string | null): boolean {
  return canMutateSettingsCatalog(role);
}

export function canMutatePersonDocs(role?: string | null): boolean {
  return canMutateSettingsCatalog(role);
}

export function canMutatePhotos(role?: string | null): boolean {
  return canMutateSettingsCatalog(role);
}
