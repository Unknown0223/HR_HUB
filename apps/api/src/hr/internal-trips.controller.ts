import {
  Body,
  Controller,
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
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import {
  canMutateInternalTrips,
  internalTripsPageAllowed,
  isEmployeeSelfServiceRole,
  isRequestsStaffRole,
} from './requests-access';
import {
  CreateInternalTripDto,
  InternalTripsService,
} from './internal-trips.service';

export class CreateInternalTripBody implements CreateInternalTripDto {
  @ApiProperty() @IsUUID() employeeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() recipientDivisionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() senderDivisionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() quantity?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() requestDate?: string;
  @ApiProperty() @IsDateString() startDate!: string;
  @ApiProperty() @IsDateString() endDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() earlyArrival?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lateDeparture?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bySchedule?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsUUID() workScheduleId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() accrualName?: string;
  @ApiPropertyOptional() @IsOptional() amount?: number | string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() visibility?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() meta?: Record<string, unknown>;
}

export class UpdateInternalTripBody extends CreateInternalTripBody {
  @ApiPropertyOptional() @IsOptional() @IsUUID() declare employeeId: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() declare startDate: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() declare endDate: string;
  @ApiPropertyOptional() @IsOptional() @IsString() requestStatus?: string;
}

export class ReviewInternalTripBody {
  @ApiProperty({ enum: ['approved', 'rejected'] })
  @IsString()
  status!: 'approved' | 'rejected';
  @ApiPropertyOptional() @IsOptional() @IsString() reviewNote?: string;
}

export class BulkInternalTripBody {
  @ApiProperty({ type: [String] }) @IsArray() ids!: string[];
  @ApiProperty() @IsString() action!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reviewNote?: string;
}

@ApiTags('hr-internal-trips')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('hr/internal-trips')
export class InternalTripsController {
  constructor(
    private readonly trips: InternalTripsService,
    private readonly settings: SettingsService,
  ) {}

  private async requireInternalTripsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.trips.requireTenant(tenantId);
    if (isEmployeeSelfServiceRole(user.role)) return tid;
    if (!isRequestsStaffRole(user.role)) {
      throw new ForbiddenException('Нет доступа к разделу «Внутренние командировки»');
    }
    let access;
    try {
      access = await this.settings.getMyAccess(tid, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
    if (!internalTripsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Внутренние командировки»');
    }
    return tid;
  }

  private requireInternalTripsMutate(user: AuthUser) {
    if (!canMutateInternalTrips(user.role)) {
      throw new ForbiddenException(
        'Недостаточно прав для изменения внутренних командировок',
      );
    }
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get()
  async list(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Query('scope') scope?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requireInternalTripsPage(t, user);
    return this.trips.list(tid, {
      scope,
      status,
      q,
      userId: user?.userId,
      userEmail: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('bulk-action')
  async bulk(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: BulkInternalTripBody,
  ) {
    this.requireInternalTripsMutate(user);
    const tid = await this.requireInternalTripsPage(t, user);
    return this.trips.bulkAction(tid, body, {
      email: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Get(':id')
  async get(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireInternalTripsPage(t, user);
    return this.trips.get(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Post()
  async create(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateInternalTripBody,
  ) {
    const tid = await this.requireInternalTripsPage(t, user);
    if (!isEmployeeSelfServiceRole(user.role)) {
      this.requireInternalTripsMutate(user);
    }
    return this.trips.create(tid, dto, {
      userId: user?.userId,
      email: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch(':id')
  async update(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateInternalTripBody,
  ) {
    this.requireInternalTripsMutate(user);
    const tid = await this.requireInternalTripsPage(t, user);
    return this.trips.update(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post(':id/review')
  async review(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: ReviewInternalTripBody,
  ) {
    this.requireInternalTripsMutate(user);
    const tid = await this.requireInternalTripsPage(t, user);
    return this.trips.review(tid, id, body.status, {
      reviewNote: body.reviewNote,
      actorName: user?.email,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
  @Post(':id/cancel')
  async cancel(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireInternalTripsPage(t, user);
    if (!isEmployeeSelfServiceRole(user.role)) {
      this.requireInternalTripsMutate(user);
    }
    return this.trips.cancel(tid, id, user?.email);
  }
}
