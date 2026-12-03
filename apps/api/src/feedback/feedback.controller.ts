import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  MyAccess,
  broadcastsPageAllowed,
  canMutateBroadcasts,
  canMutateBroadcastsDelete,
  canMutateFeedback,
  canMutateFeedbackDelete,
  feedbackPageAllowed,
} from '../access/communications-access';
import { SettingsService } from '../settings/settings.service';
import { BroadcastsService } from './broadcasts.service';
import { FeedbackService } from './feedback.service';
import {
  AudienceDto,
  CreateBroadcastDto,
  CreateFeedbackDto,
  FeedbackMessageDto,
  MarkReadDto,
  RateFeedbackDto,
  StaffMessageDto,
  UpdateFeedbackDto,
} from './feedback.dto';

const ALL_ROLES = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee];

/** HR side. Managers are left out on purpose: complaints are often about them. */
@ApiTags('feedback')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('feedback')
@Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
export class FeedbackController {
  constructor(
    private readonly feedback: FeedbackService,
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

  private async requireFeedbackPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.feedback.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!feedbackPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Предложения и жалобы»');
    }
    return tid;
  }

  @Get()
  @ApiQuery({ name: 'status', required: false, description: 'open | closed | all | new | in_progress | resolved | rejected' })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'assignee', required: false, description: 'me | none | <userId>' })
  @ApiQuery({ name: 'overdue', required: false })
  async list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
    @Query('assignee') assignee?: string,
    @Query('overdue') overdue?: string,
  ) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    return this.feedback.list(tid, {
      status,
      type,
      q,
      assignee,
      overdue,
      userId: user.userId,
    });
  }

  @Get('stats')
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async stats(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    return this.feedback.stats(tid, from, to);
  }

  @Get('staff')
  async staff(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    return this.feedback.staffUsers(tid);
  }

  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    return this.feedback.get(tid, id);
  }

  @Post(':id/messages')
  async reply(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StaffMessageDto,
  ) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    if (!canMutateFeedback(user.role)) {
      throw new ForbiddenException('Недостаточно прав для ответа на обращения');
    }
    return this.feedback.reply(tid, user, id, dto);
  }

  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFeedbackDto,
  ) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    if (!canMutateFeedback(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения обращений');
    }
    return this.feedback.update(tid, user, id, dto);
  }

  @Delete(':id')
  @Roles(Role.platform_admin, Role.tenant_admin)
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireFeedbackPage(tenantId, user);
    if (!canMutateFeedbackDelete(user.role)) {
      throw new ForbiddenException('Недостаточно прав для удаления обращений');
    }
    return this.feedback.remove(tid, id);
  }
}

/** Author side: mobile app and web. The Telegram bot calls the same service. */
@ApiTags('me')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('me/feedback')
@Roles(...ALL_ROLES)
export class MeFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser) {
    return this.feedback.mine(user.userId);
  }

  @Get('unread')
  unread(@CurrentUser() user: AuthUser) {
    return this.feedback.unreadForAuthor(user.userId);
  }

  @Post()
  @ApiQuery({ name: 'channel', required: false, description: 'app | web' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateFeedbackDto, @Query('channel') channel?: string) {
    return this.feedback.createForUser(user.userId, dto, channel === 'web' ? 'web' : 'app');
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.getMine(user.userId, id);
  }

  @Post(':id/messages')
  @ApiQuery({ name: 'channel', required: false, description: 'app | web' })
  reply(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FeedbackMessageDto,
    @Query('channel') channel?: string,
  ) {
    return this.feedback.replyAsAuthor(user.userId, id, dto.body, channel === 'web' ? 'web' : 'app');
  }

  @Post(':id/rating')
  rate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RateFeedbackDto) {
    return this.feedback.rateMine(user.userId, id, dto.rating);
  }
}

@ApiTags('broadcasts')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('broadcasts')
@Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
export class BroadcastsController {
  constructor(
    private readonly broadcasts: BroadcastsService,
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

  private async requireBroadcastsPage(tenantId: string | null, user: AuthUser): Promise<string> {
    const tid = this.broadcasts.requireTenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!broadcastsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Рассылка»');
    }
    return tid;
  }

  @Get()
  async list(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireBroadcastsPage(tenantId, user);
    return this.broadcasts.list(tid);
  }

  @Post('preview')
  async preview(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: AudienceDto,
  ) {
    const tid = await this.requireBroadcastsPage(tenantId, user);
    if (!canMutateBroadcasts(user.role)) {
      throw new ForbiddenException('Недостаточно прав для рассылки');
    }
    return this.broadcasts.preview(tid, dto);
  }

  @Post()
  async create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateBroadcastDto,
  ) {
    const tid = await this.requireBroadcastsPage(tenantId, user);
    if (!canMutateBroadcasts(user.role)) {
      throw new ForbiddenException('Недостаточно прав для рассылки');
    }
    return this.broadcasts.create(tid, user, dto);
  }

  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireBroadcastsPage(tenantId, user);
    return this.broadcasts.get(tid, id);
  }

  @Post(':id/remind')
  async remind(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireBroadcastsPage(tenantId, user);
    if (!canMutateBroadcasts(user.role)) {
      throw new ForbiddenException('Недостаточно прав для рассылки');
    }
    return this.broadcasts.remind(tid, id);
  }

  @Delete(':id')
  @Roles(Role.platform_admin, Role.tenant_admin)
  async remove(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireBroadcastsPage(tenantId, user);
    if (!canMutateBroadcastsDelete(user.role)) {
      throw new ForbiddenException('Недостаточно прав для удаления рассылок');
    }
    return this.broadcasts.remove(tid, id);
  }
}

@ApiTags('me')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('me/broadcasts')
@Roles(...ALL_ROLES)
export class MeBroadcastsController {
  constructor(private readonly broadcasts: BroadcastsService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser) {
    return this.broadcasts.mine(user.userId);
  }

  @Post('read')
  read(@CurrentUser() user: AuthUser, @Body() dto: MarkReadDto) {
    return this.broadcasts.markRead(user.userId, dto.ids);
  }

  @Post(':id/ack')
  ack(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.broadcasts.ack([user.userId], id);
  }
}
