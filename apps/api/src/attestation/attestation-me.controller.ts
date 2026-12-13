import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public, Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { attestationVideoMulterOptions } from './attestation-excel';
import { SaveAttemptAnswersDto } from './attestation.dto';
import { AttestationService } from './attestation.service';

const ME_ROLES = [
  Role.platform_admin,
  Role.tenant_admin,
  Role.hr,
  Role.manager,
  Role.employee,
] as const;

@ApiTags('me')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('me/attestation')
@Roles(...ME_ROLES)
export class AttestationMeController {
  constructor(private readonly attestation: AttestationService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.attestation.listMyAssignments(user);
  }

  @Get('assignments/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.attestation.getMyAssignment(user, id);
  }

  @Post('assignments/:id/start')
  start(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.attestation.startMyAttempt(user, id);
  }

  @Post('assignments/:id/answers')
  save(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveAttemptAnswersDto,
  ) {
    return this.attestation.saveMyAnswers(user, id, dto);
  }

  @Post('assignments/:id/submit')
  submit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveAttemptAnswersDto,
  ) {
    return this.attestation.submitMyAttempt(user, id, dto);
  }

  @Post('assignments/:id/questions/:questionId/video')
  @UseInterceptors(FilesInterceptor('files', 3, attestationVideoMulterOptions))
  video(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    if (!files?.length) throw new BadRequestException('file is required');
    return this.attestation.uploadMyVideo(user, id, questionId, files);
  }

  @Public()
  @Get('files')
  @ApiQuery({ name: 'key', required: true })
  @ApiQuery({ name: 'access_token', required: false })
  async file(
    @Req() req: Request,
    @Query('key') key: string,
    @Query('access_token') accessToken: string | undefined,
    @Res() res: Response,
  ) {
    const user = await this.attestation.resolveFileUser(req, accessToken);
    await this.attestation.assertMyFile(user, key);
    const opened = await this.attestation.streamFile(key);
    if (opened.contentType) res.setHeader('Content-Type', opened.contentType);
    if (opened.contentLength != null) res.setHeader('Content-Length', String(opened.contentLength));
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    opened.stream.pipe(res);
  }
}
