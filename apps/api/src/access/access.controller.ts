import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import { AccessService } from './access.service';
import { AccessReasonDto, BulkAccessDto, GrantAccessDto } from './access.dto';
import {
  MyAccess,
  accessEmployeesPageAllowed,
  accessSectionPageAllowed,
  canMutateAccessGrants,
} from './access-pages-access';

const STAFF = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;
const HR_ADMIN = [Role.platform_admin, Role.tenant_admin, Role.hr] as const;

@ApiTags('access')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('access')
export class AccessController {
  constructor(
    private readonly access: AccessService,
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

  private async requireEmployeesPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.access.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!accessEmployeesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Доступы сотрудников»');
    }
    return tid;
  }

  private async requireSectionPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.access.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!accessSectionPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Доступы»');
    }
    return tid;
  }

  private requireMutateGrants(user: AuthUser) {
    if (!canMutateAccessGrants(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения доступов сотрудников');
    }
  }

  @Roles(...STAFF)
  @Get('options')
  async options(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser) {
    await this.requireEmployeesPage(t, user);
    return this.access.options(user.role);
  }

  @Roles(...STAFF)
  @Get('summary')
  async summary(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireSectionPage(t, user);
    return this.access.summary(tid);
  }

  @Roles(...STAFF)
  @Get('employees')
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'positionId', required: false })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'accessType', required: false })
  @ApiQuery({ name: 'grantStatus', required: false, enum: ['active', 'expiring', 'expired', 'revoked', 'none'] })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async listEmployees(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('divisionId') divisionId?: string,
    @Query('positionId') positionId?: string,
    @Query('locationId') locationId?: string,
    @Query('accessType') accessType?: string,
    @Query('grantStatus') grantStatus?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireEmployeesPage(t, user);
    return this.access.listEmployees(tid, {
      q,
      status,
      divisionId,
      positionId,
      locationId,
      accessType,
      grantStatus,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Roles(...STAFF)
  @Get('employees/:id')
  async getEmployee(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireEmployeesPage(t, user);
    return this.access.getEmployee(tid, id);
  }

  @Roles(...HR_ADMIN)
  @Post('grants')
  async grant(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: GrantAccessDto,
  ) {
    const tid = await this.requireEmployeesPage(t, user);
    this.requireMutateGrants(user);
    return this.access.grant(tid, user, dto);
  }

  @Roles(...HR_ADMIN)
  @Post('grants/:id/revoke')
  async revoke(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccessReasonDto,
  ) {
    const tid = await this.requireEmployeesPage(t, user);
    this.requireMutateGrants(user);
    return this.access.revoke(tid, user, id, dto.reason);
  }

  @Roles(...HR_ADMIN)
  @Post('bulk')
  async bulk(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkAccessDto,
  ) {
    const tid = await this.requireEmployeesPage(t, user);
    this.requireMutateGrants(user);
    return this.access.bulk(tid, user, dto);
  }
}
