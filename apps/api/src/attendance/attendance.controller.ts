import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { AttendanceService } from './attendance.service';
import { DeviceCredentialAuditService } from './device-credential-audit.service';
import { AdminAuditService } from './admin-audit.service';
import {
  AssignScheduleDto,
  ApplyDeviceConnectivityDto,
  ApplyMarkSettingsDto,
  BulkDeviceIdsDto,
  BulkMarksDto,
  CorrectionMatrixBatchDto,
  CopyMarksDto,
  CopyMarksPreviewDto,
  CreateDeviceDto,
  CreateLocationDto,
  CreateManualMarkDto,
  CreateProductionCalendarDto,
  CreateQrCodeDto,
  CreateScheduleDto,
  DeviceIgnoreDto,
  GpsPunchDto,
  IngestAdminAuditDto,
  IngestHeartbeatDto,
  IngestPunchDto,
  QrPunchDto,
  UpdateDeviceDto,
  UpdateLocationDto,
  UpdateMarkDto,
  UpdateProductionCalendarDto,
  UpdateQrCodeDto,
  UpdateScheduleDto,
  ChangeDevicePasswordDto,
  SyncDevicePasswordDto,
  RemoteDeviceCommandDto,
} from './dto';
import { ImportRowsDto } from '../common/import.dto';
import { sendExcelAttachment } from '../common/excel';
import { Roles, Public } from '../auth/decorators';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SkipTenant } from '../tenant/decorators';
import { PunchIngestGuard } from './punch-ingest.guard';
import { PunchRateLimitGuard } from './punch-rate-limit.guard';
import { SettingsService } from '../settings/settings.service';
import {
  attendancePageAllowed,
  canMutateAttendance,
  canMutateCorrection,
  canMutateLocations,
  canMutateMarks,
  canMutateProblems,
  correctionPageAllowed,
  gpsTrackingPageAllowed,
  latestPageAllowed,
  locationTrackingPageAllowed,
  locationsPageAllowed,
  marksPageAllowed,
  marksReadAllowed,
  problemsPageAllowed,
  type MyAccess,
} from './attendance-access';
import {
  canMutateProductionCalendars,
  canMutateWorkSchedules,
  productionCalendarsPageAllowed,
  workSchedulesPageAllowed,
} from '../catalog/schedules-access';
import {
  canMutateDeviceSecrets,
  canMutateDevices,
  deviceControlPageAllowed,
  devicesPageAllowed,
  devicesReadAllowed,
} from '../access/maintenance-access';

@ApiTags('attendance')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly adminAudit: AdminAuditService,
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

  private async requireAccess(
    tenantId: string | null,
    user: AuthUser,
    allowed: (access: MyAccess) => boolean,
    deny: string,
  ): Promise<string> {
    const tid = this.attendance.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!allowed(access)) throw new ForbiddenException(deny);
    return tid;
  }

  private requireMutate(ok: boolean, deny: string) {
    if (!ok) throw new ForbiddenException(deny);
  }

  private async requireDevicesRead(tenantId: string | null, user: AuthUser): Promise<string> {
    return this.requireAccess(
      tenantId,
      user,
      devicesReadAllowed,
      'Нет доступа к разделу «Устройства»',
    );
  }

  private async requireDevicesPage(tenantId: string | null, user: AuthUser): Promise<string> {
    return this.requireAccess(
      tenantId,
      user,
      devicesPageAllowed,
      'Нет доступа к разделу «Устройства»',
    );
  }

  private async requireDeviceRemotePage(tenantId: string | null, user: AuthUser): Promise<string> {
    return this.requireAccess(
      tenantId,
      user,
      (a) => devicesPageAllowed(a) || deviceControlPageAllowed(a),
      'Нет доступа к разделу «Удалённое управление»',
    );
  }

  // --- Locations ---
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('locations')
  @ApiQuery({ name: 'filter', required: false, description: 'active | inactive' })
  async listLocations(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('filter') filter?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      locationsPageAllowed,
      'Нет доступа к разделу «Локации»',
    );
    return this.attendance.listLocations(tid, filter);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('locations')
  async createLocation(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateLocationDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      locationsPageAllowed,
      'Нет доступа к разделу «Локации»',
    );
    this.requireMutate(canMutateLocations(user.role), 'Недостаточно прав для изменения локаций');
    return this.attendance.createLocation(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('locations/:id')
  async getLocation(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      locationsPageAllowed,
      'Нет доступа к разделу «Локации»',
    );
    return this.attendance.getLocation(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('locations/:id')
  async updateLocation(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLocationDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      locationsPageAllowed,
      'Нет доступа к разделу «Локации»',
    );
    this.requireMutate(canMutateLocations(user.role), 'Недостаточно прав для изменения локаций');
    return this.attendance.updateLocation(tid, id, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Delete('locations/:id')
  async deleteLocation(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      locationsPageAllowed,
      'Нет доступа к разделу «Локации»',
    );
    this.requireMutate(canMutateLocations(user.role), 'Недостаточно прав для изменения локаций');
    return this.attendance.deleteLocation(tid, id);
  }

  // --- Devices ---
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices')
  @ApiQuery({ name: 'filter', required: false, description: 'new = never seen AND status new/registered' })
  async listDevices(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('filter') filter?: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.listDevices(tid, filter, user?.role);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices')
  async createDevice(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateDeviceDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.createDevice(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/register-gw')
  async registerGw(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.registerTenantDevices(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/bulk-delete')
  async bulkDeleteDevices(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkDeviceIdsDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.bulkDeleteDevices(tid, dto.ids);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id')
  async getDevice(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.getDevice(tid, id, user?.role, {
      userId: user?.userId,
      ip: DeviceCredentialAuditService.clientIp(req),
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Get('devices/:id/credential-audits')
  @ApiQuery({ name: 'limit', required: false })
  async listCredentialAudits(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(
      canMutateDeviceSecrets(user.role),
      'Недостаточно прав для аудита учётных данных устройств',
    );
    const n = limit ? Number(limit) : undefined;
    return this.attendance.listDeviceCredentialAudits(
      tid,
      id,
      Number.isFinite(n) ? n : undefined,
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('devices/:id')
  async updateDevice(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDeviceDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.updateDevice(tid, id, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/change-password')
  async changeDevicePassword(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ChangeDevicePasswordDto,
    @Req() req: Request,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.changeDevicePassword(tid, id, dto.newPassword, {
      userId: user?.userId,
      ip: DeviceCredentialAuditService.clientIp(req),
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('devices/:id/apply-connectivity')
  async applyDeviceConnectivity(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ApplyDeviceConnectivityDto = {},
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(
      canMutateDeviceSecrets(user.role),
      'Недостаточно прав для изменения подключения устройств',
    );
    return this.attendance.applyDeviceConnectivity(tid, id, dto || {});
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('devices/:id/confirm-link')
  async confirmDeviceLink(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(
      canMutateDeviceSecrets(user.role),
      'Недостаточно прав для подтверждения связи устройств',
    );
    return this.attendance.confirmDeviceLink(tid, id, {
      userId: user?.userId,
      ip: DeviceCredentialAuditService.clientIp(req),
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/sync-password')
  async syncDevicePassword(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SyncDevicePasswordDto,
    @Req() req: Request,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.syncDevicePassword(tid, id, dto.password, {
      userId: user?.userId,
      ip: DeviceCredentialAuditService.clientIp(req),
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('devices/:id')
  async deleteDevice(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.deleteDevice(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/sync')
  @ApiQuery({
    name: 'force',
    required: false,
    description: 'Re-queue even already synced faces (full reload)',
  })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        force: {
          type: 'boolean',
          description: 'Full reload — all faces again',
        },
        failedOnly: {
          type: 'boolean',
          description: 'Re-queue only failed faces (skip synced)',
        },
      },
    },
  })
  async syncDevice(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('force') forceQ?: string,
    @Body() body?: { force?: boolean; failedOnly?: boolean },
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    const force = body?.force === true || forceQ === '1' || forceQ === 'true';
    const failedOnly = body?.failedOnly === true && !force;
    const queued = await this.attendance.syncDevicePersons(tid, id, { force, failedOnly });
    return { ok: true, queued: true, persons: queued };
  }

  /**
   * Hikvision HttpHostNotification → cloud punches (no PC gateway required).
   * Auth is the per-device pushToken in the URL path.
   */
  @Public()
  @SkipTenant()
  @HttpCode(200)
  @Post('hikvision/events/:pushToken')
  async hikvisionHttpHostEvent(
    @Param('pushToken') pushToken: string,
    @Req() req: Request,
    @Body() body: unknown,
  ) {
    const ct = String(req.headers['content-type'] || '');
    let payload: string | Buffer | Record<string, unknown> | null = null;
    if (Buffer.isBuffer(body)) {
      payload = body;
    } else if (Buffer.isBuffer((req as { body?: unknown }).body)) {
      payload = (req as { body: Buffer }).body;
    } else if (typeof (req as { rawBody?: Buffer }).rawBody !== 'undefined') {
      payload = (req as { rawBody?: Buffer }).rawBody || null;
    } else if (body && typeof body === 'object') {
      payload = body as Record<string, unknown>;
    } else if (typeof body === 'string') {
      payload = body;
    }
    return this.attendance.ingestHikvisionHttpHostEvent(pushToken, payload, ct);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/remote')
  async remoteDevice(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RemoteDeviceCommandDto,
  ) {
    const tid = await this.requireDeviceRemotePage(tenantId, user);
    this.requireMutate(
      canMutateDevices(user.role),
      'Недостаточно прав для удалённого управления устройствами',
    );
    return this.attendance.remoteDeviceCommand(tid, id, dto.action);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/apply-mark-settings')
  async applyMarkSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ApplyMarkSettingsDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.applyMarkSettings(tid, id, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id/persons')
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'q', required: false })
  async listDevicePersons(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.listDevicePersons(tid, id, { page, limit, q });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/persons/sync')
  @ApiQuery({ name: 'force', required: false, description: 'Re-queue even already synced faces' })
  async syncDevicePersons(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('force') force?: string,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.syncDevicePersons(tid, id, {
      force: force === '1' || force === 'true',
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/persons/retry-failed')
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        employeeIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional: retry only these employees',
        },
      },
    },
  })
  async retryFailedFaceSyncs(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body?: { employeeIds?: string[] },
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.retryFailedFaceSyncs(tid, id, { employeeIds: body?.employeeIds });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id/persons/sync-progress')
  async getDevicePersonsSyncProgress(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.getDevicePersonsSyncProgress(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id/marks')
  @ApiQuery({ name: 'all', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async listDeviceMarks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('all') all?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.listDeviceMarks(tid, id, {
      page,
      limit,
      all: all === '1' || all === 'true',
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id/commands')
  async listDeviceCommands(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.listDeviceCommands(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id/ignored-persons')
  @ApiQuery({ name: 'scope', required: false, description: 'attached | available' })
  async listIgnoredPersons(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('scope') scope?: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.listIgnoredPersons(
      tid,
      id,
      scope === 'available' ? 'available' : 'attached',
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/ignored-persons')
  async attachIgnoredPersons(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DeviceIgnoreDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.setIgnoredPersons(tid, id, dto, 'attach');
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('devices/:id/ignored-persons')
  async detachIgnoredPersons(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DeviceIgnoreDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.setIgnoredPersons(tid, id, dto, 'detach');
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('devices/:id/ignored-divisions')
  @ApiQuery({ name: 'scope', required: false, description: 'attached | available' })
  async listIgnoredDivisions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('scope') scope?: string,
  ) {
    const tid = await this.requireDevicesRead(tenantId, user);
    return this.attendance.listIgnoredDivisions(
      tid,
      id,
      scope === 'available' ? 'available' : 'attached',
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/ignored-divisions')
  async attachIgnoredDivisions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DeviceIgnoreDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.setIgnoredDivisions(tid, id, dto, 'attach');
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('devices/:id/ignored-divisions')
  async detachIgnoredDivisions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DeviceIgnoreDto,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.setIgnoredDivisions(tid, id, dto, 'detach');
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('devices/:id/heartbeat')
  async heartbeat(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireDevicesPage(tenantId, user);
    this.requireMutate(canMutateDevices(user.role), 'Недостаточно прав для изменения устройств');
    return this.attendance.heartbeat(tid, id);
  }

  // --- Schedules ---
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('schedules')
  @ApiQuery({ name: 'mode', required: false, description: 'rosters = include assigned employees' })
  async listSchedules(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('mode') mode?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    return this.attendance.listSchedules(tid, mode);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('schedules/:id')
  async getSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    return this.attendance.getSchedule(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedules')
  async createSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateScheduleDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    this.requireMutate(
      canMutateWorkSchedules(user.role),
      'Недостаточно прав для изменения графиков работы',
    );
    return this.attendance.createSchedule(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('schedules/:id')
  async updateSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateScheduleDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    this.requireMutate(
      canMutateWorkSchedules(user.role),
      'Недостаточно прав для изменения графиков работы',
    );
    return this.attendance.updateSchedule(tid, id, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Delete('schedules/:id')
  async deleteSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    this.requireMutate(
      canMutateWorkSchedules(user.role),
      'Недостаточно прав для изменения графиков работы',
    );
    return this.attendance.deleteSchedule(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedules/:id/fill')
  async fillSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body?: { year?: number; weekPattern?: string; dayNormHours?: number },
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    this.requireMutate(
      canMutateWorkSchedules(user.role),
      'Недостаточно прав для изменения графиков работы',
    );
    return this.attendance.fillScheduleYear(
      tid,
      id,
      body as { year?: number; weekPattern?: '6/1' | '5/1' | '5/2'; dayNormHours?: number },
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('schedules/:id/assign')
  async assignSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AssignScheduleDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      workSchedulesPageAllowed,
      'Нет доступа к разделу «Графики работы»',
    );
    this.requireMutate(
      canMutateWorkSchedules(user.role),
      'Недостаточно прав для изменения графиков работы',
    );
    return this.attendance.assignSchedule(tid, id, dto.employeeId);
  }

  // --- Production calendars ---
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('production-calendars')
  async listProductionCalendars(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      productionCalendarsPageAllowed,
      'Нет доступа к разделу «Производственные календари»',
    );
    return this.attendance.listProductionCalendars(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('production-calendars/:id')
  async getProductionCalendar(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      productionCalendarsPageAllowed,
      'Нет доступа к разделу «Производственные календари»',
    );
    return this.attendance.getProductionCalendar(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('production-calendars')
  async createProductionCalendar(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateProductionCalendarDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      productionCalendarsPageAllowed,
      'Нет доступа к разделу «Производственные календари»',
    );
    this.requireMutate(
      canMutateProductionCalendars(user.role),
      'Недостаточно прав для изменения производственных календарей',
    );
    return this.attendance.createProductionCalendar(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('production-calendars/:id')
  async updateProductionCalendar(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateProductionCalendarDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      productionCalendarsPageAllowed,
      'Нет доступа к разделу «Производственные календари»',
    );
    this.requireMutate(
      canMutateProductionCalendars(user.role),
      'Недостаточно прав для изменения производственных календарей',
    );
    return this.attendance.updateProductionCalendar(tid, id, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Delete('production-calendars/:id')
  async deleteProductionCalendar(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      productionCalendarsPageAllowed,
      'Нет доступа к разделу «Производственные календари»',
    );
    this.requireMutate(
      canMutateProductionCalendars(user.role),
      'Недостаточно прав для изменения производственных календарей',
    );
    return this.attendance.deleteProductionCalendar(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('production-calendars/:id/recalculate')
  async recalculateProductionCalendar(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      productionCalendarsPageAllowed,
      'Нет доступа к разделу «Производственные календари»',
    );
    this.requireMutate(
      canMutateProductionCalendars(user.role),
      'Недостаточно прав для изменения производственных календарей',
    );
    return this.attendance.recalculateProductionCalendar(tid, id);
  }

  // --- QR ---
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('qr-codes')
  listQr(@CurrentTenant() tenantId: string | null) {
    return this.attendance.listQrCodes(this.attendance.requireTenant(tenantId));
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('qr-codes')
  createQr(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: CreateQrCodeDto,
  ) {
    return this.attendance.createQrCode(
      this.attendance.requireTenant(tenantId),
      dto,
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('qr-codes/:id')
  updateQr(
    @CurrentTenant() tenantId: string | null,
    @Param('id') id: string,
    @Body() dto: UpdateQrCodeDto,
  ) {
    return this.attendance.updateQrCode(
      this.attendance.requireTenant(tenantId),
      id,
      dto,
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(
    Role.platform_admin,
    Role.tenant_admin,
    Role.hr,
    Role.manager,
    Role.employee,
  )
  @Post('punches/qr')
  punchQr(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: QrPunchDto,
  ) {
    return this.attendance.punchQr(
      this.attendance.requireTenant(tenantId),
      dto,
    );
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(
    Role.platform_admin,
    Role.tenant_admin,
    Role.hr,
    Role.manager,
    Role.employee,
  )
  @Post('punches/gps')
  punchGps(
    @CurrentTenant() tenantId: string | null,
    @Body() dto: GpsPunchDto,
  ) {
    return this.attendance.punchGps(
      this.attendance.requireTenant(tenantId),
      dto,
    );
  }

  // --- Marks / days / problems ---
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('marks')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'markTypes', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async listMarks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('locationId') locationId?: string,
    @Query('divisionId') divisionId?: string,
    @Query('markTypes') markTypes?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksReadAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    return this.attendance.listMarks(tid, {
      from,
      to,
      employeeId,
      locationId,
      divisionId,
      markTypes,
      q,
      page,
      limit,
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('marks/latest')
  @ApiQuery({ name: 'limit', required: false })
  async listLatestMarks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      latestPageAllowed,
      'Нет доступа к разделу «Последние отметки»',
    );
    return this.attendance.listLatestMarks(tid, limit ? Number(limit) : 12);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('marks/import/template.xlsx')
  async marksImportTemplate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    const { buffer, filename } = await this.attendance.marksImportTemplate();
    sendExcelAttachment(res, buffer, filename);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('marks/import')
  @ApiBody({ type: ImportRowsDto })
  async importMarks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: ImportRowsDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.importMarks(tid, body.rows ?? []);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('marks')
  async createMark(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateManualMarkDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.createManualMark(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('marks/bulk')
  async bulkMarks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkMarksDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.bulkMarks(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('correction-matrix')
  @ApiQuery({ name: 'month', required: true, example: '2026-09' })
  @ApiQuery({ name: 'divisionIds', required: false })
  @ApiQuery({ name: 'positionIds', required: false })
  @ApiQuery({ name: 'scheduleIds', required: false })
  @ApiQuery({ name: 'locationIds', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async correctionMatrix(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('month') month: string,
    @Query('divisionIds') divisionIds?: string,
    @Query('positionIds') positionIds?: string,
    @Query('scheduleIds') scheduleIds?: string,
    @Query('locationIds') locationIds?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      correctionPageAllowed,
      'Нет доступа к разделу «Корректировка табеля»',
    );
    return this.attendance.correctionMatrix(tid, {
      month,
      divisionIds,
      positionIds,
      scheduleIds,
      locationIds,
      q,
      limit,
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('correction-matrix/batch')
  async correctionMatrixBatch(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CorrectionMatrixBatchDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      correctionPageAllowed,
      'Нет доступа к разделу «Корректировка табеля»',
    );
    this.requireMutate(
      canMutateCorrection(user.role),
      'Недостаточно прав для корректировки табеля',
    );
    return this.attendance.applyCorrectionMatrixBatch(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('marks/repair-device-times')
  async repairMarksDeviceTimes(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body?: { limit?: number; recalcDays?: number },
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    return this.attendance.repairMarksToDeviceTime(tid, {
      limit: body?.limit,
      recalcDays: body?.recalcDays,
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('marks/copy/preview')
  async copyMarksPreview(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CopyMarksPreviewDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.copyMarksPreview(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('marks/copy')
  async copyMarks(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CopyMarksDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.copyMarks(tid, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('marks/:id')
  async getMark(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksReadAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    return this.attendance.getMark(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('marks/:id')
  async updateMark(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateMarkDto,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.updateMark(tid, id, dto);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Delete('marks/:id')
  async deleteMark(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      marksPageAllowed,
      'Нет доступа к разделу «Отметки»',
    );
    this.requireMutate(canMutateMarks(user.role), 'Недостаточно прав для изменения отметок');
    return this.attendance.deleteMark(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('location-tracking')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  async locationTracking(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('divisionId') divisionId?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      locationTrackingPageAllowed,
      'Нет доступа к разделу «Отслеживание местоположения»',
    );
    return this.attendance.locationTracking(tid, {
      from,
      to,
      employeeId,
      divisionId,
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('gps-tracking')
  @ApiQuery({ name: 'q', required: false })
  async gpsTrackingBoard(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      gpsTrackingPageAllowed,
      'Нет доступа к разделу «GPS отслеживание»',
    );
    return this.attendance.gpsTrackingBoard(tid, { q });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('gps-tracking/:employeeId')
  @ApiQuery({ name: 'date', required: false })
  async gpsTrackingDetail(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Query('date') date?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      gpsTrackingPageAllowed,
      'Нет доступа к разделу «GPS отслеживание»',
    );
    return this.attendance.gpsTrackingDetail(tid, employeeId, date);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('days')
  @ApiQuery({ name: 'date', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async listDays(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('date') date?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      attendancePageAllowed,
      'Нет доступа к разделу «Журнал посещаемости»',
    );
    return this.attendance.listDays(tid, { date, page, limit });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('problems')
  async listProblems(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      problemsPageAllowed,
      'Нет доступа к разделу «Проблемные отметки»',
    );
    return this.attendance.listProblems(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Patch('problems/:id/resolve')
  async resolveProblem(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      problemsPageAllowed,
      'Нет доступа к разделу «Проблемные отметки»',
    );
    this.requireMutate(
      canMutateProblems(user.role),
      'Недостаточно прав для разрешения проблемных отметок',
    );
    return this.attendance.resolveProblem(tid, id);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Post('days/mark-absents')
  async markAbsents(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    const tid = await this.requireAccess(
      tenantId,
      user,
      attendancePageAllowed,
      'Нет доступа к разделу «Журнал посещаемости»',
    );
    this.requireMutate(
      canMutateAttendance(user.role),
      'Недостаточно прав для изменения журнала посещаемости',
    );
    return this.attendance.markAbsentsForToday(tid);
  }

  /**
   * Device gateway / integrations punch ingest.
   * Production: PUNCH_INGEST_API_KEY is required (API will not start without it).
   * Local/dev: empty key stays open for lab. Set key → require X-Punch-Key (or Bearer).
   * Optional: PUNCH_INGEST_RATE_LIMIT_PER_MIN → per-IP rate limit (0/unset = off).
   * NATS consumer path is separate and unaffected.
   */
  @Public()
  @SkipTenant()
  @UseGuards(PunchIngestGuard, PunchRateLimitGuard)
  @ApiHeader({
    name: 'X-Punch-Key',
    required: false,
    description:
      'Required in production and whenever PUNCH_INGEST_API_KEY is set',
  })
  @Post('punches/ingest')
  ingest(@Body() dto: IngestPunchDto) {
    return this.attendance.ingestPunch(dto);
  }

  /** Device-gw online pulse (~8s). Auth same as punches/ingest. */
  @Public()
  @SkipTenant()
  @UseGuards(PunchIngestGuard, PunchRateLimitGuard)
  @ApiHeader({
    name: 'X-Punch-Key',
    required: false,
    description:
      'Required in production and whenever PUNCH_INGEST_API_KEY is set',
  })
  @Post('heartbeats/ingest')
  ingestHeartbeat(@Body() dto: IngestHeartbeatDto) {
    return this.attendance.recordDeviceHeartbeat(dto);
  }

  /** Device-gw report of a local admin session (who + what changed). Auth same as punches/ingest. */
  @Public()
  @SkipTenant()
  @UseGuards(PunchIngestGuard, PunchRateLimitGuard)
  @ApiHeader({
    name: 'X-Punch-Key',
    required: false,
    description:
      'Required in production and whenever PUNCH_INGEST_API_KEY is set',
  })
  @HttpCode(200)
  @Post('devices/admin-audit/ingest')
  ingestAdminAudit(@Body() dto: IngestAdminAuditDto) {
    return this.adminAudit.recordAdminAudit(dto);
  }
}
