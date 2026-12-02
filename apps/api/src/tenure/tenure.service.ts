import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type EmploymentStatus } from '@prisma/client';
import { workDateOnly } from '../attendance/attendance-day';
import type { AuthUser } from '../auth/current-user.decorator';
import { runUnscoped } from '../common/data-scope';
import { MeService } from '../me/me.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { BitrixApi, aggregateTasks, matchUsers, normalizeWebhook, webhookPortal, type BitrixUser } from './bitrix';
import { redactBitrixDirectory, tenurePageAllowed, type MyAccess } from './tenure-access';
import {
  BAND_LABELS,
  REASON_LABELS,
  TENURE_STAGES,
  addDays,
  addMonths,
  anniversaryYears,
  evaluateRaise,
  formatYmd,
  mergeRaiseSettings,
  roundSalary,
  stageEnd,
  stageTimeline,
  tenureSnapshot,
  type RaiseResult,
  type RaiseSettings,
} from './tenure.logic';
import type { AcceptRecommendationDto, PostponeRecommendationDto } from './tenure.dto';

const BITRIX_SYS = 'bitrix24';
const SETTINGS_KEY = 'tenureRaise';
const OPEN_STATUSES = ['pending', 'postponed'];

const employeeSelect = {
  id: true,
  tabNumber: true,
  firstName: true,
  lastName: true,
  middleName: true,
  status: true,
  hiredAt: true,
  dismissedAt: true,
  baseSalary: true,
  email: true,
  phone: true,
  division: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  bitrixLink: true,
} satisfies Prisma.EmployeeSelect;

type EmployeeRow = Prisma.EmployeeGetPayload<{ select: typeof employeeSelect }>;

type Metrics = {
  attendance: Map<string, { worked: number; late: number }>;
  incidents: Map<string, number>;
  lastRaise: Map<string, Date>;
};

function fullName(e: { lastName: string; firstName: string; middleName?: string | null }) {
  return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ').trim();
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
}

const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const money = (v: Prisma.Decimal | number | null | undefined) => (v == null ? null : Number(v));

@Injectable()
export class TenureService {
  private readonly logger = new Logger(TenureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly me: MeService,
    private readonly settings: SettingsService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  /** Same /tenure page grant the web sidebar uses. */
  async requireTenurePage(tenantId: string, user: AuthUser): Promise<MyAccess> {
    let access: MyAccess;
    try {
      access = await this.settings.getMyAccess(tenantId, user);
    } catch (e) {
      this.logger.warn(`Tenure access check failed: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Не удалось проверить права доступа. Повторите позже.');
    }
    if (!tenurePageAllowed(access)) {
      throw new ForbiddenException('Нет доступа к разделу «Выслуга лет»');
    }
    return access;
  }

  today() {
    return workDateOnly(new Date());
  }

  // ───────────────────────── settings ─────────────────────────

  async getSettings(tenantId: string): Promise<RaiseSettings> {
    const row = await this.prisma.tenantSetting.findUnique({ where: { tenantId }, select: { extras: true } });
    return mergeRaiseSettings(asObj(row?.extras)[SETTINGS_KEY]);
  }

  async updateSettings(tenantId: string, patch: Record<string, unknown>) {
    let row = await this.prisma.tenantSetting.findUnique({ where: { tenantId } });
    if (!row) {
      const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) throw new NotFoundException('Tenant not found');
      row = await this.prisma.tenantSetting.create({ data: { tenantId, orgName: tenant.name, legalName: tenant.name } });
    }
    const extras = asObj(row.extras);
    const next = mergeRaiseSettings({ ...mergeRaiseSettings(extras[SETTINGS_KEY]), ...patch });
    extras[SETTINGS_KEY] = next;
    await this.prisma.tenantSetting.update({
      where: { tenantId },
      data: { extras: extras as Prisma.InputJsonValue },
    });
    return next;
  }

  // ───────────────────────── metrics ─────────────────────────

  private async metrics(tenantId: string, ids: string[], from: Date, to: Date): Promise<Metrics> {
    if (!ids.length) return { attendance: new Map(), incidents: new Map(), lastRaise: new Map() };
    const [days, incidents, raises] = await Promise.all([
      this.prisma.attendanceDay.groupBy({
        by: ['employeeId', 'status'],
        where: { tenantId, employeeId: { in: ids }, workDate: { gte: from, lte: to }, status: { in: ['on_time', 'late'] } },
        _count: { _all: true },
      }),
      this.prisma.incident.groupBy({
        by: ['employeeId'],
        where: { tenantId, employeeId: { in: ids }, occurredAt: { gte: from } },
        _count: { _all: true },
      }),
      this.prisma.wageChange.groupBy({
        by: ['employeeId'],
        where: { tenantId, employeeId: { in: ids }, status: 'posted' },
        _max: { effectiveAt: true },
      }),
    ]);
    const attendance = new Map<string, { worked: number; late: number }>();
    for (const d of days) {
      const a = attendance.get(d.employeeId) ?? { worked: 0, late: 0 };
      a.worked += d._count._all;
      if (d.status === 'late') a.late += d._count._all;
      attendance.set(d.employeeId, a);
    }
    return {
      attendance,
      incidents: new Map(incidents.filter((i) => i.employeeId).map((i) => [i.employeeId as string, i._count._all])),
      lastRaise: new Map(raises.filter((r) => r._max.effectiveAt).map((r) => [r.employeeId, r._max.effectiveAt as Date])),
    };
  }

  private evaluate(e: EmployeeRow, m: Metrics, s: RaiseSettings, asOf: Date): RaiseResult | null {
    if (!e.hiredAt || e.status === 'dismissed') return null;
    const link = e.bitrixLink;
    return evaluateRaise(
      {
        hiredAt: e.hiredAt,
        asOf,
        lastRaiseAt: m.lastRaise.get(e.id) ?? null,
        baseSalary: money(e.baseSalary),
        bitrix:
          link && link.syncedAt
            ? { total: link.tasksTotal, done: link.tasksDone, doneOnTime: link.tasksDoneOnTime, overdue: link.tasksOverdue }
            : null,
        attendance: m.attendance.get(e.id) ?? null,
        incidents: m.incidents.get(e.id) ?? 0,
      },
      s,
    );
  }

  private raiseView(r: RaiseResult | null) {
    if (!r) return null;
    return {
      eligible: r.eligible,
      reason: r.reason,
      reasonLabel: r.reason ? REASON_LABELS[r.reason] ?? r.reason : null,
      milestoneKey: r.milestone?.key ?? null,
      milestoneMonths: r.milestone?.months ?? null,
      score: r.score,
      band: r.band,
      bandLabel: r.band ? BAND_LABELS[r.band] : null,
      lowData: r.lowData,
      basePercent: r.basePercent,
      percent: r.percent,
      recommendedSalary: r.recommendedSalary,
      nextReviewAt: r.nextReviewAt,
      monthsSinceRaise: r.monthsSinceRaise,
      factors: r.factors,
    };
  }

  // ───────────────────────── overview ─────────────────────────

  async overview(
    tenantId: string,
    opts: { dismissed?: boolean; divisionId?: string; positionId?: string; q?: string },
  ) {
    const asOf = this.today();
    const s = await this.getSettings(tenantId);
    const status: Prisma.EmployeeWhereInput['status'] = opts.dismissed ? 'dismissed' : { not: 'dismissed' as EmploymentStatus };
    const q = opts.q?.trim();
    const where: Prisma.EmployeeWhereInput = {
      tenantId,
      status,
      ...(opts.divisionId ? { divisionId: opts.divisionId } : {}),
      ...(opts.positionId ? { positionId: opts.positionId } : {}),
      ...(q
        ? {
            OR: [
              { lastName: { contains: q, mode: 'insensitive' } },
              { firstName: { contains: q, mode: 'insensitive' } },
              { middleName: { contains: q, mode: 'insensitive' } },
              { tabNumber: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const employees = await this.prisma.employee.findMany({
      where,
      select: employeeSelect,
      orderBy: [{ hiredAt: 'asc' }, { lastName: 'asc' }],
      take: 5000,
    });
    const withDate = employees.filter((e) => e.hiredAt);
    const from = addMonths(asOf, -s.lookbackMonths);
    const m = await this.metrics(
      tenantId,
      withDate.map((e) => e.id),
      from,
      asOf,
    );
    const recs = await this.prisma.salaryRecommendation.findMany({
      where: { tenantId, employeeId: { in: withDate.map((e) => e.id) }, status: { in: OPEN_STATUSES } },
      select: { id: true, employeeId: true, status: true, percent: true, recommendedSalary: true, postponedUntil: true },
    });
    const recBy = new Map(recs.map((r) => [r.employeeId, r]));
    const integration = await this.bitrixRow(tenantId);

    const counts = new Map<string, number>();
    const rows = withDate.map((e) => {
      const hiredAt = e.hiredAt as Date;
      const to = opts.dismissed ? (e.dismissedAt ?? asOf) : asOf;
      const snap = tenureSnapshot(hiredAt, to < hiredAt ? hiredAt : to);
      counts.set(snap.stage.key, (counts.get(snap.stage.key) ?? 0) + 1);
      const rec = recBy.get(e.id);
      const link = e.bitrixLink;
      return {
        id: e.id,
        name: fullName(e),
        tabNumber: e.tabNumber,
        division: e.division?.name ?? null,
        position: e.position?.name ?? null,
        status: e.status,
        hiredAt: ymd(hiredAt),
        dismissedAt: ymd(e.dismissedAt),
        totalDays: snap.duration.totalDays,
        duration: snap.duration,
        durationLabel: formatYmd(snap.duration),
        stage: snap.stage.key,
        stageProgress: snap.stageProgress,
        next: opts.dismissed || !snap.next
          ? null
          : { stage: snap.next.stage.key, title: snap.next.stage.title, date: snap.next.date, daysLeft: snap.next.daysLeft },
        baseSalary: money(e.baseSalary),
        lastRaiseAt: ymd(m.lastRaise.get(e.id)),
        bitrix: link
          ? {
              name: link.bitrixName,
              matchedBy: link.matchedBy,
              total: link.tasksTotal,
              done: link.tasksDone,
              doneOnTime: link.tasksDoneOnTime,
              overdue: link.tasksOverdue,
              syncedAt: link.syncedAt,
            }
          : null,
        raise: this.raiseView(this.evaluate(e, m, s, asOf)),
        recommendation: rec
          ? {
              id: rec.id,
              status: rec.status,
              percent: Number(rec.percent),
              recommendedSalary: money(rec.recommendedSalary),
              postponedUntil: ymd(rec.postponedUntil),
            }
          : null,
      };
    });
    const total = rows.length;
    return {
      asOf: ymd(asOf),
      total,
      noHireDate: employees.length - withDate.length,
      stages: TENURE_STAGES.map((st) => {
        const count = counts.get(st.key) ?? 0;
        return {
          key: st.key,
          label: st.label,
          title: st.title,
          color: st.color,
          count,
          percent: total ? Math.round((count / total) * 100) : 0,
        };
      }),
      rows,
      bitrixConnected: Boolean(asObj(integration?.config).webhook) && integration?.isActive !== false,
      lookbackMonths: s.lookbackMonths,
      pendingRecommendations: await this.prisma.salaryRecommendation.count({ where: { tenantId, status: 'pending' } }),
    };
  }

  async employeeDetail(tenantId: string, employeeId: string) {
    const e = await this.prisma.employee.findFirst({ where: { tenantId, id: employeeId }, select: employeeSelect });
    if (!e) throw new NotFoundException('Сотрудник не найден');
    const asOf = this.today();
    const s = await this.getSettings(tenantId);
    const m = await this.metrics(tenantId, [e.id], addMonths(asOf, -s.lookbackMonths), asOf);
    const [wageChanges, recommendations] = await Promise.all([
      this.prisma.wageChange.findMany({
        where: { tenantId, employeeId },
        orderBy: { effectiveAt: 'desc' },
        take: 30,
        select: { id: true, status: true, oldAmount: true, newAmount: true, effectiveAt: true, reason: true },
      }),
      this.prisma.salaryRecommendation.findMany({
        where: { tenantId, employeeId },
        orderBy: { createdAt: 'desc' },
        include: { decidedBy: { select: { fullName: true } } },
      }),
    ]);
    const to = e.status === 'dismissed' ? (e.dismissedAt ?? asOf) : asOf;
    const snap = e.hiredAt ? tenureSnapshot(e.hiredAt, to < e.hiredAt ? e.hiredAt : to) : null;
    return {
      id: e.id,
      name: fullName(e),
      tabNumber: e.tabNumber,
      division: e.division?.name ?? null,
      position: e.position?.name ?? null,
      status: e.status,
      hiredAt: ymd(e.hiredAt),
      dismissedAt: ymd(e.dismissedAt),
      durationLabel: snap ? formatYmd(snap.duration) : null,
      duration: snap?.duration ?? null,
      stage: snap?.stage.key ?? null,
      timeline: e.hiredAt ? stageTimeline(e.hiredAt, to) : [],
      baseSalary: money(e.baseSalary),
      lastRaiseAt: ymd(m.lastRaise.get(e.id)),
      attendance: m.attendance.get(e.id) ?? null,
      incidents: m.incidents.get(e.id) ?? 0,
      lookbackMonths: s.lookbackMonths,
      bitrix: e.bitrixLink,
      raise: this.raiseView(this.evaluate(e, m, s, asOf)),
      wageChanges: wageChanges.map((w) => ({
        ...w,
        oldAmount: money(w.oldAmount),
        newAmount: money(w.newAmount),
        effectiveAt: ymd(w.effectiveAt),
      })),
      recommendations: recommendations.map((r) => this.recView(r)),
    };
  }

  // ───────────────────────── recommendations ─────────────────────────

  private recView(
    r: Prisma.SalaryRecommendationGetPayload<{ include: { decidedBy: { select: { fullName: true } } } }>,
  ) {
    return {
      id: r.id,
      milestoneKey: r.milestoneKey,
      milestoneMonths: r.milestoneMonths,
      tenureMonths: r.tenureMonths,
      basePercent: Number(r.basePercent),
      score: r.score,
      percent: Number(r.percent),
      baseSalary: money(r.baseSalary),
      recommendedSalary: money(r.recommendedSalary),
      factors: r.factors,
      status: r.status,
      postponedUntil: ymd(r.postponedUntil),
      wageChangeId: r.wageChangeId,
      decidedBy: r.decidedBy?.fullName ?? null,
      decidedAt: r.decidedAt,
      note: r.note,
      createdAt: r.createdAt,
    };
  }

  async recommendations(tenantId: string, status = 'pending') {
    const rows = await this.prisma.salaryRecommendation.findMany({
      where: { tenantId, ...(status === 'all' ? {} : { status }) },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
      include: {
        decidedBy: { select: { fullName: true } },
        employee: { select: employeeSelect },
        wageChange: { select: { id: true, status: true, newAmount: true, effectiveAt: true } },
      },
    });
    const counts = await this.prisma.salaryRecommendation.groupBy({
      by: ['status'],
      where: { tenantId },
      _count: { _all: true },
    });
    return {
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      items: rows.map((r) => ({
        ...this.recView(r),
        employee: {
          id: r.employee.id,
          name: fullName(r.employee),
          tabNumber: r.employee.tabNumber,
          division: r.employee.division?.name ?? null,
          position: r.employee.position?.name ?? null,
          hiredAt: ymd(r.employee.hiredAt),
          currentSalary: money(r.employee.baseSalary),
          durationLabel: r.employee.hiredAt ? formatYmd(tenureSnapshot(r.employee.hiredAt, this.today()).duration) : null,
        },
        wageChange: r.wageChange
          ? { ...r.wageChange, newAmount: money(r.wageChange.newAmount), effectiveAt: ymd(r.wageChange.effectiveAt) }
          : null,
      })),
    };
  }

  /** Creates suggestions for newly eligible employees, refreshes open ones, expires covered ones. */
  async recalculate(tenantId: string, opts: { notify?: boolean } = {}) {
    const asOf = this.today();
    const s = await this.getSettings(tenantId);
    const employees = await this.prisma.employee.findMany({
      where: { tenantId, status: { not: 'dismissed' }, hiredAt: { not: null } },
      select: employeeSelect,
      take: 10_000,
    });
    const m = await this.metrics(
      tenantId,
      employees.map((e) => e.id),
      addMonths(asOf, -s.lookbackMonths),
      asOf,
    );
    const open = await this.prisma.salaryRecommendation.findMany({
      where: { tenantId, status: { in: OPEN_STATUSES } },
    });
    const existing = await this.prisma.salaryRecommendation.findMany({
      where: { tenantId },
      select: { employeeId: true, milestoneKey: true },
    });
    const seen = new Set(existing.map((r) => `${r.employeeId}:${r.milestoneKey}`));
    const openBy = new Map(open.map((r) => [`${r.employeeId}:${r.milestoneKey}`, r]));
    let created = 0;
    let updated = 0;
    let expired = 0;
    const touched = new Set<string>();

    for (const e of employees) {
      const r = this.evaluate(e, m, s, asOf);
      if (!r?.milestone) continue;
      const key = `${e.id}:${r.milestone.key}`;
      const data = {
        milestoneMonths: r.milestone.months,
        tenureMonths: r.tenureMonths,
        basePercent: r.basePercent,
        score: r.score,
        percent: r.percent,
        baseSalary: money(e.baseSalary),
        recommendedSalary: r.recommendedSalary,
        factors: { factors: r.factors, band: r.band, lowData: r.lowData } as unknown as Prisma.InputJsonValue,
      };
      const cur = openBy.get(key);
      if (cur) {
        touched.add(cur.id);
        if (!r.eligible) continue;
        const wake = cur.status === 'postponed' && cur.postponedUntil && cur.postponedUntil <= asOf;
        await this.prisma.salaryRecommendation.update({
          where: { id: cur.id },
          data: { ...data, ...(wake ? { status: 'pending', postponedUntil: null } : {}) },
        });
        if (cur.status === 'pending' || wake) updated += 1;
        continue;
      }
      if (!r.eligible || seen.has(key)) continue;
      await this.prisma.salaryRecommendation.create({
        data: { tenantId, employeeId: e.id, milestoneKey: r.milestone.key, ...data },
      });
      created += 1;
    }

    // Open suggestions for an older milestone, a dismissed employee or one already raised.
    for (const r of open) {
      if (touched.has(r.id)) continue;
      await this.prisma.salaryRecommendation.update({
        where: { id: r.id },
        data: { status: 'expired', note: r.note ?? 'Неактуально: повышение проведено, сотрудник уволен или наступил следующий этап' },
      });
      expired += 1;
    }

    if (created && opts.notify !== false) {
      await this.notifications.notifyAssigneeOrHr(tenantId, null, {
        title: `Новые рекомендации по повышению оклада: ${created}`,
        body: 'Выслуга лет: сотрудники достигли срока пересмотра оклада',
        entity: 'salary-recommendation',
        href: '/tenure?tab=raises',
      });
    }
    return { created, updated, expired };
  }

  private async openRec(tenantId: string, id: string) {
    const rec = await this.prisma.salaryRecommendation.findFirst({ where: { tenantId, id } });
    if (!rec) throw new NotFoundException('Рекомендация не найдена');
    if (!OPEN_STATUSES.includes(rec.status)) throw new BadRequestException('Рекомендация уже обработана');
    return rec;
  }

  async accept(tenantId: string, user: AuthUser, id: string, dto: AcceptRecommendationDto) {
    const rec = await this.openRec(tenantId, id);
    const emp = await this.prisma.employee.findFirst({
      where: { tenantId, id: rec.employeeId },
      select: { id: true, baseSalary: true, status: true },
    });
    if (!emp) throw new NotFoundException('Сотрудник не найден');
    if (emp.status === 'dismissed') throw new BadRequestException('Сотрудник уволен');
    const s = await this.getSettings(tenantId);
    const current = money(emp.baseSalary);
    const percent = dto.percent ?? Number(rec.percent);
    const newAmount =
      dto.newAmount ?? (current && current > 0 ? roundSalary(current * (1 + percent / 100), s.roundTo) : null);
    if (!newAmount || newAmount <= 0) {
      throw new BadRequestException('У сотрудника не указан текущий оклад — введите новый оклад вручную');
    }
    const effectiveAt = dto.effectiveAt
      ? new Date(`${dto.effectiveAt.slice(0, 10)}T00:00:00.000Z`)
      : new Date(Date.UTC(this.today().getUTCFullYear(), this.today().getUTCMonth() + 1, 1));
    const years = Math.floor(rec.milestoneMonths / 12);
    const reason = `Выслуга лет: ${years ? `${years} ${years === 1 ? 'год' : years < 5 ? 'года' : 'лет'}` : `${rec.milestoneMonths} мес.`} в компании (рекомендация +${percent}%)`;
    const result = await this.prisma.$transaction(async (tx) => {
      const wc = await tx.wageChange.create({
        data: {
          tenantId,
          employeeId: rec.employeeId,
          oldAmount: current,
          newAmount,
          effectiveAt,
          reason: dto.note?.trim() ? `${reason}. ${dto.note.trim()}` : reason,
        },
      });
      await tx.salaryRecommendation.update({
        where: { id },
        data: {
          status: 'accepted',
          wageChangeId: wc.id,
          decidedByUserId: user.userId,
          decidedAt: new Date(),
          note: dto.note?.trim() || null,
          ...(dto.percent != null ? { percent: dto.percent } : {}),
          recommendedSalary: newAmount,
        },
      });
      return wc;
    });
    return { ok: true, wageChangeId: result.id, newAmount, effectiveAt: ymd(effectiveAt) };
  }

  async reject(tenantId: string, user: AuthUser, id: string, note?: string) {
    await this.openRec(tenantId, id);
    await this.prisma.salaryRecommendation.update({
      where: { id },
      data: { status: 'rejected', decidedByUserId: user.userId, decidedAt: new Date(), note: note?.trim() || null },
    });
    return { ok: true };
  }

  async postpone(tenantId: string, user: AuthUser, id: string, dto: PostponeRecommendationDto) {
    await this.openRec(tenantId, id);
    const until = new Date(`${dto.until.slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(until.getTime()) || until <= this.today()) {
      throw new BadRequestException('Дата должна быть в будущем');
    }
    await this.prisma.salaryRecommendation.update({
      where: { id },
      data: {
        status: 'postponed',
        postponedUntil: until,
        decidedByUserId: user.userId,
        decidedAt: new Date(),
        note: dto.note?.trim() || null,
      },
    });
    return { ok: true };
  }

  // ───────────────────────── Bitrix24 ─────────────────────────

  private bitrixRow(tenantId: string) {
    return this.prisma.externalIntegration.findFirst({
      where: { tenantId, config: { path: ['sys'], equals: BITRIX_SYS } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private async saveBitrix(tenantId: string, patch: Record<string, unknown>, extra: { isActive?: boolean; lastSyncAt?: Date } = {}) {
    const row = await this.bitrixRow(tenantId);
    const config = { ...asObj(row?.config), ...patch, sys: BITRIX_SYS } as Prisma.InputJsonValue;
    if (row) {
      return this.prisma.externalIntegration.update({ where: { id: row.id }, data: { config, ...extra } });
    }
    return this.prisma.externalIntegration.create({
      data: { tenantId, type: 'custom', name: 'Bitrix24', config, isActive: extra.isActive ?? true, lastSyncAt: extra.lastSyncAt },
    });
  }

  async bitrixStatus(tenantId: string) {
    const row = await this.bitrixRow(tenantId);
    const c = asObj(row?.config);
    const webhook = typeof c.webhook === 'string' ? c.webhook : null;
    const links = await this.prisma.bitrixUserLink.findMany({
      where: { tenantId },
      select: { employeeId: true, bitrixUserId: true, bitrixName: true, matchedBy: true, tasksTotal: true },
    });
    const employees = await this.prisma.employee.findMany({
      where: { tenantId, status: { not: 'dismissed' } },
      select: { id: true, lastName: true, firstName: true, middleName: true, tabNumber: true, email: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 5000,
    });
    const linkBy = new Map(links.map((l) => [l.employeeId, l]));
    const byMethod: Record<string, number> = {};
    for (const l of links) byMethod[l.matchedBy] = (byMethod[l.matchedBy] ?? 0) + 1;
    const users = Array.isArray(c.users) ? (c.users as { id: string; name: string; email: string | null }[]) : [];
    const payload = {
      configured: Boolean(webhook),
      portal: webhookPortal(webhook),
      portalUser: typeof c.portalUser === 'string' ? c.portalUser : null,
      isActive: row?.isActive ?? false,
      lastSyncAt: row?.lastSyncAt ?? null,
      lastError: typeof c.lastError === 'string' ? c.lastError : null,
      lastSummary: c.lastSummary ?? null,
      linked: links.length,
      byMethod,
      users,
      employees: employees.map((e) => {
        const l = linkBy.get(e.id);
        return {
          id: e.id,
          name: fullName(e),
          tabNumber: e.tabNumber,
          email: e.email,
          bitrixUserId: l?.bitrixUserId ?? null,
          bitrixName: l?.bitrixName ?? null,
          matchedBy: l?.matchedBy ?? null,
          tasksTotal: l?.tasksTotal ?? null,
        };
      }),
    };
    // Linking UI uses name/tab; bulk email dump is unnecessary PII on this endpoint.
    return redactBitrixDirectory(payload, { stripEmployeeEmail: true });
  }

  async setBitrixWebhook(tenantId: string, raw: string | null) {
    if (!raw?.trim()) {
      await this.saveBitrix(tenantId, { webhook: null, lastError: null }, { isActive: false });
      return this.bitrixStatus(tenantId);
    }
    let webhook: string;
    try {
      webhook = normalizeWebhook(raw);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Неверная ссылка');
    }
    let portalUser: string;
    try {
      portalUser = (await new BitrixApi(webhook).profile()).name;
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Bitrix24 недоступен');
    }
    await this.saveBitrix(tenantId, { webhook, portalUser, lastError: null }, { isActive: true });
    return this.bitrixStatus(tenantId);
  }

  private async webhookOrThrow(tenantId: string) {
    const row = await this.bitrixRow(tenantId);
    const webhook = asObj(row?.config).webhook;
    if (typeof webhook !== 'string' || !webhook || row?.isActive === false) {
      throw new BadRequestException('Bitrix24 не подключён');
    }
    return webhook;
  }

  async testBitrix(tenantId: string) {
    const api = new BitrixApi(await this.webhookOrThrow(tenantId));
    try {
      const me = await api.profile();
      const first = await api.call<unknown[]>('user.get', { FILTER: { ACTIVE: true }, start: 0 });
      return { ok: true, portalUser: me.name, users: first.total ?? (first.result?.length ?? 0) };
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Bitrix24 недоступен');
    }
  }

  /** Pulls users and tasks, refreshes automatic matches (manual ones are kept), then recalculates. */
  async syncBitrix(tenantId: string) {
    const webhook = await this.webhookOrThrow(tenantId);
    const s = await this.getSettings(tenantId);
    const now = new Date();
    const from = addMonths(this.today(), -s.lookbackMonths);
    const api = new BitrixApi(webhook);
    let users: BitrixUser[];
    let tasks: Awaited<ReturnType<BitrixApi['tasksChangedSince']>>;
    try {
      users = await api.users();
      tasks = await api.tasksChangedSince(from);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Bitrix24 недоступен';
      await this.saveBitrix(tenantId, { lastError: msg });
      throw new BadRequestException(msg);
    }
    const stats = aggregateTasks(tasks.tasks, from, now);
    const employees = await this.prisma.employee.findMany({
      where: { tenantId, status: { not: 'dismissed' } },
      select: { id: true, email: true, phone: true, lastName: true, firstName: true },
    });
    const logins = await this.prisma.user.findMany({
      where: { tenantId, isActive: true },
      select: { email: true, meta: true },
    });
    const loginEmails = new Map<string, string[]>();
    for (const u of logins) {
      const empId = asObj(u.meta).employeeId;
      if (typeof empId === 'string' && u.email) loginEmails.set(empId, [...(loginEmails.get(empId) ?? []), u.email]);
    }
    const manual = await this.prisma.bitrixUserLink.findMany({ where: { tenantId, matchedBy: 'manual' } });
    const manualEmp = new Set(manual.map((l) => l.employeeId));
    const manualUsers = new Set(manual.map((l) => l.bitrixUserId));
    const matches = matchUsers(
      employees
        .filter((e) => !manualEmp.has(e.id))
        .map((e) => ({
          id: e.id,
          emails: [e.email, ...(loginEmails.get(e.id) ?? [])].filter((x): x is string => Boolean(x)),
          phone: e.phone,
          lastName: e.lastName,
          firstName: e.firstName,
        })),
      users.filter((u) => !manualUsers.has(u.id)),
    );
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const zero = { total: 0, done: 0, doneOnTime: 0, overdue: 0 };
    const statsData = (bitrixUserId: string) => {
      const st = stats.get(bitrixUserId) ?? zero;
      return {
        tasksTotal: st.total,
        tasksDone: st.done,
        tasksDoneOnTime: st.doneOnTime,
        tasksOverdue: st.overdue,
        periodFrom: from,
        syncedAt: now,
      };
    };

    await this.prisma.$transaction(async (tx) => {
      await tx.bitrixUserLink.deleteMany({ where: { tenantId, matchedBy: { not: 'manual' } } });
      for (const l of manual) {
        await tx.bitrixUserLink.update({
          where: { id: l.id },
          data: { ...statsData(l.bitrixUserId), bitrixName: userName.get(l.bitrixUserId) ?? l.bitrixName },
        });
      }
      if (matches.size) {
        await tx.bitrixUserLink.createMany({
          data: [...matches].map(([employeeId, mt]) => ({
            tenantId,
            employeeId,
            bitrixUserId: mt.bitrixUserId,
            bitrixName: mt.bitrixName,
            matchedBy: mt.matchedBy,
            ...statsData(mt.bitrixUserId),
          })),
          skipDuplicates: true,
        });
      }
    });

    const summary = {
      users: users.length,
      tasks: tasks.tasks.length,
      truncated: tasks.truncated,
      matched: matches.size + manual.length,
      unmatched: employees.length - matches.size - manual.length,
      from: ymd(from),
    };
    await this.saveBitrix(
      tenantId,
      {
        users: users.slice(0, 3000).map((u) => ({ id: u.id, name: u.name, email: u.email })),
        lastError: null,
        lastSummary: summary,
      },
      { lastSyncAt: now },
    );
    const recalc = await this.recalculate(tenantId);
    return { ok: true, ...summary, recalculated: recalc };
  }

  async linkBitrix(tenantId: string, employeeId: string, bitrixUserId: string | null) {
    const emp = await this.prisma.employee.findFirst({ where: { tenantId, id: employeeId }, select: { id: true } });
    if (!emp) throw new NotFoundException('Сотрудник не найден');
    if (!bitrixUserId) {
      await this.prisma.bitrixUserLink.deleteMany({ where: { tenantId, employeeId } });
      return { ok: true };
    }
    const row = await this.bitrixRow(tenantId);
    const users = (Array.isArray(asObj(row?.config).users) ? asObj(row?.config).users : []) as { id: string; name: string }[];
    const u = users.find((x) => x.id === bitrixUserId);
    if (!u) throw new BadRequestException('Пользователь Bitrix24 не найден — обновите данные из Bitrix24');
    await this.prisma.$transaction([
      this.prisma.bitrixUserLink.deleteMany({ where: { tenantId, OR: [{ bitrixUserId }, { employeeId }] } }),
      this.prisma.bitrixUserLink.create({
        data: { tenantId, employeeId, bitrixUserId, bitrixName: u.name, matchedBy: 'manual' },
      }),
    ]);
    return { ok: true };
  }

  // ───────────────────────── employee side (app, Telegram) ─────────────────────────

  mine(user: AuthUser) {
    return runUnscoped(async () => {
      const { employee } = await this.me.resolveEmployee(user);
      return this.mineView(employee?.id ?? null, user.tenantId ?? null);
    });
  }

  /** Telegram: the user is resolved from the chat link. */
  mineForUser(userId: string) {
    return runUnscoped(async () => {
      const u = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, tenantId: true, email: true, role: true },
      });
      if (!u?.tenantId) return this.mineView(null, null);
      const { employee } = await this.me.resolveEmployee({ userId: u.id, email: u.email, role: u.role, tenantId: u.tenantId });
      return this.mineView(employee?.id ?? null, u.tenantId);
    });
  }

  /** `/staj` in the bot: plain Uzbek text for the linked account. */
  async telegramSummary(telegramUserId: string) {
    const links = await this.prisma.telegramLink.findMany({
      where: { telegramUserId },
      include: { user: { select: { id: true, tenantId: true, isActive: true } } },
      orderBy: { linkedAt: 'desc' },
    });
    const link = links.find((l) => l.user.isActive && l.user.tenantId);
    if (!link) {
      return {
        tenantId: null,
        text: 'Stajingizni ko‘rish uchun avval Worklyn akkauntingizni ulang: ilova yoki saytda «Telegram botga o‘tish» tugmasini bosing.',
      };
    }
    const tenantId = link.user.tenantId;
    const v = await this.mineForUser(link.user.id);
    if (!('stage' in v) || !v.stage) {
      return {
        tenantId,
        text: 'Ishga qabul qilingan sanangiz HR tizimida ko‘rsatilmagan. HR bo‘limiga yozing: /murojaat',
      };
    }
    const dmy = (s: string | null) => (s ?? '').split('-').reverse().join('.');
    const filled = Math.round(v.stageProgress / 10);
    const lines = [
      '🏢 Kompaniyadagi stajingiz',
      '',
      `📅 Ishga kirgan sana: ${dmy(v.hiredAt)}`,
      `⏳ Staj: ${v.durationLabel} (${v.totalDays} kun)`,
      `🏅 Bosqich: ${v.stage.title} (${v.stage.label})`,
    ];
    if (v.next) {
      lines.push(
        `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} ${v.stageProgress}%`,
        `➡️ Keyingi bosqich: ${v.next.title} — ${dmy(v.next.date)} (${v.next.daysLeft} kundan so‘ng)`,
      );
    }
    lines.push(`🎉 ${v.nextAnniversary.years} yillik yubiley: ${dmy(v.nextAnniversary.date)} (${v.nextAnniversary.daysLeft} kun qoldi)`);
    return { tenantId, text: lines.join('\n') };
  }

  private async mineView(employeeId: string | null, tenantId: string | null) {
    if (!employeeId || !tenantId) return { hiredAt: null };
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      select: { hiredAt: true, dismissedAt: true, status: true },
    });
    if (!e?.hiredAt) return { hiredAt: null };
    const asOf = this.today();
    const to = e.status === 'dismissed' && e.dismissedAt ? e.dismissedAt : asOf;
    const snap = tenureSnapshot(e.hiredAt, to < e.hiredAt ? e.hiredAt : to);
    const years = snap.duration.years + 1;
    const nextAnniversary = addMonths(e.hiredAt, years * 12);
    return {
      hiredAt: ymd(e.hiredAt),
      totalDays: snap.duration.totalDays,
      duration: snap.duration,
      durationLabel: formatYmd(snap.duration, 'uz'),
      stage: { key: snap.stage.key, title: snap.stage.titleUz, label: snap.stage.labelUz, color: snap.stage.color },
      stageProgress: snap.stageProgress,
      next: snap.next
        ? { key: snap.next.stage.key, title: snap.next.stage.titleUz, date: snap.next.date, daysLeft: snap.next.daysLeft }
        : null,
      nextAnniversary: {
        years,
        date: ymd(nextAnniversary),
        daysLeft: Math.max(0, Math.round((nextAnniversary.getTime() - asOf.getTime()) / 86_400_000)),
      },
      timeline: stageTimeline(e.hiredAt, to).map((p) => ({
        key: p.key,
        title: p.titleUz,
        label: p.labelUz,
        color: p.color,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
        reached: p.reached,
        current: p.current,
      })),
    };
  }

  // ───────────────────────── daily job ─────────────────────────

  /** Anniversary greetings and probation reminders; each notice is logged once in tenure_events. */
  async sendEvents(tenantId: string) {
    const s = await this.getSettings(tenantId);
    const asOf = this.today();
    const employees = await this.prisma.employee.findMany({
      where: { tenantId, status: { not: 'dismissed' }, hiredAt: { not: null } },
      select: { id: true, firstName: true, lastName: true, middleName: true, hiredAt: true },
    });
    const m3 = TENURE_STAGES.find((st) => st.key === 'm3')!;
    let sent = 0;
    const logOnce = async (employeeId: string, key: string) => {
      try {
        await this.prisma.tenureEvent.create({ data: { tenantId, employeeId, key } });
        return true;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
        throw e;
      }
    };
    for (const e of employees) {
      const hiredAt = e.hiredAt as Date;
      for (let back = 0; back < 3; back += 1) {
        const years = anniversaryYears(hiredAt, addDays(asOf, -back));
        if (!years || !(await logOnce(e.id, `anniv:${years}`))) continue;
        if (s.notifyEmployees) {
          await this.notifications.notifyEmployee(tenantId, e.id, {
            title: `🎉 Kompaniyada ${years} yil!`,
            body: `Hurmatli ${e.firstName}, bugun jamoamizda ${years} yil bo‘ldi. Mehnatingiz uchun rahmat!`,
            entity: 'tenure',
            entityId: e.id,
          });
        }
        await this.notifications.notifyAssigneeOrHr(tenantId, null, {
          title: `Годовщина: ${fullName(e)} — ${years} ${years === 1 ? 'год' : years < 5 ? 'года' : 'лет'} в компании`,
          entity: 'tenure',
          entityId: e.id,
          href: `/tenure?id=${e.id}`,
          telegram: false,
        });
        sent += 1;
      }
      const probationEnd = stageEnd(hiredAt, m3) as Date;
      const daysLeft = Math.round((probationEnd.getTime() - asOf.getTime()) / 86_400_000);
      if (daysLeft >= 0 && daysLeft <= 7 && (await logOnce(e.id, 'probation'))) {
        await this.notifications.notifyAssigneeOrHr(tenantId, null, {
          title: `Заканчивается испытательный срок: ${fullName(e)}`,
          body: `3 месяца работы исполняется ${ymd(probationEnd)}${daysLeft ? ` (через ${daysLeft} дн.)` : ' (сегодня)'}`,
          entity: 'tenure',
          entityId: e.id,
          href: `/tenure?id=${e.id}`,
        });
        sent += 1;
      }
    }
    return { sent };
  }

  async runDaily() {
    const tenants = await this.prisma.tenant.findMany({ where: { isActive: true }, select: { id: true }, take: 500 });
    for (const t of tenants) {
      await runUnscoped(async () => {
        try {
          const row = await this.bitrixRow(t.id);
          const fresh = row?.lastSyncAt && Date.now() - row.lastSyncAt.getTime() < 20 * 3_600_000;
          if (asObj(row?.config).webhook && row?.isActive !== false && !fresh) {
            await this.syncBitrix(t.id).catch((e) =>
              this.logger.warn(`Bitrix sync failed tenant=${t.id}: ${e instanceof Error ? e.message : e}`),
            );
          }
          await this.recalculate(t.id);
          await this.sendEvents(t.id);
        } catch (e) {
          this.logger.warn(`Tenure daily failed tenant=${t.id}: ${e instanceof Error ? e.message : e}`);
        }
      });
    }
  }
}
