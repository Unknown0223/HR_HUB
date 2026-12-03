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
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import { CreateBonusAccrualDto, FillBonusAccrualDto, UpdateBonusAccrualDto } from './bonus-accruals.dto';
import { BonusAccrualsService } from './bonus-accruals.service';
import { BulkIdsDto, bulkRun } from './bulk-ids.dto';
import {
  bonusAccrualsPageAllowed,
  canMutateBonusAccruals,
  MyAccess,
} from './payments-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-bonus-accruals')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/bonus-accruals')
export class BonusAccrualsController {
  constructor(
    private readonly docs: BonusAccrualsService,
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

  private async requirePage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.docs.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!bonusAccrualsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Бонусные начисления»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateBonusAccruals(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения бонусных начислений');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('kind') kind?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.docs.list(tid, kind);
  }

  @Roles(...STAFF)
  @Post('fill')
  async fill(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: FillBonusAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.fill(tid, dto);
  }

  @Roles(...STAFF)
  @Post('bulk-post')
  async bulkPost(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.docs.post(tid, id));
  }

  @Roles(...STAFF)
  @Post('bulk-unpost')
  async bulkUnpost(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.docs.unpost(tid, id));
  }

  @Roles(...STAFF)
  @Post('bulk-delete')
  async bulkDelete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.docs.remove(tid, id));
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateBonusAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.create(tid, dto);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.docs.get(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateBonusAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.update(tid, id, dto);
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
    return this.docs.remove(tid, id);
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
    return this.docs.post(tid, id);
  }

  @Roles(...STAFF)
  @Post(':id/unpost')
  async unpost(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.unpost(tid, id);
  }
}
