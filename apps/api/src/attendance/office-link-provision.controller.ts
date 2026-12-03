import {
  Body,
  Controller,
  createParamDecorator,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { Roles, Public } from '../auth/decorators';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SkipTenant } from '../tenant/decorators';
import {
  MyAccess,
  canMutateDeviceLink,
  deviceLinkPageAllowed,
} from '../access/maintenance-access';
import { SettingsService } from '../settings/settings.service';
import { AttendanceService } from './attendance.service';
import {
  PairingAuthContext,
  PairingTokenGuard,
} from './pairing-token.guard';
import {
  CreatePairingTokenDto,
  CreateProvisionSessionDto,
  DetectDeviceStateDto,
  OfficeLinkDevicePasswordDto,
  PatchProvisionProgressDto,
} from './dto';

const CurrentPairing = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): PairingAuthContext => {
    const req = ctx.switchToHttp().getRequest<{ pairing?: PairingAuthContext }>();
    return req.pairing as PairingAuthContext;
  },
);

/**
 * Faza 1 provision endpoints: JWT admin + pairing-token auth.
 * Existing DeviceLinkGuard routes stay on OfficeLinkController.
 */
@ApiTags('office-link')
@Controller('attendance/office-link')
export class OfficeLinkProvisionController {
  constructor(
    private readonly attendance: AttendanceService,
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

  private async requireLinkPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.attendance.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!deviceLinkPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Связь с офисом»');
    }
    return tid;
  }

  // ── JWT admin ──────────────────────────────────────────────

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('pairing-token')
  async createPairingToken(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePairingTokenDto,
  ) {
    const tid = await this.requireLinkPage(tenantId, user);
    if (!canMutateDeviceLink(user.role)) {
      throw new ForbiddenException('Недостаточно прав для выдачи pairing-токена');
    }
    return this.attendance.createPairingToken(tid, user.userId, dto.ttlSec);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('sessions')
  async listSessions(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireLinkPage(tenantId, user);
    return this.attendance.listProvisionSessions(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Delete('sessions')
  async clearSessions(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireLinkPage(tenantId, user);
    if (!canMutateDeviceLink(user.role)) {
      throw new ForbiddenException('Недостаточно прав для очистки сессий связи');
    }
    return this.attendance.clearProvisionSessions(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('download')
  async downloadExe(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
    @Query('redirect') redirect?: string,
  ) {
    await this.requireLinkPage(tenantId, user);
    const info = this.attendance.getOfficeLinkDownload();
    if (redirect !== '0' && info.url) {
      res.redirect(302, info.url);
      return;
    }
    return info;
  }

  /**
   * Android office-link APK (same pairing / Ulash flow as Windows; face sync
   * still needs PC GW+tunnel).
   */
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('download-android')
  async downloadAndroid(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    await this.requireLinkPage(tenantId, user);
    const apk = await this.attendance.loadOfficeLinkAndroidApk();
    if (!apk) {
      throw new NotFoundException(
        'Android APK topilmadi — serverda assets/office-link/HRHUB-Link-Android.apk kerak',
      );
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Worklyn-Link-Android.apk"',
    );
    res.setHeader('Content-Length', String(apk.buf.length));
    res.send(apk.buf);
  }

  /**
   * Tenant-bound Windows installer: single Setup.exe when available.
   * Falls back to portable/config zip only if Setup.exe is missing on the server.
   */
  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('download-bound')
  async downloadBound(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('format') format?: string,
    // Express request host via header fallback on Response.req
  ) {
    const tid = await this.requireLinkPage(tenantId, user);
    const req = res.req as { headers?: Record<string, string | string[] | undefined> };
    const xf = req?.headers?.['x-forwarded-host'];
    const hostHeader = req?.headers?.host;
    const reqHost = String(
      (Array.isArray(xf) ? xf[0] : xf) ||
        (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) ||
        '',
    );
    if (format === 'json') {
      const bind = await this.attendance.buildOfficeLinkBind(tid, { reqHost });
      return res.json(bind);
    }
    const { body, filename, contentType } =
      await this.attendance.buildOfficeLinkBoundDownload(tid, { reqHost });
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    res.setHeader('Content-Length', String(body.length));
    res.send(body);
  }

  // ── Pairing token ──────────────────────────────────────────

  @Public()
  @SkipTenant()
  @UseGuards(PairingTokenGuard)
  @ApiHeader({ name: 'X-Pairing-Token', required: true })
  @Post('session')
  createSession(
    @CurrentPairing() pairing: PairingAuthContext,
    @Body() dto: CreateProvisionSessionDto,
  ) {
    return this.attendance.createOrRefreshProvisionSession(pairing, dto);
  }

  @Public()
  @SkipTenant()
  @UseGuards(PairingTokenGuard)
  @ApiHeader({ name: 'X-Pairing-Token', required: true })
  @Get('session/:id')
  getSession(
    @CurrentPairing() pairing: PairingAuthContext,
    @Param('id') id: string,
  ) {
    return this.attendance.getProvisionSession(pairing, id);
  }

  @Public()
  @SkipTenant()
  @UseGuards(PairingTokenGuard)
  @ApiHeader({ name: 'X-Pairing-Token', required: true })
  @Patch('session/:id/progress')
  patchProgress(
    @CurrentPairing() pairing: PairingAuthContext,
    @Param('id') id: string,
    @Body() dto: PatchProvisionProgressDto,
  ) {
    return this.attendance.patchProvisionProgress(pairing, id, dto);
  }

  @Public()
  @SkipTenant()
  @UseGuards(PairingTokenGuard)
  @ApiHeader({ name: 'X-Pairing-Token', required: true })
  @Post('device/detect')
  detectDevice(
    @CurrentPairing() pairing: PairingAuthContext,
    @Body() dto: DetectDeviceStateDto,
  ) {
    return this.attendance.recordDeviceDetect(pairing, dto);
  }

  @Public()
  @SkipTenant()
  @UseGuards(PairingTokenGuard)
  @ApiHeader({ name: 'X-Pairing-Token', required: true })
  @Post('device/password')
  setDevicePassword(
    @CurrentPairing() pairing: PairingAuthContext,
    @Body() dto: OfficeLinkDevicePasswordDto,
  ) {
    return this.attendance.officeLinkSetDevicePassword(pairing, dto);
  }
}
