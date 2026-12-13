import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  AttestationAttemptStatus,
  AttestationQuestionType,
  EmploymentStatus,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import type { Request } from 'express';
import { AUTH_COOKIE_NAME, readCookie } from '../auth/auth-cookie';
import type { AuthUser } from '../auth/current-user.decorator';
import { currentEmployeeScope, scopedEmployeeWhere } from '../common/data-scope';
import { employeeNameSearchWhere } from '../common/name-search';
import { MeService } from '../me/me.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { canReadAttestationResults, canWriteAttestation } from './attestation-access';
import { assignmentListStatus } from './attestation-assign';
import {
  MONTH_NAMES,
  formatMonthlyCell,
  monthlyAverage,
  monthlyTestAverage,
  monthlyTestsInMonth,
  parseMonthlyImportRows,
  resolveMonthCell,
  attemptAfterYearClear,
  quarterTestAttempt,
  quarterTestScore,
} from './attestation-monthly';
import { readMonthlyWorkbook, workbookBuffer } from './attestation-excel';
import {
  ATTEST_VIDEO_FILES_MAX,
  assertAttestationUpload,
  attestationTenantId,
  isAttestationKey,
  mergeAttemptAnswers,
  mergeVideoKeys,
} from './attestation-files';
import { scoreAttestationAttempt, type ScoreQuestion } from './attestation-score';
import type {
  AssignAttestationDto,
  CreateAttestationBlockDto,
  CreateAttestationExamDto,
  ReviewAttemptDto,
  SaveAttemptAnswersDto,
  SaveAttestationQuestionDto,
  SaveMonthScoreDto,
  UpdateAttestationBlockDto,
  UpdateAttestationExamDto,
} from './attestation.dto';

type QuestionRow = {
  id: string;
  questionText: string;
  questionType: AttestationQuestionType;
  options: Prisma.JsonValue;
  correct: Prisma.JsonValue;
  points: number;
  displayOrder: number;
  imageKey: string | null;
  explanation: string;
  blockId: string;
};

@Injectable()
export class AttestationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly jwt: JwtService,
    private readonly notifications: NotificationsService,
    private readonly me: MeService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  private employeeName(e: { lastName: string | null; firstName: string | null; middleName: string | null }) {
    return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
  }

  private optionsOf(value: Prisma.JsonValue): string[] {
    return Array.isArray(value) ? value.map((item) => String(item)) : [];
  }

  private mapQuestion(row: QuestionRow, reveal: boolean) {
    return {
      id: row.id,
      blockId: row.blockId,
      questionText: row.questionText,
      questionType: row.questionType,
      options: this.optionsOf(row.options),
      correct: reveal ? row.correct : undefined,
      points: row.points,
      displayOrder: row.displayOrder,
      imageKey: row.imageKey,
      explanation: reveal ? row.explanation : '',
    };
  }

  private scoreQuestions(rows: QuestionRow[]): ScoreQuestion[] {
    return rows.map((row) => ({
      id: row.id,
      type: row.questionType,
      points: row.points,
      correct: row.correct as ScoreQuestion['correct'],
    }));
  }

  async listExams(tenantId: string) {
    const rows = await this.prisma.attestationExam.findMany({
      where: { tenantId },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { questions: true, assignments: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      examType: row.examType,
      passScore: row.passScore,
      timeLimitMin: row.timeLimitMin,
      isActive: row.isActive,
      questionCount: row._count.questions,
      assignmentCount: row._count.assignments,
    }));
  }

  async getExam(tenantId: string, id: string) {
    const exam = await this.prisma.attestationExam.findFirst({
      where: { id, tenantId },
      include: {
        blocks: {
          orderBy: { displayOrder: 'asc' },
          include: { questions: { orderBy: { displayOrder: 'asc' } } },
        },
      },
    });
    if (!exam) throw new NotFoundException('Экзамен не найден');
    return {
      id: exam.id,
      title: exam.title,
      description: exam.description,
      examType: exam.examType,
      passScore: exam.passScore,
      timeLimitMin: exam.timeLimitMin,
      isActive: exam.isActive,
      blocks: exam.blocks.map((block) => ({
        id: block.id,
        title: block.title,
        description: block.description,
        displayOrder: block.displayOrder,
        questions: block.questions.map((question) => this.mapQuestion(question, true)),
      })),
    };
  }

  async createExam(tenantId: string, dto: CreateAttestationExamDto) {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Укажите название');
    const exam = await this.prisma.attestationExam.create({
      data: {
        tenantId,
        title,
        description: dto.description?.trim() ?? '',
        examType: dto.examType,
        passScore: dto.passScore ?? 70,
        timeLimitMin: dto.timeLimitMin ?? null,
        isActive: dto.isActive ?? false,
      },
    });
    return this.getExam(tenantId, exam.id);
  }

  async updateExam(tenantId: string, id: string, dto: UpdateAttestationExamDto) {
    await this.assertExam(tenantId, id);
    await this.prisma.attestationExam.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        description: dto.description?.trim(),
        examType: dto.examType,
        passScore: dto.passScore,
        timeLimitMin: dto.timeLimitMin === undefined ? undefined : dto.timeLimitMin,
        isActive: dto.isActive,
      },
    });
    return this.getExam(tenantId, id);
  }

  async deleteExam(tenantId: string, id: string) {
    await this.assertExam(tenantId, id);
    await this.prisma.attestationExam.delete({ where: { id } });
    return { ok: true };
  }

  async copyExam(tenantId: string, id: string) {
    const exam = await this.getExam(tenantId, id);
    const copy = await this.prisma.attestationExam.create({
      data: {
        tenantId,
        title: `${exam.title} (копия)`,
        description: exam.description,
        examType: exam.examType,
        passScore: exam.passScore,
        timeLimitMin: exam.timeLimitMin,
        isActive: false,
      },
    });
    for (const block of exam.blocks) {
      const created = await this.prisma.attestationBlock.create({
        data: {
          tenantId,
          examId: copy.id,
          title: block.title,
          description: block.description,
          displayOrder: block.displayOrder,
        },
      });
      for (const question of block.questions) {
        await this.prisma.attestationQuestion.create({
          data: {
            tenantId,
            examId: copy.id,
            blockId: created.id,
            questionText: question.questionText,
            questionType: question.questionType,
            options: question.options,
            correct: (question.correct ?? null) as Prisma.InputJsonValue,
            points: question.points,
            displayOrder: question.displayOrder,
            imageKey: question.imageKey,
            explanation: question.explanation,
          },
        });
      }
    }
    return this.getExam(tenantId, copy.id);
  }

  async createBlock(tenantId: string, examId: string, dto: CreateAttestationBlockDto) {
    await this.assertExam(tenantId, examId);
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Укажите название блока');
    const count = await this.prisma.attestationBlock.count({ where: { examId } });
    await this.prisma.attestationBlock.create({
      data: {
        tenantId,
        examId,
        title,
        description: dto.description?.trim() ?? '',
        displayOrder: count + 1,
      },
    });
    return this.getExam(tenantId, examId);
  }

  async updateBlock(tenantId: string, examId: string, blockId: string, dto: UpdateAttestationBlockDto) {
    await this.assertBlock(tenantId, examId, blockId);
    await this.prisma.attestationBlock.update({
      where: { id: blockId },
      data: { title: dto.title?.trim(), description: dto.description?.trim() },
    });
    return this.getExam(tenantId, examId);
  }

  async deleteBlock(tenantId: string, examId: string, blockId: string) {
    await this.assertBlock(tenantId, examId, blockId);
    await this.prisma.attestationBlock.delete({ where: { id: blockId } });
    return this.getExam(tenantId, examId);
  }

  async copyBlock(tenantId: string, examId: string, blockId: string) {
    const exam = await this.getExam(tenantId, examId);
    const block = exam.blocks.find((item) => item.id === blockId);
    if (!block) throw new NotFoundException('Блок не найден');
    const created = await this.prisma.attestationBlock.create({
      data: {
        tenantId,
        examId,
        title: `${block.title} (копия)`,
        description: block.description,
        displayOrder: exam.blocks.length + 1,
      },
    });
    for (const question of block.questions) {
      await this.prisma.attestationQuestion.create({
        data: {
          tenantId,
          examId,
          blockId: created.id,
          questionText: question.questionText,
          questionType: question.questionType,
          options: question.options,
          correct: (question.correct ?? null) as Prisma.InputJsonValue,
          points: question.points,
          displayOrder: question.displayOrder,
          imageKey: question.imageKey,
          explanation: question.explanation,
        },
      });
    }
    return this.getExam(tenantId, examId);
  }

  async createQuestion(tenantId: string, examId: string, blockId: string, dto: SaveAttestationQuestionDto) {
    await this.assertBlock(tenantId, examId, blockId);
    const data = this.questionData(dto);
    await this.prisma.attestationQuestion.create({
      data: { tenantId, examId, blockId, ...data },
    });
    return this.getExam(tenantId, examId);
  }

  async updateQuestion(
    tenantId: string,
    examId: string,
    questionId: string,
    dto: SaveAttestationQuestionDto,
  ) {
    const question = await this.prisma.attestationQuestion.findFirst({
      where: { id: questionId, examId, tenantId },
    });
    if (!question) throw new NotFoundException('Вопрос не найден');
    const data = this.questionData(dto);
    await this.prisma.attestationQuestion.update({ where: { id: questionId }, data });
    return this.getExam(tenantId, examId);
  }

  async deleteQuestion(tenantId: string, examId: string, questionId: string) {
    const question = await this.prisma.attestationQuestion.findFirst({
      where: { id: questionId, examId, tenantId },
    });
    if (!question) throw new NotFoundException('Вопрос не найден');
    await this.prisma.attestationQuestion.delete({ where: { id: questionId } });
    return this.getExam(tenantId, examId);
  }

  async copyQuestion(tenantId: string, examId: string, questionId: string) {
    const question = await this.prisma.attestationQuestion.findFirst({
      where: { id: questionId, examId, tenantId },
    });
    if (!question) throw new NotFoundException('Вопрос не найден');
    await this.prisma.attestationQuestion.create({
      data: {
        tenantId,
        examId,
        blockId: question.blockId,
        questionText: question.questionText,
        questionType: question.questionType,
        options: question.options as Prisma.InputJsonValue,
        correct: question.correct as Prisma.InputJsonValue,
        points: question.points,
        displayOrder: question.displayOrder + 1,
        imageKey: question.imageKey,
        explanation: question.explanation,
      },
    });
    return this.getExam(tenantId, examId);
  }

  async uploadImage(tenantId: string, file: Express.Multer.File) {
    this.assertReady();
    try {
      assertAttestationUpload('image', file.mimetype, file.size);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Некорректное изображение');
    }
    const ext = this.ext(file.originalname, '.jpg');
    const key = `attest/${tenantId}/${randomUUID()}${ext}`;
    await this.storage.putObject(key, file.buffer, file.mimetype);
    return { key };
  }

  async listAssignEmployees(
    tenantId: string,
    filters: { q?: string; positionId?: string; divisionId?: string; examId?: string },
  ) {
    const scope = currentEmployeeScope();
    const and: Prisma.EmployeeWhereInput[] = [];
    if (scope) and.push(scopedEmployeeWhere(scope));
    if (filters.positionId) and.push({ positionId: filters.positionId });
    if (filters.divisionId) and.push({ divisionId: filters.divisionId });
    const nameWhere = filters.q ? employeeNameSearchWhere(filters.q) : undefined;
    if (nameWhere) and.push(nameWhere);
    const rows = await this.prisma.employee.findMany({
      where: {
        tenantId,
        status: EmploymentStatus.active,
        ...(and.length ? { AND: and } : {}),
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        lastName: true,
        firstName: true,
        middleName: true,
        position: { select: { id: true, name: true } },
        division: { select: { id: true, name: true } },
      },
    });
    const [positions, divisions, exams] = await Promise.all([
      this.prisma.position.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      this.prisma.division.findMany({
        where: { tenantId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      this.prisma.attestationExam.findMany({
        where: { tenantId, isActive: true },
        orderBy: { title: 'asc' },
        select: { id: true, title: true, examType: true },
      }),
    ]);
    const assignmentWhere: Prisma.AttestationAssignmentWhereInput = { tenantId };
    if (filters.examId) assignmentWhere.examId = filters.examId;
    const employeeFilter: Prisma.EmployeeWhereInput = {};
    if (and.length) employeeFilter.AND = and;
    if (Object.keys(employeeFilter).length) assignmentWhere.employee = employeeFilter;
    const assignmentRows = await this.prisma.attestationAssignment.findMany({
      where: assignmentWhere,
      orderBy: { createdAt: 'desc' },
      include: {
        exam: {
          select: {
            title: true,
            timeLimitMin: true,
            passScore: true,
            questions: true,
          },
        },
        employee: {
          select: {
            lastName: true,
            firstName: true,
            middleName: true,
            position: { select: { name: true } },
            division: { select: { name: true } },
          },
        },
        attempts: { orderBy: { startedAt: 'desc' }, take: 1 },
      },
    });
    for (const row of assignmentRows) {
      const last = row.attempts[0];
      if (last?.status === AttestationAttemptStatus.in_progress) {
        await this.finishIfExpired(last, row.exam);
      }
    }
    const freshAssignments = assignmentRows.some((row) =>
      row.attempts[0]?.status === AttestationAttemptStatus.in_progress,
    )
      ? await this.prisma.attestationAssignment.findMany({
          where: assignmentWhere,
          orderBy: { createdAt: 'desc' },
          include: {
            exam: { select: { title: true } },
            employee: {
              select: {
                lastName: true,
                firstName: true,
                middleName: true,
                position: { select: { name: true } },
                division: { select: { name: true } },
              },
            },
            attempts: { orderBy: { startedAt: 'desc' }, take: 1 },
          },
        })
      : assignmentRows;
    const assignments = freshAssignments.map((row) => {
      const last = row.attempts[0];
      return {
        id: row.id,
        employeeId: row.employeeId,
        employeeName: this.employeeName(row.employee),
        position: row.employee.position?.name ?? '',
        division: row.employee.division?.name ?? '',
        examId: row.examId,
        examTitle: row.exam.title,
        deadline: row.deadline,
        status: assignmentListStatus({
          attemptStatus: last?.status ?? null,
          passed: last?.passed,
          deadline: row.deadline,
        }),
      };
    });
    const assigned = new Set(
      filters.examId ? assignments.map((row) => row.employeeId) : [],
    );
    return {
      exams,
      positions,
      divisions,
      employees: rows.map((row) => ({
        id: row.id,
        fullName: this.employeeName(row),
        position: row.position?.name ?? '',
        division: row.division?.name ?? '',
        assigned: assigned.has(row.id),
      })),
      assignments,
    };
  }

  async assign(tenantId: string, dto: AssignAttestationDto) {
    const exam = await this.prisma.attestationExam.findFirst({
      where: { id: dto.examId, tenantId },
    });
    if (!exam) throw new NotFoundException('Экзамен не найден');
    if (!exam.isActive) throw new BadRequestException('Экзамен не активен');
    const deadline = dto.deadline ? this.parseDeadline(dto.deadline) : null;
    const scope = currentEmployeeScope();
    const employees = await this.prisma.employee.findMany({
      where: {
        tenantId,
        id: { in: dto.employeeIds },
        status: EmploymentStatus.active,
        ...(scope ? { AND: [scopedEmployeeWhere(scope)] } : {}),
      },
      select: { id: true },
    });
    const created = [];
    for (const employee of employees) {
      const assignment = await this.prisma.attestationAssignment.upsert({
        where: {
          tenantId_examId_employeeId: {
            tenantId,
            examId: exam.id,
            employeeId: employee.id,
          },
        },
        update: { deadline },
        create: {
          tenantId,
          examId: exam.id,
          employeeId: employee.id,
          deadline,
        },
      });
      await this.notifications.notifyEmployee(tenantId, employee.id, {
        title: `Назначен экзамен: ${exam.title}`,
        body: 'Откройте раздел «Мои экзамены», чтобы пройти аттестацию.',
        entity: 'attestation',
        entityId: assignment.id,
        href: `/attestation/my/${assignment.id}`,
      });
      created.push(assignment.id);
    }
    return { count: created.length };
  }

  async deleteAssignment(tenantId: string, id: string) {
    const assignment = await this.prisma.attestationAssignment.findFirst({
      where: { id, tenantId },
      select: { id: true, employeeId: true },
    });
    if (!assignment) throw new NotFoundException('Назначение не найдено');
    const scope = currentEmployeeScope();
    if (scope) {
      const employee = await this.prisma.employee.findFirst({
        where: { id: assignment.employeeId, tenantId, AND: [scopedEmployeeWhere(scope)] },
        select: { id: true },
      });
      if (!employee) throw new NotFoundException('Назначение не найдено');
    }
    await this.prisma.attestationAssignment.delete({ where: { id: assignment.id } });
    return { ok: true };
  }

  async monthlyResults(
    tenantId: string,
    query: { year: number; q?: string; positionId?: string; quarter?: number },
  ) {
    const year = query.year;
    const quarter = query.quarter && query.quarter >= 1 && query.quarter <= 4 ? query.quarter : 4;
    const employees = await this.resultEmployees(tenantId, query.q, query.positionId);
    const scores = await this.prisma.attestationMonthScore.findMany({
      where: { tenantId, year, employeeId: { in: employees.map((row) => row.id) } },
    });
    const cleared = await this.prisma.attestationYearClear.findUnique({
      where: { tenantId_year: { tenantId, year } },
      select: { clearedAt: true },
    });
    const clearedAt = cleared?.clearedAt.toISOString() ?? null;
    const attempts = (
      await this.prisma.attestationAttempt.findMany({
        where: {
          tenantId,
          employeeId: { in: employees.map((row) => row.id) },
          status: AttestationAttemptStatus.finished,
          finishedAt: {
            gte: new Date(`${year}-01-01T00:00:00+05:00`),
            lt: new Date(`${year + 1}-01-01T00:00:00+05:00`),
          },
        },
        include: { exam: { select: { examType: true } } },
      })
    ).filter((attempt) => attempt.finishedAt && attemptAfterYearClear(attempt.finishedAt.toISOString(), clearedAt));

    const rows = employees.map((employee) => {
      const employeeAttempts = attempts
        .filter((attempt) => attempt.employeeId === employee.id && attempt.finishedAt)
        .map((attempt) => ({
          examType: attempt.exam.examType,
          finishedAt: attempt.finishedAt!.toISOString(),
          scorePercent: attempt.scorePercent,
        }));
      const months = MONTH_NAMES.map((_, index) => {
        const month = index + 1;
        const testScore = monthlyTestAverage(employeeAttempts, year, month);
        const stored = scores.find((row) => row.employeeId === employee.id && row.month === month);
        const cell = resolveMonthCell({
          storedScore: stored?.score ?? null,
          storedSkipped: Boolean(stored?.skipped),
          testScore,
        });
        return {
          score: cell.score,
          source: cell.source,
          label: formatMonthlyCell(cell.score, cell.source),
        };
      });
      const average = monthlyAverage(months.map((item) => item.score));
      const quarterScore = quarterTestScore(employeeAttempts, year, quarter);
      return {
        employeeId: employee.id,
        fullName: employee.fullName,
        position: employee.position,
        months,
        average,
        averageLabel: average == null ? '—' : `${average.toFixed(2)}%`,
        quarterScore,
        quarterLabel: quarterScore == null ? '—' : `${quarterScore.toFixed(2)}%`,
      };
    });

    const positions = await this.prisma.position.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return { year, quarter, months: MONTH_NAMES, positions, rows };
  }

  async monthScoreSource(
    tenantId: string,
    query: { employeeId: string; year: number; month?: number; quarter?: number; kind?: string },
  ) {
    const kind = query.kind === 'quarter' || query.kind === 'average' ? query.kind : 'month';
    const employees = await this.resultEmployees(tenantId);
    const employee = employees.find((row) => row.id === query.employeeId);
    if (!employee) throw new NotFoundException('Сотрудник не найден');

    const year = query.year;
    const scores = await this.prisma.attestationMonthScore.findMany({
      where: { tenantId, year, employeeId: employee.id },
    });
    const cleared = await this.prisma.attestationYearClear.findUnique({
      where: { tenantId_year: { tenantId, year } },
      select: { clearedAt: true },
    });
    const clearedAt = cleared?.clearedAt.toISOString() ?? null;
    const attempts = (
      await this.prisma.attestationAttempt.findMany({
        where: {
          tenantId,
          employeeId: employee.id,
          status: AttestationAttemptStatus.finished,
          finishedAt: {
            gte: new Date(`${year}-01-01T00:00:00+05:00`),
            lt: new Date(`${year + 1}-01-01T00:00:00+05:00`),
          },
        },
        include: { exam: { select: { title: true, examType: true } } },
      })
    ).filter((attempt) => attempt.finishedAt && attemptAfterYearClear(attempt.finishedAt.toISOString(), clearedAt));

    const employeeAttempts = attempts
      .filter((attempt) => attempt.finishedAt)
      .map((attempt) => ({
        id: attempt.id,
        examType: attempt.exam.examType,
        examTitle: attempt.exam.title,
        finishedAt: attempt.finishedAt!.toISOString(),
        scorePercent: attempt.scorePercent,
        passed: attempt.passed,
      }));

    if (kind === 'quarter') {
      const quarter = query.quarter && query.quarter >= 1 && query.quarter <= 4 ? query.quarter : 4;
      const picked = quarterTestAttempt(employeeAttempts, year, quarter);
      return {
        kind,
        employeeId: employee.id,
        fullName: employee.fullName,
        position: employee.position,
        year,
        quarter,
        score: picked?.scorePercent ?? null,
        source: picked ? 'test' : null,
        label: picked?.scorePercent == null ? '—' : `${picked.scorePercent.toFixed(2)}%`,
        attempts: picked
          ? [
              {
                id: picked.id,
                examTitle: picked.examTitle ?? '',
                examType: picked.examType,
                finishedAt: picked.finishedAt,
                scorePercent: picked.scorePercent,
                passed: Boolean(picked.passed),
                counted: true,
              },
            ]
          : [],
      };
    }

    if (kind === 'average') {
      const months = MONTH_NAMES.map((name, index) => {
        const month = index + 1;
        const testScore = monthlyTestAverage(employeeAttempts, year, month);
        const stored = scores.find((row) => row.month === month);
        const cell = resolveMonthCell({
          storedScore: stored?.score ?? null,
          storedSkipped: Boolean(stored?.skipped),
          testScore,
        });
        return {
          month,
          name,
          score: cell.score,
          source: cell.source,
          label: formatMonthlyCell(cell.score, cell.source),
          counted: typeof cell.score === 'number',
        };
      });
      const average = monthlyAverage(months.map((item) => item.score));
      return {
        kind,
        employeeId: employee.id,
        fullName: employee.fullName,
        position: employee.position,
        year,
        score: average,
        source: null,
        label: average == null ? '—' : `${average.toFixed(2)}%`,
        months,
      };
    }

    const month = query.month ?? 0;
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Месяц должен быть от 1 до 12');
    }
    const tests = monthlyTestsInMonth(employeeAttempts, year, month);
    const testScore = monthlyTestAverage(employeeAttempts, year, month);
    const stored = scores.find((row) => row.month === month);
    const cell = resolveMonthCell({
      storedScore: stored?.score ?? null,
      storedSkipped: Boolean(stored?.skipped),
      testScore,
    });
    const counted = cell.source === 'test';
    return {
      kind: 'month',
      employeeId: employee.id,
      fullName: employee.fullName,
      position: employee.position,
      year,
      month,
      monthName: MONTH_NAMES[month - 1],
      score: cell.score,
      source: cell.source,
      label: formatMonthlyCell(cell.score, cell.source),
      storedScore: stored?.score ?? null,
      storedSkipped: Boolean(stored?.skipped),
      testScore,
      attempts: tests.map((attempt) => ({
        id: attempt.id,
        examTitle: attempt.examTitle ?? '',
        examType: attempt.examType,
        finishedAt: attempt.finishedAt,
        scorePercent: attempt.scorePercent,
        passed: Boolean(attempt.passed),
        counted,
      })),
    };
  }

  async saveMonthScore(tenantId: string, dto: SaveMonthScoreDto) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, tenantId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Сотрудник не найден');
    const skipped = Boolean(dto.skipped);
    const score = skipped ? null : dto.score ?? null;
    if (!skipped && score == null) {
      await this.prisma.attestationMonthScore.deleteMany({
        where: { tenantId, employeeId: dto.employeeId, year: dto.year, month: dto.month },
      });
      return { ok: true };
    }
    await this.prisma.attestationMonthScore.upsert({
      where: {
        tenantId_employeeId_year_month: {
          tenantId,
          employeeId: dto.employeeId,
          year: dto.year,
          month: dto.month,
        },
      },
      update: { score, skipped },
      create: {
        tenantId,
        employeeId: dto.employeeId,
        year: dto.year,
        month: dto.month,
        score,
        skipped,
      },
    });
    return { ok: true };
  }

  async monthlyTemplate() {
    return workbookBuffer(
      ['Сотрудник', ...MONTH_NAMES],
      [['Иванов Иван', '80%', '', '', '', '', '', '', '', '', '', '', '']],
    );
  }

  async exportMonthlyReport(
    tenantId: string,
    query: { year: number; q?: string; positionId?: string; quarter?: number },
  ) {
    const data = await this.monthlyResults(tenantId, query);
    return workbookBuffer(
      ['Сотрудник', 'Должность', ...data.months, 'Средний', `Q${data.quarter} тест`],
      data.rows.map((row) => [
        row.fullName,
        row.position,
        ...row.months.map((month) => month.label),
        row.averageLabel,
        row.quarterLabel,
      ]),
    );
  }

  async importMonthly(tenantId: string, year: number, buffer: Buffer, fileName: string) {
    const rows = await readMonthlyWorkbook(buffer, fileName);
    const employees = await this.prisma.employee.findMany({
      where: { tenantId, status: EmploymentStatus.active },
      select: { id: true, lastName: true, firstName: true, middleName: true },
    });
    const parsed = parseMonthlyImportRows(
      rows,
      employees.map((row) => ({ id: row.id, fullName: this.employeeName(row) })),
    );
    for (const item of parsed.rows) {
      await this.saveMonthScore(tenantId, {
        employeeId: item.employeeId,
        year,
        month: item.month,
        score: item.score,
        skipped: item.skipped,
      });
    }
    return { saved: parsed.rows.length, errors: parsed.errors };
  }

  async clearYear(tenantId: string, year: number) {
    const result = await this.prisma.attestationMonthScore.deleteMany({ where: { tenantId, year } });
    await this.prisma.attestationYearClear.upsert({
      where: { tenantId_year: { tenantId, year } },
      update: { clearedAt: new Date() },
      create: { tenantId, year, clearedAt: new Date() },
    });
    return { deleted: result.count };
  }

  async listAttempts(
    tenantId: string,
    query: { examType?: string; examId?: string; year?: number; positionId?: string },
  ) {
    const scope = currentEmployeeScope();
    const employees = await this.prisma.employee.findMany({
      where: {
        tenantId,
        ...(query.positionId ? { positionId: query.positionId } : {}),
        ...(scope ? { AND: [scopedEmployeeWhere(scope)] } : {}),
      },
      select: { id: true },
    });
    const attempts = await this.prisma.attestationAttempt.findMany({
      where: {
        tenantId,
        employeeId: { in: employees.map((row) => row.id) },
        status: { in: [AttestationAttemptStatus.finished, AttestationAttemptStatus.pending_review] },
        ...(query.examId ? { examId: query.examId } : {}),
        ...(query.examType === 'monthly' || query.examType === 'quarterly'
          ? { exam: { examType: query.examType } }
          : {}),
        ...(query.year
          ? {
              finishedAt: {
                gte: new Date(`${query.year}-01-01T00:00:00+05:00`),
                lt: new Date(`${query.year + 1}-01-01T00:00:00+05:00`),
              },
            }
          : {}),
      },
      orderBy: { finishedAt: 'desc' },
      include: {
        exam: { select: { title: true, examType: true, passScore: true } },
        employee: {
          select: {
            lastName: true,
            firstName: true,
            middleName: true,
            position: { select: { name: true } },
          },
        },
      },
    });
    return attempts.map((attempt) => ({
      id: attempt.id,
      employeeName: this.employeeName(attempt.employee),
      position: attempt.employee.position?.name ?? '',
      examTitle: attempt.exam.title,
      examType: attempt.exam.examType,
      status: attempt.status,
      scorePercent: attempt.scorePercent,
      passed: attempt.passed,
      finishedAt: attempt.finishedAt,
      pendingReview: attempt.status === AttestationAttemptStatus.pending_review,
    }));
  }

  async getAttemptForReview(tenantId: string, id: string, user: AuthUser) {
    if (!canReadAttestationResults(user.role)) {
      throw new ForbiddenException('Недостаточно прав');
    }
    const attempt = await this.prisma.attestationAttempt.findFirst({
      where: { id, tenantId },
      include: {
        exam: { include: { questions: { orderBy: { displayOrder: 'asc' } } } },
        employee: { select: { lastName: true, firstName: true, middleName: true } },
      },
    });
    if (!attempt) throw new NotFoundException('Попытка не найдена');
    const scope = currentEmployeeScope();
    if (scope) {
      const scoped = await this.prisma.employee.findFirst({
        where: { id: attempt.employeeId, tenantId, AND: [scopedEmployeeWhere(scope)] },
        select: { id: true },
      });
      if (!scoped) throw new ForbiddenException('Недостаточно прав');
    }
    return {
      id: attempt.id,
      employeeName: this.employeeName(attempt.employee),
      examTitle: attempt.exam.title,
      status: attempt.status,
      scorePercent: attempt.scorePercent,
      passed: attempt.passed,
      answers: attempt.answers,
      reviewPoints: attempt.reviewPoints,
      questions: attempt.exam.questions.map((question) => this.mapQuestion(question, true)),
    };
  }

  async reviewAttempt(tenantId: string, id: string, dto: ReviewAttemptDto) {
    const attempt = await this.prisma.attestationAttempt.findFirst({
      where: { id, tenantId },
      include: { exam: { include: { questions: true } } },
    });
    if (!attempt) throw new NotFoundException('Попытка не найдена');
    if (attempt.status === AttestationAttemptStatus.in_progress) {
      throw new BadRequestException('Попытка ещё не сдана');
    }
    const reviewPoints: Record<string, number> = {};
    for (const question of attempt.exam.questions) {
      if (question.questionType !== 'text' && question.questionType !== 'video') continue;
      const awarded = Number(dto.points[question.id]);
      if (!Number.isFinite(awarded) || awarded < 0 || awarded > question.points) {
        throw new BadRequestException('Укажите баллы за каждый ответ на проверке');
      }
      reviewPoints[question.id] = awarded;
    }
    const scored = scoreAttestationAttempt(
      this.scoreQuestions(attempt.exam.questions),
      (attempt.answers ?? {}) as Record<string, unknown>,
      attempt.exam.passScore,
      reviewPoints,
    );
    await this.prisma.attestationAttempt.update({
      where: { id },
      data: {
        reviewPoints,
        status: AttestationAttemptStatus.finished,
        scorePercent: scored.scorePercent,
        passed: scored.passed,
        finishedAt: attempt.finishedAt ?? new Date(),
      },
    });
    return { scorePercent: scored.scorePercent, passed: scored.passed };
  }

  async exportAttempts(
    tenantId: string,
    query: { examType?: string; examId?: string; year?: number; positionId?: string },
  ) {
    const rows = await this.listAttempts(tenantId, query);
    return workbookBuffer(
      ['Сотрудник', 'Должность', 'Экзамен', 'Тип', 'Балл', 'Результат', 'Дата'],
      rows.map((row) => [
        row.employeeName,
        row.position,
        row.examTitle,
        row.examType === 'quarterly' ? 'Квартальный' : 'Ежемесячный',
        row.scorePercent == null ? 'На проверке' : row.scorePercent,
        row.pendingReview ? 'На проверке' : row.passed ? 'Сдан' : 'Не сдан',
        row.finishedAt ? row.finishedAt.toISOString() : '',
      ]),
    );
  }

  async listMyAssignments(user: AuthUser) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) return { message: 'Сотрудник не найден', assignments: [] };
    const rows = await this.prisma.attestationAssignment.findMany({
      where: { tenantId, employeeId: employee.id },
      orderBy: { createdAt: 'desc' },
      include: {
        exam: {
          select: {
            title: true,
            examType: true,
            timeLimitMin: true,
            isActive: true,
            passScore: true,
            questions: true,
          },
        },
        attempts: { orderBy: { startedAt: 'desc' }, take: 1 },
      },
    });
    for (const row of rows) {
      const last = row.attempts[0];
      if (last?.status === AttestationAttemptStatus.in_progress) {
        await this.finishIfExpired(last, row.exam);
      }
    }
    const fresh = await this.prisma.attestationAssignment.findMany({
      where: { tenantId, employeeId: employee.id },
      orderBy: { createdAt: 'desc' },
      include: {
        exam: { select: { title: true, examType: true, timeLimitMin: true, isActive: true, passScore: true } },
        attempts: { orderBy: { startedAt: 'desc' }, take: 1 },
      },
    });
    return {
      assignments: fresh.map((row) => {
        const last = row.attempts[0];
        return {
          id: row.id,
          examTitle: row.exam.title,
          examType: row.exam.examType,
          timeLimitMin: row.exam.timeLimitMin,
          deadline: row.deadline,
          isActive: row.exam.isActive,
          status: last?.status ?? 'assigned',
          scorePercent: last?.scorePercent ?? null,
          passed: last?.passed ?? false,
          canStart: row.exam.isActive && (!last || (last.status === 'finished' && !last.passed)),
        };
      }),
    };
  }

  async getMyAssignment(user: AuthUser, assignmentId: string) {
    const ctx = await this.myAssignment(user, assignmentId);
    const attempt = await this.currentAttempt(ctx.assignment.id);
    if (attempt?.status === AttestationAttemptStatus.in_progress) {
      await this.finishIfExpired(attempt, ctx.exam);
    }
    const fresh = await this.currentAttempt(ctx.assignment.id);
    const reveal = fresh?.status === AttestationAttemptStatus.finished;
    return {
      assignmentId: ctx.assignment.id,
      examTitle: ctx.exam.title,
      description: ctx.exam.description,
      examType: ctx.exam.examType,
      passScore: ctx.exam.passScore,
      timeLimitMin: ctx.exam.timeLimitMin,
      deadline: ctx.assignment.deadline,
      rules: [
        'Ответы сохраняются автоматически.',
        'Вопросы можно решать в любом порядке.',
        'Отметьте вопрос, чтобы вернуться к нему.',
        'Текстовый и видео-ответ проверяет менеджер обучения.',
      ],
      attempt: fresh
        ? {
            id: fresh.id,
            status: fresh.status,
            answers: fresh.answers,
            flags: fresh.flags,
            scorePercent: fresh.scorePercent,
            passed: fresh.passed,
            startedAt: fresh.startedAt,
            finishedAt: fresh.finishedAt,
            timedOut: fresh.timedOut,
          }
        : null,
      canStart:
        ctx.exam.isActive &&
        (!fresh || (fresh.status === AttestationAttemptStatus.finished && !fresh.passed)),
      questions: ctx.exam.questions.map((question) => this.mapQuestion(question, reveal)),
      blocks: await this.examBlocks(ctx.exam.id, reveal),
    };
  }

  async startMyAttempt(user: AuthUser, assignmentId: string) {
    const ctx = await this.myAssignment(user, assignmentId);
    if (!ctx.exam.isActive) throw new BadRequestException('Экзамен недоступен');
    if (ctx.assignment.deadline && ctx.assignment.deadline.getTime() < Date.now()) {
      throw new BadRequestException('Срок прохождения истёк');
    }
    const last = await this.currentAttempt(ctx.assignment.id);
    if (last?.status === AttestationAttemptStatus.in_progress) return this.getMyAssignment(user, assignmentId);
    if (last && !(last.status === AttestationAttemptStatus.finished && !last.passed)) {
      throw new BadRequestException('Повторная попытка недоступна');
    }
    await this.prisma.attestationAttempt.create({
      data: {
        tenantId: ctx.tenantId,
        assignmentId: ctx.assignment.id,
        examId: ctx.exam.id,
        employeeId: ctx.employeeId,
        answers: {},
        reviewPoints: {},
        flags: [],
      },
    });
    return this.getMyAssignment(user, assignmentId);
  }

  async saveMyAnswers(user: AuthUser, assignmentId: string, dto: SaveAttemptAnswersDto) {
    const ctx = await this.myAssignment(user, assignmentId);
    const attempt = await this.requireOpenAttempt(ctx.assignment.id);
    if (await this.finishIfExpired(attempt, ctx.exam)) return this.getMyAssignment(user, assignmentId);
    await this.prisma.attestationAttempt.update({
      where: { id: attempt.id },
      data: {
        answers: mergeAttemptAnswers(attempt.answers, dto.answers) as Prisma.InputJsonValue,
        flags: (dto.flags ?? []) as Prisma.InputJsonValue,
      },
    });
    return this.getMyAssignment(user, assignmentId);
  }

  async submitMyAttempt(user: AuthUser, assignmentId: string, dto: SaveAttemptAnswersDto) {
    const ctx = await this.myAssignment(user, assignmentId);
    const attempt = await this.requireOpenAttempt(ctx.assignment.id);
    const timedOut = await this.finishIfExpired(
      attempt,
      ctx.exam,
      mergeAttemptAnswers(attempt.answers, dto.answers),
    );
    if (timedOut) return this.getMyAssignment(user, assignmentId);
    await this.finishAttempt(attempt.id, ctx.exam, mergeAttemptAnswers(attempt.answers, dto.answers), false);
    return this.getMyAssignment(user, assignmentId);
  }

  async uploadMyVideo(user: AuthUser, assignmentId: string, questionId: string, files: Express.Multer.File[]) {
    const ctx = await this.myAssignment(user, assignmentId);
    const attempt = await this.requireOpenAttempt(ctx.assignment.id);
    if (await this.finishIfExpired(attempt, ctx.exam)) {
      throw new BadRequestException('Время экзамена истекло');
    }
    const question = ctx.exam.questions.find((item) => item.id === questionId);
    if (!question || question.questionType !== 'video') {
      throw new BadRequestException('Видео можно загрузить только к видео-вопросу');
    }
    const previous = (attempt.answers ?? {}) as Record<string, unknown>;
    try {
      mergeVideoKeys(previous[questionId], files.map(() => 'pending'));
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Можно загрузить до 3 видео');
    }
    if (!files.length || files.length > ATTEST_VIDEO_FILES_MAX) {
      throw new BadRequestException('Можно загрузить до 3 видео');
    }
    this.assertReady();
    const added: string[] = [];
    for (const file of files) {
      try {
        assertAttestationUpload('video', file.mimetype, file.size);
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : 'Некорректное видео');
      }
      const key = `attest/${ctx.tenantId}/${randomUUID()}${this.ext(file.originalname, '.mp4')}`;
      await this.storage.putObject(key, file.buffer, file.mimetype);
      added.push(key);
    }
    let keys: string[];
    try {
      keys = mergeVideoKeys(previous[questionId], added);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Можно загрузить до 3 видео');
    }
    const answers = { ...previous, [questionId]: { keys } };
    await this.prisma.attestationAttempt.update({
      where: { id: attempt.id },
      data: { answers: answers as Prisma.InputJsonValue },
    });
    return { keys };
  }

  async resolveFileUser(req: Request, accessToken?: string): Promise<AuthUser> {
    const auth = String(req.headers.authorization ?? '');
    const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    const raw = bearer || String(accessToken ?? '').trim() || readCookie(req.headers.cookie, AUTH_COOKIE_NAME) || '';
    if (!raw) throw new UnauthorizedException();
    let payload: { sub?: string; sid?: string };
    try {
      payload = this.jwt.verify(raw);
    } catch {
      throw new UnauthorizedException();
    }
    const userId = String(payload?.sub || '');
    if (!userId) throw new UnauthorizedException();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, role: true, tenantId: true, isActive: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException();
    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      tenantId: user.tenantId,
      sessionId: payload.sid ?? null,
    };
  }

  async assertAdminFile(user: AuthUser, key: string) {
    if (!isAttestationKey(key)) throw new BadRequestException('Invalid file key');
    const keyTenant = attestationTenantId(key);
    if (!keyTenant) throw new BadRequestException('Invalid file key');
    if (user.role === 'platform_admin') return;
    if (!user.tenantId || keyTenant !== user.tenantId) throw new BadRequestException('Invalid file key');
    if (canWriteAttestation(user.role)) return;
    if (user.role !== 'manager') throw new BadRequestException('Invalid file key');
    const image = await this.prisma.attestationQuestion.findFirst({
      where: { tenantId: keyTenant, imageKey: key },
      select: { id: true },
    });
    if (image) return;
    const scope = await this.managerScope(user.userId);
    const attempts = await this.prisma.attestationAttempt.findMany({
      where: {
        tenantId: keyTenant,
        employee: scopedEmployeeWhere(scope),
      },
      select: { answers: true },
    });
    const visible = attempts.some((attempt) => JSON.stringify(attempt.answers ?? {}).includes(key));
    if (!visible) throw new BadRequestException('Invalid file key');
  }

  private async managerScope(userId: string) {
    const rows = await this.prisma.userAccessScope.findMany({
      where: { userId },
      select: { kind: true, resourceId: true },
    });
    return {
      locationIds: rows.filter((row) => row.kind === 'location').map((row) => row.resourceId),
      employeeIds: rows.filter((row) => row.kind === 'employee').map((row) => row.resourceId),
    };
  }

  async assertMyFile(user: AuthUser, key: string) {
    if (!isAttestationKey(key)) throw new BadRequestException('Invalid file key');
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee || attestationTenantId(key) !== tenantId) {
      throw new BadRequestException('Invalid file key');
    }
    const questions = await this.prisma.attestationQuestion.findMany({
      where: {
        tenantId,
        imageKey: key,
        exam: { assignments: { some: { employeeId: employee.id } } },
      },
      select: { id: true },
      take: 1,
    });
    if (questions.length) return;
    const attempts = await this.prisma.attestationAttempt.findMany({
      where: { tenantId, employeeId: employee.id },
      select: { answers: true },
    });
    const owns = attempts.some((attempt) => JSON.stringify(attempt.answers ?? {}).includes(key));
    if (!owns) throw new BadRequestException('Invalid file key');
  }

  async streamFile(key: string) {
    const opened = await this.storage.openObjectStream(key);
    if (!opened) throw new NotFoundException('File not found');
    return opened;
  }

  private parseDeadline(raw: string): Date {
    const value = raw.trim();
    const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const deadline = dateOnly
      ? new Date(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T23:59:59.999+05:00`)
      : new Date(value);
    if (Number.isNaN(deadline.getTime())) {
      throw new BadRequestException('Некорректный срок');
    }
    return deadline;
  }

  private async examBlocks(examId: string, reveal: boolean) {
    const blocks = await this.prisma.attestationBlock.findMany({
      where: { examId },
      orderBy: { displayOrder: 'asc' },
      include: { questions: { orderBy: { displayOrder: 'asc' } } },
    });
    return blocks.map((block) => ({
      id: block.id,
      title: block.title,
      questions: block.questions.map((question) => this.mapQuestion(question, reveal)),
    }));
  }

  private questionData(dto: SaveAttestationQuestionDto) {
    const questionText = dto.questionText.trim();
    if (!questionText) throw new BadRequestException('Укажите текст вопроса');
    let options = dto.options ?? [];
    let correct: Prisma.InputJsonValue = (dto.correct ?? null) as Prisma.InputJsonValue;
    if (dto.questionType === 'true_false') {
      options = ['Верно', 'Неверно'];
      correct = dto.correct === true || dto.correct === 'true';
    }
    if (dto.questionType === 'single' || dto.questionType === 'multiple') {
      if (options.length < 2) throw new BadRequestException('Нужно не меньше двух вариантов');
    }
    if (dto.questionType === 'number' && dto.correct != null && dto.correct !== '') {
      correct = Number(dto.correct);
    }
    return {
      questionText,
      questionType: dto.questionType,
      options,
      correct,
      points: dto.points ?? 1,
      displayOrder: dto.displayOrder ?? 0,
      imageKey: dto.imageKey ?? null,
      explanation: dto.explanation?.trim() ?? '',
    };
  }

  private async assertExam(tenantId: string, id: string) {
    const exam = await this.prisma.attestationExam.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!exam) throw new NotFoundException('Экзамен не найден');
  }

  private async assertBlock(tenantId: string, examId: string, blockId: string) {
    const block = await this.prisma.attestationBlock.findFirst({
      where: { id: blockId, examId, tenantId },
      select: { id: true },
    });
    if (!block) throw new NotFoundException('Блок не найден');
  }

  private async resultEmployees(tenantId: string, q?: string, positionId?: string) {
    const scope = currentEmployeeScope();
    const and: Prisma.EmployeeWhereInput[] = [];
    if (scope) and.push(scopedEmployeeWhere(scope));
    if (positionId) and.push({ positionId });
    const nameWhere = q ? employeeNameSearchWhere(q) : undefined;
    if (nameWhere) and.push(nameWhere);
    const rows = await this.prisma.employee.findMany({
      where: { tenantId, status: EmploymentStatus.active, ...(and.length ? { AND: and } : {}) },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        lastName: true,
        firstName: true,
        middleName: true,
        position: { select: { name: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      fullName: this.employeeName(row),
      position: row.position?.name ?? '',
    }));
  }

  private async myAssignment(user: AuthUser, assignmentId: string) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) throw new NotFoundException('Сотрудник не найден');
    const assignment = await this.prisma.attestationAssignment.findFirst({
      where: { id: assignmentId, tenantId, employeeId: employee.id },
      include: {
        exam: { include: { questions: { orderBy: { displayOrder: 'asc' } } } },
      },
    });
    if (!assignment) throw new NotFoundException('Назначение не найдено');
    return { tenantId, employeeId: employee.id, assignment, exam: assignment.exam };
  }

  private currentAttempt(assignmentId: string) {
    return this.prisma.attestationAttempt.findFirst({
      where: { assignmentId },
      orderBy: { startedAt: 'desc' },
    });
  }

  private async requireOpenAttempt(assignmentId: string) {
    const attempt = await this.currentAttempt(assignmentId);
    if (!attempt || attempt.status !== AttestationAttemptStatus.in_progress) {
      throw new BadRequestException('Сначала начните экзамен');
    }
    return attempt;
  }

  private expired(attempt: { startedAt: Date }, exam: { timeLimitMin: number | null }) {
    if (!exam.timeLimitMin) return false;
    return Date.now() > attempt.startedAt.getTime() + exam.timeLimitMin * 60_000;
  }

  private async finishIfExpired(
    attempt: { id: string; startedAt: Date; answers: Prisma.JsonValue },
    exam: { timeLimitMin: number | null; passScore: number; questions: QuestionRow[] },
    answers?: Record<string, unknown>,
  ) {
    if (!this.expired(attempt, exam)) return false;
    await this.finishAttempt(
      attempt.id,
      exam,
      answers ?? ((attempt.answers ?? {}) as Record<string, unknown>),
      true,
    );
    return true;
  }

  private async finishAttempt(
    attemptId: string,
    exam: { passScore: number; questions: QuestionRow[] },
    answers: Record<string, unknown>,
    timedOut: boolean,
  ) {
    const scored = scoreAttestationAttempt(this.scoreQuestions(exam.questions), answers, exam.passScore);
    await this.prisma.attestationAttempt.update({
      where: { id: attemptId },
      data: {
        answers: answers as Prisma.InputJsonValue,
        status: scored.pendingReview
          ? AttestationAttemptStatus.pending_review
          : AttestationAttemptStatus.finished,
        scorePercent: scored.scorePercent,
        passed: scored.passed,
        timedOut,
        finishedAt: new Date(),
      },
    });
  }

  private assertReady() {
    if (!this.storage.isReady) throw new BadRequestException('Хранилище файлов недоступно');
  }

  private ext(name: string | undefined, fallback: string) {
    const raw = (name || '').toLowerCase();
    const dot = raw.lastIndexOf('.');
    const ext = dot >= 0 ? raw.slice(dot) : '';
    return /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : fallback;
  }
}
