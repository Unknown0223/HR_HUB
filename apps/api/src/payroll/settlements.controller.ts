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
import {
  BulkPairIdsDto,
  CreateAccountPairDto,
  CreateSettlementDto,
  RefreshSettlementDto,
  UpdateAccountPairDto,
  UpdateSettlementDto,
} from './settlements.dto';
import { SettlementsService } from './settlements.service';
import { BulkIdsDto, bulkRun } from './bulk-ids.dto';
import {
  canMutateSettlements,
  MyAccess,
  settlementsPageAllowed,
} from './payments-access';
import {
  accountPairsPageAllowed,
  accountPairsReadAllowed,
  canMutateSettingsCatalog,
} from '../access/settings-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-account-pairs')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/account-pairs')
export class AccountPairsController {
  constructor(
    private readonly settlements: SettlementsService,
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

  /** Read: account-pairs page, or settlements / payroll-calc lookup. */
  private async requireRead(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.settlements.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!accountPairsReadAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Парные счета»');
    }
    return tid;
  }

  /** Mutate: own account-pairs page grant (not settlements-only). */
  private async requireWritePage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.settlements.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!accountPairsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Парные счета»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateSettingsCatalog(user.role) && !canMutateSettlements(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения парных счетов');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireRead(tenantId, user);
    return this.settlements.listPairs(tid);
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAccountPairDto,
  ) {
    const tid = await this.requireWritePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.createPair(tid, dto);
  }

  @Roles(...STAFF)
  @Post('bulk-status')
  async bulkStatus(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkPairIdsDto,
  ) {
    const tid = await this.requireWritePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.bulkPairStatus(tid, dto.ids ?? [], dto.isActive !== false);
  }

  @Roles(...STAFF)
  @Post('bulk-delete')
  async bulkDelete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkPairIdsDto,
  ) {
    const tid = await this.requireWritePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.bulkPairDelete(tid, dto.ids ?? []);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireRead(tenantId, user);
    return this.settlements.getPair(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAccountPairDto,
  ) {
    const tid = await this.requireWritePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.updatePair(tid, id, dto);
  }

  @Roles(...STAFF)
  @Delete(':id')
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireWritePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.removePair(tid, id);
  }
}

@ApiTags('payroll-settlements')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/settlements')
export class SettlementsController {
  constructor(
    private readonly settlements: SettlementsService,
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
    const tid = this.settlements.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!settlementsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Взаиморасчеты»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateSettlements(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения взаиморасчетов');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePage(tenantId, user);
    return this.settlements.list(tid);
  }

  @Roles(...STAFF)
  @Post('refresh')
  async refresh(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: RefreshSettlementDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.refresh(tid, dto);
  }

  @Roles(...STAFF)
  @Get('history')
  async history(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('settlementId') settlementId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.settlements.history(tid, {
      settlementId,
      from,
      to,
      search: q,
    });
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
    return bulkRun(dto.ids, (id) => this.settlements.post(tid, id, user?.userId));
  }

  @Roles(...STAFF)
  @Post('bulk-cancel')
  async bulkCancel(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.settlements.cancel(tid, id, user?.userId));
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
    return bulkRun(dto.ids, (id) => this.settlements.remove(tid, id));
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSettlementDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.create(tid, dto, user?.userId);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.settlements.get(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateSettlementDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.settlements.update(tid, id, dto, user?.userId);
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
    return this.settlements.remove(tid, id);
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
    return this.settlements.post(tid, id, user?.userId);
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
    return this.settlements.cancel(tid, id, user?.userId);
  }
}
