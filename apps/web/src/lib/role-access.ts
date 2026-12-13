/**
 * Role-access helpers — sidebar / page gating from TenantSetting.extras.roleAccess.
 * Grant keys look like `/employees::*`, `/divisions?tab=divisions::*`.
 */

import { attestationHrefAllowed } from './attestation-nav';
import { learningHrefAllowed } from './learning-nav';
import { NAV_SECTIONS } from './nav-registry';
import { REPORTS } from './reports-registry';

/** Hub grants that must not unlock the module pages nested under them. */
const EXACT_GRANTS = new Set(['/access']);

/** Stored grant keys of pages that moved; the old key keeps opening the new page. */
const MOVED_GRANTS: Record<string, string> = {
  '/catalog/access-grants': '/access/employees',
};

/** Rewrites grant keys (`<href>::<action>`) of moved pages to the current href. */
export function migrateMovedGrantKeys(
  byRole: Record<string, Record<string, boolean>>,
): Record<string, Record<string, boolean>> {
  const out: Record<string, Record<string, boolean>> = {};
  for (const [role, keys] of Object.entries(byRole)) {
    const next: Record<string, boolean> = {};
    for (const [key, on] of Object.entries(keys || {})) {
      const sep = key.lastIndexOf('::');
      const href = sep < 0 ? key : key.slice(0, sep);
      const moved = MOVED_GRANTS[href];
      const k = moved ? `${moved}${sep < 0 ? '' : key.slice(sep)}` : key;
      next[k] = Boolean(next[k]) || Boolean(on);
    }
    out[role] = next;
  }
  return out;
}

export type MyAccess = {
  bypass: boolean;
  /** Allowed page hrefs (without `::*` suffix) */
  allowed: string[];
};

export function isAccessBypassRole(role?: string | null) {
  return role === 'tenant_admin' || role === 'platform_admin';
}

/** Roles that may call GET /api/dashboard/overview|stats. */
const DASHBOARD_API_ROLES = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);

export function canUseDashboardApi(role?: string | null) {
  return Boolean(role && DASHBOARD_API_ROLES.has(role));
}

/** Create/import/dismiss and other HR write actions on /employees. */
const EMPLOYEE_MUTATE_ROLES = new Set(['platform_admin', 'tenant_admin', 'hr']);

export function canMutateEmployees(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Raise rules + decisions on /tenure (managers never write). */
export function canMutateTenure(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Обучение — курсы, назначения, сертификаты, расписание (HR/admins). */
export function canMutateLearning(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Аттестация — экзамены, назначение, проверка, импорт (HR/admins). */
export function canMutateAttestation(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Назначения обучения — HR/admins only. */
export function canMutateLearningAssignments(role?: string | null) {
  return canMutateLearning(role);
}

/** Прогресс обучения — HR, admins, managers. */
export function canReadLearningProgressPage(role?: string | null) {
  return (
    role === 'platform_admin' ||
    role === 'tenant_admin' ||
    role === 'hr' ||
    role === 'manager'
  );
}

/** Физические лица create/edit/bulk — HR/admins; managers read-only. */
export function canMutatePersons(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Договоры ГПХ create/edit/lifecycle — HR/admins; managers read-only. */
export function canMutateGphContracts(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Каталог родственников create/edit/delete — HR/admins; managers read-only. */
export function canMutateRelatives(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Подбор: кандидаты, вакансии, этапы — HR/admins; managers read-only. */
export function canMutateRecruitment(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Кадровые документы / переводы — HR/admins; managers read-only. */
export function canMutateHrDocuments(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Кадровые переводы — same mutate ACL as HR documents. */
export function canMutateTransfers(role?: string | null) {
  return canMutateHrDocuments(role);
}

/** Изменения имени create/post/cancel — HR/admins; managers read-only. */
export function canMutateNameChanges(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Изменения оплаты труда create/post/cancel — HR/admins; managers read-only. */
export function canMutateWageChanges(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Заявки на кадровые изменения — HR/admins; managers read-only. */
export function canMutateHrRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Отсутствия create/post/cancel — HR/admins; managers read-only. */
export function canMutateAbsences(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Обходные листы — HR/admins; managers read-only. */
export function canMutateClearanceSheets(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Шаблоны обходных листов — HR/admins; managers read-only. */
export function canMutateClearanceTemplates(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Инциденты lifecycle — HR/admins; managers read-only. */
export function canMutateIncidents(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Типы инцидента — HR/admins; managers read-only. */
export function canMutateIncidentTypes(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Подразделения / группы — HR/admins; managers read-only. */
export function canMutateDivisions(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Должности / группы — HR/admins; managers read-only. */
export function canMutatePositions(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Разряды — HR/admins; managers read-only. */
export function canMutateGrades(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Повышение разрядов — HR/admins; managers read-only. */
export function canMutateGradeHistory(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Тарифные группы — HR/admins; managers read-only. */
export function canMutateTariffGroups(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Утверждения тарифных групп — HR/admins; managers read-only. */
export function canMutateTariffApprovals(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Карьерный путь — HR/admins; managers read-only. */
export function canMutateCareerPaths(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Журнал посещаемости (mark-absents и т.п.) — HR/admins; managers read-only. */
export function canMutateAttendance(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Отметки create/edit/import/copy/bulk — HR/admins; managers read-only. */
export function canMutateMarks(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Проблемные отметки resolve — HR/admins; managers read-only. */
export function canMutateProblems(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Корректировка табеля batch — HR/admins; managers read-only. */
export function canMutateCorrection(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Локации / типы локаций — HR/admins; managers read-only. */
export function canMutateLocations(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Графики работы — HR/admins; managers read-only. */
export function canMutateWorkSchedules(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Производственные календари — HR/admins; managers read-only. */
export function canMutateProductionCalendars(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Индивидуальные графики — HR/admins; managers read-only. */
export function canMutateScheduleOverrides(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Индивидуальные графики для позиций — HR/admins; managers read-only. */
export function canMutatePositionSchedules(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Расписания — HR/admins; managers read-only. */
export function canMutateRosters(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Список смен расписания — HR/admins; managers read-only. */
export function canMutateScheduleShifts(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Запросы на отсутствие — HR/admins; managers read-only. */
export function canMutateAbsenceRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Запросы на изменение графика — HR/admins; managers read-only. */
export function canMutateScheduleChangeRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Запросы на изменение расписания — HR/admins; managers read-only. */
export function canMutateRosterChangeRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Запросы на сверхурочные — HR/admins; managers read-only. */
export function canMutateOvertimeRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Запросы на локацию — HR/admins; managers read-only. */
export function canMutateLocationRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Внутренние командировки — HR/admins; managers read-only. */
export function canMutateInternalTrips(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Периоды и авансы — HR/admins; managers read-only. */
export function canMutatePayroll(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Заявки на аванс — HR/admins; managers read-only. */
export function canMutateAdvanceRequests(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Табель — HR/admins; managers read-only. */
export function canMutateTimesheets(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Все начисления — HR/admins; managers read-only. */
export function canMutateAccruals(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Ведомость — HR/admins; managers read-only. */
export function canMutateVedomost(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Ручные операции — HR/admins; managers read-only. */
export function canMutateManual(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Политики штрафов — HR/admins; managers read-only. */
export function canMutateFinePolicies(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Политика доплат — HR/admins; managers read-only. */
export function canMutateAllowancePolicies(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Проценты от продаж — HR/admins; managers read-only. */
export function canMutateSalesPolicies(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Разовые начисления — HR/admins; managers read-only. */
export function canMutateOneTimeAccruals(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Бонусные начисления — HR/admins; managers read-only. */
export function canMutateBonusAccruals(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Начисления процентов от продаж — HR/admins; managers read-only. */
export function canMutateSalesAccruals(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Услуги договора ГПХ — HR/admins; managers read-only. */
export function canMutateGphServices(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Взаиморасчеты — HR/admins; managers read-only. */
export function canMutateSettlements(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Поручения — HR/admins; managers read-only. */
export function canMutatePaymentOrders(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Займы — HR/admins; managers read-only. */
export function canMutateLoans(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Авансовый отчет по командировке — HR/admins; managers read-only. */
export function canMutateTravelExpenses(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Отчёты settings / privileged mutate — HR/admins; managers read+export with page grant. */
export function canMutateReports(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Аналитика privileged mutate — HR/admins; managers read with page grant. */
export function canMutateAnalytics(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Доступы сотрудников — HR/admins; managers read with page grant. */
export function canMutateAccessGrants(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Пользователи / права ролей mutate — tenant/platform admins only. */
export function canMutateUsersAdmin(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** Мобильные учётные записи — HR/admins; managers read with page grant. */
export function canMutateMobileAccess(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Устройства / удалённое управление — HR/admins; managers read with page grant. */
export function canMutateDevices(role?: string | null) {
  return Boolean(role && EMPLOYEE_MUTATE_ROLES.has(role));
}

/** Связь с офисом (pairing / clear sessions) — admins only. */
export function canMutateDeviceLink(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** ARTIX / IIKO / Billz / stub integrations mutate — admins only. */
export function canMutateIntegrations(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** Новости create — HR/admins + managers. */
export function canMutateNews(role?: string | null) {
  return (
    role === 'platform_admin' ||
    role === 'tenant_admin' ||
    role === 'hr' ||
    role === 'manager'
  );
}

/** Новости delete — HR/admins. */
export function canMutateNewsDelete(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

/** Рассылки — HR/admins. */
export function canMutateBroadcasts(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

/** Обратная связь (staff) — HR/admins. */
export function canMutateFeedback(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

/** Заявки Telegram — HR/admins. */
export function canMutateJoinRequests(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

/** Telegram webhook setup — admins. */
export function canMutateTelegramAdmin(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** Видео-отметка settings — admins; staff assign — HR/admins. */
export function canMutatePunchVideoSettings(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

export function canMutatePunchVideoStaff(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

/** SMTP — admins. */
export function canMutateSmtp(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** Справочники / settings dictionary items — HR/admins (managers read-only). */
export function canMutateDictionaries(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

export function canDeleteDictionaryItems(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

export function canMutateHireDocumentExceptions(role?: string | null) {
  return canMutateDictionaries(role);
}

export function canMutateAbsenceTypes(role?: string | null) {
  return canMutateDictionaries(role);
}

export function canMutateDismissalReasons(role?: string | null) {
  return canMutateDictionaries(role);
}

export function canMutateTimeTypes(role?: string | null) {
  return canMutateDictionaries(role);
}

/** Настройки — catalog builders / HR mutates; system patches often admin-only. */
export function canMutateSettingsCatalog(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

export function canMutateSettingsAdmin(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

export function canMutateQuickstart(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutatePersonDocs(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutatePhotos(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateAccrualTypes(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateDeductionTypes(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateAccountPairs(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateReportTemplates(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutatePositionTemplates(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateFacts(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateFactTypes(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateDynamicFields(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

export function canMutateDynamicObjects(role?: string | null) {
  return canMutateSettingsCatalog(role);
}

/** AI provider credentials — admins only. */
export function canMutateAiProviders(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** Bitrix webhook test/sync — portal credential, admins only. */
export function canOperateTenureBitrix(role?: string | null) {
  return role === 'platform_admin' || role === 'tenant_admin';
}

/** Post-login / ACL-fallback home: employees must not land on /dashboard (API 403). */
export function homeHrefForRole(role?: string | null, allowed: string[] = []) {
  if (canUseDashboardApi(role)) {
    if (isAccessBypassRole(role)) return '/dashboard';
    const hasDash = allowed.some((h) => {
      const path = (h.split('?')[0] || '').replace(/\/+$/, '') || '/';
      return path === '/dashboard' || path.startsWith('/dashboard/');
    });
    // Empty allowed ≈ roleAccess not configured (API bypass); otherwise require grant.
    if (hasDash || allowed.length === 0) return '/dashboard';
  }
  const first = allowed.find((h) => {
    const path = h.split('?')[0];
    return path && path !== '/' && path !== '/dashboard';
  });
  return first?.split('?')[0] || '/ai-assistant';
}

function learningGrantAllowed(pathname: string, authRole?: string | null): boolean {
  if (pathname.startsWith('/attestation')) return attestationHrefAllowed(pathname, authRole);
  if (!pathname.startsWith('/learning')) return true;
  return learningHrefAllowed(pathname, authRole);
}

/** True if current location is covered by an allowed grant href. */
export function isHrefAllowed(
  pathname: string,
  search: string,
  allowed: string[],
  bypass: boolean,
  authRole?: string | null,
): boolean {
  if (!learningGrantAllowed(pathname, authRole)) return false;
  if (bypass) return true;
  // Fallback landing so a locked user is never stuck on a blank shell.
  if (pathname === '/dashboard' || pathname === '/') return true;
  // Applications table reads the same candidate records as the funnel.
  if (pathname === '/catalog/applications' && allowed.some((h) => h.split('?')[0] === '/catalog/candidates')) {
    return true;
  }
  if (pathname === '/catalog/candidates' && allowed.some((h) => h.split('?')[0] === '/catalog/applications')) {
    return true;
  }
  // Current HR grant for dismissal analytics also opens the turnover page.
  if (pathname === '/offboarding/turnover' && allowed.some((h) => h.split('?')[0] === '/catalog/dismissal-analytics')) {
    return true;
  }
  // The old Кадровые перемещения grant is the same personnel-changes page.
  if (
    pathname === '/catalog/personnel-changes' &&
    allowed.some((h) => h.split('?')[0] === '/catalog/personnel-changes')
  ) {
    return true;
  }

  const qs = search.startsWith('?') ? search.slice(1) : search;
  const have = new URLSearchParams(qs);

  for (const href of allowed.flatMap((h) => (MOVED_GRANTS[h] ? [h, MOVED_GRANTS[h]] : [h]))) {
    const [path, wantQs] = href.split('?');
    const nested = path !== '/' && !EXACT_GRANTS.has(path) && pathname.startsWith(path + '/');
    if (pathname !== path && !nested) continue;
    if (!wantQs) return learningGrantAllowed(pathname, authRole);
    const want = new URLSearchParams(wantQs);
    let ok = true;
    for (const [k, v] of want.entries()) {
      if (have.get(k) !== v) {
        ok = false;
        break;
      }
    }
    if (ok) return learningGrantAllowed(pathname, authRole);
  }
  return (
    reportHubAllowed(pathname, have, allowed, authRole) ||
    accessHubAllowed(pathname, allowed, authRole)
  );
}

/** The /access overview opens for anyone granted at least one page of the access section. */
function accessHubAllowed(pathname: string, allowed: string[], authRole?: string | null) {
  if (pathname !== '/access') return false;
  const section = NAV_SECTIONS.find((s) => s.id === 'access');
  return (section?.groups ?? []).some((g) =>
    g.items.some((i) => {
      if (i.href === '/access') return false;
      const [path, qs] = i.href.split('?');
      return isHrefAllowed(path, qs ? `?${qs}` : '', allowed, false, authRole);
    }),
  );
}

/**
 * The /reports hub (and its `?category=` views) opens for anyone granted at least one
 * report in scope; the hub itself lists only the granted reports. Quick-report tabs
 * (`?tab=`) still need the `/reports` grant.
 */
function reportHubAllowed(
  pathname: string,
  have: URLSearchParams,
  allowed: string[],
  authRole?: string | null,
) {
  if (pathname !== '/reports' || have.has('tab')) return false;
  const category = have.get('category');
  return REPORTS.some((r) => {
    if (r.category === 'quick' || (category && r.category !== category)) return false;
    const [path, qs] = r.href.split('?');
    return isHrefAllowed(path, qs ? `?${qs}` : '', allowed, false, authRole);
  });
}

export function filterNavItems<T extends { href: string; platformOnly?: boolean }>(
  items: T[],
  access: MyAccess | null,
  authRole?: string | null,
): T[] {
  return filterMegaItems(
    items.map((i) => ({ ...i, badge: i.platformOnly ? 'platform' : undefined })),
    access,
    authRole,
  );
}

export function filterMegaItems<T extends { href: string; badge?: string }>(
  items: T[],
  access: MyAccess | null,
  authRole?: string | null,
): T[] {
  return items.filter((i) => {
    if (i.badge === 'platform' && authRole !== 'platform_admin') return false;
    if (!learningHrefAllowed(i.href, authRole)) return false;
    if (!attestationHrefAllowed(i.href, authRole)) return false;
    if (!access || access.bypass) return true;
    return isHrefAllowed(
      i.href.split('?')[0],
      i.href.includes('?') ? `?${i.href.split('?')[1]}` : '',
      access.allowed,
      false,
      authRole,
    );
  });
}
