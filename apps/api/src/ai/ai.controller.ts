import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  StreamableFile,
  UnauthorizedException,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Request } from 'express';
import { memoryStorage } from 'multer';
import { AUTH_COOKIE_NAME, readCookie } from '../auth/auth-cookie';
import { Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { AiAssistantService } from './ai-assistant.service';
import { MAX_FILE_BYTES, MAX_FILES } from './ai-attachments';
import { AiSettingsService } from './ai-settings.service';
import {
  AiActionDecisionDto,
  AiConversationDto,
  AiConversationUpdateDto,
  AiMessageDto,
  AiProviderCreateDto,
  AiProviderOrderDto,
  AiProviderUpdateDto,
} from './ai.dto';

/** The user's own JWT, used only in memory to call the platform API on their behalf. */
function userToken(req: Request): string {
  const auth = req.headers.authorization;
  const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : readCookie(req.headers.cookie, AUTH_COOKIE_NAME);
  if (!token) throw new UnauthorizedException();
  return token;
}

@ApiTags('ai')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('ai')
@Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager, Role.employee)
export class AiController {
  constructor(private readonly ai: AiAssistantService) {}

  @Get('status')
  status(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser) {
    return this.ai.status(this.ai.requireTenant(t), user);
  }

  @Get('conversations')
  list(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser) {
    return this.ai.list(this.ai.requireTenant(t), user);
  }

  @Post('conversations')
  create(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser, @Body() dto: AiConversationDto) {
    return this.ai.create(this.ai.requireTenant(t), user, dto.filters);
  }

  @Get('conversations/:id')
  get(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.get(this.ai.requireTenant(t), user, id);
  }

  @Patch('conversations/:id')
  update(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AiConversationUpdateDto,
  ) {
    return this.ai.update(this.ai.requireTenant(t), user, id, dto);
  }

  @Delete('conversations/:id')
  remove(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.remove(this.ai.requireTenant(t), user, id);
  }

  @Post('conversations/:id/messages')
  send(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AiMessageDto,
    @Req() req: Request,
  ) {
    return this.ai.send(this.ai.requireTenant(t), user, id, dto, userToken(req));
  }

  @Post('conversations/:id/actions')
  decide(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AiActionDecisionDto,
    @Req() req: Request,
  ) {
    return this.ai.decideActions(this.ai.requireTenant(t), user, id, dto, userToken(req));
  }

  @Post('conversations/:id/stop')
  stop(@CurrentTenant() t: string | null, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.stop(this.ai.requireTenant(t), user, id);
  }

  @Post('conversations/:id/attachments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES, { storage: memoryStorage(), limits: { fileSize: MAX_FILE_BYTES + 1, files: MAX_FILES } }),
  )
  attach(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    return this.ai.addAttachments(this.ai.requireTenant(t), user, id, files ?? []);
  }

  @Get('attachments/:attachmentId/preview')
  async preview(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    const { mime, data } = await this.ai.attachmentPreview(this.ai.requireTenant(t), user, attachmentId);
    return new StreamableFile(data, { type: mime, disposition: 'inline' });
  }

  @Delete('attachments/:attachmentId')
  removeAttachment(
    @CurrentTenant() t: string | null,
    @CurrentUser() user: AuthUser,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.ai.removeAttachment(this.ai.requireTenant(t), user, attachmentId);
  }
}

/** API keys are company credentials: only admins manage them. */
@ApiTags('ai')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('ai/providers')
@Roles(Role.platform_admin, Role.tenant_admin)
export class AiProvidersController {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly ai: AiAssistantService,
  ) {}

  @Get()
  list(@CurrentTenant() t: string | null) {
    return this.settings.list(this.ai.requireTenant(t));
  }

  @Post()
  create(@CurrentTenant() t: string | null, @Body() dto: AiProviderCreateDto) {
    return this.settings.create(this.ai.requireTenant(t), dto);
  }

  @Put('order')
  reorder(@CurrentTenant() t: string | null, @Body() dto: AiProviderOrderDto) {
    return this.settings.reorder(this.ai.requireTenant(t), dto.ids);
  }

  @Put(':id')
  update(@CurrentTenant() t: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AiProviderUpdateDto) {
    return this.settings.update(this.ai.requireTenant(t), id, dto);
  }

  @Delete(':id')
  remove(@CurrentTenant() t: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.remove(this.ai.requireTenant(t), id);
  }

  @Post(':id/test')
  test(@CurrentTenant() t: string | null, @Param('id') id: string) {
    return this.settings.test(this.ai.requireTenant(t), id);
  }

  @Get(':id/models')
  models(@CurrentTenant() t: string | null, @Param('id') id: string) {
    return this.settings.models(this.ai.requireTenant(t), id);
  }
}
