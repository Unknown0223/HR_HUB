import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import { ReportsService } from './reports.service';
import { MyAccess, reportsQuickPageAllowed } from './reports-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('reports')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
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

  private async requireQuickPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.reports.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!reportsQuickPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Отчёты»');
    }
    return tid;
  }

  @Roles(...STAFF)
  @Get('overview')
  async overview(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireQuickPage(tenantId, user);
    return this.reports.overview(tid);
  }

  @Roles(...STAFF)
  @Get('attendance/t13')
  @ApiQuery({ name: 'year', required: true })
  @ApiQuery({ name: 'month', required: true })
  async t13(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year: string,
    @Query('month') month: string,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    return this.reports.attendanceT13(tid, Number(year), Number(month));
  }

  @Roles(...STAFF)
  @Get('attendance/t13.xlsx')
  @ApiQuery({ name: 'year', required: true })
  @ApiQuery({ name: 'month', required: true })
  async t13Xlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year: string,
    @Query('month') month: string,
    @Res() res: Response,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    const { buffer, filename } = await this.reports.attendanceT13Xlsx(
      tid,
      Number(year),
      Number(month),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Roles(...STAFF)
  @Get('attendance/lateness')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async lateness(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    return this.reports.lateness(tid, from, to);
  }

  @Roles(...STAFF)
  @Get('attendance/lateness.xlsx')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async latenessXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res() res: Response,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    const { buffer, filename } = await this.reports.latenessXlsx(tid, from, to);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Roles(...STAFF)
  @Get('attendance/marks')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async marks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    return this.reports.markDetails(tid, from, to);
  }

  @Roles(...STAFF)
  @Get('attendance/marks.xlsx')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async marksXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res() res: Response,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    const { buffer, filename } = await this.reports.markDetailsXlsx(tid, from, to);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Roles(...STAFF)
  @Get('hr/movement')
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'groupBy', required: false, description: 'division | staff' })
  async hrMovement(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('groupBy') groupBy?: string,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    const gb = groupBy === 'staff' ? 'staff' : 'division';
    return this.reports.hrMovement(tid, year ? Number(year) : undefined, gb);
  }

  @Roles(...STAFF)
  @Get('hr/movement.xlsx')
  @ApiQuery({ name: 'year', required: false })
  async hrMovementXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year: string | undefined,
    @Res() res: Response,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    const { buffer, filename } = await this.reports.hrMovementXlsx(
      tid,
      year ? Number(year) : undefined,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Roles(...STAFF)
  @Get('payroll/fot')
  @ApiQuery({ name: 'periodId', required: false })
  async fot(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('periodId') periodId?: string,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    return this.reports.fot(tid, periodId);
  }

  @Roles(...STAFF)
  @Get('payroll/fot.xlsx')
  @ApiQuery({ name: 'periodId', required: false })
  async fotXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('periodId') periodId: string | undefined,
    @Res() res: Response,
  ) {
    const tid = await this.requireQuickPage(tenantId, user);
    const { buffer, filename } = await this.reports.fotXlsx(tid, periodId);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }
}
