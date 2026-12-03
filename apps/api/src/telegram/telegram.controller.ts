import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Headers,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiPropertyOptional,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { Roles, Public } from '../auth/decorators';
import { SkipTenant } from '../tenant/decorators';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import {
  MyAccess,
  canMutateJoinRequests,
  canMutateTelegramAdmin,
  joinRequestsPageAllowed,
  telegramPageAllowed,
} from '../access/communications-access';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from './telegram.service';
import { TelegramLinksService } from './telegram-links.service';

class ApproveJoinDto {
  @ApiProperty({ example: '0042' })
  @IsString()
  @MinLength(1)
  tabNumber!: string;
}

class RejectJoinDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

class SetupWebhookDto {
  @ApiPropertyOptional({
    example: 'https://hr-hubapi-production.up.railway.app',
  })
  @IsOptional()
  @IsString()
  publicApiUrl?: string;
}

@ApiTags('telegram')
@Controller('telegram')
export class TelegramController {
  constructor(
    private readonly telegram: TelegramService,
    private readonly links: TelegramLinksService,
    private readonly settings: SettingsService,
  ) {}

  private requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  private async getAccess(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException(
        'Не удалось проверить права доступа. Повторите позже.',
      );
    }
  }

  private async requireTelegramOrJoin(
    tenantId: string | null,
    user: AuthUser,
  ): Promise<string> {
    const tid = this.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!telegramPageAllowed(access) && !joinRequestsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу Telegram / заявкам');
    }
    return tid;
  }

  private async requireTelegramPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!telegramPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Telegram Bot»');
    }
    return tid;
  }

  private async requireJoinRequestsPage(
    tenantId: string | null,
    user: AuthUser,
  ): Promise<string> {
    const tid = this.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!joinRequestsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Заявки из Telegram»');
    }
    return tid;
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('status')
  async status(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireTelegramOrJoin(tenantId, user);
    return this.telegram.status(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin)
  @Post('setup-webhook')
  async setupWebhook(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: SetupWebhookDto,
  ) {
    const tid = await this.requireTelegramPage(tenantId, user);
    if (!canMutateTelegramAdmin(user.role)) {
      throw new ForbiddenException('Недостаточно прав для настройки webhook');
    }
    return this.telegram.setupWebhook(tid, {
      publicApiUrl: dto.publicApiUrl,
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('invites')
  async createInvite(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireJoinRequestsPage(tenantId, user);
    if (!canMutateJoinRequests(user.role)) {
      throw new ForbiddenException('Недостаточно прав для приглашений Telegram');
    }
    return this.telegram.createInvite(tid);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Get('join-requests')
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
  ) {
    const tid = await this.requireJoinRequestsPage(tenantId, user);
    return this.telegram.listJoinRequests(tid, status);
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('join-requests/:id/approve')
  async approve(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ApproveJoinDto,
  ) {
    const tid = await this.requireJoinRequestsPage(tenantId, user);
    if (!canMutateJoinRequests(user.role)) {
      throw new ForbiddenException('Недостаточно прав для заявок Telegram');
    }
    return this.telegram.approveJoinRequest(tid, id, {
      tabNumber: dto.tabNumber,
      reviewedBy: user?.userId,
    });
  }

  @ApiBearerAuth()
  @ApiSecurity('tenant')
  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('join-requests/:id/reject')
  async reject(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() _dto: RejectJoinDto,
  ) {
    const tid = await this.requireJoinRequestsPage(tenantId, user);
    if (!canMutateJoinRequests(user.role)) {
      throw new ForbiddenException('Недостаточно прав для заявок Telegram');
    }
    return this.telegram.rejectJoinRequest(tid, id, user?.userId);
  }

  /** The signed-in user's own bot link: drives the «connect Telegram» prompt on web and mobile. */
  @ApiBearerAuth()
  @SkipTenant()
  @Get('me')
  myLink(@CurrentUser() user: AuthUser) {
    return this.links.status(user.userId, user.tenantId ?? null);
  }

  @ApiBearerAuth()
  @SkipTenant()
  @Post('me/link')
  createMyLink(@CurrentUser() user: AuthUser) {
    return this.links.createLink(user.userId, user.tenantId ?? null);
  }

  @ApiBearerAuth()
  @SkipTenant()
  @Post('me/snooze')
  snoozePrompt(@CurrentUser() user: AuthUser) {
    return this.links.snooze(user.userId);
  }

  @ApiBearerAuth()
  @SkipTenant()
  @Delete('me')
  unlinkMe(@CurrentUser() user: AuthUser) {
    return this.links.unlink(user.userId, user.tenantId ?? null);
  }

  /** Telegram Bot API webhook (set via Settings → Telegram → Webhook). */
  @Public()
  @SkipTenant()
  @Post('webhook')
  async webhook(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() body: unknown,
  ) {
    await this.telegram.assertWebhookSecret(secret);
    return this.telegram.handleWebhook(body as never);
  }
}
