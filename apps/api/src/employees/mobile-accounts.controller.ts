import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  MyAccess,
  canMutateMobileAccess,
  mobileAccessPageAllowed,
} from '../access/access-pages-access';
import { SettingsService } from '../settings/settings.service';
import { EmployeesService } from './employees.service';
import { MobileAccountsService } from './mobile-accounts.service';
import {
  IssueTemporaryPasswordsDto,
  SetMobileAccountDto,
  SetMobileAccountStatusDto,
} from './mobile-accounts.dto';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;
const HR_ADMIN = [Role.platform_admin, Role.tenant_admin, Role.hr] as const;

@ApiTags('mobile-accounts')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('mobile-accounts')
export class MobileAccountsController {
  constructor(
    private readonly accounts: MobileAccountsService,
    private readonly employees: EmployeesService,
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
    const tid = this.employees.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!mobileAccessPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Мобильное приложение»');
    }
    return tid;
  }

  private requireMutate(user: AuthUser) {
    if (!canMutateMobileAccess(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения мобильных учётных записей');
    }
  }

  @Roles(...STAFF)
  @Get()
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'filter', required: false, enum: ['with', 'without', 'blocked'] })
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('filter') filter?: 'with' | 'without' | 'blocked',
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.accounts.list(tid, q, filter);
  }

  @Roles(...HR_ADMIN)
  @Post('temporary-passwords')
  async issueTemporary(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: IssueTemporaryPasswordsDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    return this.accounts.issueTemporaryPasswords(tid, dto.scope);
  }

  @Roles(...STAFF)
  @Get(':employeeId')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.accounts.get(tid, employeeId);
  }

  @Roles(...HR_ADMIN)
  @Put(':employeeId')
  async set(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: SetMobileAccountDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    const result = await this.accounts.sync(tid, employeeId, dto.login, (dto.password ?? '').trim());
    return { result, ...(await this.accounts.get(tid, employeeId)) };
  }

  @Roles(...HR_ADMIN)
  @Patch(':employeeId/status')
  async setStatus(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: SetMobileAccountStatusDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    return this.accounts.setActive(tid, employeeId, dto.isActive);
  }

  @Roles(...HR_ADMIN)
  @Delete(':employeeId')
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    return this.accounts.remove(tid, employeeId);
  }
}
