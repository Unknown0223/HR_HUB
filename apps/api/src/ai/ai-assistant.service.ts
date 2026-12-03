import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/current-user.decorator';
import { SettingsService } from '../settings/settings.service';
import { aiPageAllowed, canAutoApproveAi, pageAllowed, TOOL_PAGES, type MyAccess } from './ai-access';
import {
  ACTION_TOOL_SPECS,
  API_CALL_TOOL,
  API_SEARCH_TOOL,
  apiErrorText,
  claimsNoMethod,
  confirmationReply,
  looksLikeFakeCall,
  MAX_WRITES_PER_TURN,
  newAction,
  parseApiCall,
  prepareRequest,
  runApiSearch,
  softFailure,
  viewFor,
  type AiAction,
} from './ai-actions';
import { extractAttachment, MAX_FILE_BYTES, MAX_FILES, UnsupportedFileError } from './ai-attachments';
import { buildSystemPrompt } from './ai-prompt';
import { collectNumbers, sanitizePresentation, ungroundedValues, type Presentation } from './ai-presentation';
import { AiSettingsService } from './ai-settings.service';
import { AiToolsService, PRESENTATION_TOOL, type AiFilters } from './ai-tools.service';
import { apiGroups } from './api-catalog';
import { shrinkMessages, type ChatMessage, type ContentPart } from './llm-client';
import { AllProvidersFailedError, friendlyReason, LlmRouter, type Attempt } from './llm-router';
import { callPlatformApi, type ApiResult, type Caller, type UploadFile } from './platform-api';

export const DEFAULT_TITLE = 'Новая беседа';
const MAX_STEPS = 12;
const HISTORY_MESSAGES = 16;
const STALE_MS = 6 * 60_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const HISTORY_ATTACHMENT_CHARS = 3000;
const MAX_PENDING_ATTACHMENTS = 10;

const TOOL_LABEL: Record<string, string> = {
  list_divisions: 'Подразделения',
  headcount_snapshot: 'Численность персонала',
  attendance_today: 'Посещаемость за день',
  attendance_period: 'Посещаемость за период',
  hires_dismissals: 'Приём и увольнения',
  manager_turnover: 'Матрица руководитель × месяц',
  year_summary: 'Итоги года',
  recruitment_funnel: 'Воронка подбора',
  tenure_overview: 'Выслуга лет',
  payroll_summary: 'Зарплата',
  find_employees: 'Поиск сотрудников',
  [PRESENTATION_TOOL]: 'Сборка презентации',
  [API_SEARCH_TOOL]: 'Поиск нужного метода',
};

type Step = { at: string; text: string; kind?: 'tool' | 'provider' | 'warn' | 'action' };

type Meta = {
  steps?: Step[];
  provider?: string;
  model?: string;
  tools?: string[];
  failedAttempts?: Pick<Attempt, 'label' | 'model' | 'kind' | 'error'>[];
  usage?: { prompt: number; completion: number };
  actions?: AiAction[];
  page?: PageContext;
  error?: MessageError;
};

type MessageError = {
  title: string;
  hint?: string;
  stopped?: boolean;
  /** When the soonest provider frees up; the UI counts down to it. */
  retryAt?: string;
  providers?: { label: string; model: string; kind?: string; reason: string; detail?: string }[];
};

const STOPPED_STEP = 'Остановлено пользователем';

function stoppedMeta(source: Meta): Meta {
  const meta: Meta = { ...source };
  meta.actions = (source.actions ?? []).map((a) =>
    a.status === 'awaiting' || a.status === 'running' ? { ...a, status: 'cancelled' } : a,
  );
  const steps = source.steps ?? [];
  meta.steps = steps.some((s) => s.text === STOPPED_STEP)
    ? steps
    : [...steps, { at: new Date().toISOString(), text: STOPPED_STEP, kind: 'warn' }];
  meta.error = {
    title: 'Выполнение остановлено',
    hint: meta.actions.some((a) => a.status === 'done')
      ? 'Действия, выполненные до остановки, сохранены — см. список ниже.'
      : 'Изменений в системе не было.',
    stopped: true,
  };
  return meta;
}

/** Per-minute limits on free tiers usually clear within this window, so waiting beats failing. */
const MAX_RATE_LIMIT_WAIT_MS = 65_000;

function providersFailedError(attempts: Attempt[]): MessageError {
  const latest = new Map<string, Attempt>();
  for (const a of attempts) if (!a.ok) latest.set(a.providerId, a);
  const failed = [...latest.values()];
  const waits = failed.map((a) => (a.kind === 'rate_limit' ? a.retryAfterMs : null)).filter((ms): ms is number => !!ms);
  const allLimited = failed.length > 0 && failed.every((a) => a.kind === 'rate_limit' || a.kind === 'quota');
  return {
    title: failed.length ? 'AI-провайдеры сейчас не отвечают' : 'AI-провайдеры не настроены',
    hint: !failed.length
      ? 'Добавьте ключ в разделе «Настройки» AI-ассистента.'
      : allLimited
        ? 'Бесплатные лимиты временно исчерпаны. Повторите чуть позже или добавьте ещё один бесплатный ключ в настройках — ассистент переключится на него автоматически.'
        : 'Повторите позже или проверьте ключи в настройках.',
    ...(waits.length ? { retryAt: new Date(Date.now() + Math.min(...waits)).toISOString() } : {}),
    providers: failed.map((a) => ({
      label: a.label,
      model: a.model,
      kind: a.kind,
      reason: friendlyReason(a.kind, a.retryAfterMs, a.error),
      detail: a.error?.slice(0, 300),
    })),
  };
}

export type PageContext = { path: string; title?: string };

type HistoryRow = {
  role: string;
  content: string;
  presentation: Prisma.JsonValue | null;
  meta: Prisma.JsonValue | null;
  attachments: { id: string; name: string; kind: string; text: string | null }[];
};

type JobInput = {
  tenantId: string;
  conversationId: string;
  user: AuthUser;
  caller: Caller;
  replyId: string;
  filters: AiFilters;
  navMap: string | null;
  page: PageContext | null;
  lang: 'ru' | 'uz';
  autoApprove: boolean;
  history: HistoryRow[];
  question: string | ContentPart[];
  /** Steps to show before the model starts (e.g. executed actions). */
  initialSteps?: Step[];
};

export function sanitizeFilters(raw: unknown): AiFilters {
  const f = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const day = (v: unknown) => (typeof v === 'string' && YMD.test(v) ? v : undefined);
  const out: AiFilters = {};
  const from = day(f.from);
  const to = day(f.to);
  if (from) out.from = from;
  if (to) out.to = to;
  if (out.from && out.to && out.from > out.to) throw new BadRequestException('Начало периода позже конца');
  if (Array.isArray(f.divisionIds)) {
    const ids = f.divisionIds.filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 50);
    if (ids.length) out.divisionIds = [...new Set(ids)];
  }
  return out;
}

export function sanitizePage(raw: unknown): PageContext | null {
  const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!p || typeof p.path !== 'string' || !p.path.startsWith('/')) return null;
  const title = typeof p.title === 'string' ? p.title.replace(/\s+/g, ' ').trim().slice(0, 120) : undefined;
  return { path: p.path.slice(0, 300), ...(title ? { title } : {}) };
}

const asMeta = (v: Prisma.JsonValue | null): Meta => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Meta) : {});

/** Previous deck in compact form so follow-ups like "add a slide" can rebuild it. */
function presentationContext(p: Presentation): string {
  const text = JSON.stringify({ title: p.title, subtitle: p.subtitle, slides: p.slides });
  return `\n\n[Ранее созданная презентация (JSON): ${text.length > 6000 ? `${text.slice(0, 6000)}…` : text}]`;
}

const STATUS_LABEL: Record<AiAction['status'], string> = {
  awaiting: 'ожидает подтверждения',
  running: 'выполняется',
  done: 'выполнено',
  error: 'ошибка',
  cancelled: 'отменено пользователем',
};

function actionsContext(actions: AiAction[] | undefined): string {
  if (!actions?.length) return '';
  const lines = actions.map((a) => `- ${a.summary} (${a.method} ${a.path}) — ${STATUS_LABEL[a.status]}${a.result && a.status === 'error' ? `: ${a.result.slice(0, 200)}` : ''}`);
  return `\n\n[Действия в этом ответе:\n${lines.join('\n')}]`;
}

function attachmentsText(list: HistoryRow['attachments'], maxChars: number): string {
  return list
    .map((a) =>
      a.kind === 'image'
        ? `[Изображение: ${a.name} · attachmentId=${a.id}]`
        : `[Файл: ${a.name}]\n${a.text && a.text.length > maxChars ? `${a.text.slice(0, maxChars)}…(обрезано)` : a.text ?? ''}`,
    )
    .join('\n\n');
}

const ATTACHMENT_SELECT = { id: true, name: true, mime: true, size: true, kind: true } as const;

@Injectable()
export class AiAssistantService {
  private readonly logger = new Logger(AiAssistantService.name);
  /** In-flight replies of this process, so «Остановить» can interrupt them mid-step. */
  private readonly running = new Map<string, AbortController>();

  private track(replyId: string): AbortController {
    const existing = this.running.get(replyId);
    if (existing) return existing;
    const ctrl = new AbortController();
    this.running.set(replyId, ctrl);
    return ctrl;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly tools: AiToolsService,
    private readonly router: LlmRouter,
    private readonly appSettings: SettingsService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant context required');
    return tenantId;
  }

  async status(tenantId: string, user: AuthUser) {
    await this.requireAiPage(tenantId, user);
    const providers = await this.settings.resolved(tenantId);
    return {
      configured: providers.length > 0,
      providers: providers.map((p) => ({ label: p.label, model: p.model, cooling: Boolean(this.router.cooldownOf(p.id)) })),
    };
  }

  async list(tenantId: string, user: AuthUser) {
    await this.requireAiPage(tenantId, user);
    return this.prisma.aiConversation.findMany({
      where: { tenantId, userId: user.userId },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, title: true, updatedAt: true, createdAt: true },
      take: 200,
    });
  }

  async create(tenantId: string, user: AuthUser, filters: unknown) {
    await this.requireAiPage(tenantId, user);
    const conv = await this.prisma.aiConversation.create({
      data: {
        tenantId,
        userId: user.userId,
        title: DEFAULT_TITLE,
        filters: sanitizeFilters(filters) as Prisma.InputJsonValue,
      },
    });
    return this.get(tenantId, user, conv.id);
  }

  private async own(tenantId: string, user: AuthUser, id: string) {
    const conv = await this.prisma.aiConversation.findFirst({ where: { id, tenantId, userId: user.userId } });
    if (!conv) throw new NotFoundException('Беседа не найдена');
    return conv;
  }

  async get(tenantId: string, user: AuthUser, id: string) {
    await this.requireAiPage(tenantId, user);
    const conv = await this.own(tenantId, user, id);
    // A restart kills in-flight jobs; their placeholders must not spin forever.
    await this.prisma.aiMessage.updateMany({
      where: { conversationId: id, status: 'pending', updatedAt: { lt: new Date(Date.now() - STALE_MS) } },
      data: { status: 'error', content: 'Ответ не получен: превышено время ожидания. Повторите запрос.' },
    });
    const [messages, pendingAttachments] = await Promise.all([
      this.prisma.aiMessage.findMany({
        where: { conversationId: id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          role: true,
          content: true,
          status: true,
          presentation: true,
          meta: true,
          createdAt: true,
          attachments: { select: ATTACHMENT_SELECT, orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.aiAttachment.findMany({
        where: { conversationId: id, messageId: null },
        select: ATTACHMENT_SELECT,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      id: conv.id,
      title: conv.title,
      filters: conv.filters ?? {},
      autoApprove: canAutoApproveAi(user.role) ? conv.autoApprove : false,
      updatedAt: conv.updatedAt,
      messages,
      pendingAttachments,
    };
  }

  async update(tenantId: string, user: AuthUser, id: string, dto: { title?: string; filters?: unknown; autoApprove?: boolean }) {
    await this.requireAiPage(tenantId, user);
    await this.own(tenantId, user, id);
    if (dto.autoApprove === true && !canAutoApproveAi(user.role)) {
      throw new ForbiddenException('Автовыполнение доступно только HR и администраторам');
    }
    const title = dto.title?.trim().slice(0, 120);
    await this.prisma.aiConversation.update({
      where: { id },
      data: {
        ...(title ? { title } : {}),
        ...(dto.filters !== undefined ? { filters: sanitizeFilters(dto.filters) as Prisma.InputJsonValue } : {}),
        ...(typeof dto.autoApprove === 'boolean'
          ? { autoApprove: canAutoApproveAi(user.role) ? dto.autoApprove : false }
          : {}),
      },
    });
    return this.get(tenantId, user, id);
  }

  async remove(tenantId: string, user: AuthUser, id: string) {
    await this.requireAiPage(tenantId, user);
    await this.own(tenantId, user, id);
    await this.prisma.aiConversation.delete({ where: { id } });
    return { ok: true };
  }

  // ---------- attachments ----------

  async addAttachments(
    tenantId: string,
    user: AuthUser,
    id: string,
    files: { originalname: string; mimetype: string; size: number; buffer: Buffer }[],
  ) {
    await this.requireAiPage(tenantId, user);
    await this.own(tenantId, user, id);
    if (!files?.length) throw new BadRequestException('Файлы не получены');
    if (files.length > MAX_FILES) throw new BadRequestException(`Не более ${MAX_FILES} файлов за раз`);
    const pending = await this.prisma.aiAttachment.count({ where: { conversationId: id, messageId: null } });
    if (pending + files.length > MAX_PENDING_ATTACHMENTS) {
      throw new BadRequestException(`К одному сообщению можно приложить не более ${MAX_PENDING_ATTACHMENTS} файлов`);
    }
    const created = [];
    for (const f of files) {
      const name = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 200);
      if (f.size > MAX_FILE_BYTES) throw new BadRequestException(`«${name}» больше 10 МБ`);
      let extracted;
      try {
        extracted = await extractAttachment({ ...f, originalname: name });
      } catch (e) {
        if (e instanceof UnsupportedFileError) throw new BadRequestException(`«${name}»: ${e.message}`);
        throw new BadRequestException(`«${name}»: не удалось прочитать файл`);
      }
      created.push(
        await this.prisma.aiAttachment.create({
          data: {
            conversationId: id,
            name,
            mime: extracted.mime,
            size: f.size,
            kind: extracted.kind,
            text: extracted.text,
            data: extracted.data ? new Uint8Array(extracted.data) : null,
          },
          select: ATTACHMENT_SELECT,
        }),
      );
    }
    return created;
  }

  private async ownAttachment(tenantId: string, user: AuthUser, attachmentId: string) {
    const att = await this.prisma.aiAttachment.findFirst({
      where: { id: attachmentId, conversation: { tenantId, userId: user.userId } },
    });
    if (!att) throw new NotFoundException('Вложение не найдено');
    return att;
  }

  async attachmentPreview(tenantId: string, user: AuthUser, attachmentId: string) {
    await this.requireAiPage(tenantId, user);
    const att = await this.ownAttachment(tenantId, user, attachmentId);
    if (!att.data) throw new NotFoundException('Нет изображения');
    return { mime: att.mime, data: Buffer.from(att.data) };
  }

  async removeAttachment(tenantId: string, user: AuthUser, attachmentId: string) {
    await this.requireAiPage(tenantId, user);
    const att = await this.ownAttachment(tenantId, user, attachmentId);
    if (att.messageId) throw new BadRequestException('Вложение уже отправлено');
    await this.prisma.aiAttachment.delete({ where: { id: att.id } });
    return { ok: true };
  }

  // ---------- chat ----------

  /** Stops the running reply; the message is closed right away even if the job lives elsewhere. */
  async stop(tenantId: string, user: AuthUser, id: string) {
    await this.requireAiPage(tenantId, user);
    await this.own(tenantId, user, id);
    const pending = await this.prisma.aiMessage.findMany({ where: { conversationId: id, role: 'assistant', status: 'pending' } });
    for (const msg of pending) {
      this.running.get(msg.id)?.abort();
      await this.prisma.aiMessage.updateMany({
        where: { id: msg.id, status: 'pending' },
        data: { status: 'error', content: 'Выполнение остановлено', meta: stoppedMeta(asMeta(msg.meta)) as Prisma.InputJsonValue },
      });
    }
    return this.get(tenantId, user, id);
  }

  private async ensureIdle(conversationId: string) {
    const busy = await this.prisma.aiMessage.count({
      where: { conversationId, status: 'pending', updatedAt: { gte: new Date(Date.now() - STALE_MS) } },
    });
    if (busy) throw new ConflictException('Ассистент ещё отвечает на предыдущий вопрос');
  }

  private async ensureProviders(tenantId: string) {
    const providers = await this.settings.resolved(tenantId);
    if (!providers.length) {
      throw new BadRequestException('AI-провайдеры не настроены. Администратор может добавить ключи во вкладке «Настройки».');
    }
  }

  private history(conversationId: string): Promise<HistoryRow[]> {
    return this.prisma.aiMessage
      .findMany({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_MESSAGES,
        select: {
          role: true,
          status: true,
          content: true,
          presentation: true,
          meta: true,
          attachments: { select: { id: true, name: true, kind: true, text: true }, orderBy: { createdAt: 'asc' } },
        },
      })
      .then((rows) => {
        const ordered = rows.reverse();
        // A question whose reply was stopped or failed must not be answered again with the next one.
        return ordered.filter((r, i) =>
          r.role === 'user' ? ordered[i + 1]?.role === 'assistant' && ordered[i + 1]?.status === 'done' : r.status === 'done',
        );
      });
  }

  async send(
    tenantId: string,
    user: AuthUser,
    id: string,
    dto: { content?: string; navMap?: string; attachmentIds?: string[]; page?: unknown; lang?: string },
    token: string,
  ) {
    await this.requireAiPage(tenantId, user);
    const conv = await this.own(tenantId, user, id);
    const ids = [...new Set((dto.attachmentIds ?? []).filter((x) => UUID.test(x)))];
    const attachments = ids.length
      ? await this.prisma.aiAttachment.findMany({
          where: { id: { in: ids }, conversationId: id, messageId: null },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const content = (dto.content ?? '').trim();
    if (!content && !attachments.length) throw new BadRequestException('Пустое сообщение');
    if (content.length > 4000) throw new BadRequestException('Сообщение длиннее 4000 символов');
    await this.ensureIdle(id);

    // "ha" / "yo'q" typed while actions wait for confirmation works like the buttons.
    const verdict = attachments.length ? null : confirmationReply(content);
    if (verdict !== null) {
      const last = await this.prisma.aiMessage.findFirst({
        where: { conversationId: id, role: 'assistant' },
        orderBy: { createdAt: 'desc' },
      });
      if (last?.status === 'done' && (asMeta(last.meta).actions ?? []).some((a) => a.status === 'awaiting')) {
        await this.prisma.aiMessage.create({ data: { conversationId: id, role: 'user', content } });
        const decided = await this.decideActions(
          tenantId,
          user,
          id,
          { messageId: last.id, approve: verdict, navMap: dto.navMap, page: dto.page, lang: dto.lang },
          token,
        );
        if (verdict) return decided;
        await this.prisma.aiMessage.create({
          data: {
            conversationId: id,
            role: 'assistant',
            status: 'done',
            content:
              dto.lang === 'uz'
                ? 'Amallar bekor qilindi — tizimda hech narsa o‘zgarmadi.'
                : 'Действия отменены — в системе ничего не изменилось.',
          },
        });
        return this.get(tenantId, user, id);
      }
    }
    await this.ensureProviders(tenantId);

    const history = await this.history(id);
    const userMsg = await this.prisma.aiMessage.create({
      data: { conversationId: id, role: 'user', content: content || 'Проанализируй вложения.' },
    });
    if (attachments.length) {
      await this.prisma.aiAttachment.updateMany({
        where: { id: { in: attachments.map((a) => a.id) } },
        data: { messageId: userMsg.id },
      });
    }
    const page = sanitizePage(dto.page);
    const reply = await this.prisma.aiMessage.create({
      data: {
        conversationId: id,
        role: 'assistant',
        status: 'pending',
        meta: {
          steps: [{ at: new Date().toISOString(), text: attachments.length ? 'Читаю вложения' : 'Анализирую запрос' }],
          ...(page ? { page } : {}),
        },
      },
    });
    const titleSource = content || attachments.map((a) => a.name).join(', ');
    await this.prisma.aiConversation.update({
      where: { id },
      data: { title: conv.title === DEFAULT_TITLE ? titleSource.replace(/\s+/g, ' ').slice(0, 60) : conv.title },
    });

    const text = [content || 'Проанализируй вложения.', attachmentsText(attachments, Number.MAX_SAFE_INTEGER)]
      .filter(Boolean)
      .join('\n\n');
    const images = attachments.filter((a) => a.kind === 'image' && a.data);
    const question: string | ContentPart[] = images.length
      ? [
          { type: 'text', text },
          ...images.map(
            (a): ContentPart => ({
              type: 'image_url',
              image_url: { url: `data:${a.mime};base64,${Buffer.from(a.data!).toString('base64')}` },
            }),
          ),
        ]
      : text;

    // Runs inside the request's async context, so the user's data scope stays applied.
    void this.runJob({
      tenantId,
      conversationId: id,
      user,
      caller: { token, tenantId },
      replyId: reply.id,
      filters: (conv.filters ?? {}) as AiFilters,
      navMap: typeof dto.navMap === 'string' ? dto.navMap.slice(0, 6000) : null,
      page,
      lang: dto.lang === 'uz' ? 'uz' : 'ru',
      autoApprove: canAutoApproveAi(user.role) && conv.autoApprove,
      history,
      question,
    }).catch(async (e) => {
      this.logger.error(`AI job failed: ${(e as Error).message}`);
      await this.prisma.aiMessage
        .updateMany({
          where: { id: reply.id, status: 'pending' },
          data: {
            status: 'error',
            content: 'Не удалось выполнить запрос',
            meta: {
              error: { title: 'Не удалось выполнить запрос', hint: (e as Error).message.slice(0, 300) },
            } as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
    });
    return this.get(tenantId, user, id);
  }

  /** Executes (or cancels) actions the assistant prepared, then lets it report the outcome. */
  async decideActions(
    tenantId: string,
    user: AuthUser,
    id: string,
    dto: { messageId: string; actionIds?: string[]; approve: boolean; navMap?: string; page?: unknown; lang?: string },
    token: string,
  ) {
    await this.requireAiPage(tenantId, user);
    const conv = await this.own(tenantId, user, id);
    const msg = await this.prisma.aiMessage.findFirst({
      where: { id: dto.messageId, conversationId: id, role: 'assistant', status: 'done' },
    });
    if (!msg) throw new NotFoundException('Сообщение не найдено');
    const meta = asMeta(msg.meta);
    const wanted = new Set(dto.actionIds?.length ? dto.actionIds : (meta.actions ?? []).map((a) => a.id));
    const selected = (meta.actions ?? []).filter((a) => wanted.has(a.id) && a.status === 'awaiting');
    if (!selected.length) throw new BadRequestException('Нет действий, ожидающих подтверждения');

    const save = () =>
      this.prisma.aiMessage.update({ where: { id: msg.id }, data: { meta: meta as Prisma.InputJsonValue } });

    if (!dto.approve) {
      for (const a of selected) a.status = 'cancelled';
      await save();
      return this.get(tenantId, user, id);
    }

    await this.ensureIdle(id);
    await this.ensureProviders(tenantId);
    for (const a of selected) a.status = 'running';
    await save();
    const history = await this.history(id);
    const page = sanitizePage(dto.page) ?? meta.page ?? null;
    const reply = await this.prisma.aiMessage.create({
      data: {
        conversationId: id,
        role: 'assistant',
        status: 'pending',
        meta: { steps: [{ at: new Date().toISOString(), text: 'Выполняю подтверждённые действия', kind: 'action' }], ...(page ? { page } : {}) },
      },
    });
    await this.prisma.aiConversation.update({ where: { id }, data: { updatedAt: new Date() } });

    const caller: Caller = { token, tenantId };
    const { signal } = this.track(reply.id);
    void (async () => {
      const steps: Step[] = [{ at: new Date().toISOString(), text: 'Выполняю подтверждённые действия', kind: 'action' }];
      for (const a of selected) {
        if (signal.aborted) {
          a.status = 'cancelled';
          await save().catch(() => undefined);
          continue;
        }
        steps.push({ at: new Date().toISOString(), text: `Выполняю: ${a.summary}`, kind: 'action' });
        await this.prisma.aiMessage
          .updateMany({
            where: { id: reply.id, status: 'pending' },
            data: { meta: { steps, ...(page ? { page } : {}) } as Prisma.InputJsonValue },
          })
          .catch(() => undefined);
        const res = await this.execute(caller, id, a, meta.actions ?? []);
        steps.push({
          at: new Date().toISOString(),
          text: `${res.ok ? '✓' : '✗'} ${a.summary}${res.ok ? '' : ` — ${a.result?.slice(0, 160)}`}`,
          kind: res.ok ? 'action' : 'warn',
        });
        await save().catch(() => undefined);
        await this.prisma.aiMessage
          .updateMany({
            where: { id: reply.id, status: 'pending' },
            data: { meta: { steps, ...(page ? { page } : {}) } as Prisma.InputJsonValue },
          })
          .catch(() => undefined);
      }
      if (signal.aborted) {
        this.running.delete(reply.id);
        return;
      }
      const report = selected
        .map((a) => `- ${a.summary}: ${a.status === 'done' ? `успешно (HTTP ${a.httpStatus}). Ответ: ${a.result?.slice(0, 1500)}` : `ОШИБКА — ${a.result}`}`)
        .join('\n');
      await this.runJob({
        tenantId,
        conversationId: id,
        user,
        caller,
        replyId: reply.id,
        filters: (conv.filters ?? {}) as AiFilters,
        navMap: typeof dto.navMap === 'string' ? dto.navMap.slice(0, 6000) : null,
        page,
        lang: dto.lang === 'uz' ? 'uz' : 'ru',
        autoApprove: canAutoApproveAi(user.role) && conv.autoApprove,
        history,
        question: `Пользователь подтвердил действия. Результаты выполнения:\n${report}\n\nСообщи итог: что сделано (ключевые данные из ответов), что не получилось и почему. Если для завершения исходной задачи нужны ещё шаги — выполни их. Добавь разделы «Что сделано» и «Как сделать самому».`,
        initialSteps: steps,
      });
    })().catch(async (e) => {
      this.logger.error(`AI actions failed: ${(e as Error).message}`);
      await this.prisma.aiMessage
        .updateMany({
          where: { id: reply.id, status: 'pending' },
          data: {
            status: 'error',
            content: 'Не удалось выполнить подтверждённые действия',
            meta: {
              error: {
                title: 'Не удалось выполнить подтверждённые действия',
                hint: (e as Error).message.slice(0, 300),
              },
            } as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
    });
    return this.get(tenantId, user, id);
  }

  /** Chat images the action uploads; they must belong to this conversation. */
  private async uploadFiles(conversationId: string, files: Record<string, string>): Promise<UploadFile[]> {
    const ids = [...new Set(Object.values(files))];
    const rows = await this.prisma.aiAttachment.findMany({
      where: { id: { in: ids }, conversationId },
      select: { id: true, name: true, mime: true, kind: true, data: true },
    });
    return Object.entries(files).map(([field, id]) => {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`Вложение ${id} не найдено в этой беседе`);
      if (row.kind !== 'image' || !row.data) throw new Error(`«${row.name}» — не изображение; загружать можно только изображения из вложений`);
      return { field, name: row.name.replace(/\.[^.]+$/, '') + '.jpg', mime: row.mime, data: Buffer.from(row.data) };
    });
  }

  /** Runs one prepared action: fills refs from earlier steps, attaches files, records the outcome. */
  private async execute(caller: Caller, conversationId: string, action: AiAction, all: AiAction[]): Promise<ApiResult> {
    let res: ApiResult;
    let path = action.path;
    try {
      const req = prepareRequest(action, all);
      path = req.path;
      const files = action.files ? await this.uploadFiles(conversationId, action.files) : undefined;
      res = await callPlatformApi(caller, { ...req, ...(files ? { files } : {}) });
    } catch (e) {
      res = { ok: false, status: 0, text: `Не выполнено: ${(e as Error).message}` };
    }
    const soft = res.ok ? softFailure(res.text) : null;
    action.status = res.ok && !soft ? 'done' : 'error';
    action.httpStatus = res.status;
    action.result = res.ok
      ? `${soft ? `Выполнено с ошибкой: ${soft}\n` : ''}${res.text}`.slice(0, 4000)
      : res.status
        ? apiErrorText(res.status, res.text)
        : res.text;
    if (res.ok) {
      const view = viewFor({ method: action.method, path, result: res.text.slice(0, 4000), page: action.page });
      if (view) action.view = view;
    }
    return soft ? { ...res, ok: false } : res;
  }

  private async divisionNames(tenantId: string, ids?: string[]) {
    if (!ids?.length) return [];
    const rows = await this.prisma.division.findMany({ where: { tenantId, id: { in: ids } }, select: { name: true } });
    return rows.map((r) => r.name);
  }

  private async accessOf(tenantId: string, user: AuthUser): Promise<MyAccess> {
    try {
      return await this.appSettings.getMyAccess(tenantId, user);
    } catch (e) {
      this.logger.warn(`AI access check failed: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Не удалось проверить права доступа. Повторите позже.');
    }
  }

  /** Enforces the same /ai-assistant page grant the web sidebar uses. */
  private async requireAiPage(tenantId: string, user: AuthUser): Promise<MyAccess> {
    const access = await this.accessOf(tenantId, user);
    if (!aiPageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к AI-ассистенту');
    }
    return access;
  }

  /** Public entry for providers / other AI controllers. */
  async assertAiPage(tenantId: string, user: AuthUser): Promise<void> {
    await this.requireAiPage(tenantId, user);
  }

  /**
   * The job's own state is the most complete record (a save in flight during the stop may have
   * overwritten the stop marker), so it is rewritten with the stop marker once the job winds down.
   */
  private async finishStopped(replyId: string, meta: Meta) {
    await this.prisma.aiMessage
      .updateMany({
        where: { id: replyId, status: 'error' },
        data: { content: 'Выполнение остановлено', meta: stoppedMeta(meta) as Prisma.InputJsonValue },
      })
      .catch(() => undefined);
  }

  private async runJob(job: JobInput) {
    const meta: Meta = {
      steps: job.initialSteps ?? [{ at: new Date().toISOString(), text: 'Анализирую запрос' }],
      tools: [],
      failedAttempts: [],
      actions: [],
      ...(job.page ? { page: job.page } : {}),
    };
    const { signal } = this.track(job.replyId);
    /** Local abort + DB status so Stop works across API replicas. */
    const checkStop = async () => {
      if (signal.aborted) throw new Error('stopped');
      const row = await this.prisma.aiMessage.findFirst({
        where: { id: job.replyId },
        select: { status: true },
      });
      if (!row || row.status !== 'pending') {
        this.running.get(job.replyId)?.abort();
        throw new Error('stopped');
      }
    };
    const save = () =>
      signal.aborted
        ? Promise.resolve(undefined)
        : this.prisma.aiMessage
            .updateMany({ where: { id: job.replyId, status: 'pending' }, data: { meta: meta as Prisma.InputJsonValue } })
            .catch(() => undefined);
    const step = async (text: string, kind?: Step['kind']) => {
      meta.steps = [...(meta.steps ?? []), { at: new Date().toISOString(), text, ...(kind ? { kind } : {}) }].slice(-40);
      await save();
    };

    try {
      let providers = await this.settings.resolved(job.tenantId);
      let modelFixTried = false;
      const adoptions: Promise<string | null>[] = [];
      const role = job.user.role as Role;
      const access = await this.accessOf(job.tenantId, job.user);
      const userRow = await this.prisma.user.findUnique({ where: { id: job.user.userId }, select: { fullName: true } });
      const promptInput = {
        role,
        userName: userRow?.fullName ?? job.user.email,
        today: new Date().toISOString().slice(0, 10),
        filters: { ...job.filters, divisionNames: await this.divisionNames(job.tenantId, job.filters.divisionIds) },
        navMap: job.navMap,
        page: job.page,
        lang: job.lang,
        allowedPages: access.bypass ? null : access.allowed,
        autoApprove: job.autoApprove,
        apiGroups: apiGroups(),
      };
      const system = buildSystemPrompt(promptInput);
      const compactSystem = buildSystemPrompt({ ...promptInput, compact: true });
      const messages: ChatMessage[] = [{ role: 'system', content: system }];
      const lastDeckIdx = job.history.map((h) => Boolean(h.presentation)).lastIndexOf(true);
      job.history.forEach((h, i) => {
        if (h.role === 'user') {
          const att = h.attachments.length ? `\n\n${attachmentsText(h.attachments, HISTORY_ATTACHMENT_CHARS)}` : '';
          messages.push({ role: 'user', content: `${h.content}${att}` });
        } else if (h.role === 'assistant') {
          const deck = i === lastDeckIdx && h.presentation ? presentationContext(h.presentation as Presentation) : '';
          const acts = actionsContext(asMeta(h.meta).actions);
          messages.push({ role: 'assistant', content: `${h.content}${deck}${acts}` || '…' });
        }
      });
      messages.push({ role: 'user', content: job.question });

      const dataSpecs = this.tools
        .specsFor(role)
        .filter((t) => t.function.name === PRESENTATION_TOOL || pageAllowed(access, TOOL_PAGES[t.function.name] ?? []));
      const specs = [...dataSpecs, ...ACTION_TOOL_SPECS];
      const allowedTools = new Set(specs.map((t) => t.function.name));
      const toolOutputs: string[] = [];
      let presentation: Presentation | null = null;
      let groundingRetried = false;
      let fakeCallNudged = false;
      let final = '';
      let lastProvider: string | null = null;
      let failedSinceOk = false;
      let writes = 0;

      const onAttempt = (a: Attempt) => {
        void this.settings.recordResult(a.providerId, a.ok ? null : a.error ?? 'Ошибка');
        if (!a.ok) {
          failedSinceOk = true;
          if (a.kind === 'model') {
            adoptions.push(this.settings.adoptSuggestedModel(a.providerId, a.error).catch(() => null));
          }
          meta.failedAttempts = [...(meta.failedAttempts ?? []), { label: a.label, model: a.model, kind: a.kind, error: a.error }].slice(-10);
          const waitable = a.kind === 'rate_limit' && !!a.retryAfterMs && a.retryAfterMs <= MAX_RATE_LIMIT_WAIT_MS;
          const next = providers.find((p) => p.id !== a.providerId && !this.router.cooldownOf(p.id));
          if (next) {
            void step(`${a.label} · ${a.model}: ${friendlyReason(a.kind, a.retryAfterMs, a.error)} — переключаюсь на ${next.label} · ${next.model}`, 'provider');
          } else if (!waitable) {
            void step(`${a.label} · ${a.model}: ${friendlyReason(a.kind, a.retryAfterMs, a.error)}`, 'provider');
          }
          return;
        }
        if (failedSinceOk || (lastProvider && lastProvider !== a.providerId)) {
          void step(`Продолжает ${a.label} · ${a.model}`, 'provider');
        }
        failedSinceOk = false;
        lastProvider = a.providerId;
      };

      const wait = {
        maxMs: MAX_RATE_LIMIT_WAIT_MS,
        signal,
        onWait: (label: string, ms: number) =>
          void step(`Лимит ${label} в минуту исчерпан — жду ${Math.ceil(ms / 1000)} с и продолжаю`, 'warn'),
      };
      const chat = async (base: { messages: ChatMessage[]; tools?: typeof specs }) => {
        const req = { ...base, compactSystem };
        try {
          return await this.router.chat(providers, req, onAttempt, wait);
        } catch (e) {
          if (!(e instanceof AllProvidersFailedError)) throw e;
          if (e.attempts.some((a) => a.kind === 'too_large')) {
            const head = req.messages[0];
            const compacted = head?.role === 'system' && head.content !== compactSystem;
            if (compacted) req.messages[0] = { role: 'system', content: compactSystem };
            if (shrinkMessages(req.messages) || compacted) {
              await step('Запрос не помещается в лимит модели — сокращаю контекст и повторяю', 'provider');
              return this.router.chat(providers, req, onAttempt, wait);
            }
          }
          if (modelFixTried) throw e;
          modelFixTried = true;
          const fixed = (await Promise.all(adoptions)).some(Boolean);
          if (!fixed) throw e;
          providers = await this.settings.resolved(job.tenantId);
          await step('Модель снята с поддержки — переключаюсь на актуальную и повторяю', 'provider');
          return this.router.chat(providers, req, onAttempt, wait);
        }
      };

      const apiCall = async (rawArgs: string): Promise<string> => {
        const parsed = parseApiCall(rawArgs, access);
        if ('error' in parsed) {
          await step(`Отклонено: ${parsed.error.slice(0, 120)}`, 'warn');
          return JSON.stringify({ error: parsed.error });
        }
        if (!parsed.write) {
          await step(`Получаю данные: ${parsed.path.replace(/^\/api/, '')}`, 'tool');
          const res = await callPlatformApi(job.caller, { method: parsed.method, path: parsed.path, query: parsed.query });
          if (!res.ok) return JSON.stringify({ error: apiErrorText(res.status, res.text) });
          toolOutputs.push(res.text);
          return res.text;
        }
        if (writes >= MAX_WRITES_PER_TURN) {
          return JSON.stringify({ error: `Не более ${MAX_WRITES_PER_TURN} изменений за один ответ. Остальные предложи сделать следующим сообщением.` });
        }
        const action = newAction(parsed, (meta.actions ?? []).length);
        const pendingDeps = (meta.actions ?? []).some((a) => a.status === 'awaiting');
        // A step after one that waits for confirmation has to wait too, or it would run first.
        if (!job.autoApprove || action.method === 'DELETE' || pendingDeps) {
          writes++;
          meta.actions = [...(meta.actions ?? []), action];
          await step(`Подготовлено (${action.ref}): ${action.summary}`, 'action');
          return JSON.stringify({
            status: 'awaiting_confirmation',
            ref: action.ref,
            summary: action.summary,
            note: `Выполнится после подтверждения. Если следующему шагу нужен ID из ответа этого шага — пиши {{${action.ref}.id}}.`,
          });
        }
        writes++;
        meta.actions = [...(meta.actions ?? []), action];
        await checkStop();
        action.status = 'running';
        await step(`Выполняю (${action.ref}): ${action.summary}`, 'action');
        const res = await this.execute(job.caller, job.conversationId, action, meta.actions);
        await step(`${res.ok ? '✓' : '✗'} ${action.summary}${res.ok ? '' : ` — ${action.result?.slice(0, 160)}`}`, res.ok ? 'action' : 'warn');
        if (!res.ok) return JSON.stringify({ error: action.result });
        toolOutputs.push(res.text);
        return JSON.stringify({ status: 'done', ref: action.ref, httpStatus: res.status, response: res.text });
      };

      for (let i = 0; i < MAX_STEPS && !final; i++) {
        await checkStop();
        const { result, provider } = await chat({ messages, tools: specs });
        await checkStop();
        meta.provider = provider.label;
        meta.model = provider.model;
        if (result.usage) {
          meta.usage = {
            prompt: (meta.usage?.prompt ?? 0) + result.usage.prompt,
            completion: (meta.usage?.completion ?? 0) + result.usage.completion,
          };
        }
        if (!result.toolCalls.length) {
          const text = result.content.trim();
          const nothingPrepared = !(meta.actions ?? []).some((a) => a.status === 'awaiting');
          const nudge = fakeCallNudged || !nothingPrepared
            ? null
            : looksLikeFakeCall(text)
              ? {
                  step: 'Модель описала запрос текстом — прошу выполнить его через инструмент',
                  text: 'СИСТЕМА: ты написал запрос к API текстом — он НЕ выполнен, и у пользователя нет кнопок подтверждения. Вызови инструмент api_call: сначала GET, чтобы найти ID, затем изменения с summary. Не показывай пользователю JSON запросов, адреса API и служебные статусы. Если данных не хватает — задай пользователю вопрос.',
                }
              : claimsNoMethod(text) && !meta.tools?.includes(API_SEARCH_TOOL)
                ? {
                    step: 'Модель не искала подходящий метод — прошу проверить каталог API',
                    text: 'СИСТЕМА: ты ответил, что метода нет, не проверив каталог. Вызови api_search с английскими словами задачи (2–3 разных запроса, например «attendance marks bulk», «correction») и только потом отвечай. Не называй пользователю инструменты и методы.',
                  }
                : null;
          if (nudge) {
            fakeCallNudged = true;
            await step(nudge.step, 'warn');
            messages.push({ role: 'assistant', content: text });
            messages.push({ role: 'user', content: nudge.text });
            continue;
          }
          final = text;
          break;
        }
        messages.push({ role: 'assistant', content: result.content ?? '', tool_calls: result.toolCalls });
        for (const call of result.toolCalls) {
          await checkStop();
          const name = call.function.name;
          let output: string;
          if (!allowedTools.has(name)) {
            output = JSON.stringify({ error: `Инструмент ${name} недоступен этому пользователю` });
          } else if (name === API_CALL_TOOL) {
            output = await apiCall(call.function.arguments);
          } else if (name === API_SEARCH_TOOL) {
            await step(`${TOOL_LABEL[name]}…`, 'tool');
            output = runApiSearch(call.function.arguments, access);
          } else if (name === PRESENTATION_TOOL) {
            await step(`${TOOL_LABEL[name]}…`, 'tool');
            output = this.acceptPresentation(call.function.arguments, toolOutputs, groundingRetried, (p) => {
              presentation = p;
            });
            if (output.includes('"retryGrounding":true')) groundingRetried = true;
          } else {
            await step(`${TOOL_LABEL[name] ?? name}…`, 'tool');
            output = await this.tools.run(name, call.function.arguments, {
              tenantId: job.tenantId,
              role,
              filters: job.filters,
            });
            toolOutputs.push(output);
          }
          meta.tools = [...new Set([...(meta.tools ?? []), name])];
          messages.push({ role: 'tool', tool_call_id: call.id, name, content: output });
        }
      }

      if (!final) {
        await checkStop();
        await step('Формирую ответ');
        messages.push({ role: 'user', content: 'Подведи итог по уже полученным данным, без новых вызовов инструментов.' });
        const { result } = await chat({ messages });
        final = result.content.trim();
      }
      await checkStop();

      await this.prisma.aiMessage.updateMany({
        where: { id: job.replyId, status: 'pending' },
        data: {
          status: 'done',
          content: final || (presentation ? 'Презентация готова.' : 'Не удалось сформировать ответ.'),
          presentation: presentation ? (presentation as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          meta: meta as Prisma.InputJsonValue,
        },
      });
    } catch (e) {
      if (signal.aborted || (e as Error).message === 'stopped') {
        await this.finishStopped(job.replyId, meta);
        return;
      }
      const failure =
        e instanceof AllProvidersFailedError
          ? providersFailedError(e.attempts)
          : { title: 'Не удалось выполнить запрос', hint: (e as Error).message.slice(0, 300) };
      const prepared = (meta.actions ?? []).filter((a) => a.status === 'awaiting');
      if (prepared.length) {
        // The plan is ready; only the closing text is missing, so keep the actions confirmable.
        meta.steps = [...(meta.steps ?? []), { at: new Date().toISOString(), text: failure.title, kind: 'warn' }];
        await this.prisma.aiMessage
          .updateMany({
            where: { id: job.replyId, status: 'pending' },
            data: {
              status: 'done',
              content:
                job.lang === 'uz'
                  ? `Amallar tayyorlandi (${prepared.length}) — quyida tekshirib, tasdiqlang.\n\nYakuniy matn yozilmadi: AI-provayderlar hozir javob bermayapti.`
                  : `Действия подготовлены (${prepared.length}) — проверьте их ниже и подтвердите.\n\nИтоговый текст не сформирован: ${failure.title.toLowerCase()}.`,
              meta: meta as Prisma.InputJsonValue,
            },
          })
          .catch(() => undefined);
        return;
      }
      meta.error = failure;
      const text = [meta.error.title, meta.error.hint].filter(Boolean).join('. ');
      await this.prisma.aiMessage
        .updateMany({
          where: { id: job.replyId, status: 'pending' },
          data: { status: 'error', content: text, meta: meta as Prisma.InputJsonValue },
        })
        .catch(() => undefined);
    } finally {
      this.running.delete(job.replyId);
    }
  }

  /** Validates the deck; once asks the model to fix values that are not in the fetched data. */
  private acceptPresentation(
    rawArgs: string,
    toolOutputs: string[],
    groundingRetried: boolean,
    set: (p: Presentation) => void,
  ): string {
    let raw: unknown;
    try {
      raw = JSON.parse(rawArgs || '{}');
    } catch {
      return JSON.stringify({ error: 'Аргументы create_presentation — некорректный JSON. Повтори вызов.' });
    }
    const { presentation, problems } = sanitizePresentation(raw);
    if (!presentation) return JSON.stringify({ error: 'Презентация не принята', problems });
    const known = collectNumbers(toolOutputs);
    const bad = ungroundedValues(presentation, known);
    if (bad.length && !groundingRetried && toolOutputs.length) {
      return JSON.stringify({
        error: 'Некоторые значения не найдены в полученных данных. Используй только числа из результатов инструментов и вызови create_presentation снова.',
        notFound: bad.slice(0, 20),
        retryGrounding: true,
      });
    }
    if (bad.length) presentation.warnings = [`Значения не найдены в данных платформы: ${bad.slice(0, 10).join(', ')}`];
    if (!toolOutputs.length) {
      presentation.warnings = [...(presentation.warnings ?? []), 'Презентация собрана без запроса данных платформы'];
    }
    set(presentation);
    return JSON.stringify({ ok: true, slides: presentation.slides.length, ...(problems.length ? { fixed: problems } : {}) });
  }
}
