import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EmploymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TelegramBotClient, type InlineButton } from '../telegram/telegram-bot.client';
import { NewsService } from '../news/news.service';
import type { AuthUser } from '../auth/current-user.decorator';
import { runUnscoped } from '../common/data-scope';
import {
  BROADCAST_KIND_LABELS_RU,
  clip,
  normalizeAudience,
  withDescendants,
  type Audience,
  type BroadcastKind,
} from './feedback.constants';
import type { AudienceDto, CreateBroadcastDto } from './feedback.dto';

function metaOf(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fullName(e: { lastName?: string | null; firstName?: string | null; middleName?: string | null }) {
  return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
}

type Resolved = {
  employees: number;
  recipients: { userId: string; employeeId: string }[];
  withoutAccount: number;
  telegram: Map<string, string>;
};

@Injectable()
export class BroadcastsService {
  private readonly logger = new Logger(BroadcastsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly bot: TelegramBotClient,
    private readonly news: NewsService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  /**
   * Active employees in the audience (honouring the caller's branch scope) and their logins:
   * `users.meta.employeeId` first, then a matching e-mail — the rule the mobile app uses.
   */
  private async resolve(tenantId: string, audience: Audience): Promise<Resolved> {
    const empty: Resolved = { employees: 0, recipients: [], withoutAccount: 0, telegram: new Map() };
    if (!audience.all && !audience.positionIds.length && !audience.divisionIds.length) return empty;

    const where: Prisma.EmployeeWhereInput = { tenantId, status: EmploymentStatus.active };
    if (!audience.all) {
      const or: Prisma.EmployeeWhereInput[] = [];
      if (audience.positionIds.length) or.push({ positionId: { in: audience.positionIds } });
      if (audience.divisionIds.length) {
        const divisions = await this.prisma.division.findMany({
          where: { tenantId },
          select: { id: true, parentId: true },
        });
        or.push({ divisionId: { in: withDescendants(audience.divisionIds, divisions) } });
      }
      where.OR = or;
    }
    const employees = await this.prisma.employee.findMany({ where, select: { id: true, email: true } });
    if (!employees.length) return empty;

    const users = await this.prisma.user.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, email: true, meta: true, telegramLink: { select: { chatId: true } } },
    });
    const byEmployee = new Map<string, string>();
    const byEmail = new Map<string, string>();
    for (const u of users) {
      const linked = metaOf(u.meta).employeeId;
      if (typeof linked === 'string') byEmployee.set(linked, u.id);
      byEmail.set(u.email.toLowerCase(), u.id);
    }
    const chatOf = new Map(users.filter((u) => u.telegramLink).map((u) => [u.id, u.telegramLink!.chatId]));

    const recipients: Resolved['recipients'] = [];
    const seen = new Set<string>();
    let withoutAccount = 0;
    for (const e of employees) {
      const userId = byEmployee.get(e.id) ?? (e.email ? byEmail.get(e.email.trim().toLowerCase()) : undefined);
      if (!userId) {
        withoutAccount += 1;
        continue;
      }
      if (seen.has(userId)) continue;
      seen.add(userId);
      recipients.push({ userId, employeeId: e.id });
    }
    const telegram = new Map<string, string>();
    for (const r of recipients) {
      const chat = chatOf.get(r.userId);
      if (chat) telegram.set(r.userId, chat);
    }
    return { employees: employees.length, recipients, withoutAccount, telegram };
  }

  async preview(tenantId: string, dto: AudienceDto) {
    const r = await this.resolve(tenantId, normalizeAudience(dto));
    return {
      employees: r.employees,
      recipients: r.recipients.length,
      withoutAccount: r.withoutAccount,
      telegram: r.telegram.size,
    };
  }

  private telegramText(b: { kind: string; title: string; body: string; requireAck: boolean }, reminder = false) {
    const head = b.kind === 'decision' ? '📌 <b>Qaror / buyruq</b>' : '📢 <b>Yangilik</b>';
    return clip(
      [
        reminder ? '🔔 <i>Eslatma</i>' : null,
        head,
        `<b>${escapeHtml(b.title)}</b>`,
        escapeHtml(b.body),
        b.requireAck ? '<i>Tanishib chiqqaningizni tasdiqlang.</i>' : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
  }

  private ackButtons(id: string): InlineButton[][] {
    return [[{ text: '✅ Tanishdim', callback_data: `bc:a:${id}` }]];
  }

  /** Telegram fan-out runs after the response; Bot API allows ~30 messages per second. */
  private async sendTelegram(
    tenantId: string,
    broadcast: { id: string; kind: string; title: string; body: string; requireAck: boolean },
    chats: { userId: string; chatId: string }[],
    reminder = false,
  ) {
    const text = this.telegramText(broadcast, reminder);
    const buttons = broadcast.requireAck ? this.ackButtons(broadcast.id) : undefined;
    const sentTo: string[] = [];
    for (const c of chats) {
      const id = await this.bot.sendMessage(c.chatId, text, { tenantId, html: true, buttons });
      if (id) sentTo.push(c.userId);
      await new Promise((r) => setTimeout(r, 40));
    }
    if (sentTo.length) {
      await this.prisma.broadcastRecipient.updateMany({
        where: { broadcastId: broadcast.id, userId: { in: sentTo } },
        data: { telegramSent: true },
      });
    }
    const telegramCount = await this.prisma.broadcastRecipient.count({
      where: { broadcastId: broadcast.id, telegramSent: true },
    });
    await this.prisma.broadcast.update({ where: { id: broadcast.id }, data: { telegramCount } });
  }

  async create(tenantId: string, author: AuthUser, dto: CreateBroadcastDto) {
    const audience = normalizeAudience(dto.audience);
    if (!audience.all && !audience.positionIds.length && !audience.divisionIds.length) {
      throw new BadRequestException('Выберите получателей: всех, должности или подразделения');
    }
    const resolved = await this.resolve(tenantId, audience);
    if (!resolved.recipients.length) {
      throw new BadRequestException('Среди выбранных нет сотрудников с учётной записью — рассылку некому получить');
    }
    const kind: BroadcastKind = dto.kind ?? 'news';
    const title = dto.title.trim();
    const body = dto.body.trim();
    const telegram = dto.telegram !== false;
    const requireAck = Boolean(dto.requireAck);

    const broadcast = await this.prisma.broadcast.create({
      data: {
        tenantId,
        kind,
        title,
        body,
        audience: audience as unknown as Prisma.InputJsonValue,
        telegram,
        requireAck,
        authorUserId: author.userId,
        recipientCount: resolved.recipients.length,
        recipients: { createMany: { data: resolved.recipients } },
      },
    });

    await this.notifications.notifyUsers(
      tenantId,
      resolved.recipients.map((r) => r.userId),
      {
        title: `${kind === 'decision' ? '📌' : '📢'} ${title}`,
        body: body.length > 280 ? `${body.slice(0, 279)}…` : body,
        entity: 'broadcast',
        entityId: broadcast.id,
        href: '/broadcasts/inbox',
        telegram: false,
      },
    );

    if (dto.publishToNews) {
      const html = body
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
        .join('');
      await this.news
        .create(tenantId, { title, message: html, sendToAll: false, authorName: author.email })
        .catch((e) => this.logger.warn(`publish to news failed: ${e instanceof Error ? e.message : e}`));
    }

    if (telegram && resolved.telegram.size) {
      const chats = [...resolved.telegram].map(([userId, chatId]) => ({ userId, chatId }));
      void this.sendTelegram(tenantId, broadcast, chats).catch((e) =>
        this.logger.warn(`broadcast telegram failed: ${e instanceof Error ? e.message : e}`),
      );
    }

    return {
      id: broadcast.id,
      recipients: resolved.recipients.length,
      withoutAccount: resolved.withoutAccount,
      telegramQueued: telegram ? resolved.telegram.size : 0,
    };
  }

  private async audienceLabels(tenantId: string, audiences: Audience[]) {
    const positionIds = [...new Set(audiences.flatMap((a) => a.positionIds))];
    const divisionIds = [...new Set(audiences.flatMap((a) => a.divisionIds))];
    const [positions, divisions] = await Promise.all([
      this.prisma.position.findMany({ where: { tenantId, id: { in: positionIds } }, select: { id: true, name: true } }),
      this.prisma.division.findMany({ where: { tenantId, id: { in: divisionIds } }, select: { id: true, name: true } }),
    ]);
    const pos = new Map<string, string>(positions.map((p) => [p.id, p.name]));
    const div = new Map<string, string>(divisions.map((d) => [d.id, d.name]));
    return (a: Audience) =>
      a.all
        ? ['Все сотрудники']
        : [
            ...a.positionIds.map((id) => `Должность: ${pos.get(id) ?? '—'}`),
            ...a.divisionIds.map((id) => `Подразделение: ${div.get(id) ?? '—'}`),
          ];
  }

  async list(tenantId: string) {
    const rows = await this.prisma.broadcast.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { author: { select: { fullName: true } } },
    });
    const ids = rows.map((r) => r.id);
    const countBy = async (where: Prisma.BroadcastRecipientWhereInput) => {
      if (!ids.length) return new Map<string, number>();
      const groups = await this.prisma.broadcastRecipient.groupBy({
        by: ['broadcastId'],
        where: { broadcastId: { in: ids }, ...where },
        _count: { _all: true },
      });
      return new Map(groups.map((g) => [g.broadcastId, g._count._all]));
    };
    const [readOf, ackOf] = await Promise.all([
      countBy({ readAt: { not: null } }),
      countBy({ ackAt: { not: null } }),
    ]);
    const audiences = rows.map((r) => normalizeAudience(r.audience));
    const label = await this.audienceLabels(tenantId, audiences);
    return rows.map((r, i) => ({
      id: r.id,
      kind: r.kind,
      kindLabel: BROADCAST_KIND_LABELS_RU[r.kind as BroadcastKind] ?? r.kind,
      title: r.title,
      body: r.body,
      audience: audiences[i],
      audienceLabels: label(audiences[i]),
      telegram: r.telegram,
      requireAck: r.requireAck,
      author: r.author?.fullName ?? null,
      createdAt: r.createdAt,
      recipients: r.recipientCount,
      telegramSent: r.telegramCount,
      read: readOf.get(r.id) ?? 0,
      acked: ackOf.get(r.id) ?? 0,
    }));
  }

  async get(tenantId: string, id: string) {
    const row = await this.prisma.broadcast.findFirst({
      where: { id, tenantId },
      include: { author: { select: { fullName: true } } },
    });
    if (!row) throw new NotFoundException('Рассылка не найдена');
    const recipients = await this.prisma.broadcastRecipient.findMany({
      where: { broadcastId: id },
      include: {
        user: { select: { fullName: true } },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            tabNumber: true,
            position: { select: { name: true } },
            division: { select: { name: true } },
          },
        },
      },
    });
    const audience = normalizeAudience(row.audience);
    const label = await this.audienceLabels(tenantId, [audience]);
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      audienceLabels: label(audience),
      telegram: row.telegram,
      requireAck: row.requireAck,
      author: row.author?.fullName ?? null,
      createdAt: row.createdAt,
      recipients: recipients
        .map((r) => ({
          userId: r.userId,
          employeeId: r.employeeId,
          name: r.employee ? fullName(r.employee) : r.user.fullName,
          tabNumber: r.employee?.tabNumber ?? null,
          position: r.employee?.position?.name ?? null,
          division: r.employee?.division?.name ?? null,
          telegramSent: r.telegramSent,
          readAt: r.readAt,
          ackAt: r.ackAt,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    };
  }

  /** Re-sends to everyone who has not acknowledged (or, without acknowledgement, not opened) it yet. */
  async remind(tenantId: string, id: string) {
    const row = await this.prisma.broadcast.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Рассылка не найдена');
    const pending = await this.prisma.broadcastRecipient.findMany({
      where: { broadcastId: id, ...(row.requireAck ? { ackAt: null } : { readAt: null }) },
      select: { userId: true, user: { select: { telegramLink: { select: { chatId: true } } } } },
    });
    if (!pending.length) return { reminded: 0, telegram: 0 };
    await this.notifications.notifyUsers(
      tenantId,
      pending.map((p) => p.userId),
      {
        title: `🔔 Eslatma: ${row.title}`,
        body: row.requireAck ? 'Tanishib chiqqaningizni tasdiqlang' : row.body.slice(0, 280),
        entity: 'broadcast',
        entityId: row.id,
        href: '/broadcasts/inbox',
        telegram: false,
      },
    );
    const chats = row.telegram
      ? pending.filter((p) => p.user.telegramLink).map((p) => ({ userId: p.userId, chatId: p.user.telegramLink!.chatId }))
      : [];
    if (chats.length) {
      void this.sendTelegram(tenantId, row, chats, true).catch((e) =>
        this.logger.warn(`broadcast reminder failed: ${e instanceof Error ? e.message : e}`),
      );
    }
    return { reminded: pending.length, telegram: chats.length };
  }

  async remove(tenantId: string, id: string) {
    const row = await this.prisma.broadcast.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!row) throw new NotFoundException('Рассылка не найдена');
    await this.prisma.broadcast.delete({ where: { id } });
    return { ok: true };
  }

  // ───────────────────────── recipient side ─────────────────────────

  mine(userId: string) {
    return runUnscoped(() => this.mineUnscoped(userId));
  }

  private async mineUnscoped(userId: string) {
    const rows = await this.prisma.broadcastRecipient.findMany({
      where: { userId },
      orderBy: { broadcast: { createdAt: 'desc' } },
      take: 100,
      include: { broadcast: { include: { author: { select: { fullName: true } } } } },
    });
    return rows.map((r) => ({
      id: r.broadcastId,
      kind: r.broadcast.kind,
      title: r.broadcast.title,
      body: r.broadcast.body,
      requireAck: r.broadcast.requireAck,
      author: r.broadcast.author?.fullName ?? null,
      createdAt: r.broadcast.createdAt,
      readAt: r.readAt,
      ackAt: r.ackAt,
    }));
  }

  markRead(userId: string, ids: string[]) {
    return runUnscoped(() => this.markReadUnscoped(userId, ids));
  }

  private async markReadUnscoped(userId: string, ids: string[]) {
    if (!ids.length) return { updated: 0 };
    const res = await this.prisma.broadcastRecipient.updateMany({
      where: { userId, broadcastId: { in: ids }, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: res.count };
  }

  ack(userIds: string[], broadcastId: string) {
    return runUnscoped(() => this.ackUnscoped(userIds, broadcastId));
  }

  private async ackUnscoped(userIds: string[], broadcastId: string) {
    const now = new Date();
    await this.prisma.broadcastRecipient.updateMany({
      where: { broadcastId, userId: { in: userIds }, readAt: null },
      data: { readAt: now },
    });
    const res = await this.prisma.broadcastRecipient.updateMany({
      where: { broadcastId, userId: { in: userIds }, ackAt: null },
      data: { ackAt: now },
    });
    const exists = await this.prisma.broadcastRecipient.count({ where: { broadcastId, userId: { in: userIds } } });
    if (!exists) throw new NotFoundException('Xabar topilmadi');
    return { ok: true, already: res.count === 0 };
  }

  /** `bc:a:<id>` button in Telegram: acknowledges for every account linked to this chat user. */
  async ackFromTelegram(telegramUserId: string, broadcastId: string) {
    const links = await this.prisma.telegramLink.findMany({
      where: { telegramUserId },
      select: { userId: true, user: { select: { tenantId: true } } },
    });
    if (!links.length) return { text: 'Akkaunt ulanmagan', tenantId: null as string | null };
    try {
      const res = await this.ack(
        links.map((l) => l.userId),
        broadcastId,
      );
      return { text: res.already ? 'Avval tasdiqlangan' : 'Rahmat, tasdiqlandi ✅', tenantId: links[0].user.tenantId };
    } catch {
      return { text: 'Xabar topilmadi', tenantId: links[0].user.tenantId };
    }
  }
}
