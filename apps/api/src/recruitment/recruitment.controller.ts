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
  Put,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { CurrentTenant } from '../tenant/current-tenant.decorator';
import { SettingsService } from '../settings/settings.service';
import {
  anyRecruitmentPageAllowed,
  applicationsPageAllowed,
  canMutateRecruitment,
  canReadVacancyCatalog,
  candidatesPageAllowed,
  recruitmentAnalyticsPageAllowed,
  redactCandidateList,
  redactCandidatePii,
  vacanciesPageAllowed,
} from './recruitment-access';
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
@Controller('recruitment')
export class RecruitmentController {
  constructor(
    private readonly svc: RecruitmentService,
    private readonly settings: SettingsService,
  ) {}

  private tenant(tenantId: string | null) {
    return this.svc.requireTenant(tenantId);
  }

  private async getAccess(tenantId: string, user: AuthUser) {
    try {
      return await this.settings.getMyAccess(tenantId, user);
    } catch {
      throw new ServiceUnavailableException('Не удалось проверить права доступа. Повторите позже.');
    }
  }

  private async requireAnyPage(tenantId: string | null, user: AuthUser, label: string) {
    const tid = this.tenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!anyRecruitmentPageAllowed(access)) {
      throw new ForbiddenException(`Нет доступа к разделу «${label}»`);
    }
    return tid;
  }

  private async requireCandidatesPage(tenantId: string | null, user: AuthUser) {
    const tid = this.tenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!candidatesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Кандидаты»');
    }
    return tid;
  }

  private async requireApplicationsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.tenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!applicationsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Заявки»');
    }
    return tid;
  }

  private async requireVacanciesPage(tenantId: string | null, user: AuthUser) {
    const tid = this.tenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!vacanciesPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Вакансии»');
    }
    return tid;
  }

  private async requireAnalyticsPage(tenantId: string | null, user: AuthUser) {
    const tid = this.tenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!recruitmentAnalyticsPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Аналитика подбора»');
    }
    return tid;
  }

  private async requireVacancyCatalogRead(tenantId: string | null, user: AuthUser) {
    const tid = this.tenant(tenantId);
    const access = await this.getAccess(tid, user);
    if (!canReadVacancyCatalog(access)) {
      throw new ForbiddenException('Нет доступа к каталогу вакансий');
    }
    return tid;
  }

  private requireMutate(user: AuthUser) {
    if (!canMutateRecruitment(user.role)) {
      throw new ForbiddenException('Недостаточно прав для изменения данных подбора');
    }
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('meta')
  async meta(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    const tid = await this.requireAnyPage(tenantId, user, 'Подбор');
    return this.svc.meta(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('career-token/rotate')
  async rotateCareerToken(@CurrentTenant() tenantId: string | null, @CurrentUser() user: AuthUser) {
    this.requireMutate(user);
    const tid = await this.requireVacanciesPage(tenantId, user);
    return this.svc.rotateCareerToken(tid);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Put('default-questions')
  async setDefaultQuestions(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: DefaultQuestionsDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireVacanciesPage(tenantId, user);
    return this.svc.setDefaultQuestions(tid, dto.questions);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('vacancies')
  async vacancies(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
  ) {
    const tid = await this.requireVacancyCatalogRead(tenantId, user);
    return this.svc.listVacancies(tid, status);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('vacancies')
  async createVacancy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: VacancyDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireVacanciesPage(tenantId, user);
    return this.svc.createVacancy(tid, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('vacancies/:id')
  async updateVacancy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVacancyDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireVacanciesPage(tenantId, user);
    return this.svc.updateVacancy(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('vacancies/:id/rotate-token')
  async rotateVacancyToken(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireMutate(user);
    const tid = await this.requireVacanciesPage(tenantId, user);
    return this.svc.rotateVacancyToken(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('vacancies/:id')
  async deleteVacancy(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireMutate(user);
    const tid = await this.requireVacanciesPage(tenantId, user);
    return this.svc.deleteVacancy(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('candidates')
  async candidates(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('vacancyId') vacancyId?: string,
    @Query('stage') stage?: string,
    @Query('recruiterId') recruiterId?: string,
    @Query('channel') channel?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const tid = await this.requireApplicationsPage(tenantId, user);
    const rows = await this.svc.listCandidates(tid, {
      vacancyId,
      stage,
      recruiterId,
      channel,
      q,
      from,
      to,
    });
    return redactCandidateList(rows as Record<string, unknown>[], user.role);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('candidates/:id')
  async candidate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const tid = await this.requireApplicationsPage(tenantId, user);
    const row = await this.svc.getCandidate(tid, id);
    return redactCandidatePii(row as unknown as Record<string, unknown>, user.role);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('candidates')
  async createCandidate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Body() dto: CandidateDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireCandidatesPage(tenantId, user);
    return this.svc.createCandidate(tid, dto, user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Patch('candidates/:id')
  async updateCandidate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCandidateDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireCandidatesPage(tenantId, user);
    return this.svc.updateCandidate(tid, id, dto);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('candidates/:id/evaluate')
  async evaluateCandidate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireMutate(user);
    const tid = await this.requireApplicationsPage(tenantId, user);
    const row = await this.svc.evaluateCandidate(tid, id);
    return redactCandidatePii(row as unknown as Record<string, unknown>, user.role);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('candidates/:id/stage')
  async moveStage(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveStageDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireCandidatesPage(tenantId, user);
    return this.svc.moveStage(tid, id, dto, user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Post('candidates/:id/hire')
  async hire(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HireCandidateDto,
  ) {
    this.requireMutate(user);
    const tid = await this.requireCandidatesPage(tenantId, user);
    return this.svc.hire(tid, id, dto, user?.userId);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr)
  @Delete('candidates/:id')
  async deleteCandidate(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.requireMutate(user);
    const tid = await this.requireCandidatesPage(tenantId, user);
    return this.svc.deleteCandidate(tid, id);
  }

  @Roles(Role.platform_admin, Role.tenant_admin, Role.hr, Role.manager)
  @Get('analytics')
  async analytics(
    @CurrentTenant() tenantId: string | null,
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('vacancyId') vacancyId?: string,
    @Query('recruiterId') recruiterId?: string,
  ) {
    const tid = await this.requireAnalyticsPage(tenantId, user);
    return this.svc.analytics(tid, { from, to, vacancyId, recruiterId });
  }
}