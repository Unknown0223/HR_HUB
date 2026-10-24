import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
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
  constructor(private readonly feedback: FeedbackService) {}

  @Get()
  @ApiQuery({ name: 'status', required: false, description: 'open | closed | all | new | in_progress | resolved | rejected' })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'assignee', required: false, description: 'me | none | <userId>' })
  @ApiQuery({ name: 'overdue', required: false })
  list(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
    @Query('assignee') assignee?: string,
    @Query('overdue') overdue?: string,
  ) {
    return this.feedback.list(this.feedback.requireTenant(tenantId), {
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
  stats(@CurrentTenant() tenantId: string | null, @Query('from') from?: string, @Query('to') to?: string) {
    return this.feedback.stats(this.feedback.requireTenant(tenantId), from, to);
  }

  @Get('staff')
  staff(@CurrentTenant() tenantId: string | null) {
    return this.feedback.staffUsers(this.feedback.requireTenant(tenantId));
  }

  @Get(':id')
  get(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.get(this.feedback.requireTenant(tenantId), id);
  }

  @Post(':id/messages')
  reply(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StaffMessageDto,
  ) {
    return this.feedback.reply(this.feedback.requireTenant(tenantId), user, id, dto);
  }

  @Patch(':id')
  update(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFeedbackDto,
  ) {
    return this.feedback.update(this.feedback.requireTenant(tenantId), user, id, dto);
  }

  @Delete(':id')
  @Roles(Role.platform_admin, Role.tenant_admin)
  remove(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.remove(this.feedback.requireTenant(tenantId), id);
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
  constructor(private readonly broadcasts: BroadcastsService) {}

  @Get()
  list(@CurrentTenant() tenantId: string | null) {
    return this.broadcasts.list(this.broadcasts.requireTenant(tenantId));
  }

  @Post('preview')
  preview(@CurrentTenant() tenantId: string | null, @Body() dto: AudienceDto) {
    return this.broadcasts.preview(this.broadcasts.requireTenant(tenantId), dto);
  }

  @Post()
  create(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateBroadcastDto,
  ) {
    return this.broadcasts.create(this.broadcasts.requireTenant(tenantId), user, dto);
  }

  @Get(':id')
  get(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.broadcasts.get(this.broadcasts.requireTenant(tenantId), id);
  }

  @Post(':id/remind')
  remind(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.broadcasts.remind(this.broadcasts.requireTenant(tenantId), id);
  }

  @Delete(':id')
  @Roles(Role.platform_admin, Role.tenant_admin)
  remove(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.broadcasts.remove(this.broadcasts.requireTenant(tenantId), id);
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
