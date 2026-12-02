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
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { OrganizationService } from './organization.service';
import {
  CreateDivisionDto,
  CreatePositionDto,
  UpdateActiveDto,
  UpdateDivisionDto,
  UpdatePositionDto,
} from './dto';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { sendCsvAttachment, sendExcelAttachment } from '../common/excel';
import { ImportRowsDto } from '../common/import.dto';
import { SettingsService } from '../settings/settings.service';
import {
  canMutateDivisions,
  divisionsPageAllowed,
} from './divisions-access';
import {
  canMutatePositions,
  positionsPageAllowed,
} from './positions-access';

@ApiTags('organization')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('organization')
export class OrganizationController {
  constructor(
    private readonly org: OrganizationService,
    private readonly settings: SettingsService,
  ) {}

  private async requireDivisionsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.org.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!divisionsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Подразделения»');
    }
    return tid;
  }

  private requireDivisionsMutate(user: AuthUser) {
    if (!canMutateDivisions(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения подразделений');
    }
  }

  private async requirePositionsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.org.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!positionsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Должности»');
    }
    return tid;
  }

  private requirePositionsMutate(user: AuthUser) {
    if (!canMutatePositions(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения должностей');
    }
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('divisions')
  async listDivisions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: 'active' | 'inactive' | 'all',
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    return this.org.listDivisions(tid, status ?? 'all');
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('divisions/tree')
  async divisionTree(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    return this.org.tree(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('divisions/export.xlsx')
  async exportXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res?: Response,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    const { buffer, filename } = await this.org.exportTree(tid, 'xlsx');
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('divisions/export.csv')
  async exportCsv(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res?: Response,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    const { buffer, filename } = await this.org.exportTree(tid, 'csv');
    sendCsvAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('divisions/import/template.xlsx')
  async importTemplateXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res?: Response,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    this.requireDivisionsMutate(user);
    const { buffer, filename } = await this.org.importTemplateXlsx();
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('divisions/import')
  @ApiBody({
    type: ImportRowsDto,
    description:
      'Rows keyed by Worklyn headers or English keys: name, code, parent, group, schedule, manager, openedAt, closedAt, project',
  })
  async importDivisions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: ImportRowsDto,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    this.requireDivisionsMutate(user);
    return this.org.importDivisions(tid, body.rows ?? []);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('divisions')
  async createDivision(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateDivisionDto,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    this.requireDivisionsMutate(user);
    return this.org.createDivision(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('divisions/:id')
  async updateDivision(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDivisionDto,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    this.requireDivisionsMutate(user);
    return this.org.updateDivision(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('divisions/:id')
  async deleteDivision(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    this.requireDivisionsMutate(user);
    return this.org.deleteDivision(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('divisions/:id/active')
  async setDivisionActive(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateActiveDto,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    this.requireDivisionsMutate(user);
    return this.org.setDivisionActive(tid, id, dto.isActive);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('divisions/:id')
  async getDivision(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDivisionsPage(tenantId, user);
    return this.org.getDivision(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('positions')
  async listPositions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: 'active' | 'inactive' | 'all',
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    return this.org.listPositions(tid, status ?? 'all');
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('positions/import/template.xlsx')
  async importPositionTemplateXlsx(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res?: Response,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    this.requirePositionsMutate(user);
    const { buffer, filename } = await this.org.importPositionTemplateXlsx();
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('positions/import')
  @ApiBody({ type: ImportRowsDto })
  async importPositions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: ImportRowsDto,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    this.requirePositionsMutate(user);
    return this.org.importPositions(tid, body.rows ?? []);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('positions')
  async createPosition(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePositionDto,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    this.requirePositionsMutate(user);
    return this.org.createPosition(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('positions/:id')
  async updatePosition(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePositionDto,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    this.requirePositionsMutate(user);
    return this.org.updatePosition(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('positions/:id')
  async deletePosition(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    this.requirePositionsMutate(user);
    return this.org.deletePosition(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('positions/:id/active')
  async setPositionActive(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateActiveDto,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    this.requirePositionsMutate(user);
    return this.org.setPositionActive(tid, id, dto.isActive);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('positions/:id')
  async getPosition(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePositionsPage(tenantId, user);
    return this.org.getPosition(tid, id);
  }
}
