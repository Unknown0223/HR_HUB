import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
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

  @Get()
  @ApiQuery({ name: 'dismissed', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'positionId', required: false })
  @ApiQuery({ name: 'q', required: false })
  overview(
    @CurrentTenant() tenantId: string | null,
    @Query('dismissed') dismissed?: string,
    @Query('divisionId') divisionId?: string,
    @Query('positionId') positionId?: string,
    @Query('q') q?: string,
  ) {
    const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    return this.tenure.overview(this.tenure.requireTenant(tenantId), {
      dismissed: dismissed === '1' || dismissed === 'true',
      divisionId: uuid(divisionId),
      positionId: uuid(positionId),
      q,
    });
  }

  @Get('employees/:id')
  employee(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenure.employeeDetail(this.tenure.requireTenant(tenantId), id);
  }

  @Get('settings')
  settings(@CurrentTenant() tenantId: string | null) {
    return this.tenure.getSettings(this.tenure.requireTenant(tenantId));
  }

  @Put('settings')
  updateSettings(@CurrentTenant() tenantId: string | null, @Body() dto: TenureSettingsDto) {
    return this.tenure.updateSettings(this.tenure.requireTenant(tenantId), dto.settings);
  }

  @Get('recommendations')
  @ApiQuery({ name: 'status', required: false, description: 'pending | postponed | accepted | rejected | expired | all' })
  recommendations(@CurrentTenant() tenantId: string | null, @Query('status') status?: string) {
    const allowed = ['pending', 'postponed', 'accepted', 'rejected', 'expired', 'all'];
    return this.tenure.recommendations(
      this.tenure.requireTenant(tenantId),
      status && allowed.includes(status) ? status : 'pending',
    );
  }

  @Post('recommendations/recalculate')
  recalculate(@CurrentTenant() tenantId: string | null) {
    return this.tenure.recalculate(this.tenure.requireTenant(tenantId));
  }

  @Post('recommendations/:id/accept')
  accept(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptRecommendationDto,
  ) {
    return this.tenure.accept(this.tenure.requireTenant(tenantId), user, id, dto);
  }

  @Post('recommendations/:id/reject')
  reject(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectRecommendationDto,
  ) {
    return this.tenure.reject(this.tenure.requireTenant(tenantId), user, id, dto.note);
  }

  @Post('recommendations/:id/postpone')
  postpone(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PostponeRecommendationDto,
  ) {
    return this.tenure.postpone(this.tenure.requireTenant(tenantId), user, id, dto);
  }

  @Get('bitrix')
  bitrix(@CurrentTenant() tenantId: string | null) {
    return this.tenure.bitrixStatus(this.tenure.requireTenant(tenantId));
  }

  /** The webhook grants access to the whole portal, so only admins may change it. */
  @Put('bitrix')
  @Roles(Role.platform_admin, Role.tenant_admin)
  setBitrix(@CurrentTenant() tenantId: string | null, @Body() dto: BitrixWebhookDto) {
    return this.tenure.setBitrixWebhook(this.tenure.requireTenant(tenantId), dto.webhookUrl ?? null);
  }

  @Post('bitrix/test')
  testBitrix(@CurrentTenant() tenantId: string | null) {
    return this.tenure.testBitrix(this.tenure.requireTenant(tenantId));
  }

  @Post('bitrix/sync')
  syncBitrix(@CurrentTenant() tenantId: string | null) {
    return this.tenure.syncBitrix(this.tenure.requireTenant(tenantId));
  }

  @Put('bitrix/links/:employeeId')
  link(
    @CurrentTenant() tenantId: string | null,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: BitrixLinkDto,
  ) {
    return this.tenure.linkBitrix(this.tenure.requireTenant(tenantId), employeeId, dto.bitrixUserId?.trim() || null);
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
