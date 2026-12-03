import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import {
  BulkAccrualIdsDto,
  CreateAccrualDocDto,
  FillAccrualDto,
  UpdateAccrualDocDto,
} from './accruals.dto';
import { AccrualsService } from './accruals.service';
import {
  accrualsPageAllowed,
  canMutateAccruals,
  MyAccess,
} from './payroll-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-accruals')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/accruals')
export class AccrualsController {
  constructor(
    private readonly accruals: AccrualsService,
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
    const tid = this.accruals.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!accrualsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Все начисления»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateAccruals(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения начислений');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePage(tenantId, user);
    return this.accruals.list(tid);
  }

  @Roles(...STAFF)
  @Post('fill')
  async fill(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: FillAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.fill(tid, dto);
  }

  @Roles(...STAFF)
  @Post('bulk-post')
  async bulkPost(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkAccrualIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.bulk(tid, dto.ids ?? [], 'post', user?.userId);
  }

  @Roles(...STAFF)
  @Post('bulk-cancel')
  async bulkCancel(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkAccrualIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.bulk(tid, dto.ids ?? [], 'cancel', user?.userId);
  }

  @Roles(...STAFF)
  @Post('bulk-delete')
  async bulkDelete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkAccrualIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.bulk(tid, dto.ids ?? [], 'delete');
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAccrualDocDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.create(tid, dto, user?.userId);
  }

  @Roles(...STAFF)
  @Get(':id/entries')
  async entries(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.accruals.entries(tid, id);
  }

  @Roles(...STAFF)
  @Get(':id/history')
  async history(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.accruals.history(tid, id);
  }

  @Roles(...STAFF)
  @Get(':id/operations')
  async operations(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.accruals.operations(tid, id);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.accruals.get(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAccrualDocDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.update(tid, id, dto, user?.userId);
  }

  @Roles(...STAFF)
  @Delete(':id')
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.remove(tid, id);
  }

  @Roles(...STAFF)
  @Post(':id/post')
  async post(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.post(tid, id, user?.userId);
  }

  @Roles(...STAFF)
  @Post(':id/cancel')
  async cancel(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.accruals.cancel(tid, id, user?.userId);
  }
}
