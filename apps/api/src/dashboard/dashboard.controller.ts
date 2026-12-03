import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { DashboardService } from './dashboard.service';
import { DashboardOverviewService } from './dashboard-overview.service';
import { Roles } from '../auth/decorators';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { SettingsService } from '../settings/settings.service';
import { dashboardPageAllowed, isDashboardStaffRole } from './dashboard-access';

@ApiTags('dashboard')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly overviewService: DashboardOverviewService,
    private readonly settings: SettingsService,
  ) {}

  private async requireDashboardPage(tenantId: string | null, user: AuthUser) {
    const tid = this.dashboard.requireTenant(tenantId);
    if (!isDashboardStaffRole(user.role)) {
      throw new ForbiddenException('Нет доступа к разделу «Статистика посещений»');
    }
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!dashboardPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Статистика посещений»');
    }
    return tid;
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('overview')
  async overview(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireDashboardPage(tenantId, user);
    return this.overviewService.overview(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('stats')
  async stats(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('date') date?: string,
    @Query('divisionIds') divisionIds?: string | string[],
    @Query('positionIds') positionIds?: string | string[],
    @Query('scheduleIds') scheduleIds?: string | string[],
    @Query('gradeIds') gradeIds?: string | string[],
    @Query('locationIds') locationIds?: string | string[],
    @Query('include') include?: string,
  ) {
    const tid = await this.requireDashboardPage(tenantId, user);
    return this.dashboard.stats(tid, {
      date,
      divisionIds,
      positionIds,
      scheduleIds,
      gradeIds,
      locationIds,
      includeDistance: (include ?? '').split(',').includes('distance'),
    });
  }
}
