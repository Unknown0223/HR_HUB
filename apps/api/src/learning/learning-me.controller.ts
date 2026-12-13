import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public, Roles } from '../auth/decorators';
import type { Request } from 'express';
import { Req } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { SubmitLessonAttemptDto } from './learning.dto';
import { LearningService } from './learning.service';

const ME_LEARNING_ROLES = [
  Role.platform_admin,
  Role.tenant_admin,
  Role.hr,
  Role.manager,
  Role.employee,
] as const;

@ApiTags('me')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('me/learning')
@Roles(...ME_LEARNING_ROLES)
export class LearningMeController {
  constructor(private readonly learning: LearningService) {}

  @Get('courses')
  listCourses(@CurrentUser() user: AuthUser) {
    return this.learning.listMyCourses(user);
  }

  @Get('courses/:id')
  getCourse(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.learning.getMyCourse(user, id);
  }

  @Post('courses/:id/lessons/:lessonId/view')
  viewLesson(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) courseId: string,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
  ) {
    return this.learning.viewMyLesson(user, courseId, lessonId);
  }

  @Post('courses/:id/lessons/:lessonId/attempts')
  submitAttempt(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) courseId: string,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Body() dto: SubmitLessonAttemptDto,
  ) {
    return this.learning.submitMyLessonAttempt(user, courseId, lessonId, dto);
  }

  @Get('certificates')
  listCertificates(@CurrentUser() user: AuthUser) {
    return this.learning.listMyCertificates(user);
  }

  @Get('schedule')
  listSchedule(@CurrentUser() user: AuthUser) {
    return this.learning.listMySchedule(user);
  }

  @Get('certificates/:id/pdf')
  async certificatePdf(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.learning.getMyCertificatePdf(user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="certificate.pdf"');
    res.send(pdf);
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
    const user = await this.learning.resolveLearningFileUser(req, accessToken);
    await this.learning.assertMyLearningFileAccess(user, key);
    const opened = await this.learning.streamLearningFile(key);
    if (opened.contentType) res.setHeader('Content-Type', opened.contentType);
    if (opened.contentLength != null) {
      res.setHeader('Content-Length', String(opened.contentLength));
    }
    opened.stream.pipe(res);
  }
}