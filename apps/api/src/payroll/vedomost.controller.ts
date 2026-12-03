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
import { BulkIdsDto, bulkRun } from './bulk-ids.dto';
import {
  canMutateVedomost,
  MyAccess,
  vedomostPageAllowed,
} from './payroll-access';
import {
  CreateSheetDto,
  FillSheetDto,
  UpdateSheetDto,
  UpdateSheetSettingsDto,
} from './vedomost.dto';
import { VedomostService } from './vedomost.service';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-vedomost')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/sheets')
export class VedomostController {
  constructor(
    private readonly sheets: VedomostService,
    private readonly accessSettings: SettingsService,
  ) {}

  private async getAccess(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.accessSettings.getMyAccess(tenantId, user);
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
    const tid = this.sheets.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!vedomostPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Ведомость»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateVedomost(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения ведомости');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePage(tenantId, user);
    return this.sheets.list(tid);
  }

  @Roles(...STAFF)
  @Post('fill')
  async fill(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: FillSheetDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.sheets.fill(tid, dto);
  }

  @Roles(...STAFF)
  @Get('settings')
  async settings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.sheets.getSettings(tid);
  }

  @Roles(...STAFF)
  @Patch('settings')
  async updateSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateSheetSettingsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.sheets.updateSettings(tid, dto);
  }

  @Roles(...STAFF)
  @Get('history')
  async history(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('sheetId') sheetId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.sheets.history(tid, {
      sheetId,
      from,
      to,
      search: q,
    });
  }

  @Roles(...STAFF)
  @Post('bulk-complete')
  async bulkComplete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.sheets.complete(tid, id, user?.userId));
  }

  @Roles(...STAFF)
  @Post('bulk-reopen')
  async bulkReopen(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.sheets.reopen(tid, id, user?.userId));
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
    return bulkRun(dto.ids, (id) => this.sheets.remove(tid, id));
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSheetDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.sheets.create(tid, dto, user?.userId);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.sheets.get(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateSheetDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.sheets.update(tid, id, dto, user?.userId);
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
    return this.sheets.remove(tid, id);
  }

  @Roles(...STAFF)
  @Post(':id/complete')
  async complete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.sheets.complete(tid, id, user?.userId);
  }

  @Roles(...STAFF)
  @Post(':id/reopen')
  async reopen(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.sheets.reopen(tid, id, user?.userId);
  }
}
