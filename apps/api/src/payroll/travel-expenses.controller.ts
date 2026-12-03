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
import { CreateTravelExpenseDto, UpdateTravelExpenseDto } from './travel-expenses.dto';
import { TravelExpensesService } from './travel-expenses.service';
import { BulkIdsDto, bulkRun } from './bulk-ids.dto';
import {
  canMutateTravelExpenses,
  MyAccess,
  travelExpensesPageAllowed,
} from './payments-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('payroll-travel-expenses')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('payroll/travel-expenses')
export class TravelExpensesController {
  constructor(
    private readonly docs: TravelExpensesService,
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
    if (!travelExpensesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Авансовый отчет по командировке»');
    }
    return tid;
  }

  private requireWrite(user: AuthUser) {
    if (!canMutateTravelExpenses(user.role)) {
      throw new ForbiddenException(
        'Недостаточно прав для изменения авансовых отчетов по командировке',
      );
    }
  }

  @Roles(...STAFF)
  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePage(tenantId, user);
    return this.docs.list(tid);
  }

  @Roles(...STAFF)
  @Get('trips')
  async trips(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('employeeId') employeeId?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.docs.listTrips(tid, employeeId);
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
    return bulkRun(dto.ids, (id) => this.docs.complete(tid, id));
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
    @Body() dto: CreateTravelExpenseDto,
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
    @Body() dto: UpdateTravelExpenseDto,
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
  @Post(':id/complete')
  async complete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireWrite(user);
    return this.docs.complete(tid, id);
  }
}
