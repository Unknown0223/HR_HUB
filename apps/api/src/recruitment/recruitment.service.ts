import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CandidateStage, Prisma, Role, VacancyStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmployeesService } from '../employees/employees.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TelegramBotClient } from '../telegram/telegram-bot.client';
import { AiSettingsService } from '../ai/ai-settings.service';
import { AllProvidersFailedError, LlmRouter } from '../ai/llm-router';
import {
  buildCandidateScorePrompt,
  parseCandidateScore,
  type CandidateScoreInput,
} from './candidate-score';
import { ATTENDANCE_TZ, ymdInTz } from '../attendance/attendance-day';
import { applicationHeatmap, avgDaysOnStage, dailyApplicationTrend } from './recruitment-insights';
import {
  CHANNEL_LABELS,
  DEFAULT_QUESTIONS,
  FUNNEL_STAGES,
  STAGE_CANDIDATE_MESSAGES,
  STAGE_LABELS,
  isValidPhone,
  newToken,
  normalizePhone,
  normalizeQuestions,
  splitFullName,
  validateAnswers,
  type CandidateAnswer,
  type RecruitQuestion,
} from './recruitment.constants';
import type {
  CandidateDto,
  HireCandidateDto,
  MoveStageDto,
  PublicApplyDto,
  UpdateCandidateDto,
  UpdateVacancyDto,
  VacancyDto,
} from './recruitment.dto';

const VACANCY_INCLUDE = {
  division: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  recruiter: { select: { id: true, fullName: true } },
} satisfies Prisma.VacancyInclude;

const CANDIDATE_LIST_INCLUDE = {
  vacancy: { select: { id: true, title: true } },
  recruiter: { select: { id: true, fullName: true } },
  employee: { select: { id: true, tabNumber: true } },
} satisfies Prisma.CandidateInclude;

const OPEN_STATUSES: VacancyStatus[] = [VacancyStatus.open];
const IN_PROGRESS: CandidateStage[] = [
  CandidateStage.response,
  CandidateStage.interview,
  CandidateStage.internship,
];

export type ApplicationInput = {
  fullName: string;
  phone: string;
  email?: string | null;
  answers: CandidateAnswer[];
  channel: 'web' | 'telegram';
  telegramUserId?: string | null;
  telegramUsername?: string | null;
};

function answersOf(raw: unknown): CandidateAnswer[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const questionId = typeof row.questionId === 'string' ? row.questionId : '';
    const label = typeof row.label === 'string' ? row.label : '';
    const value = row.value == null ? '' : String(row.value);
    if (!questionId && !label) return [];
    return [{ questionId, label, value }];
  });
}

function dateOrNull(v?: string | null) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function decimalOrNull(v?: number | null) {
  return v == null ? null : new Prisma.Decimal(v);
}

@Injectable()
export class RecruitmentService {
  private readonly logger = new Logger(RecruitmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly employees: EmployeesService,
    private readonly notifications: NotificationsService,
    private readonly bot: TelegramBotClient,
    private readonly aiSettings: AiSettingsService,
    private readonly llm: LlmRouter,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  // ── Config ───────────────────────────────────────────────────────────

  async config(tenantId: string) {
    const existing = await this.prisma.recruitmentConfig.findUnique({ where: { tenantId } });
    if (existing) return existing;
    return this.prisma.recruitmentConfig.upsert({
      where: { tenantId },
      create: { tenantId, careerToken: newToken(12) },
      update: {},
    });
  }

  async defaultQuestions(tenantId: string): Promise<RecruitQuestion[]> {
    const cfg = await this.config(tenantId);
    const saved = normalizeQuestions(cfg.defaultQuestions);
    return cfg.defaultQuestions == null ? DEFAULT_QUESTIONS : saved;
  }

  async meta(tenantId: string) {
    const [cfg, botCfg, recruiters, divisions, positions, schedules] = await Promise.all([
      this.config(tenantId),
      this.bot.resolveConfig(tenantId),
      this.prisma.user.findMany({
        where: { tenantId, isActive: true, role: { in: [Role.tenant_admin, Role.hr, Role.manager] } },
        select: { id: true, fullName: true, role: true },
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.division.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.position.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.workSchedule.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      stages: (Object.keys(STAGE_LABELS) as CandidateStage[]).map((id) => ({
        id,
        label: STAGE_LABELS[id],
        funnel: FUNNEL_STAGES.includes(id),
      })),
      channels: Object.entries(CHANNEL_LABELS).map(([id, label]) => ({ id, label })),
      careerToken: cfg.careerToken,
      botUsername: botCfg.botToken ? botCfg.botUsername || null : null,
      defaultQuestions: await this.defaultQuestions(tenantId),
      recruiters,
      divisions,
      positions,
      schedules,
    };
  }

  async rotateCareerToken(tenantId: string) {
    await this.config(tenantId);
    const row = await this.prisma.recruitmentConfig.update({
      where: { tenantId },
      data: { careerToken: newToken(12) },
    });
    return { careerToken: row.careerToken };
  }

  async setDefaultQuestions(tenantId: string, questions: unknown[]) {
    await this.config(tenantId);
    const clean = normalizeQuestions(questions);
    await this.prisma.recruitmentConfig.update({
      where: { tenantId },
      data: { defaultQuestions: clean as unknown as Prisma.InputJsonValue },
    });
    return { defaultQuestions: clean };
  }

  // ── Vacancies ────────────────────────────────────────────────────────

  async listVacancies(tenantId: string, status?: string) {
    const statuses = (status || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s): s is VacancyStatus => (Object.values(VacancyStatus) as string[]).includes(s));
    const rows = await this.prisma.vacancy.findMany({
      where: { tenantId, ...(statuses.length ? { status: { in: statuses } } : {}) },
      include: VACANCY_INCLUDE,
      orderBy: [{ status: 'asc' }, { openedAt: 'desc' }],
    });
    const counts = await this.prisma.candidate.groupBy({
      by: ['vacancyId', 'stage'],
      where: { tenantId, vacancyId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const byVacancy = new Map<string, Record<string, number>>();
    for (const c of counts) {
      if (!c.vacancyId) continue;
      const m = byVacancy.get(c.vacancyId) ?? {};
      m[c.stage] = c._count._all;
      byVacancy.set(c.vacancyId, m);
    }
    return rows.map((v) => {
      const stages = byVacancy.get(v.id) ?? {};
      const total = Object.values(stages).reduce((s, n) => s + n, 0);
      return {
        ...v,
        questions: normalizeQuestions(v.questions),
        stageCounts: stages,
        candidatesTotal: total,
        hired: stages.hired ?? 0,
      };
    });
  }

  private async assertRefs(
    tenantId: string,
    refs: { divisionId?: string | null; positionId?: string | null; recruiterId?: string | null },
  ) {
    const checks: Promise<unknown>[] = [];
    if (refs.divisionId) {
      checks.push(
        this.prisma.division.findFirst({ where: { id: refs.divisionId, tenantId } }).then((r) => {
          if (!r) throw new BadRequestException('Подразделение не найдено');
        }),
      );
    }
    if (refs.positionId) {
      checks.push(
        this.prisma.position.findFirst({ where: { id: refs.positionId, tenantId } }).then((r) => {
          if (!r) throw new BadRequestException('Должность не найдена');
        }),
      );
    }
    if (refs.recruiterId) {
      checks.push(
        this.prisma.user.findFirst({ where: { id: refs.recruiterId, tenantId } }).then((r) => {
          if (!r) throw new BadRequestException('Рекрутер не найден');
        }),
      );
    }
    await Promise.all(checks);
  }

  private salaryCheck(from?: number | null, to?: number | null) {
    if (from != null && to != null && from > to) {
      throw new BadRequestException('Зарплата «от» больше, чем «до»');
    }
  }

  async createVacancy(tenantId: string, dto: VacancyDto) {
    await this.assertRefs(tenantId, dto);
    this.salaryCheck(dto.salaryFrom, dto.salaryTo);
    const questions =
      dto.questions === undefined ? await this.defaultQuestions(tenantId) : normalizeQuestions(dto.questions);
    const row = await this.prisma.vacancy.create({
      data: {
        tenantId,
        title: dto.title.trim(),
        divisionId: dto.divisionId || null,
        positionId: dto.positionId || null,
        headcount: dto.headcount ?? 1,
        recruiterId: dto.recruiterId || null,
        salaryFrom: decimalOrNull(dto.salaryFrom),
        salaryTo: decimalOrNull(dto.salaryTo),
        description: dto.description?.trim() || null,
        requirements: dto.requirements?.trim() || null,
        note: dto.note?.trim() || null,
        questions: questions as unknown as Prisma.InputJsonValue,
        openedAt: dateOrNull(dto.openedAt) ?? new Date(),
        publicToken: newToken(),
        status: VacancyStatus.open,
      },
      include: VACANCY_INCLUDE,
    });
    return { ...row, questions };
  }

  private async findVacancy(tenantId: string, id: string) {
    const row = await this.prisma.vacancy.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Вакансия не найдена');
    return row;
  }

  async updateVacancy(tenantId: string, id: string, dto: UpdateVacancyDto) {
    const current = await this.findVacancy(tenantId, id);
    await this.assertRefs(tenantId, dto);
    this.salaryCheck(
      dto.salaryFrom !== undefined ? dto.salaryFrom : current.salaryFrom?.toNumber(),
      dto.salaryTo !== undefined ? dto.salaryTo : current.salaryTo?.toNumber(),
    );
    const closing = dto.status === VacancyStatus.filled || dto.status === VacancyStatus.cancelled;
    const reopening = dto.status === VacancyStatus.open || dto.status === VacancyStatus.paused;
    const data: Prisma.VacancyUncheckedUpdateInput = {
      ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
      ...(dto.divisionId !== undefined ? { divisionId: dto.divisionId || null } : {}),
      ...(dto.positionId !== undefined ? { positionId: dto.positionId || null } : {}),
      ...(dto.headcount !== undefined ? { headcount: dto.headcount } : {}),
      ...(dto.recruiterId !== undefined ? { recruiterId: dto.recruiterId || null } : {}),
      ...(dto.salaryFrom !== undefined ? { salaryFrom: decimalOrNull(dto.salaryFrom) } : {}),
      ...(dto.salaryTo !== undefined ? { salaryTo: decimalOrNull(dto.salaryTo) } : {}),
      ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
      ...(dto.requirements !== undefined ? { requirements: dto.requirements?.trim() || null } : {}),
      ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
      ...(dto.questions !== undefined
        ? { questions: normalizeQuestions(dto.questions) as unknown as Prisma.InputJsonValue }
        : {}),
      ...(dto.openedAt !== undefined ? { openedAt: dateOrNull(dto.openedAt) ?? current.openedAt } : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(closing && !current.closedAt ? { closedAt: new Date() } : {}),
      ...(reopening ? { closedAt: null } : {}),
    };
    const row = await this.prisma.vacancy.update({ where: { id }, data, include: VACANCY_INCLUDE });
    if (
      dto.questions !== undefined ||
      dto.requirements !== undefined ||
      dto.description !== undefined ||
      dto.title !== undefined
    ) {
      await this.prisma.candidate.updateMany({
        where: { tenantId, vacancyId: id },
        data: { aiScore: null, aiSummary: null, aiReasoning: null, aiScoredAt: null },
      });
      this.queueVacancyScores(tenantId, id);
    }
    return { ...row, questions: normalizeQuestions(row.questions) };
  }

  async rotateVacancyToken(tenantId: string, id: string) {
    await this.findVacancy(tenantId, id);
    const row = await this.prisma.vacancy.update({ where: { id }, data: { publicToken: newToken() } });
    return { publicToken: row.publicToken };
  }

  async deleteVacancy(tenantId: string, id: string) {
    await this.findVacancy(tenantId, id);
    const n = await this.prisma.candidate.count({ where: { tenantId, vacancyId: id } });
    if (n > 0) {
      throw new ConflictException(
        `У вакансии ${n} кандидат(ов) — закройте или отмените её вместо удаления`,
      );
    }
    await this.prisma.vacancy.delete({ where: { id } });
    return { ok: true };
  }

  // ── Candidates ───────────────────────────────────────────────────────

  async listCandidates(
    tenantId: string,
    f: {
      vacancyId?: string;
      stage?: string;
      recruiterId?: string;
      channel?: string;
      q?: string;
      from?: string;
      to?: string;
    },
  ) {
    const stages = (f.stage || '')
      .split(',')
      .filter((s): s is CandidateStage => (Object.keys(STAGE_LABELS) as string[]).includes(s));
    const q = (f.q || '').trim();
    const from = dateOrNull(f.from);
    const to = dateOrNull(f.to);
    const where: Prisma.CandidateWhereInput = {
      tenantId,
      ...(f.vacancyId === 'none' ? { vacancyId: null } : f.vacancyId ? { vacancyId: f.vacancyId } : {}),
      ...(stages.length ? { stage: { in: stages } } : {}),
      ...(f.recruiterId ? { recruiterId: f.recruiterId } : {}),
      ...(f.channel ? { channel: f.channel } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(q
        ? {
            OR: [
              { fullName: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q.replace(/\s/g, '') } },
              { email: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    return this.prisma.candidate.findMany({
      where,
      include: CANDIDATE_LIST_INCLUDE,
      orderBy: { stageChangedAt: 'desc' },
      take: 1000,
    });
  }

  async getCandidate(tenantId: string, id: string) {
    const row = await this.prisma.candidate.findFirst({
      where: { id, tenantId },
      include: {
        ...CANDIDATE_LIST_INCLUDE,
        vacancy: { include: VACANCY_INCLUDE },
        stageEvents: {
          include: { user: { select: { id: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!row) throw new NotFoundException('Кандидат не найден');
    return row;
  }

  private async vacancyForCandidate(tenantId: string, vacancyId?: string | null) {
    if (!vacancyId) return null;
    return this.findVacancy(tenantId, vacancyId);
  }

  async createCandidate(tenantId: string, dto: CandidateDto, userId?: string | null) {
    const vacancy = await this.vacancyForCandidate(tenantId, dto.vacancyId);
    await this.assertRefs(tenantId, { recruiterId: dto.recruiterId });
    const row = await this.prisma.candidate.create({
      data: {
        tenantId,
        fullName: dto.fullName.trim(),
        phone: dto.phone ? normalizePhone(dto.phone) : null,
        email: dto.email?.trim() || null,
        vacancyId: vacancy?.id ?? null,
        positionName: vacancy?.title ?? null,
        recruiterId: dto.recruiterId || vacancy?.recruiterId || null,
        birthDate: dateOrNull(dto.birthDate),
        gender: dto.gender?.trim() || null,
        education: dto.education?.trim() || null,
        employmentSource: dto.employmentSource?.trim() || null,
        languages: dto.languages?.trim() || null,
        note: dto.note?.trim() || null,
        introducedAt: new Date(),
        channel: 'manual',
        stage: CandidateStage.response,
        stageEvents: {
          create: { tenantId, toStage: CandidateStage.response, userId: userId ?? null, note: 'Добавлен вручную' },
        },
      },
      include: CANDIDATE_LIST_INCLUDE,
    });
    return row;
  }

  async updateCandidate(tenantId: string, id: string, dto: UpdateCandidateDto) {
    const current = await this.prisma.candidate.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Кандидат не найден');
    const vacancy =
      dto.vacancyId !== undefined ? await this.vacancyForCandidate(tenantId, dto.vacancyId) : undefined;
    await this.assertRefs(tenantId, { recruiterId: dto.recruiterId });
    return this.prisma.candidate.update({
      where: { id },
      data: {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone ? normalizePhone(dto.phone) : null } : {}),
        ...(dto.email !== undefined ? { email: dto.email?.trim() || null } : {}),
        ...(vacancy !== undefined
          ? { vacancyId: vacancy?.id ?? null, positionName: vacancy?.title ?? current.positionName }
          : {}),
        ...(dto.recruiterId !== undefined ? { recruiterId: dto.recruiterId || null } : {}),
        ...(dto.birthDate !== undefined ? { birthDate: dateOrNull(dto.birthDate) } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender?.trim() || null } : {}),
        ...(dto.education !== undefined ? { education: dto.education?.trim() || null } : {}),
        ...(dto.employmentSource !== undefined
          ? { employmentSource: dto.employmentSource?.trim() || null }
          : {}),
        ...(dto.languages !== undefined ? { languages: dto.languages?.trim() || null } : {}),
        ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
        ...(dto.interviewAt !== undefined ? { interviewAt: dateOrNull(dto.interviewAt) } : {}),
      },
      include: CANDIDATE_LIST_INCLUDE,
    });
  }

  async moveStage(tenantId: string, id: string, dto: MoveStageDto, userId?: string | null) {
    const current = await this.prisma.candidate.findFirst({
      where: { id, tenantId },
      include: { vacancy: { select: { title: true } } },
    });
    if (!current) throw new NotFoundException('Кандидат не найден');
    if (current.stage === dto.stage && !dto.note && !dto.interviewAt) {
      return this.getCandidate(tenantId, id);
    }
    if (dto.stage === CandidateStage.rejected && !dto.rejectReason?.trim()) {
      throw new BadRequestException('Укажите причину отказа');
    }
    const interviewAt = dateOrNull(dto.interviewAt);
    const stageChanged = current.stage !== dto.stage;
    await this.prisma.candidate.update({
      where: { id },
      data: {
        stage: dto.stage,
        ...(stageChanged ? { stageChangedAt: new Date() } : {}),
        ...(dto.stage === CandidateStage.rejected ? { rejectReason: dto.rejectReason!.trim() } : {}),
        ...(dto.stage !== CandidateStage.rejected && stageChanged ? { rejectReason: null } : {}),
        ...(interviewAt ? { interviewAt } : {}),
        ...(dto.stage === CandidateStage.hired && !current.hiredAt ? { hiredAt: new Date() } : {}),
        stageEvents: {
          create: {
            tenantId,
            fromStage: current.stage,
            toStage: dto.stage,
            userId: userId ?? null,
            note:
              [dto.note?.trim(), dto.stage === CandidateStage.rejected ? `Причина: ${dto.rejectReason}` : '']
                .filter(Boolean)
                .join('\n') || null,
          },
        },
      },
    });
    if (dto.stage === CandidateStage.hired && current.vacancyId) {
      await this.closeFilledVacancy(tenantId, current.vacancyId);
    }
    if (stageChanged && dto.notifyCandidate !== false) {
      await this.notifyCandidate(current, dto.stage, interviewAt ?? current.interviewAt);
    }
    return this.getCandidate(tenantId, id);
  }

  private async closeFilledVacancy(tenantId: string, vacancyId: string) {
    const vacancy = await this.prisma.vacancy.findFirst({ where: { id: vacancyId, tenantId } });
    if (!vacancy || vacancy.status !== VacancyStatus.open) return;
    const hired = await this.prisma.candidate.count({
      where: { tenantId, vacancyId, stage: CandidateStage.hired },
    });
    if (hired >= vacancy.headcount) {
      await this.prisma.vacancy.update({
        where: { id: vacancyId },
        data: { status: VacancyStatus.filled, closedAt: new Date() },
      });
    }
  }

  private async notifyCandidate(
    c: { tenantId: string; telegramUserId: string | null; fullName: string; vacancy?: { title: string } | null },
    stage: CandidateStage,
    interviewAt: Date | null,
  ) {
    const base = STAGE_CANDIDATE_MESSAGES[stage];
    if (!base || !c.telegramUserId) return;
    const when =
      stage === CandidateStage.interview && interviewAt
        ? `\nSana va vaqt: ${interviewAt.toLocaleString('ru-RU', {
            timeZone: ATTENDANCE_TZ,
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : '';
    const head = c.vacancy?.title ? `«${c.vacancy.title}» vakansiyasi bo‘yicha.\n` : '';
    try {
      await this.bot.sendMessage(c.telegramUserId, `Hurmatli ${c.fullName}!\n${head}${base}${when}`, {
        tenantId: c.tenantId,
      });
    } catch (e) {
      this.logger.warn(`candidate notify failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  async hire(tenantId: string, id: string, dto: HireCandidateDto, userId?: string | null) {
    const c = await this.prisma.candidate.findFirst({
      where: { id, tenantId },
      include: { vacancy: true },
    });
    if (!c) throw new NotFoundException('Кандидат не найден');
    if (c.employeeId) throw new ConflictException('Кандидат уже оформлен сотрудником');
    const taken = await this.prisma.employee.findFirst({
      where: { tenantId, tabNumber: dto.tabNumber.trim() },
      select: { id: true },
    });
    if (taken) throw new ConflictException(`Табельный номер ${dto.tabNumber} уже занят`);

    const name = splitFullName(c.fullName);
    const employee = await this.employees.create(tenantId, {
      tabNumber: dto.tabNumber.trim(),
      firstName: name.firstName,
      lastName: name.lastName,
      middleName: name.middleName,
      phone: c.phone ?? undefined,
      email: c.email ?? undefined,
      divisionId: dto.divisionId || c.vacancy?.divisionId || undefined,
      positionId: dto.positionId || c.vacancy?.positionId || undefined,
      scheduleId: dto.scheduleId || undefined,
      employmentType: dto.employmentType,
      hiredAt: dto.hiredAt,
      birthDate: c.birthDate ? c.birthDate.toISOString().slice(0, 10) : undefined,
      gender: c.gender ?? undefined,
    } as Parameters<EmployeesService['create']>[1]);

    if (c.employmentSource || c.telegramUsername) {
      await this.prisma.employee.update({
        where: { id: employee.id },
        data: {
          ...(c.employmentSource ? { employmentSource: c.employmentSource } : {}),
          ...(c.telegramUsername ? { telegramUsername: c.telegramUsername } : {}),
        },
      });
    }

    await this.moveStage(
      tenantId,
      id,
      {
        stage: CandidateStage.hired,
        note: `Оформлен сотрудником, таб. № ${employee.tabNumber}`,
        notifyCandidate: dto.notifyCandidate,
      },
      userId,
    );
    await this.prisma.candidate.update({
      where: { id },
      data: { employeeId: employee.id, hiredAt: new Date(dto.hiredAt) },
    });
    return { employeeId: employee.id, tabNumber: employee.tabNumber };
  }

  async deleteCandidate(tenantId: string, id: string) {
    const row = await this.prisma.candidate.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Кандидат не найден');
    await this.prisma.candidate.delete({ where: { id } });
    return { ok: true };
  }

  // ── Public applications (web form and Telegram bot) ─────────────────

  /** A career token lists every open vacancy; a vacancy token preselects one. */
  async resolvePublicToken(token: string) {
    const clean = token.trim();
    if (!clean || clean.length > 64) return null;
    const cfg = await this.prisma.recruitmentConfig.findUnique({ where: { careerToken: clean } });
    if (cfg) return { tenantId: cfg.tenantId, vacancyId: null as string | null };
    const vacancy = await this.prisma.vacancy.findUnique({
      where: { publicToken: clean },
      select: { id: true, tenantId: true },
    });
    if (vacancy) return { tenantId: vacancy.tenantId, vacancyId: vacancy.id };
    return null;
  }

  async publicVacancies(tenantId: string) {
    const rows = await this.prisma.vacancy.findMany({
      where: { tenantId, status: { in: OPEN_STATUSES } },
      include: {
        division: { select: { name: true } },
        position: { select: { name: true } },
      },
      orderBy: { openedAt: 'desc' },
    });
    return rows.map((v) => ({
      id: v.id,
      title: v.title,
      division: v.division?.name ?? null,
      position: v.position?.name ?? null,
      headcount: v.headcount,
      salaryFrom: v.salaryFrom?.toNumber() ?? null,
      salaryTo: v.salaryTo?.toNumber() ?? null,
      description: v.description,
      requirements: v.requirements,
      questions: normalizeQuestions(v.questions),
    }));
  }

  async publicCareer(token: string) {
    const ref = await this.resolvePublicToken(token);
    if (!ref) throw new NotFoundException('Ссылка недействительна');
    const [tenant, botCfg, vacancies] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: ref.tenantId }, select: { name: true } }),
      this.bot.resolveConfig(ref.tenantId),
      this.publicVacancies(ref.tenantId),
    ]);
    const cfg = await this.config(ref.tenantId);
    const preselected = ref.vacancyId && vacancies.some((v) => v.id === ref.vacancyId) ? ref.vacancyId : null;
    return {
      company: tenant?.name ?? '',
      botUsername: botCfg.botToken ? botCfg.botUsername || null : null,
      botStart: ref.vacancyId ? `vac_${token.trim()}` : `job_${cfg.careerToken}`,
      preselectedVacancyId: preselected,
      vacancyClosed: Boolean(ref.vacancyId && !preselected),
      vacancies,
    };
  }

  async applyPublic(token: string, dto: PublicApplyDto) {
    const ref = await this.resolvePublicToken(token);
    if (!ref) throw new NotFoundException('Ссылка недействительна');
    if (dto.website) return { ok: true };
    const vacancy = await this.prisma.vacancy.findFirst({
      where: { id: dto.vacancyId, tenantId: ref.tenantId },
    });
    if (!vacancy || vacancy.status !== VacancyStatus.open) {
      throw new BadRequestException('Bu vakansiya hozir yopiq');
    }
    if (!isValidPhone(dto.phone)) throw new BadRequestException('Telefon raqami noto‘g‘ri');
    const checked = validateAnswers(normalizeQuestions(vacancy.questions), dto.answers);
    if ('error' in checked) throw new BadRequestException(checked.error);
    const candidate = await this.submitApplication(ref.tenantId, vacancy.id, {
      fullName: dto.fullName.trim(),
      phone: dto.phone,
      email: dto.email?.trim() || null,
      answers: checked.answers,
      channel: 'web',
    });
    return { ok: true, candidateId: candidate.id };
  }

  /** Creates the candidate, or refreshes a recent duplicate (same phone + vacancy, still in the funnel). */
  async submitApplication(tenantId: string, vacancyId: string, input: ApplicationInput) {
    const vacancy = await this.findVacancy(tenantId, vacancyId);
    const phone = normalizePhone(input.phone);
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const duplicate = await this.prisma.candidate.findFirst({
      where: {
        tenantId,
        vacancyId,
        phone,
        createdAt: { gte: since },
        stage: { in: IN_PROGRESS },
      },
    });
    const answersJson = input.answers as unknown as Prisma.InputJsonValue;
    if (duplicate) {
      const updated = await this.prisma.candidate.update({
        where: { id: duplicate.id },
        data: {
          fullName: input.fullName,
          email: input.email ?? duplicate.email,
          answers: answersJson,
          aiScore: null,
          aiSummary: null,
          aiReasoning: null,
          aiScoredAt: null,
          ...(input.telegramUserId ? { telegramUserId: input.telegramUserId } : {}),
          ...(input.telegramUsername ? { telegramUsername: input.telegramUsername } : {}),
          stageEvents: {
            create: {
              tenantId,
              fromStage: duplicate.stage,
              toStage: duplicate.stage,
              note: 'Повторная анкета — ответы обновлены',
            },
          },
        },
      });
      this.queueScore(tenantId, updated.id);
      return updated;
    }

    const age = input.answers.find((a) => a.questionId === 'age')?.value;
    const education = input.answers.find((a) => a.questionId === 'education')?.value;
    const source = input.answers.find((a) => a.questionId === 'source')?.value;
    const candidate = await this.prisma.candidate.create({
      data: {
        tenantId,
        vacancyId,
        fullName: input.fullName,
        phone,
        email: input.email ?? null,
        positionName: vacancy.title,
        recruiterId: vacancy.recruiterId,
        answers: answersJson,
        channel: input.channel,
        telegramUserId: input.telegramUserId ?? null,
        telegramUsername: input.telegramUsername ?? null,
        education: education ?? null,
        employmentSource: source ?? null,
        introducedAt: new Date(),
        note: age ? `Возраст: ${age}` : null,
        stage: CandidateStage.response,
        stageEvents: {
          create: {
            tenantId,
            toStage: CandidateStage.response,
            note: input.channel === 'telegram' ? 'Анкета через Telegram-бот' : 'Анкета на сайте',
          },
        },
      },
    });
    void this.notifications
      .notifyAssigneeOrHr(tenantId, vacancy.recruiterId, {
        title: `Новый отклик: ${vacancy.title}`,
        body: `${input.fullName}, ${phone} (${CHANNEL_LABELS[input.channel]})`,
        entity: 'recruitment',
        entityId: candidate.id,
        href: `/catalog/candidates?candidate=${candidate.id}`,
      })
      .catch((e) => this.logger.warn(`notify recruiters failed: ${e instanceof Error ? e.message : e}`));
    this.queueScore(tenantId, candidate.id);
    return candidate;
  }

  /** HR rerun. Saves the model result; a failed call leaves the previous score in place. */
  async evaluateCandidate(tenantId: string, id: string) {
    const current = await this.prisma.candidate.findFirst({
      where: { id, tenantId },
      include: { vacancy: true },
    });
    if (!current) throw new NotFoundException('Кандидат не найден');
    const providers = await this.aiSettings.resolved(tenantId);
    if (!providers.length) {
      throw new ServiceUnavailableException('AI-провайдеры не настроены. Добавьте ключ в настройках ИИ.');
    }
    const input: CandidateScoreInput = {
      fullName: current.fullName,
      vacancyTitle: current.vacancy?.title ?? 'Без вакансии',
      requirements: current.vacancy?.requirements,
      description: current.vacancy?.description,
      questions: normalizeQuestions(current.vacancy?.questions),
      answers: answersOf(current.answers),
    };
    let text = '';
    try {
      const { result } = await this.llm.chat(providers, {
        messages: [
          { role: 'system', content: 'Ответь только JSON. Не добавляй пояснений вокруг объекта.' },
          { role: 'user', content: buildCandidateScorePrompt(input) },
        ],
        maxTokens: 700,
      });
      text = result.content;
    } catch (e) {
      const message =
        e instanceof AllProvidersFailedError
          ? e.message
          : e instanceof Error
            ? e.message
            : 'AI недоступен';
      throw new ServiceUnavailableException(message);
    }
    let parsed;
    try {
      parsed = parseCandidateScore(text);
    } catch {
      throw new ServiceUnavailableException('AI вернул ответ без оценки. Запустите анализ ещё раз.');
    }
    await this.prisma.candidate.update({
      where: { id },
      data: {
        aiScore: parsed.score,
        aiSummary: parsed.summary,
        aiReasoning: parsed.reasoning,
        aiScoredAt: new Date(),
      },
    });
    return this.getCandidate(tenantId, id);
  }

  private queueScore(tenantId: string, id: string) {
    void this.evaluateCandidate(tenantId, id).catch((e) => {
      this.logger.warn(`candidate score failed: ${e instanceof Error ? e.message : e}`);
    });
  }

  private queueVacancyScores(tenantId: string, vacancyId: string) {
    void this.prisma.candidate
      .findMany({ where: { tenantId, vacancyId }, select: { id: true } })
      .then(async (rows) => {
        for (const row of rows) {
          try {
            await this.evaluateCandidate(tenantId, row.id);
          } catch (e) {
            this.logger.warn(`vacancy rescore failed: ${e instanceof Error ? e.message : e}`);
          }
        }
      })
      .catch((e) => this.logger.warn(`vacancy rescore failed: ${e instanceof Error ? e.message : e}`));
  }

  // ── Analytics ────────────────────────────────────────────────────────

  async analytics(
    tenantId: string,
    f: { from?: string; to?: string; vacancyId?: string; recruiterId?: string },
  ) {
    const now = new Date();
    const from = dateOrNull(f.from) ?? new Date(now.getFullYear(), now.getMonth(), 1);
    const toRaw = dateOrNull(f.to) ?? now;
    const to = new Date(toRaw.getTime());
    if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) to.setUTCHours(23, 59, 59, 999);

    const candidates = await this.prisma.candidate.findMany({
      where: {
        tenantId,
        createdAt: { gte: from, lte: to },
        ...(f.vacancyId ? { vacancyId: f.vacancyId } : {}),
        ...(f.recruiterId ? { recruiterId: f.recruiterId } : {}),
      },
      select: {
        id: true,
        stage: true,
        channel: true,
        recruiterId: true,
        vacancyId: true,
        rejectReason: true,
        createdAt: true,
        hiredAt: true,
        stageChangedAt: true,
        stageEvents: { select: { toStage: true, createdAt: true } },
      },
    });

    const funnelIndex = (s: CandidateStage) => FUNNEL_STAGES.indexOf(s);
    const reachedIndex = (c: (typeof candidates)[number]) => {
      let best = funnelIndex(c.stage);
      for (const e of c.stageEvents) best = Math.max(best, funnelIndex(e.toStage));
      return Math.max(best, 0);
    };

    const funnel = FUNNEL_STAGES.map((stage, i) => ({
      stage,
      label: STAGE_LABELS[stage],
      count: candidates.filter((c) => reachedIndex(c) >= i).length,
    }));
    const funnelWithRates = funnel.map((step, i) => ({
      ...step,
      fromPrev: i === 0 ? 100 : funnel[i - 1].count ? Math.round((step.count / funnel[i - 1].count) * 100) : 0,
      fromTotal: funnel[0].count ? Math.round((step.count / funnel[0].count) * 100) : 0,
    }));

    const hireDays = (list: (typeof candidates)[number][]) =>
      list
        .filter((c) => c.stage === CandidateStage.hired && c.hiredAt)
        .map((c) => Math.max(0, (c.hiredAt!.getTime() - c.createdAt.getTime()) / 86400000));
    const daysToHire = hireDays(candidates);
    const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

    const byStage = Object.fromEntries(
      (Object.keys(STAGE_LABELS) as CandidateStage[]).map((s) => [s, candidates.filter((c) => c.stage === s).length]),
    );

    const group = <K extends string>(key: (c: (typeof candidates)[number]) => K | null) => {
      const m = new Map<K, (typeof candidates)[number][]>();
      for (const c of candidates) {
        const k = key(c);
        if (k == null) continue;
        m.set(k, [...(m.get(k) ?? []), c]);
      }
      return m;
    };
    const summarize = (list: (typeof candidates)[number][]) => ({
      total: list.length,
      interviews: list.filter((c) => reachedIndex(c) >= 1).length,
      internships: list.filter((c) => reachedIndex(c) >= 2).length,
      hired: list.filter((c) => c.stage === CandidateStage.hired).length,
      rejected: list.filter((c) => c.stage === CandidateStage.rejected).length,
      conversion: list.length
        ? Math.round((list.filter((c) => c.stage === CandidateStage.hired).length / list.length) * 100)
        : 0,
      avgDaysToHire: avg(hireDays(list)),
    });

    const recruiterIds = [...new Set(candidates.map((c) => c.recruiterId).filter(Boolean))] as string[];
    const vacancyIds = [...new Set(candidates.map((c) => c.vacancyId).filter(Boolean))] as string[];
    const [users, vacancies, openVacancies] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: recruiterIds } }, select: { id: true, fullName: true } }),
      this.prisma.vacancy.findMany({
        where: { id: { in: vacancyIds } },
        select: { id: true, title: true, headcount: true, status: true },
      }),
      this.prisma.vacancy.count({ where: { tenantId, status: VacancyStatus.open } }),
    ]);
    const userName = new Map(users.map((u) => [u.id, u.fullName]));
    const vacancyById = new Map(vacancies.map((v) => [v.id, v]));

    const bySource = [...group((c) => c.channel).entries()]
      .map(([channel, list]) => ({ channel, label: CHANNEL_LABELS[channel] ?? channel, ...summarize(list) }))
      .sort((a, b) => b.total - a.total);
    const byRecruiter = [...group((c) => c.recruiterId ?? 'none').entries()]
      .map(([id, list]) => ({
        recruiterId: id === 'none' ? null : id,
        name: id === 'none' ? 'Не назначен' : userName.get(id) ?? '—',
        ...summarize(list),
      }))
      .sort((a, b) => b.hired - a.hired || b.total - a.total);
    const byVacancy = [...group((c) => c.vacancyId ?? 'none').entries()]
      .map(([id, list]) => {
        const v = vacancyById.get(id);
        return {
          vacancyId: id === 'none' ? null : id,
          title: id === 'none' ? 'Без вакансии' : v?.title ?? '—',
          headcount: v?.headcount ?? null,
          status: v?.status ?? null,
          ...summarize(list),
        };
      })
      .sort((a, b) => b.total - a.total);
    const rejectReasons = [...group((c) => (c.stage === CandidateStage.rejected ? c.rejectReason || 'Без причины' : null)).entries()]
      .map(([reason, list]) => ({ reason, count: list.length }))
      .sort((a, b) => b.count - a.count);

    const weekKey = (d: Date) => {
      const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
      return x.toISOString().slice(0, 10);
    };
    const weeks = new Map<string, { week: string; applications: number; hired: number }>();
    for (const c of candidates) {
      const k = weekKey(c.createdAt);
      const w = weeks.get(k) ?? { week: k, applications: 0, hired: 0 };
      w.applications += 1;
      weeks.set(k, w);
    }
    for (const c of candidates) {
      if (c.stage !== CandidateStage.hired || !c.hiredAt) continue;
      const k = weekKey(c.hiredAt);
      const w = weeks.get(k) ?? { week: k, applications: 0, hired: 0 };
      w.hired += 1;
      weeks.set(k, w);
    }

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: {
        applications: candidates.length,
        inProgress: candidates.filter((c) => IN_PROGRESS.includes(c.stage)).length,
        hired: byStage.hired,
        rejected: byStage.rejected,
        reserve: byStage.reserve,
        conversion: candidates.length ? Math.round((byStage.hired / candidates.length) * 100) : 0,
        avgDaysToHire: avg(daysToHire),
        openVacancies,
      },
      byStage,
      funnel: funnelWithRates,
      bySource,
      byRecruiter,
      byVacancy,
      rejectReasons,
      timeline: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)),
      daily: dailyApplicationTrend(candidates, ymdInTz(from), ymdInTz(to)),
      heatmap: applicationHeatmap(candidates.map((c) => c.createdAt)),
      avgDaysOnStage: avgDaysOnStage(candidates, now).map((row) => ({
        ...row,
        label: STAGE_LABELS[row.stage as CandidateStage] ?? row.stage,
      })),
    };
  }
}
