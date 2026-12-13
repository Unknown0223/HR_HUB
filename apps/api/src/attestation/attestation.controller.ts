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
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public, Roles } from '../auth/decorators';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { canReadAttestationResults, canWriteAttestation } from './attestation-access';
import { parseAttestationYear } from './attestation-monthly';
import {
  attestationImageMulterOptions,
  attestationImportMulterOptions,
} from './attestation-excel';
import { AttestationService } from './attestation.service';
import {
  AssignAttestationDto,
  CreateAttestationBlockDto,
  CreateAttestationExamDto,
  ReviewAttemptDto,
  SaveAttestationQuestionDto,
  UpdateAttestationBlockDto,
  UpdateAttestationExamDto,
} from './attestation.dto';

const READ_ROLES = [Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager] as const;

@ApiTags('attestation')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Controller('attestation')
@Roles(...READ_ROLES)
export class AttestationController {
  constructor(private readonly attestation: AttestationService) {}

  private tenant(tenantId: string | null) {
    return this.attestation.requireTenant(tenantId);
  }

  private requireWrite(user: AuthUser) {
    if (!canWriteAttestation(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения аттестации');
    }
  }

  private requireResults(user: AuthUser) {
    if (!canReadAttestationResults(user.role)) {
      throw new ForbiddenException('Недостаточно прав для просмотра результатов');
    }
  }

  @Get('exams')
  listExams(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    this.requireResults(user);
    return this.attestation.listExams(this.tenant(tenantId));
  }

  @Post('exams')
  createExam(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateAttestationExamDto,
  ) {
    this.requireWrite(user);
    return this.attestation.createExam(this.tenant(tenantId), dto);
  }

  @Get('exams/:id')
  getExam(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.attestation.getExam(this.tenant(tenantId), id);
  }

  @Patch('exams/:id')
  updateExam(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttestationExamDto,
  ) {
    this.requireWrite(user);
    return this.attestation.updateExam(this.tenant(tenantId), id, dto);
  }

  @Delete('exams/:id')
  deleteExam(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.attestation.deleteExam(this.tenant(tenantId), id);
  }

  @Post('exams/:id/copy')
  copyExam(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.attestation.copyExam(this.tenant(tenantId), id);
  }

  @Post('exams/:id/blocks')
  createBlock(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAttestationBlockDto,
  ) {
    this.requireWrite(user);
    return this.attestation.createBlock(this.tenant(tenantId), id, dto);
  }

  @Patch('exams/:id/blocks/:blockId')
  updateBlock(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Body() dto: UpdateAttestationBlockDto,
  ) {
    this.requireWrite(user);
    return this.attestation.updateBlock(this.tenant(tenantId), id, blockId, dto);
  }

  @Delete('exams/:id/blocks/:blockId')
  deleteBlock(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
  ) {
    this.requireWrite(user);
    return this.attestation.deleteBlock(this.tenant(tenantId), id, blockId);
  }

  @Post('exams/:id/blocks/:blockId/copy')
  copyBlock(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
  ) {
    this.requireWrite(user);
    return this.attestation.copyBlock(this.tenant(tenantId), id, blockId);
  }

  @Post('exams/:id/blocks/:blockId/questions')
  createQuestion(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Body() dto: SaveAttestationQuestionDto,
  ) {
    this.requireWrite(user);
    return this.attestation.createQuestion(this.tenant(tenantId), id, blockId, dto);
  }

  @Patch('exams/:id/questions/:questionId')
  updateQuestion(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @Body() dto: SaveAttestationQuestionDto,
  ) {
    this.requireWrite(user);
    return this.attestation.updateQuestion(this.tenant(tenantId), id, questionId, dto);
  }

  @Delete('exams/:id/questions/:questionId')
  deleteQuestion(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
  ) {
    this.requireWrite(user);
    return this.attestation.deleteQuestion(this.tenant(tenantId), id, questionId);
  }

  @Post('exams/:id/questions/:questionId/copy')
  copyQuestion(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
  ) {
    this.requireWrite(user);
    return this.attestation.copyQuestion(this.tenant(tenantId), id, questionId);
  }

  @Post('uploads/image')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', attestationImageMulterOptions))
  uploadImage(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    this.requireWrite(user);
    if (!file?.buffer?.length) throw new BadRequestException('file is required');
    return this.attestation.uploadImage(this.tenant(tenantId), file);
  }

  @Get('assign')
  assignList(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('positionId') positionId?: string,
    @Query('divisionId') divisionId?: string,
    @Query('examId') examId?: string,
  ) {
    this.requireWrite(user);
    return this.attestation.listAssignEmployees(this.tenant(tenantId), {
      q,
      positionId,
      divisionId,
      examId,
    });
  }

  @Post('assign')
  assign(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: AssignAttestationDto,
  ) {
    this.requireWrite(user);
    return this.attestation.assign(this.tenant(tenantId), dto);
  }

  @Delete('assign/:id')
  deleteAssignment(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireWrite(user);
    return this.attestation.deleteAssignment(this.tenant(tenantId), id);
  }

  @Get('results/monthly/source')
  monthlySource(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('employeeId', ParseUUIDPipe) employeeId: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('quarter') quarter?: string,
    @Query('kind') kind?: string,
  ) {
    this.requireResults(user);
    return this.attestation.monthScoreSource(this.tenant(tenantId), {
      employeeId,
      year: parseAttestationYear(year, new Date().getFullYear()),
      month: month ? Number(month) : undefined,
      quarter: Number(quarter) || undefined,
      kind,
    });
  }

  @Get('results/monthly')
  monthly(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('q') q?: string,
    @Query('positionId') positionId?: string,
    @Query('quarter') quarter?: string,
  ) {
    this.requireResults(user);
    return this.attestation.monthlyResults(this.tenant(tenantId), {
      year: parseAttestationYear(year, new Date().getFullYear()),
      q,
      positionId,
      quarter: Number(quarter) || 4,
    });
  }

  @Get('results/template')
  async template(@CurrentUser() user: AuthUser, @Res() res: Response) {
    this.requireWrite(user);
    const buffer = await this.attestation.monthlyTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="attestation-template.xlsx"');
    res.send(buffer);
  }

  @Get('results/export')
  async exportReport(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('year') year?: string,
    @Query('q') q?: string,
    @Query('positionId') positionId?: string,
    @Query('quarter') quarter?: string,
  ) {
    this.requireResults(user);
    const buffer = await this.attestation.exportMonthlyReport(this.tenant(tenantId), {
      year: parseAttestationYear(year, new Date().getFullYear()),
      q,
      positionId,
      quarter: Number(quarter) || 4,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="attestation-report.xlsx"');
    res.send(buffer);
  }

  @Post('results/import')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', attestationImportMulterOptions))
  importMonthly(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Query('year', ParseIntPipe) year: number,
  ) {
    this.requireWrite(user);
    if (!file?.buffer?.length) throw new BadRequestException('file is required');
    return this.attestation.importMonthly(this.tenant(tenantId), year, file.buffer, file.originalname);
  }

  @Post('results/clear')
  clearYear(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('year', ParseIntPipe) year: number,
  ) {
    this.requireWrite(user);
    return this.attestation.clearYear(this.tenant(tenantId), year);
  }

  @Get('results/attempts')
  attempts(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('examType') examType?: string,
    @Query('examId') examId?: string,
    @Query('year') year?: string,
    @Query('positionId') positionId?: string,
  ) {
    this.requireResults(user);
    return this.attestation.listAttempts(this.tenant(tenantId), {
      examType,
      examId,
      year: year ? parseAttestationYear(year, new Date().getFullYear()) : undefined,
      positionId,
    });
  }

  @Get('results/attempts/export')
  async exportAttempts(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('examType') examType?: string,
    @Query('examId') examId?: string,
    @Query('year') year?: string,
    @Query('positionId') positionId?: string,
  ) {
    this.requireResults(user);
    const buffer = await this.attestation.exportAttempts(this.tenant(tenantId), {
      examType,
      examId,
      year: year ? parseAttestationYear(year, new Date().getFullYear()) : undefined,
      positionId,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="attestation-answers.xlsx"');
    res.send(buffer);
  }

  @Get('results/attempts/:id')
  attempt(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireResults(user);
    return this.attestation.getAttemptForReview(this.tenant(tenantId), id, user);
  }

  @Post('results/attempts/:id/review')
  review(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewAttemptDto,
  ) {
    this.requireWrite(user);
    return this.attestation.reviewAttempt(this.tenant(tenantId), id, dto);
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
    await this.attestation.assertAdminFile(user, key);
    const opened = await this.attestation.streamFile(key);
    if (opened.contentType) res.setHeader('Content-Type', opened.contentType);
    if (opened.contentLength != null) res.setHeader('Content-Length', String(opened.contentLength));
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    opened.stream.pipe(res);
  }
}
