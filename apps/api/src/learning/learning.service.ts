import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AUTH_COOKIE_NAME, readCookie } from '../auth/auth-cookie';
import {
  EmploymentStatus,
  LearningBlockKind,
  LearningCourseStatus,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { currentEmployeeScope, scopedEmployeeWhere } from '../common/data-scope';
import { employeeNameSearchWhere } from '../common/name-search';
import type { AuthUser } from '../auth/current-user.decorator';
import { MeService } from '../me/me.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { StorageService } from '../storage/storage.service';
import { averageScore, courseProgress, lessonComplete } from './learning-progress';
import {
  issuedSequenceFromCounterNextNumber,
  nextCertificateNumber,
  renderCertificatePdf,
  type CertificatePdfInput,
} from './learning-certificate-pdf';
import { canReadLearningProgress, canWriteLearning } from './learning-access';
import {
  courseStats,
  divisionLabel,
  employeeProgressCounts,
  groupProgressByDivision,
  lessonCompletionRows,
  progressEmployeeWhere,
} from './learning-progress-query';
import { assignmentNotice, shouldNotifyAssignment } from './learning-assign';
import {
  assertCoverVideoDuration,
  assertLearningUpload,
  assertStorageReady,
  isLearningKey,
  LEARN_CHUNK_BYTES,
  learningTenantId,
} from './learning-files';
import { publishBlockReason } from './learning-publish';
import { lessonUpdateModuleError } from './learning-lesson-module';
import { multipartCoverageError } from './learning-upload';
import type {
  CompleteLearningUploadDto,
  CreateCourseDto,
  CreateLearningAssignmentsDto,
  SaveLessonDto,
  StartLearningUploadDto,
  SubmitLessonAttemptDto,
  UpdateCourseDto,
  UpdateLearningCertificateSettingsDto,
} from './learning.dto';
import {
  bestAttemptScorePercents,
  employeeCourseRows,
  issueCertificateIfDue,
  lessonAttemptAnswersError,
  missingEmployeeMessage,
  scoreLessonAttempt,
  stripCorrectFromOptions,
  visibleToEmployee,
  type StudyQuestionOption,
} from './learning-study';
import {
  employeeSeesSession,
  loadLearningScheduleImportRows,
  nextScheduleSessionMonth,
  parseScheduleRows,
  resolveScheduleAudienceOnCreate,
  resolveScheduleAudienceOnUpdate,
  scheduleSessionDateMonthError,
  type ScheduleImportRow,
} from './learning-schedule-import';
import type {
  CreateLearningScheduleSessionDto,
  SetLearningScheduleMonthVisibleDto,
  UpdateLearningScheduleSessionDto,
} from './learning.dto';

const DEFAULT_MODULE_TITLE = 'Модуль 1';
const UPLOAD_TTL_SEC = 60 * 60 * 24;

type StoredUpload = {
  tenantId: string;
  key: string;
  uploadId: string;
  mime: string;
  kind: StartLearningUploadDto['kind'];
  totalSize: number;
  parts: Record<number, { etag: string; size: number }>;
};

@Injectable()
export class LearningService {
  /** Fallback when Redis is unavailable (single instance). */
  private readonly uploadMemory = new Map<string, StoredUpload>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly me: MeService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  private uploadKey(sessionId: string) {
    return `learning:upload:${sessionId}`;
  }

  private async saveUpload(sessionId: string, data: StoredUpload) {
    const json = JSON.stringify(data);
    const ok = await this.redis.set(this.uploadKey(sessionId), json, UPLOAD_TTL_SEC);
    if (!ok) {
      this.uploadMemory.set(sessionId, data);
    }
  }

  private async loadUpload(sessionId: string): Promise<StoredUpload | null> {
    const raw = await this.redis.get(this.uploadKey(sessionId));
    if (raw) {
      try {
        return JSON.parse(raw) as StoredUpload;
      } catch {
        return null;
      }
    }
    return this.uploadMemory.get(sessionId) ?? null;
  }

  private async dropUpload(sessionId: string) {
    await this.redis.del(this.uploadKey(sessionId));
    this.uploadMemory.delete(sessionId);
  }

  private safeFileName(name: string): string {
    const base = (name || 'file')
      .replace(/[/\\]/g, '_')
      .replace(/\.\./g, '_')
      .trim();
    return base.slice(0, 200) || 'file';
  }

  private learningObjectKey(tenantId: string, fileName: string): string {
    return `learn/${tenantId}/${randomUUID()}/${this.safeFileName(fileName)}`;
  }

  async listCourses(tenantId: string) {
    const scope = currentEmployeeScope();
    const rows = await this.prisma.learningCourse.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: {
        modules: {
          include: {
            _count: { select: { lessons: true } },
          },
        },
      },
    });
    const assigned = await this.prisma.learningAssignment.groupBy({
      by: ['courseId'],
      where: {
        tenantId,
        removedAt: null,
        ...(scope ? { employee: progressEmployeeWhere(scope) } : {}),
      },
      _count: { _all: true },
    });
    const assignedByCourse = new Map(assigned.map((row) => [row.courseId, row._count._all]));
    return rows.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      category: c.category,
      sortOrder: c.sortOrder,
      coverKey: c.coverKey,
      status: c.status,
      lessonCount: c.modules.reduce((n, m) => n + m._count.lessons, 0),
      assignedCount: assignedByCourse.get(c.id) ?? 0,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));
  }

  async getCourse(tenantId: string, courseId: string) {
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      include: {
        modules: {
          orderBy: { sortOrder: 'asc' },
          include: {
            lessons: {
              orderBy: { sortOrder: 'asc' },
              include: {
                _count: { select: { blocks: true, questions: true } },
                blocks: { select: { kind: true } },
              },
            },
          },
        },
      },
    });
    if (!course) throw new NotFoundException('Курс не найден');
    return course;
  }

  async createCourse(tenantId: string, dto: CreateCourseDto) {
    const title = dto.title?.trim();
    if (!title) throw new BadRequestException('Название обязательно');
    return this.prisma.learningCourse.create({
      data: {
        tenantId,
        title,
        description: dto.description?.trim() ?? '',
        category: dto.category?.trim() || null,
        sortOrder: dto.sortOrder ?? 0,
        coverKey: dto.coverKey ?? null,
        status: LearningCourseStatus.draft,
      },
    });
  }

  async updateCourse(tenantId: string, courseId: string, dto: UpdateCourseDto) {
    await this.assertCourse(tenantId, courseId);
    const data: Prisma.LearningCourseUpdateInput = {};
    if (dto.title !== undefined) {
      const title = dto.title.trim();
      if (!title) throw new BadRequestException('Название обязательно');
      data.title = title;
    }
    if (dto.description !== undefined) data.description = dto.description.trim();
    if (dto.category !== undefined) data.category = dto.category?.trim() || null;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.coverKey !== undefined) data.coverKey = dto.coverKey;
    return this.prisma.learningCourse.update({
      where: { id: courseId },
      data,
    });
  }

  async deleteCourse(tenantId: string, courseId: string) {
    await this.assertCourse(tenantId, courseId);
    const assignments = await this.prisma.learningAssignment.count({
      where: { tenantId, courseId },
    });
    if (assignments > 0) {
      throw new BadRequestException('Нельзя удалить курс с назначениями');
    }
    await this.prisma.learningCourse.delete({ where: { id: courseId } });
    return { ok: true };
  }

  async publishCourse(tenantId: string, courseId: string) {
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      include: {
        modules: {
          include: {
            lessons: {
              include: {
                _count: { select: { blocks: true, questions: true } },
              },
            },
          },
        },
      },
    });
    if (!course) throw new NotFoundException('Курс не найден');
    const snapshots = course.modules.flatMap((m) =>
      m.lessons.map((l) => ({
        title: l.title,
        required: l.required,
        blockCount: l._count.blocks,
        questionCount: l._count.questions,
      })),
    );
    const reason = publishBlockReason(snapshots);
    if (reason) throw new BadRequestException(reason);
    return this.prisma.learningCourse.update({
      where: { id: courseId },
      data: { status: LearningCourseStatus.published },
    });
  }

  async unpublishCourse(tenantId: string, courseId: string) {
    await this.assertCourse(tenantId, courseId);
    return this.prisma.learningCourse.update({
      where: { id: courseId },
      data: { status: LearningCourseStatus.draft },
    });
  }

  async createModule(tenantId: string, courseId: string, title?: string) {
    await this.assertCourse(tenantId, courseId);
    const name = title?.trim() || 'Новый модуль';
    const maxOrder = await this.prisma.learningModule.aggregate({
      where: { tenantId, courseId },
      _max: { sortOrder: true },
    });
    const created = await this.prisma.learningModule.create({
      data: {
        tenantId,
        courseId,
        title: name,
        sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
      },
    });
    return created;
  }

  async updateModule(
    tenantId: string,
    courseId: string,
    moduleId: string,
    dto: { title?: string; sortOrder?: number },
  ) {
    const mod = await this.prisma.learningModule.findFirst({
      where: { id: moduleId, tenantId, courseId },
    });
    if (!mod) throw new NotFoundException('Модуль не найден');
    const data: Prisma.LearningModuleUpdateInput = {};
    if (dto.title !== undefined) {
      const title = dto.title.trim();
      if (!title) throw new BadRequestException('Название обязательно');
      data.title = title;
    }
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    return this.prisma.learningModule.update({
      where: { id: moduleId },
      data,
    });
  }

  async deleteModule(tenantId: string, courseId: string, moduleId: string) {
    const mod = await this.prisma.learningModule.findFirst({
      where: { id: moduleId, tenantId, courseId },
      include: { _count: { select: { lessons: true } } },
    });
    if (!mod) throw new NotFoundException('Модуль не найден');
    if (mod._count.lessons > 0) {
      throw new BadRequestException('Сначала удалите уроки модуля');
    }
    await this.prisma.learningModule.delete({ where: { id: moduleId } });
    return { ok: true };
  }

  async deleteLesson(tenantId: string, courseId: string, lessonId: string) {
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      select: { id: true, status: true },
    });
    if (!course) throw new NotFoundException('Курс не найден');
    const lesson = await this.prisma.learningLesson.findFirst({
      where: { id: lessonId, tenantId, module: { courseId } },
      select: { id: true },
    });
    if (!lesson) throw new NotFoundException('Урок не найден');
    await this.prisma.learningLesson.delete({ where: { id: lessonId } });
    if (course.status === LearningCourseStatus.published) {
      await this.recomputeAllCourseAssignments(tenantId, courseId);
    }
    return { ok: true };
  }

  async saveLesson(
    tenantId: string,
    courseId: string,
    lessonId: string | null,
    dto: SaveLessonDto,
  ) {
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      select: { id: true, status: true },
    });
    if (!course) {
      throw new NotFoundException('Курс не найден');
    }

    const passScore = dto.passScore ?? 70;
    const required = dto.required ?? true;

    let moduleId: string;
    let existingLesson: { id: string; moduleId: string; sortOrder: number } | null =
      null;

    if (lessonId) {
      existingLesson = await this.prisma.learningLesson.findFirst({
        where: { id: lessonId, tenantId, module: { courseId } },
        select: { id: true, moduleId: true, sortOrder: true },
      });
      if (!existingLesson) {
        throw new NotFoundException('Урок не найден');
      }
      moduleId = existingLesson.moduleId;
      const moduleErr = lessonUpdateModuleError(moduleId, dto.moduleId);
      if (moduleErr) {
        const mod = await this.prisma.learningModule.findFirst({
          where: { id: dto.moduleId, tenantId, courseId },
        });
        if (!mod) throw new BadRequestException('Модуль не найден');
        throw new BadRequestException(moduleErr);
      }
    } else if (dto.moduleId) {
      const mod = await this.prisma.learningModule.findFirst({
        where: { id: dto.moduleId, tenantId, courseId },
      });
      if (!mod) throw new BadRequestException('Модуль не найден');
      moduleId = dto.moduleId;
    } else {
      const existingModule = await this.prisma.learningModule.findFirst({
        where: { tenantId, courseId },
        orderBy: { sortOrder: 'asc' },
      });
      if (existingModule) {
        moduleId = existingModule.id;
      } else {
        const created = await this.prisma.learningModule.create({
          data: {
            tenantId,
            courseId,
            title: DEFAULT_MODULE_TITLE,
            sortOrder: 0,
          },
        });
        moduleId = created.id;
      }
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      let lesson;
      if (lessonId && existingLesson) {
        lesson = await tx.learningLesson.update({
          where: { id: lessonId },
          data: {
            title: dto.title,
            required,
            passScore,
            sortOrder: dto.sortOrder ?? existingLesson.sortOrder,
          },
        });
      } else {
        const maxOrder = await tx.learningLesson.aggregate({
          where: { moduleId },
          _max: { sortOrder: true },
        });
        lesson = await tx.learningLesson.create({
          data: {
            tenantId,
            moduleId,
            title: dto.title,
            required,
            passScore,
            sortOrder: dto.sortOrder ?? (maxOrder._max.sortOrder ?? -1) + 1,
          },
        });
      }

      await tx.learningBlock.deleteMany({ where: { lessonId: lesson.id, tenantId } });
      await tx.learningQuestion.deleteMany({ where: { lessonId: lesson.id, tenantId } });

      if (dto.blocks?.length) {
        await tx.learningBlock.createMany({
          data: dto.blocks.map((b) => ({
            tenantId,
            lessonId: lesson.id,
            kind: b.kind as LearningBlockKind,
            sortOrder: b.sortOrder,
            fileKey: b.fileKey ?? null,
            fileName: b.fileName ?? null,
            contentType: b.contentType ?? null,
            fileSize: b.fileSize ?? null,
            markdown: b.markdown ?? null,
          })),
        });
      }

      if (dto.questions?.length) {
        for (const q of dto.questions) {
          const options = q.options ?? [];
          const correct = options.filter((o) => o.correct).length;
          if (correct !== 1) {
            throw new BadRequestException('У каждого вопроса должен быть один правильный ответ');
          }
          await tx.learningQuestion.create({
            data: {
              tenantId,
              lessonId: lesson.id,
              prompt: q.prompt,
              points: q.points ?? 1,
              sortOrder: q.sortOrder,
              options: options as unknown as Prisma.InputJsonValue,
            },
          });
        }
      }

      return tx.learningLesson.findUnique({
        where: { id: lesson.id },
        include: {
          blocks: { orderBy: { sortOrder: 'asc' } },
          questions: { orderBy: { sortOrder: 'asc' } },
        },
      });
    });

    if (course.status === LearningCourseStatus.published) {
      await this.recomputeAllCourseAssignments(tenantId, courseId);
    }
    return saved;
  }

  async getLesson(tenantId: string, courseId: string, lessonId: string, revealCorrect: boolean) {
    const lesson = await this.prisma.learningLesson.findFirst({
      where: {
        id: lessonId,
        tenantId,
        module: { courseId },
      },
      include: {
        blocks: { orderBy: { sortOrder: 'asc' } },
        questions: { orderBy: { sortOrder: 'asc' } },
        module: { select: { id: true, courseId: true, title: true } },
      },
    });
    if (!lesson) throw new NotFoundException('Урок не найден');
    if (revealCorrect) return lesson;
    return {
      ...lesson,
      questions: lesson.questions.map((q) => ({
        ...q,
        options: stripCorrectFromOptions(q.options as StudyQuestionOption[]),
      })),
    };
  }

  async startUpload(tenantId: string, dto: StartLearningUploadDto) {
    try {
      assertStorageReady(this.storage.isReady);
      assertLearningUpload(dto.kind, dto.mime, dto.size, dto.fileName);
      assertCoverVideoDuration(dto.kind, dto.mime, dto.durationSeconds, dto.fileName);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === 'Хранилище файлов недоступно' || msg.includes('10 секунд')) {
        throw new BadRequestException(msg);
      }
      throw new BadRequestException('Недопустимая загрузка файла обучения');
    }
    const key = this.learningObjectKey(tenantId, dto.fileName);
    const uploadId = await this.storage.createMultipartUpload(key, dto.mime);
    const sessionId = randomUUID();
    await this.saveUpload(sessionId, {
      tenantId,
      key,
      uploadId,
      mime: dto.mime,
      kind: dto.kind,
      totalSize: dto.size,
      parts: {},
    });
    return {
      sessionId,
      key,
      chunkBytes: LEARN_CHUNK_BYTES,
    };
  }

  async uploadPart(
    tenantId: string,
    sessionId: string,
    partNumber: number,
    body: Readable | Buffer,
    byteLength: number,
  ) {
    if (!Number.isFinite(partNumber) || partNumber < 1 || partNumber > 10_000) {
      throw new BadRequestException('Недопустимый номер части');
    }
    if (byteLength < 1 || byteLength > LEARN_CHUNK_BYTES) {
      throw new BadRequestException(`Размер части не больше ${LEARN_CHUNK_BYTES} байт`);
    }
    const session = await this.loadUpload(sessionId);
    if (!session || session.tenantId !== tenantId) {
      throw new NotFoundException('Сессия загрузки не найдена');
    }
    try {
      assertStorageReady(this.storage.isReady);
    } catch {
      throw new BadRequestException('Хранилище файлов недоступно');
    }
    const etag = await this.storage.uploadPart(
      session.key,
      session.uploadId,
      partNumber,
      body,
    );
    session.parts[partNumber] = { etag, size: byteLength };
    await this.saveUpload(sessionId, session);
    return { partNumber, etag };
  }

  async completeUpload(
    tenantId: string,
    sessionId: string,
    dto: CompleteLearningUploadDto,
  ) {
    const session = await this.loadUpload(sessionId);
    if (!session || session.tenantId !== tenantId) {
      throw new NotFoundException('Сессия загрузки не найдена');
    }
    try {
      assertStorageReady(this.storage.isReady);
    } catch {
      throw new BadRequestException('Хранилище файлов недоступно');
    }

    const partSizes: Record<number, number> = {};
    const etags: Record<number, string> = {};
    for (const [key, part] of Object.entries(session.parts)) {
      const partNumber = Number(key);
      if (!Number.isFinite(partNumber)) continue;
      partSizes[partNumber] = part.size;
      etags[partNumber] = part.etag;
    }
    for (const p of dto.parts ?? []) {
      if (etags[p.partNumber] && p.etag) {
        etags[p.partNumber] = p.etag;
      }
    }

    const coverageError = multipartCoverageError(session.totalSize, partSizes);
    if (coverageError) {
      throw new BadRequestException(coverageError);
    }

    const parts = Object.keys(partSizes)
      .map((k) => Number(k))
      .sort((a, b) => a - b)
      .map((partNumber) => ({
        partNumber,
        etag: etags[partNumber]!,
      }));

    await this.storage.completeMultipartUpload(session.key, session.uploadId, parts);
    await this.dropUpload(sessionId);
    return { key: session.key };
  }

  async resolveLearningFileUser(req: Request, accessToken?: string): Promise<AuthUser> {
    const auth = String(req.headers.authorization ?? '');
    const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    const raw =
      bearer ||
      String(accessToken ?? '').trim() ||
      readCookie(req.headers.cookie, AUTH_COOKIE_NAME) ||
      '';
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

  async assertLearningFileAccess(
    tenantId: string | null,
    key: string,
    user: AuthUser,
  ) {
    if (!isLearningKey(key)) {
      throw new BadRequestException('Invalid file key');
    }
    const keyTenant = learningTenantId(key);
    if (!keyTenant) {
      throw new BadRequestException('Invalid file key');
    }
    if (user.role === 'platform_admin') {
      return;
    }
    if (!tenantId || keyTenant !== tenantId) {
      throw new BadRequestException('Invalid file key');
    }
    if (canWriteLearning(user.role) || user.role === 'tenant_admin') {
      return;
    }
    if (user.role === 'manager') {
      const allowed = await this.managerMayReadLearningKey(tenantId, key);
      if (!allowed) {
        throw new BadRequestException('Invalid file key');
      }
      return;
    }
    throw new BadRequestException('Invalid file key');
  }

  private async managerMayReadLearningKey(
    tenantId: string,
    key: string,
  ): Promise<boolean> {
    const settings = await this.prisma.learningCertificateSettings.findUnique({
      where: { tenantId },
      select: { logoKey: true },
    });
    if (settings?.logoKey === key) return true;

    const scope = currentEmployeeScope();
    if (!scope) return false;

    const assignments = await this.prisma.learningAssignment.findMany({
      where: {
        tenantId,
        removedAt: null,
        employee: { AND: [scopedEmployeeWhere(scope)] },
      },
      select: {
        course: {
          select: {
            coverKey: true,
            modules: {
              select: {
                lessons: {
                  select: {
                    blocks: { select: { fileKey: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    for (const assignment of assignments) {
      if (assignment.course.coverKey === key) return true;
      for (const mod of assignment.course.modules) {
        for (const lesson of mod.lessons) {
          for (const block of lesson.blocks) {
            if (block.fileKey === key) return true;
          }
        }
      }
    }
    return false;
  }

  async streamLearningFile(key: string) {
    const opened = await this.storage.openObjectStream(key);
    if (!opened) throw new NotFoundException('File not found');
    return opened;
  }

  private async assertCourse(tenantId: string, courseId: string) {
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      select: { id: true },
    });
    if (!course) throw new NotFoundException('Курс не найден');
    return course;
  }

  private employeeDisplayName(e: {
    lastName: string | null;
    firstName: string | null;
    middleName: string | null;
  }) {
    return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
  }

  async getCourseProgress(tenantId: string, courseId: string) {
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      include: {
        modules: {
          orderBy: { sortOrder: 'asc' },
          include: {
            lessons: {
              orderBy: { sortOrder: 'asc' },
              include: { _count: { select: { questions: true } } },
            },
          },
        },
      },
    });
    if (!course) {
      throw new NotFoundException('Курс не найден');
    }

    const lessons = course.modules.flatMap((mod) => mod.lessons);
    const lessonMeta = lessons.map((lesson) => ({
      id: lesson.id,
      passScore: lesson.passScore,
      questionCount: lesson._count.questions,
    }));

    const scope = currentEmployeeScope();
    const employeeAnd: Prisma.EmployeeWhereInput[] = [];
    if (scope) {
      employeeAnd.push(progressEmployeeWhere(scope));
    }

    const assignments = await this.prisma.learningAssignment.findMany({
      where: {
        tenantId,
        courseId,
        removedAt: null,
        ...(employeeAnd.length ? { employee: { AND: employeeAnd } } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            tabNumber: true,
            divisionId: true,
            division: { select: { id: true, name: true } },
            position: { select: { name: true } },
          },
        },
        progress: { select: { lessonId: true, viewedAt: true } },
        attempts: { select: { lessonId: true, scorePercent: true } },
      },
      orderBy: [{ employee: { lastName: 'asc' } }, { employee: { firstName: 'asc' } }],
    });

    const rollupRows = assignments.map((assignment) => {
      const viewedLessonIds = assignment.progress
        .filter((row) => row.viewedAt != null)
        .map((row) => row.lessonId);
      const bestScores = bestAttemptScorePercents(assignment.attempts);
      const counts = employeeProgressCounts(lessonMeta, viewedLessonIds, bestScores);
      return {
        divisionId: assignment.employee.divisionId,
        divisionName: assignment.employee.division?.name ?? null,
        completed: assignment.completed,
        score: counts.score,
        employee: assignment.employee,
        assignment,
        counts,
      };
    });

    const employees = rollupRows.map((row) => ({
      employeeId: row.employee.id,
      fullName: this.employeeDisplayName(row.employee),
      tabNumber: row.employee.tabNumber,
      divisionId: row.divisionId,
      divisionName: divisionLabel(row.divisionName),
      positionName: row.employee.position?.name ?? null,
      lessonCount: lessons.length,
      lessonsViewed: row.counts.lessonsViewed,
      testsPassed: row.counts.testsPassed,
      testsTotal: row.counts.testsTotal,
      progressPercent: row.assignment.progressPercent,
      score: row.counts.score,
      completed: row.assignment.completed,
      lastActivityAt: row.assignment.lastActivityAt,
    }));

    const summary = courseStats(
      rollupRows.map((row) => ({ completed: row.completed, score: row.score })),
    );
    const divisions = groupProgressByDivision(
      rollupRows.map((row) => ({
        divisionId: row.divisionId,
        divisionName: row.divisionName,
        completed: row.completed,
        score: row.score,
      })),
    );

    const lessonsProgress = lessonCompletionRows(
      lessons.map((lesson) => ({
        id: lesson.id,
        title: lesson.title,
        required: lesson.required,
        passScore: lesson.passScore,
        questionCount: lesson._count.questions,
      })),
      assignments.map((assignment) => ({
        viewedLessonIds: assignment.progress
          .filter((row) => row.viewedAt != null)
          .map((row) => row.lessonId),
        bestScores: bestAttemptScorePercents(assignment.attempts),
      })),
    );

    return {
      courseId: course.id,
      courseTitle: course.title,
      courseStatus: course.status,
      summary,
      employees,
      divisions,
      lessons: lessonsProgress,
    };
  }

  async listStudents(
    tenantId: string,
    filters: {
      filter?: string;
      courseId?: string;
      divisionId?: string;
      q?: string;
    } = {},
  ) {
    const scope = currentEmployeeScope();
    const and: Prisma.EmployeeWhereInput[] = [];
    const where: Prisma.EmployeeWhereInput = {
      tenantId,
      status: EmploymentStatus.active,
    };
    if (scope) {
      and.push(scopedEmployeeWhere(scope));
    }
    if (filters.divisionId) {
      and.push({ divisionId: filters.divisionId });
    }
    const nameWhere = filters.q ? employeeNameSearchWhere(filters.q) : undefined;
    if (nameWhere) and.push(nameWhere);
    if (filters.courseId) {
      and.push({
        learningAssignments: {
          some: { courseId: filters.courseId, removedAt: null },
        },
      });
    }
    if (filters.filter === 'unassigned') {
      and.push({
        learningAssignments: { none: { removedAt: null } },
      });
    }
    if (and.length) where.AND = and;

    const rows = await this.prisma.employee.findMany({
      where,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        tabNumber: true,
        email: true,
        division: { select: { id: true, name: true } },
        position: { select: { id: true, name: true } },
        learningAssignments: {
          where: { removedAt: null },
          select: {
            id: true,
            courseId: true,
            progressPercent: true,
            completed: true,
            lastActivityAt: true,
            course: { select: { id: true, title: true, status: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    return rows.map((e) => ({
      id: e.id,
      fullName: this.employeeDisplayName(e),
      tabNumber: e.tabNumber,
      email: e.email,
      division: e.division,
      position: e.position,
      assignments: e.learningAssignments.map((a) => ({
        id: a.id,
        courseId: a.courseId,
        courseTitle: a.course.title,
        courseStatus: a.course.status,
        progressPercent: a.progressPercent,
        completed: a.completed,
        lastActivityAt: a.lastActivityAt,
      })),
    }));
  }

  async createAssignments(tenantId: string, dto: CreateLearningAssignmentsDto) {
    const courseIds = [...new Set(dto.courseIds ?? [])];
    if (!courseIds.length) {
      throw new BadRequestException('Укажите хотя бы один курс');
    }

    const scope = currentEmployeeScope();
    const employeeWhere: Prisma.EmployeeWhereInput = {
      tenantId,
      id: dto.employeeId,
      status: EmploymentStatus.active,
    };
    if (scope) {
      employeeWhere.AND = [scopedEmployeeWhere(scope)];
    }
    const employee = await this.prisma.employee.findFirst({
      where: employeeWhere,
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Сотрудник не найден');

    const courses = await this.prisma.learningCourse.findMany({
      where: { tenantId, id: { in: courseIds } },
      select: { id: true, title: true, status: true },
    });
    if (courses.length !== courseIds.length) {
      throw new BadRequestException('Курс не найден');
    }
    for (const course of courses) {
      if (course.status !== LearningCourseStatus.published) {
        throw new BadRequestException('Назначать можно только опубликованные курсы');
      }
    }

    const existing = await this.prisma.learningAssignment.findMany({
      where: { tenantId, employeeId: dto.employeeId, courseId: { in: courseIds } },
    });
    const byCourseId = new Map(existing.map((a) => [a.courseId, a]));

    let newCourseCount = 0;
    for (const courseId of courseIds) {
      const row = byCourseId.get(courseId);
      if (!row || row.removedAt) newCourseCount += 1;
    }
    if (newCourseCount === 0) {
      throw new BadRequestException('Нет новых курсов для назначения');
    }

    const courseById = new Map(courses.map((c) => [c.id, c]));
    const results: typeof existing = [];

    for (const courseId of courseIds) {
      const course = courseById.get(courseId)!;
      const prev = byCourseId.get(courseId);
      const previous = prev
        ? { active: prev.removedAt === null, notified: true }
        : null;

      const assignment = prev
        ? await this.prisma.learningAssignment.update({
            where: { id: prev.id },
            data: { removedAt: null },
          })
        : await this.prisma.learningAssignment.create({
            data: {
              tenantId,
              courseId,
              employeeId: dto.employeeId,
            },
          });

      if (shouldNotifyAssignment(previous)) {
        await this.notifications.notifyEmployee(
          tenantId,
          dto.employeeId,
          assignmentNotice(course.title, course.id),
        );
      }
      results.push(assignment);
    }

    return results.map((a) => ({
      id: a.id,
      courseId: a.courseId,
      employeeId: a.employeeId,
      progressPercent: a.progressPercent,
      completed: a.completed,
      removedAt: a.removedAt,
    }));
  }

  async listMyCourses(user: AuthUser) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      return { message: missingEmployeeMessage(null), courses: [] };
    }
    const assignments = await this.prisma.learningAssignment.findMany({
      where: { tenantId, employeeId: employee.id, removedAt: null },
      include: {
        course: {
          include: {
            modules: {
              include: { _count: { select: { lessons: true } } },
            },
          },
        },
      },
      orderBy: [{ course: { sortOrder: 'asc' } }, { course: { title: 'asc' } }],
    });
    const visible = employeeCourseRows(
      assignments.map((a) => ({ course: a.course, assignment: a, row: a })),
    );
    return {
      courses: visible.map(({ row: a }) => ({
        id: a.course.id,
        title: a.course.title,
        description: a.course.description,
        category: a.course.category,
        sortOrder: a.course.sortOrder,
        coverKey: a.course.coverKey,
        lessonCount: a.course.modules.reduce((n, m) => n + m._count.lessons, 0),
        progressPercent: a.progressPercent,
        completed: a.completed,
        lastActivityAt: a.lastActivityAt,
      })),
    };
  }

  async getMyCourse(user: AuthUser, courseId: string) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      return { message: missingEmployeeMessage(null), course: null };
    }
    const assignment = await this.prisma.learningAssignment.findFirst({
      where: { tenantId, employeeId: employee.id, courseId, removedAt: null },
    });
    const course = await this.prisma.learningCourse.findFirst({
      where: { id: courseId, tenantId },
      include: {
        modules: {
          orderBy: { sortOrder: 'asc' },
          include: {
            lessons: {
              orderBy: { sortOrder: 'asc' },
              include: {
                blocks: { orderBy: { sortOrder: 'asc' } },
                questions: { orderBy: { sortOrder: 'asc' } },
                _count: { select: { questions: true } },
              },
            },
          },
        },
      },
    });
    if (!course || !assignment || !visibleToEmployee(course, assignment)) {
      throw new NotFoundException('Курс не найден');
    }

    const [progressRows, attempts] = await Promise.all([
      this.prisma.learningLessonProgress.findMany({
        where: { tenantId, assignmentId: assignment.id },
      }),
      this.prisma.learningAttempt.findMany({
        where: { tenantId, assignmentId: assignment.id },
        select: { lessonId: true, scorePercent: true },
      }),
    ]);
    const viewedAtByLesson = new Map(progressRows.map((p) => [p.lessonId, p.viewedAt]));
    const bestScores = bestAttemptScorePercents(attempts);

    return {
      id: course.id,
      title: course.title,
      description: course.description,
      category: course.category,
      coverKey: course.coverKey,
      progressPercent: assignment.progressPercent,
      completed: assignment.completed,
      modules: course.modules.map((mod) => ({
        id: mod.id,
        title: mod.title,
        sortOrder: mod.sortOrder,
        lessons: mod.lessons.map((lesson) => {
          const viewed = viewedAtByLesson.get(lesson.id) != null;
          const questionCount = lesson._count.questions;
          const bestScorePercent = bestScores.get(lesson.id) ?? null;
          return {
            id: lesson.id,
            title: lesson.title,
            sortOrder: lesson.sortOrder,
            required: lesson.required,
            passScore: lesson.passScore,
            viewedAt: viewedAtByLesson.get(lesson.id) ?? null,
            complete: lessonComplete({
              viewed,
              questionCount,
              passScore: lesson.passScore,
              bestScorePercent,
            }),
            bestScorePercent,
            blocks: lesson.blocks,
            questions: lesson.questions.map((q) => ({
              id: q.id,
              prompt: q.prompt,
              points: q.points,
              sortOrder: q.sortOrder,
              options: stripCorrectFromOptions(q.options as StudyQuestionOption[]),
            })),
          };
        }),
      })),
    };
  }

  async viewMyLesson(user: AuthUser, courseId: string, lessonId: string) {
    const ctx = await this.requireMyLessonContext(user, courseId, lessonId);
    const now = new Date();
    await this.prisma.learningLessonProgress.upsert({
      where: {
        assignmentId_lessonId: {
          assignmentId: ctx.assignment.id,
          lessonId,
        },
      },
      create: {
        tenantId: ctx.tenantId,
        assignmentId: ctx.assignment.id,
        lessonId,
        viewedAt: now,
      },
      update: {
        viewedAt: ctx.progress?.viewedAt ?? now,
      },
    });
    await this.recomputeAssignmentProgress(ctx.tenantId, ctx.assignment.id, now);
    const updated = await this.prisma.learningAssignment.findUnique({
      where: { id: ctx.assignment.id },
      select: { progressPercent: true, completed: true },
    });
    return {
      ok: true,
      progressPercent: updated?.progressPercent ?? 0,
      completed: updated?.completed ?? false,
    };
  }

  async submitMyLessonAttempt(
    user: AuthUser,
    courseId: string,
    lessonId: string,
    dto: SubmitLessonAttemptDto,
  ) {
    const ctx = await this.requireMyLessonContext(user, courseId, lessonId);
    const questions = ctx.lesson.questions.map((q) => ({
      id: q.id,
      points: q.points,
      options: q.options as StudyQuestionOption[],
    }));
    if (!questions.length) {
      throw new BadRequestException('У урока нет вопросов');
    }
    const answers = dto.answers ?? [];
    const answersError = lessonAttemptAnswersError(questions, answers);
    if (answersError) {
      throw new BadRequestException(answersError);
    }
    const scored = scoreLessonAttempt(questions, answers, ctx.lesson.passScore);
    const now = new Date();
    const attempt = await this.prisma.learningAttempt.create({
      data: {
        tenantId: ctx.tenantId,
        assignmentId: ctx.assignment.id,
        lessonId,
        scorePercent: scored.scorePercent,
        passed: scored.passed,
        answers: scored.answers as unknown as Prisma.InputJsonValue,
      },
    });
    await this.prisma.learningLessonProgress.upsert({
      where: {
        assignmentId_lessonId: {
          assignmentId: ctx.assignment.id,
          lessonId,
        },
      },
      create: {
        tenantId: ctx.tenantId,
        assignmentId: ctx.assignment.id,
        lessonId,
        viewedAt: ctx.progress?.viewedAt ?? now,
      },
      update: {},
    });
    await this.recomputeAssignmentProgress(ctx.tenantId, ctx.assignment.id, now);
    const assignment = await this.prisma.learningAssignment.findUnique({
      where: { id: ctx.assignment.id },
      select: { progressPercent: true, completed: true },
    });
    return {
      id: attempt.id,
      scorePercent: attempt.scorePercent,
      passed: attempt.passed,
      progressPercent: assignment?.progressPercent ?? 0,
      completed: assignment?.completed ?? false,
    };
  }

  async assertMyLearningFileAccess(user: AuthUser, key: string) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      throw new BadRequestException('Invalid file key');
    }
    await this.assertEmployeeLearningFileAccess(tenantId, employee.id, key);
  }

  async assertEmployeeLearningFileAccess(
    tenantId: string,
    employeeId: string,
    key: string,
  ) {
    if (!isLearningKey(key)) {
      throw new BadRequestException('Invalid file key');
    }
    const keyTenant = learningTenantId(key);
    if (!keyTenant || keyTenant !== tenantId) {
      throw new BadRequestException('Invalid file key');
    }
    const allowed = await this.employeeMayReadLearningKey(tenantId, employeeId, key);
    if (!allowed) {
      throw new BadRequestException('Invalid file key');
    }
  }

  private async employeeMayReadLearningKey(
    tenantId: string,
    employeeId: string,
    key: string,
  ): Promise<boolean> {
    const settings = await this.prisma.learningCertificateSettings.findUnique({
      where: { tenantId },
      select: { logoKey: true },
    });
    if (settings?.logoKey === key) {
      const issued = await this.prisma.learningCertificate.findFirst({
        where: { tenantId, employeeId },
        select: { id: true },
      });
      if (issued) return true;
    }
    const assignments = await this.prisma.learningAssignment.findMany({
      where: { tenantId, employeeId, removedAt: null },
      select: {
        removedAt: true,
        course: {
          select: {
            status: true,
            coverKey: true,
            modules: {
              select: {
                lessons: {
                  select: {
                    blocks: { select: { fileKey: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    for (const assignment of assignments) {
      if (!visibleToEmployee(assignment.course, assignment)) continue;
      if (assignment.course.coverKey === key) return true;
      for (const mod of assignment.course.modules) {
        for (const lesson of mod.lessons) {
          for (const block of lesson.blocks) {
            if (block.fileKey === key) return true;
          }
        }
      }
    }
    return false;
  }

  private async requireMyLessonContext(user: AuthUser, courseId: string, lessonId: string) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      throw new NotFoundException('Курс не найден');
    }
    const assignment = await this.prisma.learningAssignment.findFirst({
      where: { tenantId, employeeId: employee.id, courseId, removedAt: null },
    });
    const lesson = await this.prisma.learningLesson.findFirst({
      where: { id: lessonId, tenantId, module: { courseId } },
      include: {
        module: { include: { course: true } },
        questions: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (
      !assignment ||
      !lesson ||
      !visibleToEmployee(lesson.module.course, assignment)
    ) {
      throw new NotFoundException('Урок не найден');
    }
    const progress = await this.prisma.learningLessonProgress.findUnique({
      where: {
        assignmentId_lessonId: {
          assignmentId: assignment.id,
          lessonId,
        },
      },
    });
    return { tenantId, assignment, lesson, progress };
  }

  private async recomputeAllCourseAssignments(tenantId: string, courseId: string) {
    const assignments = await this.prisma.learningAssignment.findMany({
      where: { tenantId, courseId, removedAt: null },
      select: { id: true },
    });
    for (const assignment of assignments) {
      await this.recomputeAssignmentProgress(tenantId, assignment.id, null);
    }
  }

  private async recomputeAssignmentProgress(
    tenantId: string,
    assignmentId: string,
    activityAt: Date | null,
  ) {
    const assignment = await this.prisma.learningAssignment.findFirst({
      where: { id: assignmentId, tenantId },
      include: {
        course: {
          include: {
            modules: {
              include: {
                lessons: {
                  include: { _count: { select: { questions: true } } },
                },
              },
            },
          },
        },
        progress: true,
        attempts: { select: { lessonId: true, scorePercent: true } },
      },
    });
    if (!assignment) return;

    const viewedByLesson = new Map(
      assignment.progress.map((p) => [p.lessonId, p.viewedAt != null]),
    );
    const bestScores = bestAttemptScorePercents(assignment.attempts);
    const lessonInputs = assignment.course.modules.flatMap((mod) =>
      mod.lessons.map((lesson) => ({
        required: lesson.required,
        viewed: viewedByLesson.get(lesson.id) ?? false,
        questionCount: lesson._count.questions,
        passScore: lesson.passScore,
        bestScorePercent: bestScores.get(lesson.id) ?? null,
      })),
    );
    const { progressPercent, completed } = courseProgress(lessonInputs);

    await this.prisma.learningAssignment.update({
      where: { id: assignmentId },
      data: activityAt
        ? { progressPercent, completed, lastActivityAt: activityAt }
        : { progressPercent, completed },
    });

    const certificate = await this.prisma.learningCertificate.findUnique({
      where: {
        tenantId_employeeId_courseId: {
          tenantId,
          employeeId: assignment.employeeId,
          courseId: assignment.courseId,
        },
      },
      select: { id: true },
    });

    await issueCertificateIfDue({
      tenantId,
      employeeId: assignment.employeeId,
      courseId: assignment.courseId,
      completed,
      hadCertificate: certificate != null,
      issue: () =>
        this.insertLearningCertificate({
          tenantId,
          employeeId: assignment.employeeId,
          courseId: assignment.courseId,
          assignmentId: assignment.id,
          lessonInputs,
        }),
    });
  }

  private formatEmployeeName(emp: {
    lastName: string;
    firstName: string;
    middleName: string | null;
  }): string {
    return [emp.lastName, emp.firstName, emp.middleName].filter(Boolean).join(' ');
  }

  private certificateSettingsDefaults(tenantId: string) {
    return {
      tenantId,
      title: '',
      subtitle: '',
      intro: '',
      nameCourseText: '',
      organization: '',
      leftSignature: '',
      rightSignature: '',
      topRightNote: null as string | null,
      showAverageScore: true,
      scoreLabel: '',
      showCertificateNumber: true,
      numberPrefix: '',
      logoKey: null as string | null,
      logoUrl: null as string | null,
    };
  }

  private mapCertificateSettings(row: {
    title: string;
    subtitle: string;
    intro: string;
    nameCourseText: string;
    organization: string;
    leftSignature: string;
    rightSignature: string;
    topRightNote: string | null;
    showAverageScore: boolean;
    scoreLabel: string;
    showCertificateNumber: boolean;
    numberPrefix: string;
    colors: Prisma.JsonValue | null;
    logoKey: string | null;
    logoUrl: string | null;
    updatedAt: Date;
  }) {
    return {
      title: row.title,
      subtitle: row.subtitle,
      intro: row.intro,
      nameCourseText: row.nameCourseText,
      organization: row.organization,
      leftSignature: row.leftSignature,
      rightSignature: row.rightSignature,
      topRightNote: row.topRightNote,
      showAverageScore: row.showAverageScore,
      scoreLabel: row.scoreLabel,
      showCertificateNumber: row.showCertificateNumber,
      numberPrefix: row.numberPrefix,
      colors: row.colors,
      logoKey: row.logoKey,
      logoUrl: row.logoUrl,
      updatedAt: row.updatedAt,
    };
  }

  private settingsSnapshotFromRow(row: {
    title: string;
    subtitle: string;
    intro: string;
    nameCourseText: string;
    organization: string;
    leftSignature: string;
    rightSignature: string;
    topRightNote: string | null;
    showAverageScore: boolean;
    scoreLabel: string;
    showCertificateNumber: boolean;
    numberPrefix: string;
    colors: Prisma.JsonValue | null;
    logoKey: string | null;
    logoUrl: string | null;
  }): Prisma.InputJsonObject {
    return {
      title: row.title,
      subtitle: row.subtitle,
      intro: row.intro,
      nameCourseText: row.nameCourseText,
      organization: row.organization,
      leftSignature: row.leftSignature,
      rightSignature: row.rightSignature,
      topRightNote: row.topRightNote,
      showAverageScore: row.showAverageScore,
      scoreLabel: row.scoreLabel,
      showCertificateNumber: row.showCertificateNumber,
      numberPrefix: row.numberPrefix,
      colors: row.colors,
      logoKey: row.logoKey,
      logoUrl: row.logoUrl,
    };
  }

  async getCertificateSettings(tenantId: string) {
    const row = await this.prisma.learningCertificateSettings.findUnique({
      where: { tenantId },
    });
    if (!row) {
      const defaults = this.certificateSettingsDefaults(tenantId);
      return this.mapCertificateSettings({
        title: defaults.title,
        subtitle: defaults.subtitle,
        intro: defaults.intro,
        nameCourseText: defaults.nameCourseText,
        organization: defaults.organization,
        leftSignature: defaults.leftSignature,
        rightSignature: defaults.rightSignature,
        topRightNote: defaults.topRightNote,
        showAverageScore: defaults.showAverageScore,
        scoreLabel: defaults.scoreLabel,
        showCertificateNumber: defaults.showCertificateNumber,
        numberPrefix: defaults.numberPrefix,
        colors: null,
        logoKey: defaults.logoKey,
        logoUrl: defaults.logoUrl,
        updatedAt: new Date(0),
      });
    }
    return this.mapCertificateSettings(row);
  }

  async updateCertificateSettings(
    tenantId: string,
    dto: UpdateLearningCertificateSettingsDto,
  ) {
    const data: Prisma.LearningCertificateSettingsUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.subtitle !== undefined) data.subtitle = dto.subtitle;
    if (dto.intro !== undefined) data.intro = dto.intro;
    if (dto.nameCourseText !== undefined) data.nameCourseText = dto.nameCourseText;
    if (dto.organization !== undefined) data.organization = dto.organization;
    if (dto.leftSignature !== undefined) data.leftSignature = dto.leftSignature;
    if (dto.rightSignature !== undefined) data.rightSignature = dto.rightSignature;
    if (dto.topRightNote !== undefined) data.topRightNote = dto.topRightNote;
    if (dto.showAverageScore !== undefined) data.showAverageScore = dto.showAverageScore;
    if (dto.scoreLabel !== undefined) data.scoreLabel = dto.scoreLabel;
    if (dto.showCertificateNumber !== undefined) {
      data.showCertificateNumber = dto.showCertificateNumber;
    }
    if (dto.numberPrefix !== undefined) data.numberPrefix = dto.numberPrefix;
    if (dto.colors !== undefined) {
      data.colors =
        dto.colors === null
          ? Prisma.JsonNull
          : (dto.colors as Prisma.InputJsonValue);
    }
    if (dto.logoKey !== undefined) data.logoKey = dto.logoKey;
    if (dto.logoUrl !== undefined) data.logoUrl = dto.logoUrl;

    const defaults = this.certificateSettingsDefaults(tenantId);
    const create: Prisma.LearningCertificateSettingsUncheckedCreateInput = {
      tenantId,
      title: dto.title ?? defaults.title,
      subtitle: dto.subtitle ?? defaults.subtitle,
      intro: dto.intro ?? defaults.intro,
      nameCourseText: dto.nameCourseText ?? defaults.nameCourseText,
      organization: dto.organization ?? defaults.organization,
      leftSignature: dto.leftSignature ?? defaults.leftSignature,
      rightSignature: dto.rightSignature ?? defaults.rightSignature,
      topRightNote: dto.topRightNote ?? defaults.topRightNote,
      showAverageScore: dto.showAverageScore ?? defaults.showAverageScore,
      scoreLabel: dto.scoreLabel ?? defaults.scoreLabel,
      showCertificateNumber:
        dto.showCertificateNumber ?? defaults.showCertificateNumber,
      numberPrefix: dto.numberPrefix ?? defaults.numberPrefix,
      colors:
        dto.colors === undefined
          ? undefined
          : dto.colors === null
            ? Prisma.JsonNull
            : (dto.colors as Prisma.InputJsonValue),
      logoKey: dto.logoKey ?? defaults.logoKey,
      logoUrl: dto.logoUrl ?? defaults.logoUrl,
    };

    const row = await this.prisma.learningCertificateSettings.upsert({
      where: { tenantId },
      create,
      update: data,
    });
    return this.mapCertificateSettings(row);
  }

  private async loadCertificateLogoBuffer(
    tenantId: string,
    logoKey: string | null,
  ): Promise<Buffer | null> {
    if (!logoKey || !isLearningKey(logoKey) || learningTenantId(logoKey) !== tenantId) {
      return null;
    }
    const opened = await this.storage.openObjectStream(logoKey);
    if (!opened) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of opened.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  private snapshotToPdfFields(
    snapshot: Prisma.JsonValue,
    fallback: ReturnType<LearningService['mapCertificateSettings']>,
  ) {
    const s =
      snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
        ? (snapshot as Record<string, unknown>)
        : {};
    const str = (key: keyof typeof fallback) => {
      const v = s[key as string];
      if (typeof v === 'string') return v;
      if (key in fallback) return String(fallback[key as keyof typeof fallback] ?? '');
      return '';
    };
    const bool = (key: 'showAverageScore' | 'showCertificateNumber', def: boolean) => {
      const v = s[key];
      return typeof v === 'boolean' ? v : def;
    };
    return {
      title: str('title'),
      subtitle: str('subtitle'),
      intro: str('intro'),
      nameCourseText: str('nameCourseText'),
      organization: str('organization'),
      leftSignature: str('leftSignature'),
      rightSignature: str('rightSignature'),
      topRightNote:
        typeof s.topRightNote === 'string'
          ? s.topRightNote
          : s.topRightNote === null
            ? null
            : fallback.topRightNote,
      showAverageScore: bool('showAverageScore', fallback.showAverageScore),
      scoreLabel: str('scoreLabel'),
      showCertificateNumber: bool('showCertificateNumber', fallback.showCertificateNumber),
      numberPrefix: str('numberPrefix'),
      colors: s.colors ?? fallback.colors,
      logoKey:
        typeof s.logoKey === 'string' ? s.logoKey : (fallback.logoKey as string | null),
      logoUrl:
        typeof s.logoUrl === 'string'
          ? s.logoUrl
          : s.logoUrl === null
            ? null
            : fallback.logoUrl,
    };
  }

  private async allocateCertificateSequence(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<number> {
    const rows = await tx.$queryRaw<{ next_number: number }[]>`
      INSERT INTO learning_certificate_counters (tenant_id, next_number)
      VALUES (${tenantId}::uuid, 2)
      ON CONFLICT (tenant_id)
      DO UPDATE SET next_number = learning_certificate_counters.next_number + 1
      RETURNING next_number
    `;
    const nextNumber = rows[0]?.next_number;
    if (nextNumber == null) {
      throw new Error('Certificate counter allocation failed');
    }
    return issuedSequenceFromCounterNextNumber(nextNumber);
  }

  private async resolveCertificateLogoBuffer(
    tenantId: string,
    logoKey: string | null,
    logoUrl: string | null,
  ): Promise<Buffer | null> {
    if (logoKey) {
      return this.loadCertificateLogoBuffer(tenantId, logoKey);
    }
    if (logoUrl && /^https?:\/\//i.test(logoUrl.trim())) {
      try {
        const res = await fetch(logoUrl, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) {
          return null;
        }
        const bytes = await res.arrayBuffer();
        return Buffer.from(bytes);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async buildCertificatePdfBuffer(input: {
    tenantId: string;
    settings: ReturnType<LearningService['mapCertificateSettings']>;
    employeeName: string;
    courseTitle: string;
    issuedAt: Date;
    scorePercent: number | null;
    certificateNumber: string | null;
  }): Promise<Buffer> {
    const logoBuffer = await this.resolveCertificateLogoBuffer(
      input.tenantId,
      input.settings.logoKey,
      input.settings.logoUrl,
    );
    const pdfInput: CertificatePdfInput = {
      title: input.settings.title,
      subtitle: input.settings.subtitle,
      intro: input.settings.intro,
      nameCourseText: input.settings.nameCourseText,
      organization: input.settings.organization,
      leftSignature: input.settings.leftSignature,
      rightSignature: input.settings.rightSignature,
      topRightNote: input.settings.topRightNote,
      showAverageScore: input.settings.showAverageScore,
      scoreLabel: input.settings.scoreLabel,
      showCertificateNumber: input.settings.showCertificateNumber,
      certificateNumber: input.certificateNumber,
      employeeName: input.employeeName,
      courseTitle: input.courseTitle,
      issuedAt: input.issuedAt,
      scorePercent: input.scorePercent,
      colors: input.settings.colors,
      logoBuffer,
    };
    return renderCertificatePdf(pdfInput);
  }

  async renderCertificateSettingsTestPdf(tenantId: string): Promise<Buffer> {
    const settings = await this.getCertificateSettings(tenantId);
    return this.buildCertificatePdfBuffer({
      tenantId,
      settings,
      employeeName: 'Иванов Иван Иванович',
      courseTitle: 'Пример курса',
      issuedAt: new Date(),
      scorePercent: 92,
      certificateNumber: settings.showCertificateNumber
        ? nextCertificateNumber(settings.numberPrefix || '', 0)
        : null,
    });
  }

  private scorePercentForIssue(
    lessonInputs: {
      questionCount: number;
      bestScorePercent: number | null;
    }[],
  ): number | null {
    const percents: number[] = [];
    for (const lesson of lessonInputs) {
      if (lesson.questionCount > 0 && lesson.bestScorePercent !== null) {
        percents.push(lesson.bestScorePercent);
      }
    }
    const avg = averageScore(percents);
    return avg === null ? null : Math.round(avg);
  }

  private async insertLearningCertificate(input: {
    tenantId: string;
    employeeId: string;
    courseId: string;
    assignmentId: string;
    lessonInputs: {
      questionCount: number;
      bestScorePercent: number | null;
    }[];
  }): Promise<void> {
    const scorePercent = this.scorePercentForIssue(input.lessonInputs);

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.learningCertificate.findUnique({
        where: {
          tenantId_employeeId_courseId: {
            tenantId: input.tenantId,
            employeeId: input.employeeId,
            courseId: input.courseId,
          },
        },
      });
      if (existing) {
        return;
      }

      const [employee, course, settingsRow] = await Promise.all([
        tx.employee.findFirst({
          where: { id: input.employeeId, tenantId: input.tenantId },
          select: { lastName: true, firstName: true, middleName: true },
        }),
        tx.learningCourse.findFirst({
          where: { id: input.courseId, tenantId: input.tenantId },
          select: { title: true },
        }),
        tx.learningCertificateSettings.findUnique({ where: { tenantId: input.tenantId } }),
      ]);
      if (!employee || !course) {
        return;
      }

      const settingsDefaults = this.certificateSettingsDefaults(input.tenantId);
      const settingsBase = settingsRow
        ? this.mapCertificateSettings(settingsRow)
        : this.mapCertificateSettings({
            title: settingsDefaults.title,
            subtitle: settingsDefaults.subtitle,
            intro: settingsDefaults.intro,
            nameCourseText: settingsDefaults.nameCourseText,
            organization: settingsDefaults.organization,
            leftSignature: settingsDefaults.leftSignature,
            rightSignature: settingsDefaults.rightSignature,
            topRightNote: settingsDefaults.topRightNote,
            showAverageScore: settingsDefaults.showAverageScore,
            scoreLabel: settingsDefaults.scoreLabel,
            showCertificateNumber: settingsDefaults.showCertificateNumber,
            numberPrefix: settingsDefaults.numberPrefix,
            colors: null,
            logoKey: settingsDefaults.logoKey,
            logoUrl: settingsDefaults.logoUrl,
            updatedAt: new Date(0),
          });

      const sequence = await this.allocateCertificateSequence(tx, input.tenantId);
      const certificateNumber = nextCertificateNumber(settingsBase.numberPrefix, sequence);

      await tx.learningCertificate.create({
        data: {
          tenantId: input.tenantId,
          employeeId: input.employeeId,
          courseId: input.courseId,
          certificateNumber,
          employeeName: this.formatEmployeeName(employee),
          courseTitle: course.title,
          scorePercent,
          settingsSnapshot: this.settingsSnapshotFromRow(
            settingsRow ?? {
              title: settingsDefaults.title,
              subtitle: settingsDefaults.subtitle,
              intro: settingsDefaults.intro,
              nameCourseText: settingsDefaults.nameCourseText,
              organization: settingsDefaults.organization,
              leftSignature: settingsDefaults.leftSignature,
              rightSignature: settingsDefaults.rightSignature,
              topRightNote: settingsDefaults.topRightNote,
              showAverageScore: settingsDefaults.showAverageScore,
              scoreLabel: settingsDefaults.scoreLabel,
              showCertificateNumber: settingsDefaults.showCertificateNumber,
              numberPrefix: settingsDefaults.numberPrefix,
              colors: null,
              logoKey: settingsDefaults.logoKey,
              logoUrl: settingsDefaults.logoUrl,
            },
          ),
        },
      });
    });
  }

  private async renderStoredCertificatePdf(
    tenantId: string,
    row: {
      employeeName: string;
      courseTitle: string;
      issuedAt: Date;
      scorePercent: number | null;
      certificateNumber: string;
      settingsSnapshot: Prisma.JsonValue;
    },
  ): Promise<Buffer> {
    const settings = await this.getCertificateSettings(tenantId);
    const snap = this.snapshotToPdfFields(row.settingsSnapshot, settings);
    return this.buildCertificatePdfBuffer({
      tenantId,
      settings: {
        ...settings,
        title: snap.title,
        subtitle: snap.subtitle,
        intro: snap.intro,
        nameCourseText: snap.nameCourseText,
        organization: snap.organization,
        leftSignature: snap.leftSignature,
        rightSignature: snap.rightSignature,
        topRightNote: snap.topRightNote,
        showAverageScore: snap.showAverageScore,
        scoreLabel: snap.scoreLabel,
        showCertificateNumber: snap.showCertificateNumber,
        numberPrefix: snap.numberPrefix,
        colors: snap.colors as Prisma.JsonValue,
        logoKey: snap.logoKey,
        logoUrl: snap.logoUrl,
        updatedAt: settings.updatedAt,
      },
      employeeName: row.employeeName,
      courseTitle: row.courseTitle,
      issuedAt: row.issuedAt,
      scorePercent: row.scorePercent,
      certificateNumber: row.certificateNumber,
    });
  }

  async getCertificatePdf(
    tenantId: string,
    user: AuthUser,
    certificateId: string,
  ): Promise<Buffer> {
    if (!canReadLearningProgress(user.role)) {
      throw new ForbiddenException('Недостаточно прав для просмотра сертификата');
    }
    const row = await this.prisma.learningCertificate.findFirst({
      where: { id: certificateId, tenantId },
    });
    if (!row) {
      throw new NotFoundException('Сертификат не найден');
    }
    const scope = currentEmployeeScope();
    if (scope) {
      const inScope = await this.prisma.employee.findFirst({
        where: {
          id: row.employeeId,
          tenantId,
          AND: [scopedEmployeeWhere(scope)],
        },
        select: { id: true },
      });
      if (!inScope) {
        throw new NotFoundException('Сертификат не найден');
      }
    }
    return this.renderStoredCertificatePdf(tenantId, row);
  }

  async listCertificates(tenantId: string, user: AuthUser) {
    if (!canReadLearningProgress(user.role)) {
      throw new ForbiddenException('Недостаточно прав для просмотра сертификата');
    }
    const scope = currentEmployeeScope();
    const rows = await this.prisma.learningCertificate.findMany({
      where: {
        tenantId,
        ...(scope
          ? {
              employee: {
                AND: [scopedEmployeeWhere(scope)],
              },
            }
          : {}),
      },
      orderBy: { issuedAt: 'desc' },
      select: {
        id: true,
        courseId: true,
        employeeId: true,
        certificateNumber: true,
        issuedAt: true,
        employeeName: true,
        courseTitle: true,
        scorePercent: true,
      },
    });
    return { certificates: rows };
  }

  async listMyCertificates(user: AuthUser) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      return { message: missingEmployeeMessage(null), certificates: [] };
    }
    const rows = await this.prisma.learningCertificate.findMany({
      where: { tenantId, employeeId: employee.id },
      orderBy: { issuedAt: 'desc' },
    });
    return {
      certificates: rows.map((row) => ({
        id: row.id,
        courseId: row.courseId,
        certificateNumber: row.certificateNumber,
        issuedAt: row.issuedAt,
        employeeName: row.employeeName,
        courseTitle: row.courseTitle,
        scorePercent: row.scorePercent,
      })),
    };
  }

  async getMyCertificatePdf(user: AuthUser, certificateId: string): Promise<Buffer> {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      throw new NotFoundException('Сертификат не найден');
    }
    const row = await this.prisma.learningCertificate.findFirst({
      where: { id: certificateId, tenantId, employeeId: employee.id },
    });
    if (!row) {
      throw new NotFoundException('Сертификат не найден');
    }
    return this.renderStoredCertificatePdf(tenantId, row);
  }

  private parseScheduleSessionDate(raw: string): Date {
    const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) {
      throw new BadRequestException('sessionDate must be YYYY-MM-DD');
    }
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      d.getUTCFullYear() !== year ||
      d.getUTCMonth() !== month - 1 ||
      d.getUTCDate() !== day
    ) {
      throw new BadRequestException('Некорректная дата сессии');
    }
    return d;
  }

  private mapScheduleSession(row: {
    id: string;
    weekNumber: number;
    weekday: string;
    sessionDate: Date;
    time: string | null;
    location: string | null;
    topic: string;
    audience: string;
  }) {
    const y = row.sessionDate.getUTCFullYear();
    const m = row.sessionDate.getUTCMonth() + 1;
    const day = row.sessionDate.getUTCDate();
    return {
      id: row.id,
      weekNumber: row.weekNumber,
      weekday: row.weekday,
      sessionDate: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      time: row.time,
      location: row.location,
      topic: row.topic,
      audience: row.audience,
    };
  }

  private mapScheduleMonth(month: {
    id: string;
    year: number;
    month: number;
    visible: boolean;
    sessions: Array<{
      id: string;
      weekNumber: number;
      weekday: string;
      sessionDate: Date;
      time: string | null;
      location: string | null;
      topic: string;
      audience: string;
    }>;
  }) {
    return {
      id: month.id,
      year: month.year,
      month: month.month,
      visible: month.visible,
      sessions: month.sessions
        .slice()
        .sort(
          (a, b) =>
            a.sessionDate.getTime() - b.sessionDate.getTime() ||
            a.weekNumber - b.weekNumber,
        )
        .map((s) => this.mapScheduleSession(s)),
    };
  }

  private async ensureScheduleMonth(
    tenantId: string,
    year: number,
    month: number,
  ): Promise<{ id: string }> {
    const existing = await this.prisma.learningScheduleMonth.findUnique({
      where: { tenantId_year_month: { tenantId, year, month } },
      select: { id: true },
    });
    if (existing) return existing;
    return this.prisma.learningScheduleMonth.create({
      data: { tenantId, year, month, visible: false },
      select: { id: true },
    });
  }

  async listSchedule(tenantId: string) {
    const months = await this.prisma.learningScheduleMonth.findMany({
      where: { tenantId },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        sessions: {
          orderBy: [{ sessionDate: 'asc' }, { weekNumber: 'asc' }],
        },
      },
    });
    return { months: months.map((m) => this.mapScheduleMonth(m)) };
  }

  async listMySchedule(user: AuthUser) {
    const { tenantId, employee } = await this.me.resolveEmployee(user);
    if (!employee) {
      return { message: missingEmployeeMessage(null), months: [] };
    }
    const positionName = employee.position?.name ?? null;
    const months = await this.prisma.learningScheduleMonth.findMany({
      where: { tenantId, visible: true },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        sessions: {
          orderBy: [{ sessionDate: 'asc' }, { weekNumber: 'asc' }],
        },
      },
    });
    const filtered = months
      .map((m) => ({
        ...m,
        sessions: m.sessions.filter((s) =>
          employeeSeesSession({
            monthVisible: m.visible,
            audience: s.audience,
            positionName,
          }),
        ),
      }))
      .filter((m) => m.sessions.length > 0);

    return { months: filtered.map((m) => this.mapScheduleMonth(m)) };
  }

  async createScheduleSession(tenantId: string, dto: CreateLearningScheduleSessionDto) {
    const monthMismatch = scheduleSessionDateMonthError(
      dto.year,
      dto.month,
      dto.sessionDate,
    );
    if (monthMismatch) {
      throw new BadRequestException(monthMismatch);
    }
    const monthRow = await this.ensureScheduleMonth(tenantId, dto.year, dto.month);
    const sessionDate = this.parseScheduleSessionDate(dto.sessionDate);
    const created = await this.prisma.learningScheduleSession.create({
      data: {
        tenantId,
        monthId: monthRow.id,
        weekNumber: dto.weekNumber,
        weekday: dto.weekday.trim(),
        sessionDate,
        time: dto.time?.trim() || null,
        location: dto.location?.trim() || null,
        topic: dto.topic.trim(),
        audience: resolveScheduleAudienceOnCreate(dto.audience),
      },
    });
    return this.mapScheduleSession(created);
  }

  async updateScheduleSession(
    tenantId: string,
    sessionId: string,
    dto: UpdateLearningScheduleSessionDto,
  ) {
    const existing = await this.prisma.learningScheduleSession.findFirst({
      where: { id: sessionId, tenantId },
      include: { month: true },
    });
    if (!existing) throw new NotFoundException('Сессия не найдена');

    const next = nextScheduleSessionMonth(
      {
        year: existing.month.year,
        month: existing.month.month,
        sessionDate: this.mapScheduleSession(existing).sessionDate,
      },
      { year: dto.year, month: dto.month, sessionDate: dto.sessionDate },
    );
    const monthMismatch = scheduleSessionDateMonthError(next.year, next.month, next.sessionDate);
    if (monthMismatch) throw new BadRequestException(monthMismatch);

    const data: Prisma.LearningScheduleSessionUpdateInput = {};
    if (next.year !== existing.month.year || next.month !== existing.month.month) {
      const monthRow = await this.ensureScheduleMonth(tenantId, next.year, next.month);
      data.month = { connect: { id: monthRow.id } };
    }
    if (dto.weekNumber != null) data.weekNumber = dto.weekNumber;
    if (dto.weekday != null) data.weekday = dto.weekday.trim();
    if (dto.sessionDate != null) data.sessionDate = this.parseScheduleSessionDate(next.sessionDate);
    if (dto.time !== undefined) data.time = dto.time?.trim() || null;
    if (dto.location !== undefined) data.location = dto.location?.trim() || null;
    if (dto.topic != null) data.topic = dto.topic.trim();
    if (dto.audience !== undefined) {
      data.audience = resolveScheduleAudienceOnUpdate(dto.audience);
    }

    const updated = await this.prisma.learningScheduleSession.update({
      where: { id: sessionId },
      data,
    });
    return this.mapScheduleSession(updated);
  }

  async deleteScheduleSession(tenantId: string, sessionId: string) {
    const existing = await this.prisma.learningScheduleSession.findFirst({
      where: { id: sessionId, tenantId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Сессия не найдена');
    await this.prisma.learningScheduleSession.delete({ where: { id: sessionId } });
    return { id: sessionId, deleted: true };
  }

  async setScheduleMonthVisible(
    tenantId: string,
    monthId: string,
    dto: SetLearningScheduleMonthVisibleDto,
  ) {
    const month = await this.prisma.learningScheduleMonth.findFirst({
      where: { id: monthId, tenantId },
    });
    if (!month) throw new NotFoundException('Месяц расписания не найден');
    const updated = await this.prisma.learningScheduleMonth.update({
      where: { id: monthId },
      data: { visible: dto.visible },
    });
    return {
      id: updated.id,
      year: updated.year,
      month: updated.month,
      visible: updated.visible,
    };
  }

  private async ensureScheduleMonthInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    year: number,
    month: number,
  ): Promise<{ id: string }> {
    const existing = await tx.learningScheduleMonth.findUnique({
      where: { tenantId_year_month: { tenantId, year, month } },
      select: { id: true },
    });
    if (existing) return existing;
    return tx.learningScheduleMonth.create({
      data: { tenantId, year, month, visible: false },
      select: { id: true },
    });
  }

  private async appendImportedScheduleSessionsInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sessions: ScheduleImportRow[],
  ): Promise<number> {
    if (!sessions.length) return 0;
    const byMonth = new Map<string, ScheduleImportRow[]>();
    for (const s of sessions) {
      const key = `${s.year}-${s.month}`;
      const list = byMonth.get(key) ?? [];
      list.push(s);
      byMonth.set(key, list);
    }

    let created = 0;
    for (const [, rows] of byMonth) {
      const sample = rows[0]!;
      const monthRow = await this.ensureScheduleMonthInTx(
        tx,
        tenantId,
        sample.year,
        sample.month,
      );
      for (const row of rows) {
        await tx.learningScheduleSession.create({
          data: {
            tenantId,
            monthId: monthRow.id,
            weekNumber: row.weekNumber,
            weekday: row.weekday,
            sessionDate: this.parseScheduleSessionDate(row.sessionDate),
            time: row.time,
            location: row.location,
            topic: row.topic,
            audience: row.audience.trim(),
          },
        });
        created += 1;
      }
    }
    return created;
  }

  async importScheduleWorkbook(tenantId: string, buf: Buffer, originalName: string) {
    const matrix = await loadLearningScheduleImportRows(buf, originalName);
    const { sessions, errors } = parseScheduleRows(matrix);
    const created = await this.prisma.$transaction((tx) =>
      this.appendImportedScheduleSessionsInTx(tx, tenantId, sessions),
    );
    return { created, errors };
  }

  async removeAssignment(tenantId: string, assignmentId: string) {
    const assignment = await this.prisma.learningAssignment.findFirst({
      where: { id: assignmentId, tenantId },
    });
    if (!assignment) throw new NotFoundException('Назначение не найдено');

    if (assignment.removedAt) {
      return {
        id: assignment.id,
        removedAt: assignment.removedAt,
        progressPercent: assignment.progressPercent,
        completed: assignment.completed,
      };
    }

    const updated = await this.prisma.learningAssignment.update({
      where: { id: assignmentId },
      data: { removedAt: new Date() },
    });
    return {
      id: updated.id,
      removedAt: updated.removedAt,
      progressPercent: updated.progressPercent,
      completed: updated.completed,
    };
  }
}