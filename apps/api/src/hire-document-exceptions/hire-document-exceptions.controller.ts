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
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsArray, IsOptional, IsString } from 'class-validator';
import { HireDocumentExceptionsService } from './hire-document-exceptions.service';
import { Roles } from '../auth/decorators';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { SettingsService } from '../settings/settings.service';
import {
  canMutateHireDocumentExceptions,
  hireDocumentExceptionsPageAllowed,
} from '../access/dictionaries-access';

class CreateExceptionDto {
  @ApiProperty() @IsString() divisionId!: string;
  @ApiProperty() @IsString() positionId!: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  documentTypeIds?: string[];
}

class UpdateExceptionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() divisionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() positionId?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  documentTypeIds?: string[];
}

@ApiTags('hire-document-exceptions')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('hire-document-exceptions')
export class HireDocumentExceptionsController {
  constructor(
    private readonly service: HireDocumentExceptionsService,
    private readonly settings: SettingsService,
  ) {}

  private async requirePage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.service.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!hireDocumentExceptionsPageAllowed(access)) {
      throw new ForbiddenException(
        'Нет доступа к разделу «Исключения по документам при приеме»',
      );
    }
    return tid;
  }

  private requireMutate(user: AuthUser) {
    if (!canMutateHireDocumentExceptions(user.role)) {
      throw new ForbiddenException(
        'Недостаточно прав для изменения исключений по документам при приеме',
      );
    }
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get()
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.service.list(tid, q);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    return this.service.findOne(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateExceptionDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    return this.service.create(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateExceptionDto,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    return this.service.update(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete(':id')
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requirePage(tenantId, user);
    this.requireMutate(user);
    return this.service.remove(tid, id);
  }
}
