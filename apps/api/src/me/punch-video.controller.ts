import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Put,
  Post,
  Query,
  ServiceUnavailableException,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  MyAccess,
  canMutatePunchVideoSettings,
  canMutatePunchVideoStaff,
  punchVideoPageAllowed,
} from '../access/communications-access';
import { SettingsService } from '../settings/settings.service';
import { MeService } from './me.service';
import { PunchVideoService } from './punch-video.service';
import { PUNCH_VIDEO_MAX_BYTES } from './punch-video';

@ApiTags('punch-video')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller()
export class PunchVideoController {
  constructor(
    private readonly video: PunchVideoService,
    private readonly me: MeService,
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

  private async requirePunchVideoPage(
    tenantId: string | null,
    user: AuthUser,
  ): Promise<string> {
    const tid = this.me.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!punchVideoPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Видео-отметка»');
    }
    return tid;
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('settings/punch-video')
  async getSettings(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requirePunchVideoPage(tenantId, user);
    return this.video.getSettings(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin)
  @Put('settings/punch-video')
  async saveSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: { enabled?: boolean; codeRequired?: boolean; chatId?: string },
  ) {
    const tid = await this.requirePunchVideoPage(tenantId, user);
    if (!canMutatePunchVideoSettings(user.role)) {
      throw new ForbiddenException('Недостаточно прав для настроек видео-отметки');
    }
    return this.video.saveSettings(tid, {
      enabled: body.enabled,
      codeRequired: body.codeRequired,
      chatId: body.chatId,
    });
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('settings/punch-video/staff')
  async staff(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    const tid = await this.requirePunchVideoPage(tenantId, user);
    return this.video.staff(tid, q || '', employeeId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Put('settings/punch-video/staff')
  async assign(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() body: { employeeIds?: string[]; enabled?: boolean; codeRequired?: boolean },
  ) {
    const tid = await this.requirePunchVideoPage(tenantId, user);
    if (!canMutatePunchVideoStaff(user.role)) {
      throw new ForbiddenException('Недостаточно прав для назначения видео-отметки');
    }
    const ids = Array.isArray(body.employeeIds)
      ? body.employeeIds.filter((id) => typeof id === 'string')
      : [];
    if (!ids.length) throw new BadRequestException('Xodim tanlanmagan');
    return this.video.assign(
      tid,
      user,
      ids,
      body.enabled === true,
      typeof body.codeRequired === 'boolean' ? body.codeRequired : undefined,
    );
  }

  @Get('me/punch-video')
  async today(@CurrentUser() user: AuthUser) {
    const { tenantId, employee } = await this.me.requireEmployee(user);
    return this.video.today(tenantId, employee.id);
  }

  @Post('me/punch-video')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'front', maxCount: 1 },
        { name: 'back', maxCount: 1 },
      ],
      { limits: { fileSize: PUNCH_VIDEO_MAX_BYTES } },
    ),
  )
  async punch(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: { front?: Express.Multer.File[]; back?: Express.Multer.File[] },
    @Body() body: Record<string, string>,
  ) {
    const front = files?.front?.[0];
    if (!front?.buffer?.length) throw new BadRequestException('Old kamera videosi topilmadi');
    const { tenantId, employee } = await this.me.requireEmployee(user);
    await this.me.assertMarksAllowed(tenantId, employee.id);
    const today = await this.me.todayAttendance(user);
    const direction = body.direction === 'OUT' ? 'OUT' : body.direction === 'IN' ? 'IN' : null;
    if (!direction) throw new BadRequestException('Yo‘nalish: IN yoki OUT');
    return this.video.punch(
      tenantId,
      employee,
      today.marks,
      {
        direction,
        latitude: Number(body.latitude),
        longitude: Number(body.longitude),
        accuracy: Number(body.accuracy),
        durationSec: Number(body.durationSec),
        captureMode: body.captureMode === 'simultaneous' ? 'simultaneous' : 'sequential',
        spokenCode: body.spokenCode ? Number(body.spokenCode) : undefined,
        comment: body.comment,
      },
      { front: front.buffer, back: files?.back?.[0]?.buffer },
    );
  }
}
