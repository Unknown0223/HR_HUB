import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { sendExcelAttachment } from '../common/excel';
import { excelImportMulterOptions } from '../common/excel-import';
import { CatalogService } from './catalog.service';
import { IncidentsCatalogService } from './incidents-catalog.service';
import { SettingsService } from '../settings/settings.service';
import {
  canMutateGphContracts,
  gphContractsPageAllowed,
  isGphContractsStaffRole,
} from './gph-contracts-access';
import {
  canMutateNameChanges,
  isNameChangesStaffRole,
  nameChangesPageAllowed,
} from './name-changes-access';
import {
  canMutateRelatives,
  isRelativesStaffRole,
  relativesPageAllowed,
} from './relatives-access';
import {
  canMutateWageChanges,
  isWageChangesStaffRole,
  wageChangesPageAllowed,
} from './wage-changes-access';
import {
  canMutateClearanceSheets,
  clearanceSheetsPageAllowed,
  isClearanceSheetsStaffRole,
} from './clearance-sheets-access';
import {
  canMutateClearanceTemplates,
  clearanceTemplatesPageAllowed,
  isClearanceTemplatesStaffRole,
} from './clearance-templates-access';
import {
  canMutateIncidents,
  incidentsPageAllowed,
  isIncidentsStaffRole,
} from './incidents-access';
import {
  canMutateIncidentTypes,
  incidentTypesPageAllowed,
  isIncidentTypesStaffRole,
} from './incident-types-access';
import {
  canMutateGrades,
  gradesPageAllowed,
  isGradesStaffRole,
} from './grades-access';
import {
  canMutateGradeHistory,
  gradeHistoryPageAllowed,
  isGradeHistoryStaffRole,
} from './grade-history-access';
import {
  canMutateTariffGroups,
  isTariffGroupsStaffRole,
  tariffGroupsPageAllowed,
} from './tariff-groups-access';
import {
  canMutateTariffApprovals,
  isTariffApprovalsStaffRole,
  tariffApprovalsPageAllowed,
} from './tariff-approvals-access';
import {
  canMutateCareerPaths,
  careerPathsPageAllowed,
  isCareerPathsStaffRole,
} from './career-paths-access';
import {
  canMutateDivisions,
  divisionsPageAllowed,
  isDivisionsStaffRole,
} from '../organization/divisions-access';
import {
  canMutatePositions,
  isPositionsStaffRole,
  positionsPageAllowed,
} from '../organization/positions-access';
import {
  canMutateLocations,
  isAttendanceStaffRole,
  locationsPageAllowed,
} from '../attendance/attendance-access';
import {
  canMutatePositionSchedules,
  canMutateRosters,
  canMutateScheduleOverrides,
  canMutateScheduleShifts,
  isSchedulesStaffRole,
  positionSchedulesPageAllowed,
  rostersPageAllowed,
  scheduleOverridesPageAllowed,
  scheduleShiftsPageAllowed,
} from './schedules-access';
import {
  canMutateSalesPolicies,
  isPayrollStaffRole,
  salesPoliciesPageAllowed,
} from '../payroll/payroll-access';
import {
  bonusAccrualsPageAllowed,
  canMutateBonusAccruals,
  canMutateGphServices,
  canMutateLoans,
  canMutatePaymentOrders,
  canMutateSalesAccruals,
  canMutateSettlements,
  canMutateTravelExpenses,
  gphServicesPageAllowed,
  isPaymentsStaffRole,
  loansPageAllowed,
  paymentOrdersPageAllowed,
  salesAccrualsPageAllowed,
  settlementsPageAllowed,
  travelExpensesPageAllowed,
} from '../payroll/payments-access';
import {
  dismissalAnalyticsPageAllowed,
  turnoverPageAllowed,
  divisionStatsPageAllowed,
  personnelChangesPageAllowed,
  yearSummaryPageAllowed,
  type MyAccess as AnalyticsMyAccess,
} from './analytics-access';
import {
  canMutateDismissalReasons,
  canMutateTimeTypes,
  dismissalReasonsPageAllowed,
  isDictionariesStaffRole,
  timeTypesPageAllowed,
} from '../access/dictionaries-access';
import {
  accountPairsPageAllowed,
  accountPairsReadAllowed,
  accrualTypesPageAllowed,
  canMutateSettingsCatalog,
  deductionTypesPageAllowed,
  dynamicFieldsPageAllowed,
  dynamicObjectsApiAllowed,
  factTypesPageAllowed,
  factsPageAllowed,
  isSettingsStaffRole,
  positionTemplatesPageAllowed,
  reportTemplatesPageAllowed,
} from '../access/settings-access';

const PAGE_HARDENED = new Set([
  'gph-contracts',
  'relatives',
  'name-changes',
  'wage-changes',
  'clearance-sheets',
  'clearance-templates',
  'incidents',
  'incident-types',
  'division-groups',
  'position-groups',
  'grades',
  'grade-history',
  'grade-recommendations',
  'tariff-groups',
  'tariff-approvals',
  'career-paths',
  'career-steps',
  'location-types',
  'schedule-overrides',
  'position-schedules',
  'rosters',
  'schedule-shifts',
  'sales-policies',
  'gph-services',
  'bonus-accruals',
  'sales-accruals',
  'settlements',
  'payment-orders',
  'loans',
  'travel-expenses',
  'dismissal-reasons',
  'time-types',
  'accrual-types',
  'deduction-types',
  'account-pairs',
  'report-templates',
  'position-templates',
  'facts',
  'fact-types',
  'dynamic-fields',
  'dynamic-objects',
]);

@ApiTags('catalog')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly incidents: IncidentsCatalogService,
    private readonly settings: SettingsService,
  ) {}

  private pageDeny(resource: string): string {
    if (resource === 'gph-contracts') return 'Нет доступа к разделу «Договор ГПХ»';
    if (resource === 'name-changes') return 'Нет доступа к разделу «Изменения имени»';
    if (resource === 'wage-changes') return 'Нет доступа к разделу «Изменения оплаты труда»';
    if (resource === 'relatives') return 'Нет доступа к разделу «Родственники»';
    if (resource === 'clearance-sheets') return 'Нет доступа к разделу «Обходные листы»';
    if (resource === 'clearance-templates') {
      return 'Нет доступа к разделу «Шаблоны обходных листов»';
    }
    if (resource === 'incidents') return 'Нет доступа к разделу «Инциденты»';
    if (resource === 'incident-types') return 'Нет доступа к разделу «Типы инцидента»';
    if (resource === 'division-groups') return 'Нет доступа к разделу «Подразделения»';
    if (resource === 'position-groups') return 'Нет доступа к разделу «Должности»';
    if (resource === 'grades') return 'Нет доступа к разделу «Разряды»';
    if (resource === 'grade-history' || resource === 'grade-recommendations') {
      return 'Нет доступа к разделу «Повышение разрядов»';
    }
    if (resource === 'tariff-groups') return 'Нет доступа к разделу «Тарифные группы»';
    if (resource === 'tariff-approvals') {
      return 'Нет доступа к разделу «Утверждения тарифных групп»';
    }
    if (resource === 'career-paths' || resource === 'career-steps') {
      return 'Нет доступа к разделу «Карьерный путь»';
    }
    if (resource === 'location-types') return 'Нет доступа к разделу «Локации»';
    if (resource === 'schedule-overrides') {
      return 'Нет доступа к разделу «Индивидуальные графики»';
    }
    if (resource === 'position-schedules') {
      return 'Нет доступа к разделу «Индивидуальные графики для позиций»';
    }
    if (resource === 'rosters') return 'Нет доступа к разделу «Расписания»';
    if (resource === 'schedule-shifts') {
      return 'Нет доступа к разделу «Список смен расписания»';
    }
    if (resource === 'sales-policies') {
      return 'Нет доступа к разделу «Проценты от продаж»';
    }
    if (resource === 'gph-services') {
      return 'Нет доступа к разделу «Список услуг договора ГПХ»';
    }
    if (resource === 'bonus-accruals') {
      return 'Нет доступа к разделу «Бонусные начисления»';
    }
    if (resource === 'sales-accruals') {
      return 'Нет доступа к разделу «Начисления процентов от продаж»';
    }
    if (resource === 'settlements') {
      return 'Нет доступа к разделу «Взаиморасчеты»';
    }
    if (resource === 'payment-orders') {
      return 'Нет доступа к разделу «Поручения»';
    }
    if (resource === 'loans') {
      return 'Нет доступа к разделу «Займы»';
    }
    if (resource === 'travel-expenses') {
      return 'Нет доступа к разделу «Авансовый отчет по командировке»';
    }
    if (resource === 'dismissal-reasons') {
      return 'Нет доступа к разделу «Причины увольнения»';
    }
    if (resource === 'time-types') {
      return 'Нет доступа к разделу «Виды рабочего времени»';
    }
    if (resource === 'accrual-types') return 'Нет доступа к разделу «Виды начислений»';
    if (resource === 'deduction-types') return 'Нет доступа к разделу «Виды удержаний»';
    if (resource === 'account-pairs') return 'Нет доступа к разделу «Парные счета»';
    if (resource === 'report-templates') return 'Нет доступа к разделу «Шаблоны отчетов»';
    if (resource === 'position-templates') {
      return 'Нет доступа к разделу «Шаблоны должностей»';
    }
    if (resource === 'facts') return 'Нет доступа к разделу «Факты»';
    if (resource === 'fact-types') return 'Нет доступа к разделу «Типы фактов»';
    if (resource === 'dynamic-fields') {
      return 'Нет доступа к разделу «Динамические поля»';
    }
    if (resource === 'dynamic-objects') {
      return 'Нет доступа к разделу «Объекты» / «Факты (метаданные)»';
    }
    return 'Нет доступа к разделу';
  }

  private mutateDeny(resource: string): string {
    if (resource === 'gph-contracts') {
      return 'Недостаточно прав для изменения договоров ГПХ';
    }
    if (resource === 'name-changes') {
      return 'Недостаточно прав для изменения имени';
    }
    if (resource === 'wage-changes') {
      return 'Недостаточно прав для изменения оплаты труда';
    }
    if (resource === 'relatives') {
      return 'Недостаточно прав для изменения родственников';
    }
    if (resource === 'clearance-sheets') {
      return 'Недостаточно прав для изменения обходных листов';
    }
    if (resource === 'clearance-templates') {
      return 'Недостаточно прав для изменения шаблонов обходных листов';
    }
    if (resource === 'incidents') {
      return 'Недостаточно прав для изменения инцидентов';
    }
    if (resource === 'incident-types') {
      return 'Недостаточно прав для изменения типов инцидента';
    }
    if (resource === 'division-groups') {
      return 'Недостаточно прав для изменения подразделений';
    }
    if (resource === 'position-groups') {
      return 'Недостаточно прав для изменения должностей';
    }
    if (resource === 'grades') {
      return 'Недостаточно прав для изменения разрядов';
    }
    if (resource === 'grade-history' || resource === 'grade-recommendations') {
      return 'Недостаточно прав для изменения повышений разрядов';
    }
    if (resource === 'tariff-groups') {
      return 'Недостаточно прав для изменения тарифных групп';
    }
    if (resource === 'tariff-approvals') {
      return 'Недостаточно прав для изменения утверждений тарифных групп';
    }
    if (resource === 'career-paths' || resource === 'career-steps') {
      return 'Недостаточно прав для изменения карьерного пути';
    }
    if (resource === 'location-types') {
      return 'Недостаточно прав для изменения типов локаций';
    }
    if (resource === 'schedule-overrides') {
      return 'Недостаточно прав для изменения индивидуальных графиков';
    }
    if (resource === 'position-schedules') {
      return 'Недостаточно прав для изменения индивидуальных графиков для позиций';
    }
    if (resource === 'rosters') {
      return 'Недостаточно прав для изменения расписаний';
    }
    if (resource === 'schedule-shifts') {
      return 'Недостаточно прав для изменения смен расписания';
    }
    if (resource === 'sales-policies') {
      return 'Недостаточно прав для изменения процентов от продаж';
    }
    if (resource === 'gph-services') {
      return 'Недостаточно прав для изменения услуг договора ГПХ';
    }
    if (resource === 'bonus-accruals') {
      return 'Недостаточно прав для изменения бонусных начислений';
    }
    if (resource === 'sales-accruals') {
      return 'Недостаточно прав для изменения начислений процентов от продаж';
    }
    if (resource === 'settlements') {
      return 'Недостаточно прав для изменения взаиморасчетов';
    }
    if (resource === 'payment-orders') {
      return 'Недостаточно прав для изменения поручений';
    }
    if (resource === 'loans') {
      return 'Недостаточно прав для изменения займов';
    }
    if (resource === 'travel-expenses') {
      return 'Недостаточно прав для изменения авансовых отчетов по командировке';
    }
    if (resource === 'dismissal-reasons') {
      return 'Недостаточно прав для изменения причин увольнения';
    }
    if (resource === 'time-types') {
      return 'Недостаточно прав для изменения видов рабочего времени';
    }
    if (
      resource === 'accrual-types' ||
      resource === 'deduction-types' ||
      resource === 'account-pairs' ||
      resource === 'report-templates' ||
      resource === 'position-templates' ||
      resource === 'facts' ||
      resource === 'fact-types' ||
      resource === 'dynamic-fields' ||
      resource === 'dynamic-objects'
    ) {
      return 'Недостаточно прав для изменения настроек каталога';
    }
    return 'Недостаточно прав для изменения';
  }

  private staffRoleOk(resource: string, role?: string | null): boolean {
    if (resource === 'gph-contracts') return isGphContractsStaffRole(role);
    if (resource === 'name-changes') return isNameChangesStaffRole(role);
    if (resource === 'wage-changes') return isWageChangesStaffRole(role);
    if (resource === 'relatives') return isRelativesStaffRole(role);
    if (resource === 'clearance-sheets') return isClearanceSheetsStaffRole(role);
    if (resource === 'clearance-templates') return isClearanceTemplatesStaffRole(role);
    if (resource === 'incidents') return isIncidentsStaffRole(role);
    if (resource === 'incident-types') return isIncidentTypesStaffRole(role);
    if (resource === 'division-groups') return isDivisionsStaffRole(role);
    if (resource === 'position-groups') return isPositionsStaffRole(role);
    if (resource === 'grades') return isGradesStaffRole(role);
    if (resource === 'grade-history' || resource === 'grade-recommendations') {
      return isGradeHistoryStaffRole(role);
    }
    if (resource === 'tariff-groups') return isTariffGroupsStaffRole(role);
    if (resource === 'tariff-approvals') return isTariffApprovalsStaffRole(role);
    if (resource === 'career-paths' || resource === 'career-steps') {
      return isCareerPathsStaffRole(role);
    }
    if (resource === 'location-types') return isAttendanceStaffRole(role);
    if (
      resource === 'schedule-overrides' ||
      resource === 'position-schedules' ||
      resource === 'rosters' ||
      resource === 'schedule-shifts'
    ) {
      return isSchedulesStaffRole(role);
    }
    if (resource === 'sales-policies') return isPayrollStaffRole(role);
    if (
      resource === 'gph-services' ||
      resource === 'bonus-accruals' ||
      resource === 'sales-accruals' ||
      resource === 'settlements' ||
      resource === 'payment-orders' ||
      resource === 'loans' ||
      resource === 'travel-expenses'
    ) {
      return isPaymentsStaffRole(role);
    }
    if (resource === 'dismissal-reasons' || resource === 'time-types') {
      return isDictionariesStaffRole(role);
    }
    if (
      resource === 'accrual-types' ||
      resource === 'deduction-types' ||
      resource === 'account-pairs' ||
      resource === 'report-templates' ||
      resource === 'position-templates' ||
      resource === 'facts' ||
      resource === 'fact-types' ||
      resource === 'dynamic-fields' ||
      resource === 'dynamic-objects'
    ) {
      return isSettingsStaffRole(role);
    }
    return true;
  }

  private pageAllowedFor(resource: string, access: { bypass: boolean; allowed: string[] }): boolean {
    if (resource === 'gph-contracts') return gphContractsPageAllowed(access);
    if (resource === 'name-changes') return nameChangesPageAllowed(access);
    if (resource === 'wage-changes') return wageChangesPageAllowed(access);
    if (resource === 'relatives') return relativesPageAllowed(access);
    if (resource === 'clearance-sheets') return clearanceSheetsPageAllowed(access);
    if (resource === 'clearance-templates') return clearanceTemplatesPageAllowed(access);
    if (resource === 'incidents') return incidentsPageAllowed(access);
    if (resource === 'incident-types') return incidentTypesPageAllowed(access);
    if (resource === 'division-groups') return divisionsPageAllowed(access);
    if (resource === 'position-groups') return positionsPageAllowed(access);
    if (resource === 'grades') return gradesPageAllowed(access);
    if (resource === 'grade-history' || resource === 'grade-recommendations') {
      return gradeHistoryPageAllowed(access);
    }
    if (resource === 'tariff-groups') return tariffGroupsPageAllowed(access);
    if (resource === 'tariff-approvals') return tariffApprovalsPageAllowed(access);
    if (resource === 'career-paths' || resource === 'career-steps') {
      return careerPathsPageAllowed(access);
    }
    if (resource === 'location-types') return locationsPageAllowed(access);
    if (resource === 'schedule-overrides') return scheduleOverridesPageAllowed(access);
    if (resource === 'position-schedules') return positionSchedulesPageAllowed(access);
    if (resource === 'rosters') return rostersPageAllowed(access);
    if (resource === 'schedule-shifts') return scheduleShiftsPageAllowed(access);
    if (resource === 'sales-policies') return salesPoliciesPageAllowed(access);
    if (resource === 'gph-services') return gphServicesPageAllowed(access);
    if (resource === 'bonus-accruals') return bonusAccrualsPageAllowed(access);
    if (resource === 'sales-accruals') return salesAccrualsPageAllowed(access);
    if (resource === 'settlements') return settlementsPageAllowed(access);
    if (resource === 'payment-orders') return paymentOrdersPageAllowed(access);
    if (resource === 'loans') return loansPageAllowed(access);
    if (resource === 'travel-expenses') return travelExpensesPageAllowed(access);
    if (resource === 'dismissal-reasons') return dismissalReasonsPageAllowed(access);
    if (resource === 'time-types') return timeTypesPageAllowed(access);
    if (resource === 'accrual-types') return accrualTypesPageAllowed(access);
    if (resource === 'deduction-types') return deductionTypesPageAllowed(access);
    if (resource === 'account-pairs') return accountPairsPageAllowed(access);
    if (resource === 'report-templates') return reportTemplatesPageAllowed(access);
    if (resource === 'position-templates') return positionTemplatesPageAllowed(access);
    if (resource === 'facts') return factsPageAllowed(access);
    if (resource === 'fact-types') return factTypesPageAllowed(access);
    if (resource === 'dynamic-fields') return dynamicFieldsPageAllowed(access);
    if (resource === 'dynamic-objects') return dynamicObjectsApiAllowed(access);
    return true;
  }

  private canMutateResource(resource: string, role?: string | null): boolean {
    if (resource === 'gph-contracts') return canMutateGphContracts(role);
    if (resource === 'name-changes') return canMutateNameChanges(role);
    if (resource === 'wage-changes') return canMutateWageChanges(role);
    if (resource === 'relatives') return canMutateRelatives(role);
    if (resource === 'clearance-sheets') return canMutateClearanceSheets(role);
    if (resource === 'clearance-templates') return canMutateClearanceTemplates(role);
    if (resource === 'incidents') return canMutateIncidents(role);
    if (resource === 'incident-types') return canMutateIncidentTypes(role);
    if (resource === 'division-groups') return canMutateDivisions(role);
    if (resource === 'position-groups') return canMutatePositions(role);
    if (resource === 'grades') return canMutateGrades(role);
    if (resource === 'grade-history' || resource === 'grade-recommendations') {
      return canMutateGradeHistory(role);
    }
    if (resource === 'tariff-groups') return canMutateTariffGroups(role);
    if (resource === 'tariff-approvals') return canMutateTariffApprovals(role);
    if (resource === 'career-paths' || resource === 'career-steps') {
      return canMutateCareerPaths(role);
    }
    if (resource === 'location-types') return canMutateLocations(role);
    if (resource === 'schedule-overrides') return canMutateScheduleOverrides(role);
    if (resource === 'position-schedules') return canMutatePositionSchedules(role);
    if (resource === 'rosters') return canMutateRosters(role);
    if (resource === 'schedule-shifts') return canMutateScheduleShifts(role);
    if (resource === 'sales-policies') return canMutateSalesPolicies(role);
    if (resource === 'gph-services') return canMutateGphServices(role);
    if (resource === 'bonus-accruals') return canMutateBonusAccruals(role);
    if (resource === 'sales-accruals') return canMutateSalesAccruals(role);
    if (resource === 'settlements') return canMutateSettlements(role);
    if (resource === 'payment-orders') return canMutatePaymentOrders(role);
    if (resource === 'loans') return canMutateLoans(role);
    if (resource === 'travel-expenses') return canMutateTravelExpenses(role);
    if (resource === 'dismissal-reasons') return canMutateDismissalReasons(role);
    if (resource === 'time-types') return canMutateTimeTypes(role);
    if (
      resource === 'accrual-types' ||
      resource === 'deduction-types' ||
      resource === 'account-pairs' ||
      resource === 'report-templates' ||
      resource === 'position-templates' ||
      resource === 'facts' ||
      resource === 'fact-types' ||
      resource === 'dynamic-fields' ||
      resource === 'dynamic-objects'
    ) {
      return canMutateSettingsCatalog(role);
    }
    return true;
  }

  private async requireHardenedPage(
    tenantId: string,
    user: AuthUser,
    resource: string,
    opts?: { write?: boolean },
  ): Promise<void> {
    if (!PAGE_HARDENED.has(resource)) return;
    if (!this.staffRoleOk(resource, user.role)) {
      throw new ForbiddenException(this.pageDeny(resource));
    }
    let access;
    try {
      access = await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException('Не удалось проверить права доступа. Повторите позже.');
    }
    const allowed =
      resource === 'account-pairs' && !opts?.write
        ? accountPairsReadAllowed(access)
        : this.pageAllowedFor(resource, access);
    if (!allowed) {
      throw new ForbiddenException(this.pageDeny(resource));
    }
  }

  private requireHardenedMutate(user: AuthUser, resource: string): void {
    if (!PAGE_HARDENED.has(resource)) return;
    if (!this.canMutateResource(resource, user.role)) {
      throw new ForbiddenException(this.mutateDeny(resource));
    }
  }

  private async guardHardenedRead(
    t: string | null,
    user: AuthUser,
    resource: string,
  ): Promise<string> {
    const tenantId = this.catalog.requireTenant(t);
    await this.requireHardenedPage(tenantId, user, resource);
    this.catalog.assertReadable(resource, user.role);
    return tenantId;
  }

  private async guardHardenedWrite(
    t: string | null,
    user: AuthUser,
    resource: string,
  ): Promise<string> {
    const tenantId = this.catalog.requireTenant(t);
    await this.requireHardenedPage(tenantId, user, resource, { write: true });
    this.requireHardenedMutate(user, resource);
    return tenantId;
  }

  private async requireAnalyticsPage(
    t: string | null,
    user: AuthUser,
    allowed: (access: AnalyticsMyAccess) => boolean,
    deny: string,
  ): Promise<string> {
    const tenantId = this.catalog.requireTenant(t);
    let access: AnalyticsMyAccess;
    try {
      access = await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!allowed(access)) {
      throw new ForbiddenException(deny);
    }
    return tenantId;
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get('resources')
  resources() {
    return this.catalog.listResources();
  }

  // —— Analytics / reports (before :resource to avoid conflict) ——

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/division-stats')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionGroupId', required: false })
  @ApiQuery({ name: 'scheduleId', required: false })
  @ApiQuery({ name: 'q', required: false })
  async divisionStats(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionGroupId') divisionGroupId?: string,
    @Query('scheduleId') scheduleId?: string,
    @Query('q') q?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      divisionStatsPageAllowed,
      'Нет доступа к разделу «Статистика работы подразделений»',
    );
    return this.catalog.divisionWorkDashboard(tenantId, {
      from,
      to,
      divisionGroupId,
      scheduleId,
      q,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/year-summary')
  async yearSummary(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      yearSummaryPageAllowed,
      'Нет доступа к разделу «Итоги года»',
    );
    return this.catalog.yearSummary(
      tenantId,
      year ? Number(year) : new Date().getFullYear(),
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/year-summary-dashboard')
  @ApiQuery({ name: 'year', required: false })
  async yearSummaryDashboard(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      yearSummaryPageAllowed,
      'Нет доступа к разделу «Итоги года»',
    );
    return this.catalog.yearSummaryDashboard(
      tenantId,
      year ? Number(year) : undefined,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/staffing')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'positionId', required: false })
  staffing(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionId') divisionId?: string,
    @Query('positionId') positionId?: string,
  ) {
    return this.catalog.staffingReport(this.catalog.requireTenant(t), {
      date,
      divisionId,
      positionId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/gender')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'reportType', required: false })
  @ApiQuery({ name: 'ranges', required: false })
  @ApiQuery({ name: 'gradeId', required: false })
  @ApiQuery({ name: 'educationType', required: false })
  gender(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionId') divisionId?: string,
    @Query('reportType') reportType?: string,
    @Query('ranges') ranges?: string,
    @Query('gradeId') gradeId?: string,
    @Query('educationType') educationType?: string,
  ) {
    return this.catalog.genderReport(this.catalog.requireTenant(t), {
      date,
      divisionId,
      reportType,
      ranges,
      gradeId,
      educationType,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/movement-divisions')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  movementDivisions(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionId') divisionId?: string,
    @Query('divisionIds') divisionIds?: string,
  ) {
    return this.catalog.movementDivisionsReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds: divisionIds || divisionId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/movement-staff')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'kinds', required: false })
  @ApiQuery({ name: 'divisionGroupId', required: false })
  @ApiQuery({ name: 'positionGroupId', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  movementStaff(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('kinds') kinds?: string,
    @Query('divisionGroupId') divisionGroupId?: string,
    @Query('positionGroupId') positionGroupId?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.catalog.movementStaffReport(this.catalog.requireTenant(t), {
      from,
      to,
      kinds,
      divisionGroupId,
      positionGroupId,
      divisionIds,
      positionIds,
      employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/dismissals-by-reason')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'keyEmployee', required: false })
  @ApiQuery({ name: 'basisType', required: false })
  async dismissalsByReason(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('keyEmployee') keyEmployee?: string,
    @Query('basisType') basisType?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      dismissalAnalyticsPageAllowed,
      'Нет доступа к разделу «Причины увольнений»',
    );
    return this.catalog.dismissalsByReason(tenantId, {
      from,
      to,
      divisionIds,
      keyEmployee,
      basisType,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/dismissals-by-division')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async dismissalsByDivision(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      dismissalAnalyticsPageAllowed,
      'Нет доступа к разделу «Причины увольнений»',
    );
    return this.catalog.dismissalsByDivision(tenantId, { from, to });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/dismissal-dashboard')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async dismissalDashboard(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      dismissalAnalyticsPageAllowed,
      'Нет доступа к разделу «Причины увольнений»',
    );
    return this.catalog.dismissalDashboard(tenantId, from, to);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/manager-turnover')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  async managerTurnover(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('divisionId', new ParseUUIDPipe({ optional: true })) divisionId?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      turnoverPageAllowed,
      'Нет доступа к разделу «Текучесть кадров»',
    );
    return this.catalog.managerTurnoverMatrix(tenantId, {
      year: year ? Number(year) : undefined,
      divisionId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/turnover-overview')
  @ApiQuery({ name: 'period', required: false })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'day', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'regionId', required: false })
  @ApiQuery({ name: 'managerId', required: false })
  async turnoverOverview(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('period') period?: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('day') day?: string,
    @Query('divisionId', new ParseUUIDPipe({ optional: true })) divisionId?: string,
    @Query('regionId', new ParseUUIDPipe({ optional: true })) regionId?: string,
    @Query('managerId') managerId?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      turnoverPageAllowed,
      'Нет доступа к разделу «Текучесть кадров»',
    );
    const manager =
      managerId && managerId !== 'none' && !/^[0-9a-f-]{36}$/i.test(managerId) ? undefined : managerId;
    return this.catalog.turnoverOverview(tenantId, {
      period,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      day: day ? Number(day) : undefined,
      divisionId,
      regionId,
      managerId: manager,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/personnel-changes')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'groupBy', required: false })
  async personnelChanges(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('groupBy') groupBy?: string,
  ) {
    const tenantId = await this.requireAnalyticsPage(
      t,
      user,
      personnelChangesPageAllowed,
      'Нет доступа к разделу «Кадровые изменения»',
    );
    return this.catalog.personnelChangesDashboard(tenantId, {
      year: year ? Number(year) : undefined,
      groupBy: groupBy === 'position' ? 'position' : 'division',
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/grades')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'filterByDept', required: false })
  grades(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('filterByDept') filterByDept?: string,
  ) {
    return this.catalog.gradeReport(this.catalog.requireTenant(t), {
      date,
      divisionIds,
      positionIds,
      employeeIds,
      filterByDept,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/grade-changes')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  gradeChanges(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.catalog.gradeChangeReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/vacancies')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionGroupIds', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionGroupIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'staffGroups', required: false })
  vacancies(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionGroupIds') divisionGroupIds?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionGroupIds') positionGroupIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('staffGroups') staffGroups?: string,
  ) {
    return this.catalog.vacancyReport(this.catalog.requireTenant(t), {
      date,
      divisionGroupIds,
      divisionIds,
      positionGroupIds,
      positionIds,
      staffGroups,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/candidates')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'personType', required: false })
  @ApiQuery({ name: 'employmentSource', required: false })
  @ApiQuery({ name: 'gender', required: false })
  candidates(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('positionIds') positionIds?: string,
    @Query('personType') personType?: string,
    @Query('employmentSource') employmentSource?: string,
    @Query('gender') gender?: string,
  ) {
    return this.catalog.candidateReport(this.catalog.requireTenant(t), {
      from,
      to,
      positionIds,
      personType,
      employmentSource,
      gender,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/tenure')
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'yearsFrom', required: false })
  @ApiQuery({ name: 'yearsTo', required: false })
  @ApiQuery({ name: 'rules', required: false })
  tenure(
    @CurrentTenant() t: string | null,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('yearsFrom') yearsFrom?: string,
    @Query('yearsTo') yearsTo?: string,
    @Query('rules') rules?: string,
  ) {
    return this.catalog.tenureReport(this.catalog.requireTenant(t), {
      divisionIds,
      positionIds,
      employeeIds,
      yearsFrom,
      yearsTo,
      rules,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/relatives')
  relatives(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('relations') relations?: string,
    @Query('gender') gender?: string,
    @Query('ageFrom') ageFrom?: string,
    @Query('ageTo') ageTo?: string,
    @Query('showHidden') showHidden?: string,
  ) {
    return this.catalog.relativesReport(this.catalog.requireTenant(t), {
      date,
      divisionIds,
      positionIds,
      employeeIds,
      relations,
      gender,
      ageFrom,
      ageTo,
      showHidden,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/access')
  access(
    @CurrentTenant() t: string | null,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('withoutAccess') withoutAccess?: string,
  ) {
    return this.catalog.accessReport(this.catalog.requireTenant(t), {
      divisionIds,
      positionIds,
      employeeIds,
      withoutAccess,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/distance')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  distance(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.distanceReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/shifts')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'startTime', required: false })
  @ApiQuery({ name: 'endTime', required: false })
  shifts(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.shiftReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      startTime,
      endTime,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/time-types')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'locationIds', required: false })
  timeTypes(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('locationIds') locationIds?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.timeTypesReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      locationIds,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/schedule-plan')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  schedulePlan(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
  ) {
    return this.catalog.schedulePlanReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/employees')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'divisionGroupIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'scheduleIds', required: false })
  @ApiQuery({ name: 'educationType', required: false })
  @ApiQuery({ name: 'filterByDept', required: false })
  employees(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('divisionGroupIds') divisionGroupIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('scheduleIds') scheduleIds?: string,
    @Query('educationType') educationType?: string,
    @Query('filterByDept') filterByDept?: string,
  ) {
    return this.catalog.employmentReport(this.catalog.requireTenant(t), {
      date,
      divisionIds,
      divisionGroupIds,
      positionIds,
      employeeIds,
      scheduleIds,
      educationType,
      filterByDept,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/occupancy')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'positionGroupIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'staffGroups', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'groupBy', required: false })
  @ApiQuery({ name: 'positionType', required: false })
  occupancy(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('positionGroupIds') positionGroupIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('staffGroups') staffGroups?: string,
    @Query('groupBy') groupBy?: string,
    @Query('positionType') positionType?: string,
  ) {
    return this.catalog.occupancyReport(this.catalog.requireTenant(t), {
      date,
      positionGroupIds,
      positionIds,
      staffGroups,
      divisionIds,
      groupBy,
      positionType,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/penalties')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'filterByDept', required: false })
  penalties(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('filterByDept') filterByDept?: string,
  ) {
    return this.catalog.penaltiesReport(this.catalog.requireTenant(t), {
      from,
      to,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      divisionIds,
      positionIds,
      employeeIds,
      filterByDept,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/one-time')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'kind', required: false, description: 'accrual | deduction | both' })
  oneTime(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('kind') kind?: string,
  ) {
    return this.catalog.oneTimeAccrualsReport(this.catalog.requireTenant(t), {
      from,
      to,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      divisionIds,
      positionIds,
      employeeIds,
      kind,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/division-expenses')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'divisionGroupIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'positionGroupIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'cfg', required: false })
  divisionExpenses(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('divisionGroupIds') divisionGroupIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('positionGroupIds') positionGroupIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.divisionExpensesReport(this.catalog.requireTenant(t), {
      from,
      to,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      divisionIds,
      divisionGroupIds,
      positionIds,
      positionGroupIds,
      employeeIds,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/fot')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'locationIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'gradeIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'cfg', required: false })
  fotReport(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('locationIds') locationIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('gradeIds') gradeIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.fotReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      locationIds,
      positionIds,
      gradeIds,
      employeeIds,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/payroll-book')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  payrollBook(
    @CurrentTenant() t: string | null,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.catalog.payrollBookReport(this.catalog.requireTenant(t), {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      divisionIds,
      positionIds,
      employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/account-balance')
  accountBalance(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('account') account?: string,
    @Query('currency') currency?: string,
    @Query('subconto') subconto?: string,
    @Query('showQty') showQty?: string,
    @Query('showAmount') showAmount?: string,
  ) {
    return this.catalog.accountBalanceReport(this.catalog.requireTenant(t), {
      from,
      to,
      account,
      currency,
      subconto,
      showQty: showQty === '1' || showQty === 'true',
      showAmount: showAmount !== '0' && showAmount !== 'false',
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/trial-balance')
  trialBalance(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('currency') currency?: string,
    @Query('subconto') subconto?: string,
    @Query('showQty') showQty?: string,
    @Query('showAmount') showAmount?: string,
    @Query('excludeExtra') excludeExtra?: string,
  ) {
    return this.catalog.trialBalanceReport(this.catalog.requireTenant(t), {
      from,
      to,
      currency,
      subconto,
      showQty: showQty === '1' || showQty === 'true',
      showAmount: showAmount !== '0' && showAmount !== 'false',
      excludeExtra: excludeExtra === '1' || excludeExtra === 'true',
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/preliminary-salary')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  preliminarySalary(
    @CurrentTenant() t: string | null,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.catalog.preliminarySalaryReport(this.catalog.requireTenant(t), {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      divisionIds,
      positionIds,
      employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/payments')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  paymentsReport(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.catalog.paymentsReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/hourly')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'startTime', required: false })
  @ApiQuery({ name: 'endTime', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  hourly(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.hourlyAttendanceReport(this.catalog.requireTenant(t), {
      from,
      to,
      startTime,
      endTime,
      divisionIds,
      employeeIds,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/division-mode')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'groupIds', required: false })
  @ApiQuery({ name: 'useGroups', required: false })
  @ApiQuery({ name: 'layout', required: false })
  @ApiQuery({ name: 'managerGroupId', required: false })
  divisionMode(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('groupIds') groupIds?: string,
    @Query('useGroups') useGroups?: string,
    @Query('layout') layout?: string,
    @Query('managerGroupId') managerGroupId?: string,
  ) {
    return this.catalog.divisionModeReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      groupIds,
      useGroups: useGroups === '1' || useGroups === 'true',
      layout,
      managerGroupId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/lateness')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  lateness(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.latenessReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/discipline')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  discipline(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.catalog.disciplineReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/discipline/employee/:employeeId')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  disciplineEmployee(
    @CurrentTenant() t: string | null,
    @Param('employeeId') employeeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.catalog.disciplineEmployeeDetail(
      this.catalog.requireTenant(t),
      employeeId,
      from,
      to,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/timesheet-adjustments')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  timesheetAdjustments(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
  ) {
    return this.catalog.timesheetAdjustmentReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/positions-structure')
  positionsStructure(@CurrentTenant() t: string | null) {
    return this.catalog.positionsStructure(this.catalog.requireTenant(t));
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('staff-positions/tree')
  staffPositionsTree(@CurrentTenant() t: string | null) {
    return this.catalog.staffPositionsTree(this.catalog.requireTenant(t));
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('staff-positions/bulk-close')
  bulkCloseStaffPositions(
    @CurrentTenant() t: string | null,
    @Body() body: { ids?: string[]; closedAt?: string },
  ) {
    return this.catalog.bulkCloseStaffPositions(
      this.catalog.requireTenant(t),
      body.ids ?? [],
      body.closedAt || new Date().toISOString().slice(0, 10),
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('staff-positions/bulk-delete')
  bulkDeleteStaffPositions(
    @CurrentTenant() t: string | null,
    @Body() body: { ids?: string[] },
  ) {
    return this.catalog.bulkDeleteStaffPositions(
      this.catalog.requireTenant(t),
      body.ids ?? [],
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/attendance-overview')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'locationIds', required: false })
  @ApiQuery({ name: 'groupIds', required: false })
  @ApiQuery({ name: 'includeInactive', required: false })
  @ApiQuery({ name: 'cfg', required: false })
  attendanceOverview(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('locationIds') locationIds?: string,
    @Query('groupIds') groupIds?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.attendanceOverview(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      locationIds,
      groupIds,
      includeInactive: includeInactive === '1' || includeInactive === 'true',
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/marks-detail')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'locationIds', required: false })
  marksDetail(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('locationIds') locationIds?: string,
  ) {
    return this.catalog.marksDetailReport(this.catalog.requireTenant(t), {
      date,
      divisionIds,
      positionIds,
      employeeIds,
      locationIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/positions')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionGroupId', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionGroupId', required: false })
  @ApiQuery({ name: 'positionId', required: false })
  positions(
    @CurrentTenant() t: string | null,
    @Query('date') date?: string,
    @Query('divisionGroupId') divisionGroupId?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionGroupId') positionGroupId?: string,
    @Query('positionId') positionId?: string,
  ) {
    return this.catalog.positionsReport(this.catalog.requireTenant(t), {
      date,
      divisionGroupId,
      divisionIds,
      positionGroupId,
      positionId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/schedules')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'scheduleIds', required: false })
  schedules(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('scheduleIds') scheduleIds?: string,
  ) {
    return this.catalog.schedulesReport(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      scheduleIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/multi-shift')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'scheduleIds', required: false })
  @ApiQuery({ name: 'details', required: false })
  multiShift(
    @CurrentTenant() t: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('scheduleIds') scheduleIds?: string,
    @Query('details') details?: string,
  ) {
    return this.catalog.multiShiftAttendance(this.catalog.requireTenant(t), {
      from,
      to,
      divisionIds,
      positionIds,
      employeeIds,
      scheduleIds,
      details,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/payroll-grouped')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'employeeIds', required: false })
  @ApiQuery({ name: 'positionType', required: false })
  @ApiQuery({ name: 'cfg', required: false })
  payrollGrouped(
    @CurrentTenant() t: string | null,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('positionType') positionType?: string,
    @Query('cfg') cfg?: string,
  ) {
    return this.catalog.payrollGroupedReport(this.catalog.requireTenant(t), {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      divisionIds,
      positionIds,
      employeeIds,
      positionType,
      cfg,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics/:kind/export.xlsx')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'positionId', required: false })
  @ApiQuery({ name: 'reportType', required: false })
  @ApiQuery({ name: 'ranges', required: false })
  @ApiQuery({ name: 'gradeId', required: false })
  @ApiQuery({ name: 'educationType', required: false })
  async exportAnalytics(
    @CurrentTenant() t: string | null,
    @Param('kind') kind: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('date') date?: string,
    @Query('divisionId') divisionId?: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('divisionGroupId') divisionGroupId?: string,
    @Query('positionId') positionId?: string,
    @Query('positionGroupId') positionGroupId?: string,
    @Query('reportType') reportType?: string,
    @Query('ranges') ranges?: string,
    @Query('gradeId') gradeId?: string,
    @Query('educationType') educationType?: string,
    @Query('keyEmployee') keyEmployee?: string,
    @Query('basisType') basisType?: string,
    @Query('employeeIds') employeeIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('scheduleIds') scheduleIds?: string,
    @Query('filterByDept') filterByDept?: string,
    @Query('divisionGroupIds') divisionGroupIds?: string,
    @Query('yearsFrom') yearsFrom?: string,
    @Query('yearsTo') yearsTo?: string,
    @Query('rules') rules?: string,
    @Query('kinds') kinds?: string,
    @Query('account') account?: string,
    @Query('currency') currency?: string,
    @Query('subconto') subconto?: string,
    @Query('showQty') showQty?: string,
    @Query('showAmount') showAmount?: string,
    @Query('excludeExtra') excludeExtra?: string,
    @Query('relations') relations?: string,
    @Query('gender') gender?: string,
    @Query('ageFrom') ageFrom?: string,
    @Query('ageTo') ageTo?: string,
    @Query('showHidden') showHidden?: string,
    @Query('withoutAccess') withoutAccess?: string,
    @Query('locationIds') locationIds?: string,
    @Query('gradeIds') gradeIds?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('details') details?: string,
    @Query('cfg') cfg?: string,
    @Query('positionType') positionType?: string,
    /** one-time: accrual | deduction | both (path param is already `kind` = report name) */
    @Query('filterKind') filterKind?: string,
    @Res() res?: Response,
  ) {
    const { buffer, filename } = await this.catalog.exportAnalytics(
      this.catalog.requireTenant(t),
      kind,
      {
        year: year ? Number(year) : undefined,
        month: month ? Number(month) : undefined,
        from,
        to,
        date,
        divisionId,
        divisionIds,
        divisionGroupId,
        divisionGroupIds,
        positionId,
        positionGroupId,
        reportType,
        ranges,
        gradeId,
        educationType,
        keyEmployee,
        basisType,
        employeeIds,
        positionIds,
        scheduleIds,
        filterByDept,
        yearsFrom,
        yearsTo,
        rules,
        kinds,
        kind: filterKind || kinds || reportType,
        account,
        currency,
        subconto,
        showQty: showQty === '1' || showQty === 'true',
        showAmount: showAmount !== '0' && showAmount !== 'false',
        excludeExtra: excludeExtra === '1' || excludeExtra === 'true',
        relations,
        gender,
        ageFrom,
        ageTo,
        showHidden,
        withoutAccess,
        locationIds,
        gradeIds,
        startTime,
        endTime,
        details,
        cfg,
        positionType,
      },
    );
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get('lookups')
  lookups(@CurrentTenant() t: string | null) {
    return this.catalog.lookups(this.catalog.requireTenant(t));
  }

  // —— Clearance helpers ——

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('clearance-templates/:id/items')
  async addTemplateItem(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { title: string; department?: string; sortOrder?: number },
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'clearance-templates');
    return this.catalog.addClearanceTemplateItem(tenantId, id, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('clearance-items/:id')
  async updateClearanceItem(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { status?: string; note?: string },
  ) {
    // Item status updates belong to the sheet page (managers historically signed items).
    const tenantId = await this.guardHardenedWrite(t, user, 'clearance-sheets');
    return this.catalog.updateClearanceItem(tenantId, id, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('grade-history/fill')
  async fillGradePromotion(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: { divisionId?: string; employeeIds?: string[] },
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'grade-history');
    return this.catalog.fillGradePromotionLines(tenantId, {
      divisionId: body.divisionId,
      employeeIds: body.employeeIds,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('grade-history/recommendations')
  async gradeRecommendations(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tenantId = await this.guardHardenedRead(t, user, 'grade-history');
    return this.catalog.listPendingGradeRecommendations(tenantId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('grade-history/:id/post')
  async postGradePromotion(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'grade-history');
    return this.catalog.postGradePromotion(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('name-changes/:id/post')
  async postNameChange(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'name-changes');
    return this.catalog.postNameChange(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('name-changes/:id/cancel')
  async cancelNameChange(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'name-changes');
    return this.catalog.cancelNameChange(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('wage-changes/:id/post')
  async postWageChange(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'wage-changes');
    return this.catalog.postWageChange(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('wage-changes/:id/cancel')
  async cancelWageChange(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'wage-changes');
    return this.catalog.cancelWageChange(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('timesheet-adjustments/:id/post')
  postTimesheetCorrection(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.catalog.postTimesheetCorrection(
      this.catalog.requireTenant(t),
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('timesheet-adjustments/:id/cancel')
  cancelTimesheetCorrection(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.catalog.cancelTimesheetCorrection(
      this.catalog.requireTenant(t),
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedule-overrides/:id/post')
  async postIndividualSchedule(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'schedule-overrides');
    return this.catalog.postIndividualSchedule(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedule-overrides/:id/cancel')
  async cancelIndividualSchedule(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'schedule-overrides');
    return this.catalog.cancelIndividualSchedule(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedule-overrides/fill')
  async fillIndividualSchedule(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'schedule-overrides');
    return this.catalog.fillIndividualSchedule(tenantId, body as any);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('position-schedules/:id/post')
  async postPositionScheduleDoc(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'position-schedules');
    return this.catalog.postPositionScheduleDoc(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('position-schedules/:id/cancel')
  async cancelPositionScheduleDoc(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'position-schedules');
    return this.catalog.cancelPositionScheduleDoc(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('position-schedules/fill')
  async fillPositionScheduleDoc(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'position-schedules');
    return this.catalog.fillPositionScheduleDoc(tenantId, body as any);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('schedule-overrides/template.xlsx')
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'documentId', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  async scheduleOverridesTemplate(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('month') month?: string,
    @Query('documentId') documentId?: string,
    @Query('divisionId') divisionId?: string,
  ) {
    const tenantId = await this.guardHardenedRead(t, user, 'schedule-overrides');
    const { buffer, filename } = await this.catalog.downloadScheduleTemplate(tenantId, {
      resource: 'schedule-overrides',
      month,
      documentId,
      divisionId,
    });
    return sendExcelAttachment(res, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('position-schedules/template.xlsx')
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'documentId', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'fillOnlyWithEmployees', required: false })
  async positionSchedulesTemplate(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('month') month?: string,
    @Query('documentId') documentId?: string,
    @Query('divisionId') divisionId?: string,
    @Query('fillOnlyWithEmployees') fillOnlyWithEmployees?: string,
  ) {
    const tenantId = await this.guardHardenedRead(t, user, 'position-schedules');
    const { buffer, filename } = await this.catalog.downloadScheduleTemplate(tenantId, {
        resource: 'position-schedules',
        month,
        documentId,
        divisionId,
        fillOnlyWithEmployees: fillOnlyWithEmployees !== '0' && fillOnlyWithEmployees !== 'false',
    });
    return sendExcelAttachment(res, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedule-overrides/import')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        documentId: { type: 'string' },
        month: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', excelImportMulterOptions))
  async importScheduleOverrides(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { documentId?: string; month?: string },
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('file is required');
    }
    const tenantId = await this.guardHardenedWrite(t, user, 'schedule-overrides');
    return this.catalog.importScheduleTemplate(tenantId, {
      resource: 'schedule-overrides',
      file: file.buffer,
      documentId: body.documentId,
      month: body.month,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('position-schedules/import')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        documentId: { type: 'string' },
        month: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', excelImportMulterOptions))
  async importPositionSchedules(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { documentId?: string; month?: string },
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('file is required');
    }
    const tenantId = await this.guardHardenedWrite(t, user, 'position-schedules');
    return this.catalog.importScheduleTemplate(tenantId, {
      resource: 'position-schedules',
      file: file.buffer,
      documentId: body.documentId,
      month: body.month,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('shift-assignments')
  async listShiftAssignments(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    const tenantId = await this.guardHardenedRead(t, user, 'schedule-shifts');
    return this.catalog.listShiftAssignments(tenantId, {
      from,
      to,
      employeeId,
      status,
      q,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('shift-assignments/rebuild')
  async rebuildShiftAssignments(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'schedule-shifts');
    return this.catalog.rebuildShiftAssignments(tenantId, body as any);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('shift-assignments/bulk-action')
  async bulkShiftAssignments(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: { ids?: string[]; action?: string },
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'schedule-shifts');
    return this.catalog.bulkShiftAssignments(tenantId, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('rosters/:id/post')
  async postWorkRoster(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'rosters');
    return this.catalog.postWorkRoster(tenantId, id, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('rosters/:id/cancel')
  async cancelWorkRoster(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'rosters');
    return this.catalog.cancelWorkRoster(tenantId, id, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('rosters/fill')
  async fillWorkRoster(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'rosters');
    return this.catalog.fillWorkRoster(tenantId, body as any);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('clearance-sheets/:id/complete')
  async completeClearance(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'clearance-sheets');
    return this.catalog.completeClearanceSheet(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('clearance-sheets/:id/cancel')
  async cancelClearance(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'clearance-sheets');
    return this.catalog.cancelClearanceSheet(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('incidents/:id/investigate')
  async investigateIncident(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'incidents');
    return this.incidents.investigateIncident(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('incidents/:id/resolve')
  async resolveIncident(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body?: { resolution?: string | null },
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'incidents');
    return this.incidents.resolveIncident(tenantId, id, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('incidents/:id/close')
  async closeIncident(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'incidents');
    return this.incidents.closeIncident(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('tariff-approvals/bulk-post')
  async bulkPostTariffApprovals(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: { ids?: string[] },
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'tariff-approvals');
    return this.catalog.bulkPostTariffApprovals(
      tenantId,
      body.ids ?? [],
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('tariff-approvals/bulk-delete')
  async bulkDeleteTariffApprovals(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: { ids?: string[] },
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'tariff-approvals');
    return this.catalog.bulkDeleteTariffApprovals(tenantId, body.ids ?? []);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('tariff-approvals/:id/approve')
  async approveTariffApproval(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'tariff-approvals');
    return this.catalog.approveTariffApproval(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('tariff-approvals/:id/post')
  async postTariffApproval(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'tariff-approvals');
    return this.catalog.postTariffApproval(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('tariff-approvals/:id/reject')
  async rejectTariffApproval(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'tariff-approvals');
    return this.catalog.rejectTariffApproval(
      tenantId,
      id,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('settlements/:id/post')
  async postSettlement(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'settlements');
    return this.catalog.postSettlement(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('settlements/:id/close')
  async closeSettlement(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'settlements');
    return this.catalog.closeSettlement(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('sales-accruals/:id/post')
  async postSalesAccrual(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'sales-accruals');
    return this.catalog.postSalesAccrual(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('sales-accruals/:id/cancel')
  async cancelSalesAccrual(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'sales-accruals');
    return this.catalog.cancelSalesAccrual(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('facts/import/template.xlsx')
  async factsImportTemplate(
    @CurrentTenant() t: string | null,
    @Res() res: Response,
  ) {
    this.catalog.requireTenant(t);
    const { buffer, filename } = await this.catalog.buildFactsImportTemplate();
    return sendExcelAttachment(res, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('facts/import')
  importFacts(
    @CurrentTenant() t: string | null,
    @Body() body: { rows?: Record<string, unknown>[] },
  ) {
    return this.catalog.importFacts(
      this.catalog.requireTenant(t),
      body.rows ?? [],
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('payment-orders/:id/send')
  async sendPaymentOrder(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'payment-orders');
    return this.catalog.sendPaymentOrder(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('payment-orders/:id/pay')
  async payPaymentOrder(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'payment-orders');
    return this.catalog.payPaymentOrder(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('gph-contracts/:id/activate')
  async activateGphContract(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'gph-contracts');
    return this.catalog.activateGphContract(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('gph-contracts/:id/close')
  async closeGphContract(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'gph-contracts');
    return this.catalog.closeGphContract(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('gph-contracts/:id/post')
  async postGphContract(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'gph-contracts');
    return this.catalog.postGphContract(tenantId, id, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('gph-contracts/:id/unpost')
  async unpostGphContract(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, 'gph-contracts');
    return this.catalog.unpostGphContract(tenantId, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('timesheet-adjustments/fill-hours')
  fillTimesheetHours(
    @CurrentTenant() t: string | null,
    @Body()
    body: {
      employeeIds?: string[];
      divisionId?: string;
      periodFrom: string;
      periodTo: string;
      meta?: Record<string, unknown>;
    },
  ) {
    return this.catalog.fillTimesheetCorrectionHours(this.catalog.requireTenant(t), body);
  }

  // —— Generic CRUD ——

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get(':resource/export.xlsx')
  @ApiQuery({ name: 'active', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'contractId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async exportResource(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('resource') resource: string,
    @Query('active') active?: string,
    @Query('isActive') isActive?: string,
    @Query('employeeId') employeeId?: string,
    @Query('contractId') contractId?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Res() res?: Response,
  ) {
    const parsedActive =
      isActive === '1' || isActive === 'true'
        ? true
        : isActive === '0' || isActive === 'false'
          ? false
          : undefined;
    const tenantId = await this.guardHardenedRead(t, user, resource);
    const { buffer, filename } = await this.catalog.exportResource(
      tenantId,
      resource,
      {
        activeOnly: active === '1' || active === 'true',
        employeeId,
        contractId,
        status,
        type,
        isActive: parsedActive,
        from,
        to,
      },
    );
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get(':resource/:id')
  async getOne(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('resource') resource: string,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedRead(t, user, resource);
    return this.catalog.getOne(tenantId, resource, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get(':resource')
  async list(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('resource') resource: string,
    @Query('active') active?: string,
    @Query('isActive') isActive?: string,
    @Query('employeeId') employeeId?: string,
    @Query('contractId') contractId?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedActive =
      isActive === '1' || isActive === 'true'
        ? true
        : isActive === '0' || isActive === 'false'
          ? false
          : undefined;
    const pageNum = page != null && page !== '' ? Number(page) : undefined;
    const limitNum = limit != null && limit !== '' ? Number(limit) : undefined;
    const tenantId = await this.guardHardenedRead(t, user, resource);
    return this.catalog.list(tenantId, resource, {
      activeOnly: active === '1' || active === 'true',
      employeeId,
      contractId,
      status,
      type,
      isActive: parsedActive,
      from,
      to,
      page: Number.isFinite(pageNum) ? pageNum : undefined,
      limit: Number.isFinite(limitNum) ? limitNum : undefined,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post(':resource')
  async create(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('resource') resource: string,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, resource);
    const row = await this.catalog.create(tenantId, resource, body);
    await this.catalog.invalidateLookups(tenantId);
    return row;
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch(':resource/:id')
  async update(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('resource') resource: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, resource);
    const row = await this.catalog.update(tenantId, resource, id, body);
    await this.catalog.invalidateLookups(tenantId);
    return row;
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete(':resource/:id')
  async remove(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('resource') resource: string,
    @Param('id') id: string,
  ) {
    const tenantId = await this.guardHardenedWrite(t, user, resource);
    const row = await this.catalog.remove(tenantId, resource, id);
    await this.catalog.invalidateLookups(tenantId);
    return row;
  }
}
