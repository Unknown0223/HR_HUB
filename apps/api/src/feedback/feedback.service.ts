import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FeedbackStatus, FeedbackType, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TelegramLinksService } from '../telegram/telegram-links.service';
import { MeService } from '../me/me.service';
import type { AuthUser } from '../auth/current-user.decorator';
import { runUnscoped } from '../common/data-scope';
import { parseDateParam } from '../common/date-range';
import {
  FEEDBACK_DAILY_LIMIT,
  FEEDBACK_MIN_LENGTH,
  FEEDBACK_SLA_HOURS,
  FEEDBACK_STATUSES,
  FEEDBACK_TYPES,
  STATUS_LABELS_RU,
  STATUS_LABELS_UZ,
  TYPE_ICONS,
  TYPE_LABELS_RU,
  TYPE_LABELS_UZ,
  clip,
  isClosed,
  isOverdue,
  systemTextForAuthor,
  type FeedbackChannel,
} from './feedback.constants';
import type { CreateFeedbackDto, StaffMessageDto, UpdateFeedbackDto } from './feedback.dto';

const STAFF_ROLES: Role[] = [Role.platform_admin, Role.tenant_admin, Role.hr];
const HOUR = 3_600_000;

const employeeSelect = {
  id: true,
  firstName: true,
  lastName: true,
  middleName: true,
  tabNumber: true,
  phone: true,
  position: { select: { name: true } },
  division: { select: { id: true, name: true } },
} satisfies Prisma.EmployeeSelect;

type EmployeeLite = Prisma.EmployeeGetPayload<{ select: typeof employeeSelect }>;

function fullName(e: { lastName?: string | null; firstName?: string | null; middleName?: string | null }) {
  return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
}

function preview(text: string, max = 160) {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function avg(values: number[]) {
  return values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null;
}

@Injectable()
export class FeedbackService {
  private readonly logger = new Logger(FeedbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly links: TelegramLinksService,
    private readonly me: MeService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  // ───────────────────────── author side (app, web, Telegram) ─────────────────────────

  createForUser(userId: string, dto: CreateFeedbackDto, channel: FeedbackChannel) {
    return runUnscoped(() => this.createForUserUnscoped(userId, dto, channel));
  }

  private async createForUserUnscoped(userId: string, dto: CreateFeedbackDto, channel: FeedbackChannel) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, isActive: true, email: true, role: true },
    });
    if (!user?.tenantId || !user.isActive) throw new ForbiddenException('Akkaunt faol emas');
    const tenantId = user.tenantId;
    const body = dto.body.trim();
    if (body.length < FEEDBACK_MIN_LENGTH) {
      throw new BadRequestException(`Matn kamida ${FEEDBACK_MIN_LENGTH} belgidan iborat bo‘lsin`);
    }
    const recent = await this.prisma.feedback.count({
      where: { authorUserId: userId, createdAt: { gte: new Date(Date.now() - 24 * HOUR) } },
    });
    if (recent >= FEEDBACK_DAILY_LIMIT) {
      throw new BadRequestException(`Bir kunda ${FEEDBACK_DAILY_LIMIT} tadan ko‘p murojaat yuborib bo‘lmaydi`);
    }
    const { employee } = await this.me.resolveEmployee({
      userId,
      email: user.email,
      role: user.role,
      tenantId,
    });
    const anonymous = Boolean(dto.anonymous);

    let created: { id: string; number: number } | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt++) {
      const last = await this.prisma.feedback.aggregate({ where: { tenantId }, _max: { number: true } });
      try {
        created = await this.prisma.feedback.create({
          data: {
            tenantId,
            number: (last._max.number ?? 0) + 1,
            type: dto.type,
            subject: dto.subject?.trim() || null,
            body,
            anonymous,
            channel,
            authorUserId: userId,
            employeeId: employee?.id ?? null,
            authorSeenAt: new Date(),
          },
          select: { id: true, number: true },
        });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    if (!created) throw new BadRequestException('Murojaatni saqlab bo‘lmadi, qayta urinib ko‘ring');

    const who = anonymous ? 'Аноним' : employee ? fullName(employee) : user.email;
    void this.notifications
      .notifyAssigneeOrHr(tenantId, null, {
        title: `${TYPE_ICONS[dto.type]} Обращение №${created.number}: ${TYPE_LABELS_RU[dto.type]}`,
        body: `${who}: ${preview(body)}`,
        entity: 'feedback',
        entityId: created.id,
        href: `/feedback?id=${created.id}`,
      })
      .catch((e) => this.logger.warn(`feedback notify failed: ${e instanceof Error ? e.message : e}`));

    return { id: created.id, number: created.number, type: dto.type, status: 'new' as FeedbackStatus, anonymous };
  }

  mine(userId: string) {
    return runUnscoped(() => this.mineUnscoped(userId));
  }

  private async mineUnscoped(userId: string) {
    const rows = await this.prisma.feedback.findMany({
      where: { authorUserId: userId },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
      include: {
        messages: {
          where: { internal: false, side: 'staff' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true, body: true },
        },
        _count: { select: { messages: { where: { internal: false, side: { not: 'system' } } } } },
      },
    });
    return rows.map((r) => {
      const lastReply = r.messages[0] ?? null;
      return {
        id: r.id,
        number: r.number,
        type: r.type,
        status: r.status,
        subject: r.subject,
        body: preview(r.body, 200),
        anonymous: r.anonymous,
        channel: r.channel,
        rating: r.rating,
        createdAt: r.createdAt,
        lastMessageAt: r.lastMessageAt,
        replies: r._count.messages,
        lastReply: lastReply ? preview(lastReply.body, 120) : null,
        unread: Boolean(lastReply && (!r.authorSeenAt || lastReply.createdAt > r.authorSeenAt)),
      };
    });
  }

  async unreadForAuthor(userId: string) {
    const rows = await this.mine(userId);
    return { unread: rows.filter((r) => r.unread).length };
  }

  private async ownOrThrow(userId: string, id: string) {
    const row = await this.prisma.feedback.findFirst({ where: { id, authorUserId: userId } });
    if (!row) throw new NotFoundException('Murojaat topilmadi');
    return row;
  }

  getMine(userId: string, id: string) {
    return runUnscoped(() => this.getMineUnscoped(userId, id));
  }

  private async getMineUnscoped(userId: string, id: string) {
    const row = await this.ownOrThrow(userId, id);
    const messages = await this.prisma.feedbackMessage.findMany({
      where: { feedbackId: id, internal: false },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { fullName: true } } },
    });
    await this.prisma.feedback.update({ where: { id }, data: { authorSeenAt: new Date() } });
    return {
      id: row.id,
      number: row.number,
      type: row.type,
      status: row.status,
      subject: row.subject,
      body: row.body,
      anonymous: row.anonymous,
      channel: row.channel,
      rating: row.rating,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt,
      canRate: isClosed(row.status) && row.rating == null,
      messages: messages.flatMap((m) => {
        const body = m.side === 'system' ? systemTextForAuthor(m.body) : m.body;
        if (body == null) return [];
        return [
          {
            id: m.id,
            side: m.side,
            body,
            channel: m.channel,
            createdAt: m.createdAt,
            authorName: m.side === 'staff' ? (m.user?.fullName ?? 'HR') : null,
          },
        ];
      }),
    };
  }

  replyAsAuthor(userId: string, id: string, text: string, channel: FeedbackChannel) {
    return runUnscoped(() => this.replyAsAuthorUnscoped(userId, id, text, channel));
  }

  private async replyAsAuthorUnscoped(userId: string, id: string, text: string, channel: FeedbackChannel) {
    const row = await this.ownOrThrow(userId, id);
    const body = text.trim();
    if (!body) throw new BadRequestException('Xabar bo‘sh');
    const now = new Date();
    const reopen = isClosed(row.status);
    await this.prisma.$transaction([
      ...(reopen
        ? [
            this.prisma.feedbackMessage.create({
              data: {
                tenantId: row.tenantId,
                feedbackId: id,
                side: 'system',
                body: 'Сотрудник возобновил обращение',
                channel,
              },
            }),
          ]
        : []),
      this.prisma.feedbackMessage.create({
        data: { tenantId: row.tenantId, feedbackId: id, side: 'author', userId, body, channel },
      }),
      this.prisma.feedback.update({
        where: { id },
        data: {
          lastMessageAt: now,
          authorSeenAt: now,
          ...(reopen ? { status: FeedbackStatus.in_progress, resolvedAt: null, rating: null } : {}),
        },
      }),
    ]);
    void this.notifications
      .notifyAssigneeOrHr(row.tenantId, row.assigneeId, {
        title: `Ответ сотрудника по обращению №${row.number}`,
        body: `${row.anonymous ? 'Аноним' : await this.authorLabel(row.employeeId)}: ${preview(body)}`,
        entity: 'feedback',
        entityId: id,
        href: `/feedback?id=${id}`,
      })
      .catch((e) => this.logger.warn(`feedback notify failed: ${e instanceof Error ? e.message : e}`));
    return { ok: true, reopened: reopen };
  }

  rateMine(userId: string, id: string, rating: number) {
    return runUnscoped(() => this.rateMineUnscoped(userId, id, rating));
  }

  private async rateMineUnscoped(userId: string, id: string, rating: number) {
    const row = await this.ownOrThrow(userId, id);
    if (!isClosed(row.status)) throw new BadRequestException('Murojaat hali yopilmagan');
    await this.prisma.$transaction([
      this.prisma.feedback.update({ where: { id }, data: { rating } }),
      this.prisma.feedbackMessage.create({
        data: {
          tenantId: row.tenantId,
          feedbackId: id,
          side: 'system',
          body: `Оценка сотрудника: ${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`,
        },
      }),
    ]);
    return { ok: true, rating };
  }

  /** Telegram users can be linked to several accounts; the first active one with a tenant is used. */
  async userForTelegram(telegramUserId: string) {
    const links = await this.prisma.telegramLink.findMany({
      where: { telegramUserId },
      include: { user: { select: { id: true, tenantId: true, isActive: true } } },
      orderBy: { linkedAt: 'desc' },
    });
    const link = links.find((l) => l.user.isActive && l.user.tenantId);
    return link ? { userId: link.user.id, tenantId: link.user.tenantId! } : null;
  }

  // ───────────────────────── staff side (HR web) ─────────────────────────
  // Feedback has an `employee` relation, so PrismaService limits scoped HR to their branches.

  private async authorLabel(employeeId: string | null) {
    if (!employeeId) return 'Сотрудник';
    const e = await this.prisma.employee.findFirst({ where: { id: employeeId }, select: employeeSelect });
    return e ? fullName(e) : 'Сотрудник';
  }

  /** Never reveals who wrote an anonymous request. */
  private authorOf(row: { anonymous: boolean; employee: EmployeeLite | null }) {
    if (row.anonymous || !row.employee) return null;
    const e = row.employee;
    return {
      employeeId: e.id,
      name: fullName(e),
      tabNumber: e.tabNumber,
      phone: e.phone,
      position: e.position?.name ?? null,
      division: e.division?.name ?? null,
    };
  }

  async list(
    tenantId: string,
    q: { status?: string; type?: string; q?: string; assignee?: string; overdue?: string; userId: string },
  ) {
    const now = new Date();
    const base: Prisma.FeedbackWhereInput = { tenantId };
    const and: Prisma.FeedbackWhereInput[] = [base];

    const status = q.status || 'open';
    if (status === 'open') and.push({ status: { in: [FeedbackStatus.new, FeedbackStatus.in_progress] } });
    else if (status === 'closed') and.push({ status: { in: [FeedbackStatus.resolved, FeedbackStatus.rejected] } });
    else if ((FEEDBACK_STATUSES as string[]).includes(status)) and.push({ status: status as FeedbackStatus });

    if (q.type && (FEEDBACK_TYPES as string[]).includes(q.type)) and.push({ type: q.type as FeedbackType });
    if (q.assignee === 'me') and.push({ assigneeId: q.userId });
    else if (q.assignee === 'none') and.push({ assigneeId: null });
    else if (q.assignee && /^[0-9a-f-]{36}$/i.test(q.assignee)) and.push({ assigneeId: q.assignee });
    if (q.overdue === '1' || q.overdue === 'true') {
      and.push({
        status: FeedbackStatus.new,
        firstResponseAt: null,
        createdAt: { lt: new Date(now.getTime() - FEEDBACK_SLA_HOURS * HOUR) },
      });
    }
    const search = q.q?.trim();
    if (search) {
      const num = /^№?\s*(\d{1,9})$/.exec(search);
      const contains = { contains: search, mode: 'insensitive' as const };
      and.push({
        OR: [
          ...(num ? [{ number: Number(num[1]) }] : []),
          { subject: contains },
          { body: contains },
          // Name search must never match anonymous requests.
          {
            anonymous: false,
            employee: { OR: [{ lastName: contains }, { firstName: contains }, { tabNumber: contains }] },
          },
        ],
      });
    }

    const [rows, grouped, overdue] = await Promise.all([
      this.prisma.feedback.findMany({
        where: { AND: and },
        orderBy: [{ lastMessageAt: 'desc' }],
        take: 300,
        include: {
          employee: { select: employeeSelect },
          assignee: { select: { id: true, fullName: true } },
          _count: { select: { messages: { where: { side: { not: 'system' } } } } },
        },
      }),
      this.prisma.feedback.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.feedback.count({
        where: {
          ...base,
          status: FeedbackStatus.new,
          firstResponseAt: null,
          createdAt: { lt: new Date(now.getTime() - FEEDBACK_SLA_HOURS * HOUR) },
        },
      }),
    ]);

    const lastAuthor = rows.length
      ? await this.prisma.feedbackMessage.groupBy({
          by: ['feedbackId'],
          where: { feedbackId: { in: rows.map((r) => r.id) }, side: 'author' },
          _max: { createdAt: true },
        })
      : [];
    const lastAuthorAt = new Map(lastAuthor.map((g) => [g.feedbackId, g._max.createdAt]));

    const counts = Object.fromEntries(FEEDBACK_STATUSES.map((s) => [s, 0])) as Record<FeedbackStatus, number>;
    for (const g of grouped) counts[g.status] = g._count._all;

    return {
      counts: { ...counts, open: counts.new + counts.in_progress, overdue },
      items: rows.map((r) => {
        const authorAt = lastAuthorAt.get(r.id) ?? r.createdAt;
        return {
          id: r.id,
          number: r.number,
          type: r.type,
          status: r.status,
          subject: r.subject,
          preview: preview(r.body),
          anonymous: r.anonymous,
          channel: r.channel,
          author: this.authorOf(r),
          assignee: r.assignee,
          rating: r.rating,
          replies: r._count.messages,
          createdAt: r.createdAt,
          lastMessageAt: r.lastMessageAt,
          firstResponseAt: r.firstResponseAt,
          overdue: isOverdue(r, now),
          unread: !r.staffSeenAt || authorAt > r.staffSeenAt,
        };
      }),
    };
  }

  private async staffRowOrThrow(tenantId: string, id: string) {
    const row = await this.prisma.feedback.findFirst({
      where: { id, tenantId },
      include: {
        employee: { select: employeeSelect },
        assignee: { select: { id: true, fullName: true } },
      },
    });
    if (!row) throw new NotFoundException('Обращение не найдено');
    return row;
  }

  async get(tenantId: string, id: string) {
    const row = await this.staffRowOrThrow(tenantId, id);
    const [messages, authorHistory] = await Promise.all([
      this.prisma.feedbackMessage.findMany({
        where: { feedbackId: id },
        orderBy: { createdAt: 'asc' },
        include: { user: { select: { id: true, fullName: true } } },
      }),
      row.anonymous || !row.employeeId
        ? Promise.resolve(0)
        : this.prisma.feedback.count({ where: { tenantId, employeeId: row.employeeId, anonymous: false } }),
    ]);
    await this.prisma.feedback.update({ where: { id }, data: { staffSeenAt: new Date() } });
    return {
      id: row.id,
      number: row.number,
      type: row.type,
      status: row.status,
      subject: row.subject,
      body: row.body,
      anonymous: row.anonymous,
      channel: row.channel,
      author: this.authorOf(row),
      authorHistory,
      assignee: row.assignee,
      rating: row.rating,
      createdAt: row.createdAt,
      firstResponseAt: row.firstResponseAt,
      resolvedAt: row.resolvedAt,
      overdue: isOverdue(row),
      slaHours: FEEDBACK_SLA_HOURS,
      messages: messages.map((m) => ({
        id: m.id,
        side: m.side,
        body: m.body,
        internal: m.internal,
        channel: m.channel,
        createdAt: m.createdAt,
        // The author's own name stays hidden on anonymous requests.
        authorName: m.side === 'staff' ? (m.user?.fullName ?? 'HR') : null,
      })),
    };
  }

  async reply(tenantId: string, staff: AuthUser, id: string, dto: StaffMessageDto) {
    const row = await this.staffRowOrThrow(tenantId, id);
    const body = dto.body.trim();
    if (!body) throw new BadRequestException('Пустое сообщение');
    const internal = Boolean(dto.internal);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.feedbackMessage.create({
        data: { tenantId, feedbackId: id, side: 'staff', userId: staff.userId, body, internal, channel: 'web' },
      }),
      this.prisma.feedback.update({
        where: { id },
        data: {
          staffSeenAt: now,
          ...(internal
            ? {}
            : {
                lastMessageAt: now,
                firstResponseAt: row.firstResponseAt ?? now,
                ...(row.status === FeedbackStatus.new ? { status: FeedbackStatus.in_progress } : {}),
                ...(row.assigneeId ? {} : { assigneeId: staff.userId }),
              }),
        },
      }),
    ]);
    if (!internal) {
      await this.tellAuthor(row, {
        title: `Murojaat №${row.number} bo‘yicha HR javobi`,
        body,
        telegramText: `💬 Murojaat №${row.number} bo‘yicha HR javobi:\n\n${clip(body)}`,
        buttons: [[{ text: '✍️ Javob yozish', callback_data: `fb:r:${id}` }]],
      });
    }
    return this.get(tenantId, id);
  }

  async update(tenantId: string, staff: AuthUser, id: string, dto: UpdateFeedbackDto) {
    const row = await this.staffRowOrThrow(tenantId, id);
    const now = new Date();
    const data: Prisma.FeedbackUpdateInput = {};
    const events: string[] = [];
    let assigneeName: string | null = null;

    if (dto.assigneeId !== undefined && dto.assigneeId !== row.assigneeId) {
      if (dto.assigneeId) {
        const user = await this.prisma.user.findFirst({
          where: { id: dto.assigneeId, tenantId, isActive: true, role: { in: STAFF_ROLES } },
          select: { id: true, fullName: true },
        });
        if (!user) throw new BadRequestException('Ответственный должен быть HR или администратором');
        data.assignee = { connect: { id: user.id } };
        assigneeName = user.fullName;
        events.push(`Ответственный: ${user.fullName}`);
      } else {
        data.assignee = { disconnect: true };
        events.push('Ответственный снят');
      }
    }

    const statusChanged = dto.status !== undefined && dto.status !== row.status;
    if (statusChanged) {
      const next = dto.status!;
      data.status = next;
      data.resolvedAt = isClosed(next) ? now : null;
      if (isClosed(next) && !row.firstResponseAt) data.firstResponseAt = now;
      if (!isClosed(next)) data.rating = null;
      events.push(`Статус: ${STATUS_LABELS_RU[next]}`);
    }
    const comment = dto.comment?.trim();
    if (!events.length && !comment) return this.get(tenantId, id);

    await this.prisma.$transaction([
      ...events.map((body) =>
        this.prisma.feedbackMessage.create({
          data: { tenantId, feedbackId: id, side: 'system', userId: staff.userId, body },
        }),
      ),
      ...(comment
        ? [
            this.prisma.feedbackMessage.create({
              data: { tenantId, feedbackId: id, side: 'staff', userId: staff.userId, body: comment, channel: 'web' },
            }),
          ]
        : []),
      this.prisma.feedback.update({
        where: { id },
        data: {
          ...data,
          staffSeenAt: now,
          ...(comment || statusChanged ? { lastMessageAt: now } : {}),
          ...(comment && !row.firstResponseAt ? { firstResponseAt: now } : {}),
        },
      }),
    ]);

    if (assigneeName && dto.assigneeId && dto.assigneeId !== staff.userId) {
      void this.notifications
        .notifyUsers(tenantId, [dto.assigneeId], {
          title: `Вам назначено обращение №${row.number}`,
          body: `${TYPE_LABELS_RU[row.type]}: ${preview(row.body)}`,
          entity: 'feedback',
          entityId: id,
          href: `/feedback?id=${id}`,
        })
        .catch(() => undefined);
    }

    if (statusChanged || comment) {
      const status = dto.status ?? row.status;
      const closed = isClosed(status);
      const head = statusChanged
        ? `📌 Murojaat №${row.number}: «${STATUS_LABELS_UZ[status]}»`
        : `💬 Murojaat №${row.number} bo‘yicha HR javobi`;
      await this.tellAuthor(row, {
        title: statusChanged
          ? `Murojaat №${row.number}: ${STATUS_LABELS_UZ[status].toLowerCase()}`
          : `Murojaat №${row.number} bo‘yicha HR javobi`,
        body: comment || STATUS_LABELS_UZ[status],
        telegramText: [head, comment ? clip(comment) : null, closed ? 'Murojaat qanday ko‘rib chiqilganini baholang:' : null]
          .filter(Boolean)
          .join('\n\n'),
        buttons: closed
          ? [[1, 2, 3, 4, 5].map((n) => ({ text: `${n}⭐`, callback_data: `fb:rt:${id}:${n}` }))]
          : [[{ text: '✍️ Javob yozish', callback_data: `fb:r:${id}` }]],
      });
    }
    return this.get(tenantId, id);
  }

  /** In-app notice plus a Telegram message with action buttons. */
  private async tellAuthor(
    row: { tenantId: string; id: string; authorUserId: string | null },
    msg: { title: string; body: string; telegramText: string; buttons: { text: string; callback_data: string }[][] },
  ) {
    if (!row.authorUserId) return;
    try {
      const got = await this.notifications.notifyUsers(row.tenantId, [row.authorUserId], {
        title: msg.title,
        body: preview(msg.body, 280),
        entity: 'feedback_reply',
        entityId: row.id,
        href: `/feedback/my?id=${row.id}`,
        telegram: false,
      });
      if (got.length) {
        await this.links.sendToUser(row.authorUserId, msg.telegramText, {
          tenantId: row.tenantId,
          buttons: msg.buttons,
        });
      }
    } catch (e) {
      this.logger.warn(`feedback author notify failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  async remove(tenantId: string, id: string) {
    await this.staffRowOrThrow(tenantId, id);
    await this.prisma.feedback.delete({ where: { id } });
    return { ok: true };
  }

  async staffUsers(tenantId: string) {
    return this.prisma.user.findMany({
      where: { tenantId, isActive: true, role: { in: STAFF_ROLES } },
      select: { id: true, fullName: true, role: true },
      orderBy: { fullName: 'asc' },
    });
  }

  async stats(tenantId: string, from?: string, to?: string) {
    const now = new Date();
    const gte = parseDateParam(from, new Date(now.getTime() - 90 * 24 * HOUR), 'from');
    const lte = parseDateParam(to, now, 'to');
    const base: Prisma.FeedbackWhereInput = { tenantId };
    const [rows, overdueNow, openNow] = await Promise.all([
      this.prisma.feedback.findMany({
        where: { ...base, createdAt: { gte, lte } },
        select: {
          type: true,
          status: true,
          channel: true,
          anonymous: true,
          createdAt: true,
          firstResponseAt: true,
          resolvedAt: true,
          rating: true,
          employee: { select: { division: { select: { id: true, name: true } } } },
        },
      }),
      this.prisma.feedback.count({
        where: {
          ...base,
          status: FeedbackStatus.new,
          firstResponseAt: null,
          createdAt: { lt: new Date(now.getTime() - FEEDBACK_SLA_HOURS * HOUR) },
        },
      }),
      this.prisma.feedback.count({
        where: { ...base, status: { in: [FeedbackStatus.new, FeedbackStatus.in_progress] } },
      }),
    ]);

    const tally = <K extends string>(keys: readonly K[], pick: (r: (typeof rows)[number]) => K) => {
      const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
      for (const r of rows) out[pick(r)] = (out[pick(r)] ?? 0) + 1;
      return out;
    };

    const responded = rows.filter((r) => r.firstResponseAt);
    const firstHours = responded.map((r) => (r.firstResponseAt!.getTime() - r.createdAt.getTime()) / HOUR);
    const resolveHours = rows
      .filter((r) => r.resolvedAt)
      .map((r) => (r.resolvedAt!.getTime() - r.createdAt.getTime()) / HOUR);
    const slaPool = rows.filter((r) => r.firstResponseAt || isOverdue(r, now));
    const slaMet = rows.filter(
      (r) => r.firstResponseAt && r.firstResponseAt.getTime() - r.createdAt.getTime() <= FEEDBACK_SLA_HOURS * HOUR,
    ).length;
    const ratings = rows.filter((r) => r.rating != null).map((r) => r.rating!);

    // Anonymous requests are left out so a small division cannot be traced back to a person.
    const byDivision = new Map<string, { name: string; total: number; complaints: number }>();
    for (const r of rows) {
      if (r.anonymous) continue;
      const d = r.employee?.division;
      const key = d?.id ?? 'none';
      const cur = byDivision.get(key) ?? { name: d?.name ?? 'Без подразделения', total: 0, complaints: 0 };
      cur.total += 1;
      if (r.type === 'complaint') cur.complaints += 1;
      byDivision.set(key, cur);
    }

    const byMonth = new Map<string, number>();
    for (const r of rows) {
      const k = r.createdAt.toISOString().slice(0, 7);
      byMonth.set(k, (byMonth.get(k) ?? 0) + 1);
    }

    return {
      from: gte,
      to: lte,
      slaHours: FEEDBACK_SLA_HOURS,
      total: rows.length,
      openNow,
      overdueNow,
      anonymous: rows.filter((r) => r.anonymous).length,
      byType: tally(FEEDBACK_TYPES, (r) => r.type),
      byStatus: tally(FEEDBACK_STATUSES, (r) => r.status),
      byChannel: tally(['app', 'web', 'telegram'] as const, (r) => r.channel as FeedbackChannel),
      avgFirstResponseHours: avg(firstHours),
      avgResolveHours: avg(resolveHours),
      slaPercent: slaPool.length ? Math.round((slaMet / slaPool.length) * 100) : null,
      rating: { avg: avg(ratings), count: ratings.length },
      byDivision: [...byDivision.values()].sort((a, b) => b.total - a.total).slice(0, 10),
      byMonth: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
      typeLabels: TYPE_LABELS_RU,
      typeLabelsUz: TYPE_LABELS_UZ,
    };
  }
}
