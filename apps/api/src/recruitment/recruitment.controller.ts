import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import {
  CandidateDto,
  DefaultQuestionsDto,
  HireCandidateDto,
  MoveStageDto,
  UpdateCandidateDto,
  UpdateVacancyDto,
  VacancyDto,
} from './recruitment.dto';
import { RecruitmentService } from './recruitment.service';

@ApiTags('recruitment')
@ApiBearerAuth()
@ApiSecurity('tenant')
@Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
@Controller('recruitment')
export class RecruitmentController {
  constructor(private readonly svc: RecruitmentService) {}

  @Get('meta')
  meta(@CurrentTenant() tenantId: string | null) {
    return this.svc.meta(this.svc.requireTenant(tenantId));
  }

  @Post('career-token/rotate')
  rotateCareerToken(@CurrentTenant() tenantId: string | null) {
    return this.svc.rotateCareerToken(this.svc.requireTenant(tenantId));
  }

  @Put('default-questions')
  setDefaultQuestions(@CurrentTenant() tenantId: string | null, @Body() dto: DefaultQuestionsDto) {
    return this.svc.setDefaultQuestions(this.svc.requireTenant(tenantId), dto.questions);
  }

  @Get('vacancies')
  vacancies(@CurrentTenant() tenantId: string | null, @Query('status') status?: string) {
    return this.svc.listVacancies(this.svc.requireTenant(tenantId), status);
  }

  @Post('vacancies')
  createVacancy(@CurrentTenant() tenantId: string | null, @Body() dto: VacancyDto) {
    return this.svc.createVacancy(this.svc.requireTenant(tenantId), dto);
  }

  @Patch('vacancies/:id')
  updateVacancy(
    @CurrentTenant() tenantId: string | null,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVacancyDto,
  ) {
    return this.svc.updateVacancy(this.svc.requireTenant(tenantId), id, dto);
  }

  @Post('vacancies/:id/rotate-token')
  rotateVacancyToken(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.rotateVacancyToken(this.svc.requireTenant(tenantId), id);
  }

  @Delete('vacancies/:id')
  deleteVacancy(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteVacancy(this.svc.requireTenant(tenantId), id);
  }

  @Get('candidates')
  candidates(
    @CurrentTenant() tenantId: string | null,
    @Query('vacancyId') vacancyId?: string,
    @Query('stage') stage?: string,
    @Query('recruiterId') recruiterId?: string,
    @Query('channel') channel?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.listCandidates(this.svc.requireTenant(tenantId), {
      vacancyId,
      stage,
      recruiterId,
      channel,
      q,
      from,
      to,
    });
  }

  @Get('candidates/:id')
  candidate(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getCandidate(this.svc.requireTenant(tenantId), id);
  }

  @Post('candidates')
  createCandidate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CandidateDto,
  ) {
    return this.svc.createCandidate(this.svc.requireTenant(tenantId), dto, user?.userId);
  }

  @Patch('candidates/:id')
  updateCandidate(
    @CurrentTenant() tenantId: string | null,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCandidateDto,
  ) {
    return this.svc.updateCandidate(this.svc.requireTenant(tenantId), id, dto);
  }

  @Post('candidates/:id/stage')
  moveStage(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveStageDto,
  ) {
    return this.svc.moveStage(this.svc.requireTenant(tenantId), id, dto, user?.userId);
  }

  @Post('candidates/:id/hire')
  hire(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HireCandidateDto,
  ) {
    return this.svc.hire(this.svc.requireTenant(tenantId), id, dto, user?.userId);
  }

  @Delete('candidates/:id')
  deleteCandidate(@CurrentTenant() tenantId: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteCandidate(this.svc.requireTenant(tenantId), id);
  }

  @Get('analytics')
  analytics(
    @CurrentTenant() tenantId: string | null,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('vacancyId') vacancyId?: string,
    @Query('recruiterId') recruiterId?: string,
  ) {
    return this.svc.analytics(this.svc.requireTenant(tenantId), { from, to, vacancyId, recruiterId });
  }
}
