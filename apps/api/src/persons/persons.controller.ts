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
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { PersonsService } from './persons.service';
import {
  BulkIdsDto,
  BulkPinDto,
  BulkStatusDto,
  CreatePersonDto,
  UpdatePersonDto,
} from './persons.dto';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import {
  canMutatePersons,
  personsPageAllowed,
  redactPersonList,
  redactPersonPii,
} from './persons-access';

@ApiTags('persons')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('persons')
export class PersonsController {
  constructor(
    private readonly persons: PersonsService,
    private readonly settings: SettingsService,
  ) {}

  private async requirePage(tenantId: string | null, user: AuthUser) {
    const tid = this.persons.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException('Не удалось проверить права доступа. Повторите позже.');
    }
    if (!personsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Физические лица»');
    }
    return tid;
  }

  private requireMutate(user: AuthUser) {
    if (!canMutatePersons(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения физических лиц');
    }
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get()
  @ApiQuery({ name: 'unattached', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'fio', required: false })
  @ApiQuery({ name: 'gender', required: false })
  @ApiQuery({ name: 'birthFrom', required: false })
  @ApiQuery({ name: 'birthTo', required: false })
  @ApiQuery({ name: 'regionId', required: false })
  @ApiQuery({ name: 'phone', required: false })
  @ApiQuery({ name: 'blacklisted', required: false })
  @ApiQuery({ name: 'isActive', required: false })
  @ApiQuery({ name: 'pinned', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('unattached') unattached?: string,
    @Query('q') q?: string,
    @Query('fio') fio?: string,
    @Query('gender') gender?: string,
    @Query('birthFrom') birthFrom?: string,
    @Query('birthTo') birthTo?: string,
    @Query('regionId') regionId?: string,
    @Query('phone') phone?: string,
    @Query('blacklisted') blacklisted?: string,
    @Query('isActive') isActive?: string,
    @Query('pinned') pinned?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    const raw = await this.persons.list(tid, {
      unattached: unattached === '1' || unattached === 'true',
      q,
      fio,
      gender,
      birthFrom,
      birthTo,
      regionId,
      phone,
      blacklisted,
      isActive,
      pinned,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
    if (Array.isArray(raw)) {
      return redactPersonList(raw as Record<string, unknown>[], user.role);
    }
    return {
      ...raw,
      items: redactPersonList((raw.items || []) as Record<string, unknown>[], user.role),
    };
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('bulk/status')
  async bulkStatus(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkStatusDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requirePage(tenantId, user);
    return this.persons.bulkStatus(tid, dto.ids, dto.isActive);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('bulk/pin')
  async bulkPin(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkPinDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requirePage(tenantId, user);
    return this.persons.bulkPin(tid, dto.ids, dto.isPinned);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('bulk/delete')
  async bulkDelete(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkIdsDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requirePage(tenantId, user);
    return this.persons.bulkDelete(tid, dto.ids);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePersonDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requirePage(tenantId, user);
    return this.persons.create(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    const row = await this.persons.findOne(tid, id);
    return redactPersonPii(row as unknown as Record<string, unknown>, user.role);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePersonDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requirePage(tenantId, user);
    return this.persons.update(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete(':id')
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    this.requireMutate(user);
    const tid = await this.requirePage(tenantId, user);
    return this.persons.remove(tid, id);
  }
}
