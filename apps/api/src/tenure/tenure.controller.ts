import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  AcceptRecommendationDto,
  BitrixLinkDto,
  BitrixWebhookDto,
  PostponeRecommendationDto,
  RejectRecommendationDto,
  TenureSettingsDto,
} from './tenure.dto';
import { canMutateTenureSettings, canOperateBitrixOutbound } from './tenure-access';
import { TenureService } from './tenure.service';

const ALL_ROLES = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee];

/** HR only: the overview carries salaries and raise suggestions. */
@ApiTags('tenure')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('tenure')
@Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
export class TenureController {
  constructor(private readonly tenure: TenureService) {}

  private tenant(tenantId: string | null) {
    return this.tenure.requireTenant(tenantId);
  }

  @Get()
  @ApiQuery({ name: 'dismissed', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'positionId', required: false })
  @ApiQuery({ name: 'q', required: false })
  async overview(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('dismissed') dismissed?: string,
    @Query('divisionId') divisionId?: string,
    @Query('positionId') positionId?: string,
    @Query('q') q?: string,
  ) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    return this.tenure.overview(tid, {
      dismissed: dismissed === '1' || dismissed === 'true',
      divisionId: uuid(divisionId),
      positionId: uuid(positionId),
      q,
    });
  }

  @Get('employees/:id')
  async employee(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.employeeDetail(tid, id);
  }

  @Get('settings')
  async settings(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.getSettings(tid);
  }

  @Put('settings')
  async updateSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: TenureSettingsDto,
  ) {
    if (!canMutateTenureSettings(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения правил выслуги');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.updateSettings(tid, dto.settings);
  }

  @Get('recommendations')
  @ApiQuery({ name: 'status', required: false, description: 'pending | postponed | accepted | rejected | expired | all' })
  async recommendations(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
  ) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    const allowed = ['pending', 'postponed', 'accepted', 'rejected', 'expired', 'all'];
    return this.tenure.recommendations(tid, status && allowed.includes(status) ? status : 'pending');
  }

  @Post('recommendations/recalculate')
  async recalculate(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    if (!canMutateTenureSettings(user.role)) {
      throw new ForbiddenException('Недостаточно прав для пересчёта рекомендаций');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.recalculate(tid);
  }

  @Post('recommendations/:id/accept')
  async accept(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptRecommendationDto,
  ) {
    if (!canMutateTenureSettings(user.role)) {
      throw new ForbiddenException('Недостаточно прав для решения по рекомендации');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.accept(tid, user, id, dto);
  }

  @Post('recommendations/:id/reject')
  async reject(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectRecommendationDto,
  ) {
    if (!canMutateTenureSettings(user.role)) {
      throw new ForbiddenException('Недостаточно прав для решения по рекомендации');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.reject(tid, user, id, dto.note);
  }

  @Post('recommendations/:id/postpone')
  async postpone(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PostponeRecommendationDto,
  ) {
    if (!canMutateTenureSettings(user.role)) {
      throw new ForbiddenException('Недостаточно прав для решения по рекомендации');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.postpone(tid, user, id, dto);
  }

  @Get('bitrix')
  async bitrix(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.bitrixStatus(tid);
  }

  /** The webhook grants access to the whole portal, so only admins may change it. */
  @Put('bitrix')
  @Roles(Role.platform_admin, Role.tenant_admin)
  async setBitrix(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser, @Body() dto: BitrixWebhookDto) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.setBitrixWebhook(tid, dto.webhookUrl ?? null);
  }

  /** Live portal calls use the stored webhook — admins only (same bar as PUT webhook). */
  @Post('bitrix/test')
  @Roles(Role.platform_admin, Role.tenant_admin)
  async testBitrix(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    if (!canOperateBitrixOutbound(user.role)) {
      throw new ForbiddenException('Проверка Bitrix24 доступна только администратору');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.testBitrix(tid);
  }

  @Post('bitrix/sync')
  @Roles(Role.platform_admin, Role.tenant_admin)
  async syncBitrix(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    if (!canOperateBitrixOutbound(user.role)) {
      throw new ForbiddenException('Синхронизация Bitrix24 доступна только администратору');
    }
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.syncBitrix(tid);
  }

  @Put('bitrix/links/:employeeId')
  async link(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: BitrixLinkDto,
  ) {
    const tid = this.tenant(tenantId);
    await this.tenure.requireTenurePage(tid, user);
    return this.tenure.linkBitrix(tid, employeeId, dto.bitrixUserId?.trim() || null);
  }
}

/** The employee's own tenure (no salary data). */
@ApiTags('me')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('me/tenure')
@Roles(...ALL_ROLES)
export class MeTenureController {
  constructor(private readonly tenure: TenureService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser) {
    return this.tenure.mine(user);
  }
}
