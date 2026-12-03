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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  DocumentType,
  RequestStatus,
  RequestType,
  Role,
} from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
} from 'class-validator';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { HrService } from './hr.service';
import { canMutateHrDocuments, hrDocumentsPageAllowed } from './hr-documents-access';
import { canMutateHrRequests, hrRequestsPageAllowed } from './hr-requests-access';
import { absencesPageAllowed, canMutateAbsences } from './absences-access';
import {
  canMutateEmployeeRequests,
  employeeRequestTypePageAllowed,
  isEmployeeSelfServiceRole,
  isRequestsStaffRole,
} from './requests-access';
import {
  absenceTypesPageAllowed,
  canMutateAbsenceTypes,
} from '../access/dictionaries-access';
import { Roles } from '../auth/decorators';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { sendExcelAttachment } from '../common/excel';
import { SettingsService } from '../settings/settings.service';

export class CreateAbsenceTypeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() calcKind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() accrualName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() timeTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowEmployeeRequest?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() trackUnusedTime?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requestTimeLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() providedIn?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAnnual?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() daysPerYear?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() limitDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() monthlyQtyLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() monthlyHourLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() carryoverPolicy?: string;
}

export class UpdateAbsenceTypeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() calcKind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() accrualName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() timeTypeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowEmployeeRequest?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() trackUnusedTime?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requestTimeLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() providedIn?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAnnual?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() daysPerYear?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() limitDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() monthlyQtyLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() monthlyHourLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() carryoverPolicy?: string | null;
}

export class CreateAbsenceDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsString() absenceTypeId!: string;
  @ApiProperty() @IsDateString() startDate!: string;
  @ApiProperty() @IsDateString() endDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() managerNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() documentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() documentDate?: string;
  @ApiPropertyOptional({ enum: RequestStatus })
  @IsOptional()
  @IsEnum(RequestStatus)
  status?: RequestStatus;
  @ApiPropertyOptional({ description: 'part_day | full_day | multi_day and extra fields' })
  @IsOptional()
  @IsObject()
  meta?: Record<string, unknown>;
}

export class UpdateAbsenceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() absenceTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() managerNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() documentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() documentDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() meta?: Record<string, unknown>;
}

export class UpdateAbsenceStatusDto {
  @ApiPropertyOptional({ enum: RequestStatus })
  @IsOptional()
  @IsEnum(RequestStatus)
  status?: RequestStatus;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewNote?: string;
  @ApiPropertyOptional({ description: 'complete | cancel | restore | approve | reject' })
  @IsOptional()
  @IsString()
  action?: string;
}

export class BulkAbsenceActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  ids!: string[];
  @ApiProperty({ description: 'approve | reject | cancel | restore | complete | delete' })
  @IsString()
  action!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewNote?: string;
}

export class AbsenceTypeEmployeesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  employeeIds!: string[];
  @ApiPropertyOptional({ description: 'planned | carryover' })
  @IsOptional()
  @IsString()
  accrualKind?: string;
}

export class CreateRequestDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty({ enum: RequestType }) @IsEnum(RequestType) type!: RequestType;
  @ApiProperty() @IsString() title!: string;
  @ApiPropertyOptional() @IsOptional() payload?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() visibility?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() createdByUserId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assigneeUserId?: string;
}

export class ReviewRequestDto {
  @ApiProperty({ enum: [RequestStatus.approved, RequestStatus.rejected] })
  @IsEnum(RequestStatus)
  status!: RequestStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() reviewNote?: string;
}

export class UpdateRequestDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() title?: string;
  @ApiPropertyOptional() @IsOptional() payload?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() visibility?: string;
}

export class BulkRequestActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  ids!: string[];
  @ApiProperty({ description: 'approve | reject | restore | cancel | delete' })
  @IsString()
  action!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reviewNote?: string;
}

export class HrChangeLineDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() staffPositionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() divisionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() positionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employmentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class UpsertHrChangeRequestDto {
  @ApiProperty({ enum: ['open_position', 'hire', 'transfer', 'transfer_batch', 'dismiss'] })
  @IsString()
  kind!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() number?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() requestDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() divisionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() positionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() staffPositionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveDate?: string;
  @ApiPropertyOptional() @IsOptional() quantity?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() employmentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dismissalReasonId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() candidateGender?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() candidateFirstName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() candidateLastName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() candidateMiddleName?: string;
  @ApiPropertyOptional() @IsOptional() payload?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [HrChangeLineDto] })
  @IsOptional()
  lines?: HrChangeLineDto[];
}

export class CreateDocumentDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty({ enum: DocumentType }) @IsEnum(DocumentType) type!: DocumentType;
  @ApiProperty() @IsString() title!: string;
  @ApiProperty() @IsDateString() documentDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() payload?: Record<string, unknown>;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() title?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() documentDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() number?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() payload?: Record<string, unknown>;
}

@ApiTags('hr')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('hr')
export class HrController {
  constructor(
    private readonly hr: HrService,
    private readonly settings: SettingsService,
  ) {}

  private async requireDocumentsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.hr.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!hrDocumentsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Кадровые документы»');
    }
    return tid;
  }

  private requireDocumentsMutate(user: AuthUser) {
    if (!canMutateHrDocuments(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения кадровых документов');
    }
  }

  private async requireHrRequestsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.hr.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!hrRequestsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Заявки на кадровые изменения»');
    }
    return tid;
  }

  private requireHrRequestsMutate(user: AuthUser) {
    if (!canMutateHrRequests(user.role)) {
      throw new ForbiddenException(
        'Недостаточно прав для изменения заявок на кадровые изменения',
      );
    }
  }

  private async requireAbsencesPage(tenantId: string | null, user: AuthUser) {
    const tid = this.hr.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!absencesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Отсутствия»');
    }
    return tid;
  }

  private requireAbsencesMutate(user: AuthUser) {
    if (!canMutateAbsences(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения отсутствий');
    }
  }

  private async requireEmployeeRequestsPage(
    tenantId: string | null,
    user: AuthUser,
    type?: string | null,
  ) {
    const tid = this.hr.requireTenant(tenantId);
    if (isEmployeeSelfServiceRole(user.role)) return tid;
    if (!isRequestsStaffRole(user.role)) {
      throw new ForbiddenException('Нет доступа к разделу «Заявки»');
    }
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!employeeRequestTypePageAllowed(access, type)) {
      throw new ForbiddenException('Нет доступа к разделу «Заявки»');
    }
    return tid;
  }

  private requireEmployeeRequestsMutate(user: AuthUser) {
    if (!canMutateEmployeeRequests(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения заявок');
    }
  }

  private async requireEmployeeRequestsPageForId(
    tenantId: string | null,
    user: AuthUser,
    id: string,
  ) {
    const tid = this.hr.requireTenant(tenantId);
    if (isEmployeeSelfServiceRole(user.role)) return { tid, type: null as string | null };
    const row = await this.hr.getRequest(tid, id);
    const type = row?.type ? String(row.type) : null;
    await this.requireEmployeeRequestsPage(tid, user, type);
    return { tid, type };
  }

  private async requireAbsenceTypesPage(tenantId: string | null, user: AuthUser) {
    const tid = this.hr.requireTenant(tenantId);
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!absenceTypesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Виды отсутствий»');
    }
    return tid;
  }

  private requireAbsenceTypesMutate(user: AuthUser) {
    if (!canMutateAbsenceTypes(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения видов отсутствий');
    }
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get('absence-types')
  async listAbsenceTypes(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('all') all?: string,
  ) {
    // Employees use the list as a lookup (me/mobile also expose dedicated routes).
    const tid = isEmployeeSelfServiceRole(user.role)
      ? this.hr.requireTenant(t)
      : await this.requireAbsenceTypesPage(t, user);
    return this.hr.listAbsenceTypes(tid, {
      includeInactive: all === '1' || all === 'true',
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('absence-types/:id/employees')
  async listAbsenceTypeEmployees(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('scope') scope?: string,
    @Query('accrualKind') accrualKind?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    return this.hr.listAbsenceTypeEmployees(tid, id, {
      scope: scope === 'available' ? 'available' : 'attached',
      accrualKind,
      q,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('absence-types/:id/employees/attach')
  async attachAbsenceTypeEmployees(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: AbsenceTypeEmployeesDto,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    this.requireAbsenceTypesMutate(user);
    return this.hr.attachAbsenceTypeEmployees(tid, id, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('absence-types/:id/employees/detach')
  async detachAbsenceTypeEmployees(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: AbsenceTypeEmployeesDto,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    this.requireAbsenceTypesMutate(user);
    return this.hr.detachAbsenceTypeEmployees(tid, id, body);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('absence-types/:id')
  async getAbsenceType(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    return this.hr.getAbsenceType(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('absence-types')
  async createAbsenceType(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAbsenceTypeDto,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    this.requireAbsenceTypesMutate(user);
    return this.hr.createAbsenceType(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('absence-types/:id')
  async updateAbsenceType(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAbsenceTypeDto,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    this.requireAbsenceTypesMutate(user);
    return this.hr.updateAbsenceType(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('absence-types/:id')
  async deleteAbsenceType(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsenceTypesPage(t, user);
    this.requireAbsenceTypesMutate(user);
    return this.hr.deleteAbsenceType(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('absences')
  async listAbsences(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('posted') posted?: string,
    @Query('scope') scope?: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    return this.hr.listAbsences(tid, {
      employeeId,
      status,
      from,
      to,
      q,
      posted,
      scope,
      userEmail: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences/bulk-action')
  async bulkAbsenceAction(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: BulkAbsenceActionDto,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.bulkAbsenceAction(tid, body, {
      actorName: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('absences/:id')
  async getAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    return this.hr.getAbsence(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences')
  async createAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAbsenceDto,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.createAbsence(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('absences/:id')
  async updateAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateAbsenceDto,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.updateAbsence(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences/:id/post')
  async postAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.updateAbsenceStatus(tid, id, RequestStatus.approved);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences/:id/unpost')
  async unpostAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.updateAbsenceStatus(tid, id, RequestStatus.draft);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Delete('absences/:id')
  async deleteAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.deleteAbsence(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('absences/:id/status')
  async updateAbsenceStatus(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: UpdateAbsenceStatusDto,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    const actor = user?.email || undefined;
    if (body.action) {
      return this.hr.applyAbsenceAction(tid, id, body.action, {
        reviewNote: body.reviewNote,
        actorName: actor,
      });
    }
    if (!body.status) {
      return this.hr.getAbsence(tid, id);
    }
    return this.hr.updateAbsenceStatus(tid, id, body.status, body.reviewNote, actor);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences/:id/complete')
  async completeAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.applyAbsenceAction(tid, id, 'complete', {
      actorName: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences/:id/cancel')
  async cancelAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.applyAbsenceAction(tid, id, 'cancel', {
      actorName: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('absences/:id/restore')
  async restoreAbsence(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAbsencesPage(t, user);
    this.requireAbsencesMutate(user);
    return this.hr.applyAbsenceAction(tid, id, 'restore', {
      actorName: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get('requests')
  async listRequests(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: RequestStatus,
    @Query('type') type?: RequestType,
    @Query('scope') scope?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requireEmployeeRequestsPage(t, user, type);
    return this.hr.listRequests(tid, {
      status,
      type,
      scope,
      q,
      userId: user?.userId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('requests/bulk-action')
  async bulkRequestAction(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: BulkRequestActionDto,
  ) {
    this.requireEmployeeRequestsMutate(user);
    const tid = await this.requireEmployeeRequestsPage(t, user);
    return this.hr.bulkRequestAction(tid, body, {
      actorName: user?.email ?? user?.userId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get('requests/:id')
  async getRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const { tid } = await this.requireEmployeeRequestsPageForId(t, user, id);
    return this.hr.getRequest(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Post('requests')
  async createRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateRequestDto,
  ) {
    const tid = await this.requireEmployeeRequestsPage(t, user, dto.type);
    if (!isEmployeeSelfServiceRole(user.role)) {
      this.requireEmployeeRequestsMutate(user);
    }
    return this.hr.createRequest(tid, dto, user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Patch('requests/:id')
  async updateRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateRequestDto,
  ) {
    const { tid } = await this.requireEmployeeRequestsPageForId(t, user, id);
    if (!isEmployeeSelfServiceRole(user.role)) {
      this.requireEmployeeRequestsMutate(user);
    }
    return this.hr.updateRequest(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Delete('requests/:id')
  async deleteRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const { tid } = await this.requireEmployeeRequestsPageForId(t, user, id);
    if (!isEmployeeSelfServiceRole(user.role)) {
      this.requireEmployeeRequestsMutate(user);
    }
    return this.hr.deleteRequest(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('requests/:id/review')
  async reviewRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewRequestDto,
  ) {
    this.requireEmployeeRequestsMutate(user);
    const { tid } = await this.requireEmployeeRequestsPageForId(t, user, id);
    return this.hr.reviewRequest(tid, id, dto, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('requests/:id/restore')
  async restoreRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    this.requireEmployeeRequestsMutate(user);
    const { tid } = await this.requireEmployeeRequestsPageForId(t, user, id);
    return this.hr.restoreRequest(tid, id, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Post('requests/:id/cancel')
  async cancelRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const { tid } = await this.requireEmployeeRequestsPageForId(t, user, id);
    if (!isEmployeeSelfServiceRole(user.role)) {
      this.requireEmployeeRequestsMutate(user);
    }
    return this.hr.cancelRequest(tid, id, user?.email ?? user?.userId);
  }

  // —— Personnel change requests (каталог) ——

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('change-requests')
  async listChangeRequests(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('kind') kind?: string,
    @Query('status') status?: RequestStatus,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    return this.hr.listChangeRequests(tid, { kind, status });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('change-requests/export.xlsx')
  async exportChangeRequests(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('kind') kind?: string,
    @Query('status') status?: RequestStatus,
    @Res() res?: Response,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    const { buffer, filename } = await this.hr.exportChangeRequests(tid, {
      kind,
      status,
    });
    sendExcelAttachment(res!, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('change-requests/:id')
  async getChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    return this.hr.getChangeRequest(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('change-requests')
  async createChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpsertHrChangeRequestDto,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    this.requireHrRequestsMutate(user);
    return this.hr.createChangeRequest(
      tid,
      dto,
      user?.userId,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('change-requests/:id')
  async updateChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpsertHrChangeRequestDto,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    this.requireHrRequestsMutate(user);
    return this.hr.updateChangeRequest(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Delete('change-requests/:id')
  async deleteChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    this.requireHrRequestsMutate(user);
    return this.hr.deleteChangeRequest(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('change-requests/:id/submit')
  async submitChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    this.requireHrRequestsMutate(user);
    return this.hr.submitChangeRequest(tid, id, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('change-requests/:id/review')
  async reviewChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewRequestDto,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    this.requireHrRequestsMutate(user);
    return this.hr.reviewChangeRequest(
      tid,
      id,
      dto,
      user?.email ?? user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('change-requests/:id/cancel')
  async cancelChangeRequest(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireHrRequestsPage(t, user);
    this.requireHrRequestsMutate(user);
    return this.hr.cancelChangeRequest(tid, id, user?.email ?? user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('documents')
  async listDocuments(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('type') type?: DocumentType,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    return this.hr.listDocuments(tid, {
      q,
      type,
      status,
      employeeId,
      from,
      to,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('documents/export.xlsx')
  async exportDocuments(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
    @Query('q') q?: string,
    @Query('type') type?: DocumentType,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    const { buffer, filename } = await this.hr.exportDocumentsXlsx(tid, {
      q,
      type,
      status,
      employeeId,
      from,
      to,
    });
    sendExcelAttachment(res, buffer, filename);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('documents/:id')
  async getDocument(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    return this.hr.getDocument(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('documents/:id/history')
  async documentHistory(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    return this.hr.documentHistory(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('documents/:id/files')
  async listDocumentFiles(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    return this.hr.listDocumentFiles(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('documents/:id/files')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 12 * 1024 * 1024 },
    }),
  )
  async addDocumentFile(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.addDocumentFile(tid, id, file, user?.userId, user?.email);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('documents/:id/files/:fileId')
  async getDocumentFile(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    return this.hr.getDocumentFileUrl(tid, id, fileId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('documents/:id/files/:fileId')
  async deleteDocumentFile(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.deleteDocumentFile(tid, id, fileId, user?.userId, user?.email);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('documents')
  async createDocument(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateDocumentDto,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.createDocument(tid, dto, user?.userId, user?.email);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('documents/:id')
  async updateDocument(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDocumentDto,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.updateDocument(tid, id, dto, user?.userId, user?.email);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('documents/:id/post')
  async postDocument(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.postDocument(
      tid,
      id,
      user?.email ?? user?.userId,
      user?.userId,
    );
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('documents/:id/unpost')
  async unpostDocument(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.unpostDocument(tid, id, user?.userId, user?.email);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('documents/:id/cancel')
  async cancelDocument(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDocumentsPage(t, user);
    this.requireDocumentsMutate(user);
    return this.hr.cancelDocument(
      tid,
      id,
      user?.email ?? user?.userId,
      user?.userId,
    );
  }
}
