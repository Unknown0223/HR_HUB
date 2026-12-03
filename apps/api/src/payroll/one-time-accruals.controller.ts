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
  CalculateOneTimeAccrualDto,
  CreateOneTimeAccrualDto,
  FillOneTimeAccrualDto,
  UpdateOneTimeAccrualDto,
} from './one-time-accruals.dto';
import { OneTimeAccrualsService } from './one-time-accruals.service';
import { BulkIdsDto, bulkRun } from './bulk-ids.dto';
import {
  canMutateOneTimeAccruals,
  MyAccess,
  oneTimeAccrualsPageAllowed,
} from './payments-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-one-time-accruals')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/one-time-accruals')
export class OneTimeAccrualsController {
  constructor(
    private readonly docs: OneTimeAccrualsService,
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
    if (!oneTimeAccrualsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Разовые начисления»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateOneTimeAccruals(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения разовых начислений');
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
    @Body() dto: FillOneTimeAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.fill(tid, dto);
  }

  @Roles(...STAFF)
  @Post('calculate')
  async calculate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CalculateOneTimeAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.calculate(tid, dto);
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
    @Body() dto: CreateOneTimeAccrualDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.create(tid, dto, user?.userId);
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
    @Body() dto: UpdateOneTimeAccrualDto,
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
