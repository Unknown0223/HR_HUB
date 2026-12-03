import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { sendExcelAttachment } from '../common/excel';
import { ImportRowsDto } from '../common/import.dto';
import { SettingsService } from '../settings/settings.service';
import {
  BulkFinePolicyIdsDto,
  CalculatePeriodDto,
  CreateAdvanceDto,
  CreateAllowancePolicyDto,
  CreateFinePolicyDto,
  CreateManualLineDto,
  CreatePeriodDto,
  CreatePolicyDto,
  CreateTimesheetSheetDto,
  FillTimesheetDto,
  TimesheetSettingsDto,
  UpdateAllowancePolicyDto,
  UpdateFinePolicyDto,
  UpdateTimesheetSheetDto,
} from './dto';
import {
  allowancePoliciesPageAllowed,
  canMutateAllowancePolicies,
  canMutateFinePolicies,
  canMutatePayroll,
  canMutateTimesheets,
  finePoliciesPageAllowed,
  MyAccess,
  payrollPageAllowed,
  timesheetsPageAllowed,
} from './payroll-access';
import { PayrollService } from './payroll.service';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly settings: SettingsService,
  ) {}

  private async getAccess(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
  }

  private async requireAccess(
    tenantId: string | null,
    user: AuthUser,
    allowed: (access: MyAccess) => boolean,
    deny: string,
  ): Promise<string> {
    const tid = this.payroll.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!allowed(access)) throw new ForbiddenException(deny);
    return tid;
  }

  private requireMutate(ok: boolean, deny: string) {
    if (!ok) throw new ForbiddenException(deny);
  }

  @Roles(...STAFF)
  @Get('policies')
  async listPolicies(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    return this.payroll.listPolicies(tid);
  }

  @Roles(...STAFF)
  @Post('policies')
  async createPolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePolicyDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.createPolicy(tid, dto);
  }

  @Roles(...STAFF)
  @Get('fine-policies')
  @ApiQuery({ name: 'scope', required: false })
  async listFinePolicies(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('scope') scope?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    return this.payroll.listFinePolicies(tid, scope);
  }

  @Roles(...STAFF)
  @Post('fine-policies')
  async createFinePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateFinePolicyDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    this.requireMutate(
      canMutateFinePolicies(user.role),
      'Недостаточно прав для изменения политик штрафов',
    );
    return this.payroll.createFinePolicy(tid, dto);
  }

  @Roles(...STAFF)
  @Post('fine-policies/bulk-delete')
  async bulkDeleteFinePolicies(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkFinePolicyIdsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    this.requireMutate(
      canMutateFinePolicies(user.role),
      'Недостаточно прав для изменения политик штрафов',
    );
    return this.payroll.bulkDeleteFinePolicies(tid, dto.ids ?? []);
  }

  @Roles(...STAFF)
  @Get('fine-policies/:id')
  async getFinePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    return this.payroll.getFinePolicy(tid, id);
  }

  @Roles(...STAFF)
  @Patch('fine-policies/:id')
  async updateFinePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateFinePolicyDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    this.requireMutate(
      canMutateFinePolicies(user.role),
      'Недостаточно прав для изменения политик штрафов',
    );
    return this.payroll.updateFinePolicy(tid, id, dto);
  }

  @Roles(...STAFF)
  @Delete('fine-policies/:id')
  async deleteFinePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    this.requireMutate(
      canMutateFinePolicies(user.role),
      'Недостаточно прав для изменения политик штрафов',
    );
    return this.payroll.deleteFinePolicy(tid, id);
  }

  @Roles(...STAFF)
  @Post('fine-policies/:id/copy')
  async copyFinePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      finePoliciesPageAllowed,
      'Нет доступа к разделу «Политики штрафов»',
    );
    this.requireMutate(
      canMutateFinePolicies(user.role),
      'Недостаточно прав для изменения политик штрафов',
    );
    return this.payroll.copyFinePolicy(tid, id);
  }

  @Roles(...STAFF)
  @Get('allowance-policies')
  @ApiQuery({ name: 'scope', required: false })
  async listAllowancePolicies(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('scope') scope?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    return this.payroll.listAllowancePolicies(tid, scope);
  }

  @Roles(...STAFF)
  @Post('allowance-policies')
  async createAllowancePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAllowancePolicyDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    this.requireMutate(
      canMutateAllowancePolicies(user.role),
      'Недостаточно прав для изменения политик доплат',
    );
    return this.payroll.createAllowancePolicy(tid, dto);
  }

  @Roles(...STAFF)
  @Post('allowance-policies/bulk-delete')
  async bulkDeleteAllowancePolicies(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkFinePolicyIdsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    this.requireMutate(
      canMutateAllowancePolicies(user.role),
      'Недостаточно прав для изменения политик доплат',
    );
    return this.payroll.bulkDeleteAllowancePolicies(tid, dto.ids ?? []);
  }

  @Roles(...STAFF)
  @Get('allowance-policies/:id')
  async getAllowancePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    return this.payroll.getAllowancePolicy(tid, id);
  }

  @Roles(...STAFF)
  @Patch('allowance-policies/:id')
  async updateAllowancePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAllowancePolicyDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    this.requireMutate(
      canMutateAllowancePolicies(user.role),
      'Недостаточно прав для изменения политик доплат',
    );
    return this.payroll.updateAllowancePolicy(tid, id, dto);
  }

  @Roles(...STAFF)
  @Delete('allowance-policies/:id')
  async deleteAllowancePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    this.requireMutate(
      canMutateAllowancePolicies(user.role),
      'Недостаточно прав для изменения политик доплат',
    );
    return this.payroll.deleteAllowancePolicy(tid, id);
  }

  @Roles(...STAFF)
  @Post('allowance-policies/:id/copy')
  async copyAllowancePolicy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      allowancePoliciesPageAllowed,
      'Нет доступа к разделу «Политика доплат»',
    );
    this.requireMutate(
      canMutateAllowancePolicies(user.role),
      'Недостаточно прав для изменения политик доплат',
    );
    return this.payroll.copyAllowancePolicy(tid, id);
  }

  @Roles(...STAFF)
  @Get('periods')
  async listPeriods(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    return this.payroll.listPeriods(tid);
  }

  @Roles(...STAFF)
  @Post('periods')
  async createPeriod(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePeriodDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.createPeriod(tid, dto);
  }

  @Roles(...STAFF)
  @Get('periods/:id')
  async getPeriod(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    return this.payroll.getPeriod(tid, id);
  }

  @Roles(...STAFF)
  @Post('periods/:id/calculate')
  async calculate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CalculatePeriodDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.calculatePeriod(tid, id, dto);
  }

  @Roles(...STAFF)
  @Patch('periods/:id/close')
  async closePeriod(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.closePeriod(tid, id);
  }

  @Roles(...STAFF)
  @Patch('periods/:id/reopen')
  async reopenPeriod(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.reopenPeriod(tid, id);
  }

  @Roles(...STAFF)
  @Get('periods/:id/vedomost')
  async vedomost(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    return this.payroll.vedomost(tid, id);
  }

  @Roles(...STAFF)
  @Post('lines')
  async createLine(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateManualLineDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.createManualLine(tid, dto);
  }

  @Roles(...STAFF)
  @Post('lines/import')
  @ApiBody({
    type: ImportRowsDto,
    description:
      'Rows: periodId OR year+month, employeeTabNumber OR employeeId, type? (default other), amount, description?',
  })
  async importLines(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: ImportRowsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.importLines(tid, body.rows ?? []);
  }

  @Roles(...STAFF)
  @Get('lines/export.xlsx')
  @ApiQuery({ name: 'periodId', required: true })
  async exportLines(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('periodId') periodId: string,
    @Res() res?: Response,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    const { buffer, filename } = await this.payroll.exportLinesXlsx(tid, periodId);
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(...STAFF)
  @Get('lines')
  @ApiQuery({ name: 'periodId', required: true })
  async listLines(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('periodId') periodId: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    return this.payroll.listLines(tid, periodId);
  }

  @Roles(...STAFF)
  @Post('lines/:id/post')
  async postLine(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.postPayrollLine(tid, id);
  }

  @Roles(...STAFF)
  @Post('lines/:id/cancel')
  async cancelLine(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.cancelPayrollLine(tid, id);
  }

  @Roles(...STAFF)
  @Get('advances')
  async listAdvances(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    return this.payroll.listAdvances(tid);
  }

  @Roles(...STAFF)
  @Post('advances')
  async createAdvance(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAdvanceDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.createAdvance(tid, dto);
  }

  @Roles(...STAFF)
  @Post('advances/import')
  @ApiBody({
    type: ImportRowsDto,
    description:
      'Rows: employeeTabNumber OR employeeId, amount, periodId?, note?, status? (default draft)',
  })
  async importAdvances(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: ImportRowsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.importAdvances(tid, body.rows ?? []);
  }

  @Roles(...STAFF)
  @Get('advances/export.xlsx')
  async exportAdvances(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res?: Response,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    const { buffer, filename } = await this.payroll.exportAdvancesXlsx(tid);
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(...STAFF)
  @Post('advances/:id/pay')
  async payAdvance(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      payrollPageAllowed,
      'Нет доступа к разделу «Периоды и авансы»',
    );
    this.requireMutate(canMutatePayroll(user.role), 'Недостаточно прав для изменения зарплаты');
    return this.payroll.payAdvance(tid, id);
  }

  @Roles(...STAFF)
  @Get('timesheets/settings')
  async getTimesheetSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    return this.payroll.getTimesheetSettings(tid);
  }

  @Roles(...STAFF)
  @Patch('timesheets/settings')
  async patchTimesheetSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: TimesheetSettingsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.patchTimesheetSettings(tid, dto);
  }

  @Roles(...STAFF)
  @Post('timesheets/fill')
  async fillTimesheetLines(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: FillTimesheetDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.fillTimesheetLines(tid, dto);
  }

  @Roles(...STAFF)
  @Post('timesheets/bulk-post')
  async bulkPostTimesheetSheets(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkFinePolicyIdsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.bulkPostTimesheetSheets(tid, dto.ids ?? []);
  }

  @Roles(...STAFF)
  @Post('timesheets/bulk-cancel')
  async bulkCancelTimesheetSheets(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkFinePolicyIdsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.bulkCancelTimesheetSheets(tid, dto.ids ?? []);
  }

  @Roles(...STAFF)
  @Post('timesheets/bulk-delete')
  async bulkDeleteTimesheetSheets(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkFinePolicyIdsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.bulkDeleteTimesheetSheets(tid, dto.ids ?? []);
  }

  @Roles(...STAFF)
  @Get('timesheets')
  async listTimesheetSheets(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    return this.payroll.listTimesheetSheets(tid);
  }

  @Roles(...STAFF)
  @Post('timesheets')
  async createTimesheetSheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateTimesheetSheetDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.createTimesheetSheet(tid, dto);
  }

  @Roles(...STAFF)
  @Get('timesheets/:id')
  async getTimesheetSheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    return this.payroll.getTimesheetSheet(tid, id);
  }

  @Roles(...STAFF)
  @Patch('timesheets/:id')
  async updateTimesheetSheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTimesheetSheetDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.updateTimesheetSheet(tid, id, dto);
  }

  @Roles(...STAFF)
  @Delete('timesheets/:id')
  async deleteTimesheetSheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.deleteTimesheetSheet(tid, id);
  }

  @Roles(...STAFF)
  @Post('timesheets/:id/post')
  async postTimesheetSheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.postTimesheetSheet(tid, id, user?.userId);
  }

  @Roles(...STAFF)
  @Post('timesheets/:id/cancel')
  async cancelTimesheetSheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    this.requireMutate(canMutateTimesheets(user.role), 'Недостаточно прав для изменения табеля');
    return this.payroll.cancelTimesheetSheet(tid, id);
  }

  @Roles(...STAFF)
  @Get('timesheet')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  async timesheet(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      timesheetsPageAllowed,
      'Нет доступа к разделу «Табель»',
    );
    const now = new Date();
    const y = Number(year);
    const m = Number(month);
    return this.payroll.timesheet(
      tid,
      Number.isFinite(y) && y > 1900 ? y : now.getFullYear(),
      Number.isFinite(m) && m >= 1 && m <= 12 ? m : now.getMonth() + 1,
    );
  }
}
