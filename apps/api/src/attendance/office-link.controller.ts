import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { SkipTenant } from '../tenant/decorators';
import { AttendanceService } from './attendance.service';
import {
  OfficeLinkAuthContext,
  OfficeLinkAuthGuard,
} from './office-link-auth.guard';
import {
  OfficeLinkAnnounceDto,
  OfficeLinkDeviceDto,
  OfficeLinkReconnectDto,
} from './dto';

const CurrentOfficeLinkAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): OfficeLinkAuthContext | undefined => {
    const req = ctx.switchToHttp().getRequest<{
      officeLinkAuth?: OfficeLinkAuthContext;
    }>();
    return req.officeLinkAuth;
  },
);

@ApiTags('office-link')
@Public()
@SkipTenant()
@UseGuards(OfficeLinkAuthGuard)
@ApiHeader({ name: 'X-Device-Link-Key', required: false })
@ApiHeader({ name: 'X-Pairing-Token', required: false })
@Controller('attendance/office-link')
export class OfficeLinkController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('ping')
  ping(@Query('tenantCode') tenantCode?: string) {
    return this.attendance.officeLinkPing(tenantCode || 'demo');
  }

  @Post('announce')
  @HttpCode(200)
  announce(@Body() dto: OfficeLinkAnnounceDto) {
    return this.attendance.officeLinkAnnounce(
      dto.tenantCode || 'demo',
      dto.tunnelUrl,
      dto.deviceId,
      dto.reachMode,
    );
  }

  @Post('device')
  @HttpCode(200)
  device(
    @Body() dto: OfficeLinkDeviceDto,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    return this.attendance.officeLinkDevice(dto.tenantCode || 'demo', dto, {
      provisionSessionId: auth?.pairing?.sessionId,
    });
  }

  /** Locations for office-link GUI (pairing tenant wins over tenantCode query). */
  @Get('locations')
  locations(
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    if (auth?.pairing?.tenantId) {
      return this.attendance.officeLinkLocationsForTenant(auth.pairing.tenantId);
    }
    return this.attendance.officeLinkLocations(tenantCode || 'demo');
  }

  /**
   * List active devices with vault passwords for LAN reconnect
   * (pairing token or link key). Audit-logged as view.
   */
  @Get('devices')
  listDevices(
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    if (auth?.pairing?.tenantId) {
      return this.attendance.officeLinkListDevices(auth.pairing.tenantId, {
        userId: auth.pairing.createdById ?? null,
      });
    }
    return this.attendance.officeLinkListDevicesByCode(tenantCode || 'demo');
  }

  /**
   * Update host/port after Wi‑Fi change — no password rotate,
   * no pendingAdminConfirm.
   */
  @Post('reconnect')
  @HttpCode(200)
  reconnect(
    @Body() dto: OfficeLinkReconnectDto,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    if (auth?.pairing?.tenantId) {
      return this.attendance.officeLinkReconnect(auth.pairing.tenantId, dto, {
        userId: auth.pairing.createdById ?? null,
      });
    }
    return this.attendance.officeLinkReconnectByCode(dto.tenantCode || 'demo', dto);
  }

  /** Pending faces for on-demand LAN enroll (phone/PC on office Wi‑Fi). */
  @Get('devices/:deviceId/pending-faces')
  pendingFaces(
    @Param('deviceId') deviceId: string,
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    if (auth?.pairing?.tenantId) {
      return this.attendance.officeLinkPendingFaces(
        auth.pairing.tenantId,
        deviceId,
      );
    }
    return this.attendance.resolveTenantByCode(tenantCode || 'demo').then((t) =>
      this.attendance.officeLinkPendingFaces(t.id, deviceId),
    );
  }

  @Post('devices/:deviceId/faces/:faceSyncId/ack')
  @HttpCode(200)
  ackFace(
    @Param('deviceId') deviceId: string,
    @Param('faceSyncId') faceSyncId: string,
    @Body() body: { ok?: boolean; error?: string; action?: string },
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    const dto = {
      ok: Boolean(body?.ok),
      error: body?.error,
      action: body?.action === 'delete' ? ('delete' as const) : ('upsert' as const),
    };
    if (auth?.pairing?.tenantId) {
      return this.attendance.officeLinkAckFaceSync(
        auth.pairing.tenantId,
        deviceId,
        faceSyncId,
        dto,
      );
    }
    return this.attendance.resolveTenantByCode(tenantCode || 'demo').then((t) =>
      this.attendance.officeLinkAckFaceSync(t.id, deviceId, faceSyncId, dto),
    );
  }

  @Post('devices/:deviceId/ensure-push')
  @HttpCode(200)
  ensurePush(
    @Param('deviceId') deviceId: string,
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    if (auth?.pairing?.tenantId) {
      return this.attendance
        .ensureHikPushConfig(deviceId, auth.pairing.tenantId)
        .then((hikPush) => ({ ok: true, hikPush }));
    }
    return this.attendance.resolveTenantByCode(tenantCode || 'demo').then((t) =>
      this.attendance
        .ensureHikPushConfig(deviceId, t.id)
        .then((hikPush) => ({ ok: true, hikPush })),
    );
  }

  /** Face sync progress for Link UI / worklyn CLI (same as Web sync-progress). */
  @Get('devices/:deviceId/sync-progress')
  syncProgress(
    @Param('deviceId') deviceId: string,
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    if (auth?.pairing?.tenantId) {
      return this.attendance.getDevicePersonsSyncProgress(
        auth.pairing.tenantId,
        deviceId,
      );
    }
    return this.attendance.resolveTenantByCode(tenantCode || 'demo').then((t) =>
      this.attendance.getDevicePersonsSyncProgress(t.id, deviceId),
    );
  }

  /**
   * Queue face sync from office PC (Link / terminal).
   * Works with or without the GUI — agent/tunnel drains the queue.
   */
  @Post('devices/:deviceId/sync')
  @HttpCode(200)
  syncPersons(
    @Param('deviceId') deviceId: string,
    @Body() body: { force?: boolean; failedOnly?: boolean } | undefined,
    @Query('tenantCode') tenantCode?: string,
    @CurrentOfficeLinkAuth() auth?: OfficeLinkAuthContext,
  ) {
    const opts = {
      force: Boolean(body?.force),
      failedOnly: Boolean(body?.failedOnly),
    };
    if (auth?.pairing?.tenantId) {
      return this.attendance.syncDevicePersons(
        auth.pairing.tenantId,
        deviceId,
        opts,
      );
    }
    return this.attendance.resolveTenantByCode(tenantCode || 'demo').then((t) =>
      this.attendance.syncDevicePersons(t.id, deviceId, opts),
    );
  }
}
