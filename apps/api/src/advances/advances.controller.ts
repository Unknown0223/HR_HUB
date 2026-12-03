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
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import {
  advanceRequestsPageAllowed,
  canMutateAdvanceRequests,
  MyAccess,
} from '../payroll/payroll-access';
import { SettingsService } from '../settings/settings.service';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  AdvanceLimitDto,
  CreateAdvanceRequestDto,
  ReviewAdvanceRequestDto,
  UpdateAdvanceLimitDto,
} from './advances.dto';
import { AdvancesService } from './advances.service';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

/** HR side: review employees' advance requests and manage the caps. */
@ApiTags('advance-requests')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('advance-requests')
export class AdvanceRequestsController {
  constructor(
    private readonly advances: AdvancesService,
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

  private async requirePage(
    tenantId: string | null,
    user: AuthUser,
  ): Promise<string> {
    const tid = this.advances.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!advanceRequestsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Заявки на аванс»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateAdvanceRequests(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения заявок на аванс');
    }
  }

  @Roles(...STAFF)
  @Get()
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'q', required: false })
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.advances.list(tid, { status, q });
  }

  @Roles(...STAFF)
  @Get('limits')
  async listLimits(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.advances.listLimits(tid);
  }

  @Roles(...STAFF)
  @Post('limits')
  async createLimit(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: AdvanceLimitDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.advances.createLimit(tid, dto);
  }

  @Roles(...STAFF)
  @Patch('limits/:id')
  async updateLimit(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAdvanceLimitDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.advances.updateLimit(tid, id, dto);
  }

  @Roles(...STAFF)
  @Delete('limits/:id')
  async removeLimit(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.advances.removeLimit(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id/review')
  async review(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewAdvanceRequestDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.advances.review(tid, id, dto, user);
  }
}

/** Employee side (mobile app). */
@ApiTags('me')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('me/advances')
@Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
export class MeAdvancesController {
  constructor(private readonly advances: AdvancesService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.advances.myOverview(user);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateAdvanceRequestDto) {
    return this.advances.create(user, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.advances.cancelMine(user, id);
  }
}
