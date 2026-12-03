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
import { CreateLoanDto, UpdateLoanDto } from './loans.dto';
import { LoansService } from './loans.service';
import { BulkIdsDto, bulkRun } from './bulk-ids.dto';
import { canMutateLoans, loansPageAllowed, MyAccess } from './payments-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-loans')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/loans')
export class LoansController {
  constructor(
    private readonly loans: LoansService,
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
    const tid = this.loans.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!loansPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Займы»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateLoans(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения займов');
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePage(tenantId, user);
    return this.loans.list(tid);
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
    return bulkRun(dto.ids, (id) => this.loans.complete(tid, id));
  }

  @Roles(...STAFF)
  @Post('bulk-close')
  async bulkClose(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return bulkRun(dto.ids, (id) => this.loans.close(tid, id));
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
    return bulkRun(dto.ids, (id) => this.loans.remove(tid, id));
  }

  @Roles(...STAFF)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateLoanDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.loans.create(tid, dto);
  }

  @Roles(...STAFF)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.loans.get(tid, id);
  }

  @Roles(...STAFF)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLoanDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.loans.update(tid, id, dto);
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
    return this.loans.remove(tid, id);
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
    return this.loans.complete(tid, id);
  }

  @Roles(...STAFF)
  @Post(':id/close')
  async close(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.loans.close(tid, id);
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
    return this.loans.reopen(tid, id);
  }
}
