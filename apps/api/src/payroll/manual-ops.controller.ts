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
import { CreateManualOpDto, UpdateManualOpDto } from './manual-ops.dto';
import { ManualOpsService } from './manual-ops.service';
import { canMutateManual, manualPageAllowed, MyAccess } from './payroll-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-manual-ops')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/manual-ops')
export class ManualOpsController {
  constructor(
    private readonly ops: ManualOpsService,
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
    const tid = this.ops.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!manualPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Ручные операции»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateManual(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения ручных операций');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePage(tenantId, user);
    return this.ops.list(tid);
  }

  @Roles(...STAFF)
  @Get('history')
  async history(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('opId') opId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.ops.history(tid, { opId, from, to, search: q });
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
    return bulkRun(dto.ids, (id) => this.ops.post(tid, id, user?.userId));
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
    return bulkRun(dto.ids, (id) => this.ops.unpost(tid, id, user?.userId));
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
    return bulkRun(dto.ids, (id) => this.ops.remove(tid, id));
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateManualOpDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.ops.create(tid, dto, user?.userId);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.ops.get(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateManualOpDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.ops.update(tid, id, dto, user?.userId);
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
    return this.ops.remove(tid, id);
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
    return this.ops.post(tid, id, user?.userId);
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
    return this.ops.unpost(tid, id, user?.userId);
  }
}
