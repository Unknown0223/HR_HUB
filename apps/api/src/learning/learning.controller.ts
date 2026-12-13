import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public, Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { canReadLearningProgress, canReadLearningSchedule, canWriteLearning } from './learning-access';
import { learningTenantId } from './learning-files';
import {
  CompleteLearningUploadDto,
  CreateCourseDto,
  CreateModuleDto,
  CreateLearningAssignmentsDto,
  CreateLearningScheduleSessionDto,
  SaveLessonDto,
  SetLearningScheduleMonthVisibleDto,
  StartLearningUploadDto,
  UpdateCourseDto,
  UpdateModuleDto,
  UpdateLearningCertificateSettingsDto,
  UpdateLearningScheduleSessionDto,
} from './learning.dto';
import { learningScheduleImportMulterOptions } from './learning-schedule-import';
import { LearningService } from './learning.service';

const COURSE_READ_ROLES = [
  Role.platform_admin,
  Role.tenant_admin,
  Role.hr,
  Role.manager,
];

@ApiTags('learning')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('learning')
@Roles(...COURSE_READ_ROLES)
export class LearningController {
  constructor(private readonly learning: LearningService) {}

  private tenant(tenantId: string | null) {
    return this.learning.requireTenant(tenantId);
  }

  private requireWrite(user: AuthUser) {
    if (!canWriteLearning(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения обучения');
    }
  }

  private requireProgressRead(user: AuthUser) {
    if (!canReadLearningProgress(user.role)) {
      throw new ForbiddenException('Недостаточно прав для просмотра прогресса обучения');
    }
  }

  @Get('courses')
  async listCourses(@CurrentTenant() tenantId: string | null) {
    return this.learning.listCourses(this.tenant(tenantId));
  }

  @Post('courses')
  async createCourse(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCourseDto,
  ) {
    this.requireWrite(user);
    return this.learning.createCourse(this.tenant(tenantId), dto);
  }

  @Get('courses/:id')
  async getCourse(
    @CurrentTenant() tenantId: string | null,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.learning.getCourse(this.tenant(tenantId), id);
  }

  @Patch('courses/:id')
  async updateCourse(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourseDto,
  ) {
    this.requireWrite(user);
    return this.learning.updateCourse(this.tenant(tenantId), id, dto);
  }

  @Delete('courses/:id')
  async deleteCourse(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.learning.deleteCourse(this.tenant(tenantId), id);
  }

  @Post('courses/:id/publish')
  async publishCourse(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.learning.publishCourse(this.tenant(tenantId), id);
  }

  @Post('courses/:id/unpublish')
  async unpublishCourse(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.learning.unpublishCourse(this.tenant(tenantId), id);
  }

  @Get('courses/:courseId/lessons/:lessonId')
  async getLesson(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
  ) {
    return this.learning.getLesson(
      this.tenant(tenantId),
      courseId,
      lessonId,
      canWriteLearning(user.role),
    );
  }

  @Post('courses/:courseId/modules')
  async createModule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Body() dto: CreateModuleDto,
  ) {
    this.requireWrite(user);
    return this.learning.createModule(this.tenant(tenantId), courseId, dto.title);
  }

  @Patch('courses/:courseId/modules/:moduleId')
  async updateModule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Param('moduleId', ParseUUIDPipe) moduleId: string,
    @Body() dto: UpdateModuleDto,
  ) {
    this.requireWrite(user);
    return this.learning.updateModule(this.tenant(tenantId), courseId, moduleId, dto);
  }

  @Delete('courses/:courseId/modules/:moduleId')
  async deleteModule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Param('moduleId', ParseUUIDPipe) moduleId: string,
  ) {
    this.requireWrite(user);
    return this.learning.deleteModule(this.tenant(tenantId), courseId, moduleId);
  }

  @Delete('courses/:courseId/lessons/:lessonId')
  async deleteLesson(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
  ) {
    this.requireWrite(user);
    return this.learning.deleteLesson(this.tenant(tenantId), courseId, lessonId);
  }

  @Post('courses/:courseId/lessons')
  async createLesson(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Body() dto: SaveLessonDto,
  ) {
    this.requireWrite(user);
    return this.learning.saveLesson(this.tenant(tenantId), courseId, null, dto);
  }

  @Put('courses/:courseId/lessons/:lessonId')
  async saveLesson(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Body() dto: SaveLessonDto,
  ) {
    this.requireWrite(user);
    return this.learning.saveLesson(this.tenant(tenantId), courseId, lessonId, dto);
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
    const tid =
      user.role === Role.platform_admin
        ? learningTenantId(key)
        : user.tenantId;
    await this.learning.assertLearningFileAccess(tid, key, user);
    const opened = await this.learning.streamLearningFile(key);
    if (opened.contentType) res.setHeader('Content-Type', opened.contentType);
    if (opened.contentLength != null) {
      res.setHeader('Content-Length', String(opened.contentLength));
    }
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    opened.stream.pipe(res);
  }

  @Post('uploads/start')
  async startUpload(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: StartLearningUploadDto,
  ) {
    this.requireWrite(user);
    return this.learning.startUpload(this.tenant(tenantId), dto);
  }

  @Put('uploads/:sessionId/parts/:partNumber')
  async uploadPart(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Param('partNumber', ParseIntPipe) partNumber: number,
    @Req() req: Request,
  ) {
    this.requireWrite(user);
    const body = req.body;
    let payload: Buffer;
    if (Buffer.isBuffer(body)) {
      payload = body;
    } else if (body && typeof body === 'object' && Buffer.isBuffer((body as { data?: Buffer }).data)) {
      payload = (body as { data: Buffer }).data;
    } else {
      payload = await readRequestBody(req);
    }
    return this.learning.uploadPart(
      this.tenant(tenantId),
      sessionId,
      partNumber,
      payload,
      payload.length,
    );
  }

  @Post('uploads/:sessionId/complete')
  async completeUpload(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: CompleteLearningUploadDto,
  ) {
    this.requireWrite(user);
    return this.learning.completeUpload(this.tenant(tenantId), sessionId, dto);
  }

  @Get('progress')
  @ApiQuery({ name: 'courseId', required: true })
  async courseProgress(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('courseId', ParseUUIDPipe) courseId: string,
  ) {
    this.requireProgressRead(user);
    return this.learning.getCourseProgress(this.tenant(tenantId), courseId);
  }

  @Get('students')
  @ApiQuery({ name: 'filter', required: false, description: 'all | unassigned' })
  @ApiQuery({ name: 'courseId', required: false })
  @ApiQuery({ name: 'divisionId', required: false })
  @ApiQuery({ name: 'q', required: false })
  async listStudents(
    @CurrentTenant() tenantId: string | null,
    @Query('filter') filter?: string,
    @Query('courseId', new ParseUUIDPipe({ optional: true })) courseId?: string,
    @Query('divisionId', new ParseUUIDPipe({ optional: true })) divisionId?: string,
    @Query('q') q?: string,
  ) {
    return this.learning.listStudents(this.tenant(tenantId), {
      filter,
      courseId,
      divisionId,
      q,
    });
  }

  @Post('assignments')
  async createAssignments(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateLearningAssignmentsDto,
  ) {
    this.requireWrite(user);
    return this.learning.createAssignments(this.tenant(tenantId), dto);
  }

  @Get('certificate-settings')
  async getCertificateSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    this.requireWrite(user);
    return this.learning.getCertificateSettings(this.tenant(tenantId));
  }

  @Put('certificate-settings')
  async updateCertificateSettings(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateLearningCertificateSettingsDto,
  ) {
    this.requireWrite(user);
    return this.learning.updateCertificateSettings(this.tenant(tenantId), dto);
  }

  @Get('certificates')
  async listCertificates(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    this.requireProgressRead(user);
    return this.learning.listCertificates(this.tenant(tenantId), user);
  }

  @Get('certificates/:id/pdf')
  async certificatePdf(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    this.requireProgressRead(user);
    const pdf = await this.learning.getCertificatePdf(this.tenant(tenantId), user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="certificate.pdf"');
    res.send(pdf);
  }

  @Post('certificate-settings/test-pdf')
  async certificateSettingsTestPdf(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    this.requireWrite(user);
    const pdf = await this.learning.renderCertificateSettingsTestPdf(this.tenant(tenantId));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="certificate-test.pdf"');
    res.send(pdf);
  }

  @Delete('assignments/:id')
  async removeAssignment(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.learning.removeAssignment(this.tenant(tenantId), id);
  }

  @Get('schedule')
  listSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
  ) {
    if (!canReadLearningSchedule(user.role)) {
      throw new ForbiddenException('Недостаточно прав для просмотра расписания обучения');
    }
    return this.learning.listSchedule(this.tenant(tenantId));
  }

  @Post('schedule/sessions')
  createScheduleSession(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateLearningScheduleSessionDto,
  ) {
    this.requireWrite(user);
    return this.learning.createScheduleSession(this.tenant(tenantId), dto);
  }

  @Patch('schedule/sessions/:id')
  updateScheduleSession(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLearningScheduleSessionDto,
  ) {
    this.requireWrite(user);
    return this.learning.updateScheduleSession(this.tenant(tenantId), id, dto);
  }

  @Delete('schedule/sessions/:id')
  deleteScheduleSession(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.learning.deleteScheduleSession(this.tenant(tenantId), id);
  }

  @Patch('schedule/months/:id')
  setScheduleMonthVisible(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetLearningScheduleMonthVisibleDto,
  ) {
    this.requireWrite(user);
    return this.learning.setScheduleMonthVisible(this.tenant(tenantId), id, dto);
  }

  @Post('schedule/import')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', learningScheduleImportMulterOptions))
  importSchedule(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    this.requireWrite(user);
    if (!file?.buffer?.length) {
      throw new BadRequestException('file is required');
    }
    return this.learning.importScheduleWorkbook(
      this.tenant(tenantId),
      file.buffer,
      file.originalname,
    );
  }
}

function readRequestBody(req: Request): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}