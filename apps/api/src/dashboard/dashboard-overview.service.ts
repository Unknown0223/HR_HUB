import { Injectable } from '@nestjs/common';
import {
  DayStatus,
  EmploymentStatus,
  PayrollLineType,
  Prisma,
  RequestStatus,
} from '@prisma/client';
import { currentEmployeeScope } from '../common/data-scope';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

const APP_TZ = 'Asia/Tashkent';
const DAY_MS = 86_400_000;
const HISTORY_MONTHS = 6;
const PRESENT: DayStatus[] = [DayStatus.on_time, DayStatus.late];
const AWAY: DayStatus[] = [DayStatus.leave, DayStatus.sick, DayStatus.trip];
/** Payroll fund = accruals only (advances, penalties and deductions are not part of ФОТ). */
const FOT_TYPES: PayrollLineType[] = [
  PayrollLineType.base,
  PayrollLineType.bonus,
  PayrollLineType.overtime,
  PayrollLineType.one_time,
  PayrollLineType.other,
];
const TOP_DIVISIONS = 6;

function toLocalYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** UTC midnight of a calendar day — the representation Prisma uses for @db.Date. */
function utcDay(y: number, m: number, d: number) {
  return new Date(Date.UTC(y, m, d));
}

function ymKey(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function fullName(e: { lastName: string; firstName: string; middleName: string | null }) {
  return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
}

type DayCounts = { present: number; absent: number; late: number; away: number };

@Injectable()
export class DashboardOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async overview(tenantId: string) {
    const ymd = toLocalYmd(new Date());
    const today = new Date(`${ymd}T00:00:00.000Z`);
    const y = today.getUTCFullYear();
    const m = today.getUTCMonth();
    const d = today.getUTCDate();

    const monthStart = utcDay(y, m, 1);
    const nextMonthStart = utcDay(y, m + 1, 1);
    const prevMonthStart = utcDay(y, m - 1, 1);
    const prevMonthEnd = utcDay(y, m, 0);
    const yesterday = new Date(today.getTime() - DAY_MS);
    const sameDayPrevMonth = utcDay(y, m - 1, Math.min(d, prevMonthEnd.getUTCDate()));
    const historyStart = utcDay(y, m - (HISTORY_MONTHS - 1), 1);
    const seriesStart = historyStart < utcDay(y, 0, 1) ? historyStart : utcDay(y, 0, 1);
    const weekAhead = new Date(today.getTime() + 7 * DAY_MS);

    const inStats: Prisma.EmployeeWhereInput = {
      NOT: {
        accessGrants: {
          some: { accessType: 'profile_flag', resource: 'exclude_from_stats', isActive: true },
        },
      },
    };
    const activeWhere: Prisma.EmployeeWhereInput = {
      tenantId,
      status: EmploymentStatus.active,
      ...inStats,
    };
    const onDate = (day: Date): Prisma.AbsenceWhereInput => ({
      tenantId,
      status: RequestStatus.approved,
      startDate: { lte: day },
      endDate: { gte: day },
    });

    const [
      headcount,
      headcountPrev,
      dayGroups,
      absentToday,
      absentPrevMonth,
      divisionGroups,
      recentHires,
      payrollPeriods,
      staffPlanned,
      staffOccupied,
      salaryAgg,
      birthEmployees,
      holidays,
      upcomingAbsences,
      latestMarks,
      latestAbsences,
      latestEmployees,
    ] = await Promise.all([
      this.prisma.employee.count({ where: activeWhere }),
      this.prisma.employee.count({
        where: {
          tenantId,
          ...inStats,
          OR: [{ hiredAt: null }, { hiredAt: { lte: prevMonthEnd } }],
          AND: [
            {
              OR: [
                { status: { not: EmploymentStatus.dismissed } },
                { dismissedAt: { gt: prevMonthEnd } },
              ],
            },
          ],
        },
      }),
      this.prisma.attendanceDay.groupBy({
        by: ['workDate', 'status'],
        where: {
          tenantId,
          workDate: { gte: seriesStart, lt: nextMonthStart },
          employee: inStats,
        },
        _count: { _all: true },
      }),
      this.prisma.absence.count({ where: onDate(today) }),
      this.prisma.absence.count({ where: onDate(sameDayPrevMonth) }),
      this.prisma.employee.groupBy({
        by: ['divisionId'],
        where: activeWhere,
        _count: { _all: true },
      }),
      this.prisma.employee.findMany({
        where: { tenantId, status: { not: EmploymentStatus.dismissed } },
        orderBy: [{ hiredAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 10,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          middleName: true,
          status: true,
          hiredAt: true,
          position: { select: { name: true } },
          division: { select: { name: true } },
          faceProfile: { select: { photoKey: true, photoUrl: true } },
          absences: {
            where: onDate(today),
            select: { id: true },
            take: 1,
          },
        },
      }),
      this.prisma.payrollPeriod.findMany({
        where: {
          tenantId,
          OR: [
            { year: { gt: historyStart.getUTCFullYear() } },
            {
              year: historyStart.getUTCFullYear(),
              month: { gte: historyStart.getUTCMonth() + 1 },
            },
          ],
        },
        select: { id: true, year: true, month: true },
      }),
      this.prisma.staffPosition.aggregate({
        where: (() => {
          const scope = currentEmployeeScope();
          const base: Prisma.StaffPositionWhereInput = { tenantId, isActive: true };
          // StaffPosition is not employee-scoped by Prisma middleware — align planned
          // headcount with the caller's location scope so % is not company-wide vs scoped.
          if (scope?.locationIds?.length) {
            return {
              ...base,
              division: { is: { locationId: { in: scope.locationIds } } },
            };
          }
          return base;
        })(),
        _sum: { headcount: true },
      }),
      this.prisma.employee.count({
        where: {
          tenantId,
          status: { not: EmploymentStatus.dismissed },
          staffPosition: { is: { isActive: true } },
        },
      }),
      this.prisma.employee.aggregate({
        where: { ...activeWhere, baseSalary: { gt: 0 } },
        _avg: { baseSalary: true },
      }),
      this.prisma.employee.findMany({
        where: { tenantId, status: EmploymentStatus.active, person: { birthDate: { not: null } } },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          middleName: true,
          position: { select: { name: true } },
          person: { select: { birthDate: true } },
        },
      }),
      this.prisma.productionCalendarDay.findMany({
        where: {
          calendar: { tenantId, isActive: true },
          dayType: 'holiday',
          day: { gte: today, lte: new Date(today.getTime() + 30 * DAY_MS) },
        },
        orderBy: { day: 'asc' },
        take: 3,
        select: { day: true, name: true },
      }),
      this.prisma.absence.findMany({
        where: {
          tenantId,
          status: RequestStatus.approved,
          startDate: { gte: today, lte: weekAhead },
        },
        orderBy: { startDate: 'asc' },
        take: 6,
        select: {
          id: true,
          startDate: true,
          endDate: true,
          absenceType: { select: { name: true } },
          employee: { select: { id: true, firstName: true, lastName: true, middleName: true } },
        },
      }),
      this.prisma.attendanceMark.findMany({
        where: { tenantId, employeeId: { not: null } },
        orderBy: { occurredAt: 'desc' },
        take: 6,
        select: {
          id: true,
          occurredAt: true,
          direction: true,
          device: { select: { name: true } },
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              middleName: true,
              faceProfile: { select: { photoKey: true, photoUrl: true } },
            },
          },
        },
      }),
      this.prisma.absence.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 4,
        select: {
          id: true,
          createdAt: true,
          status: true,
          absenceType: { select: { name: true } },
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              middleName: true,
              faceProfile: { select: { photoKey: true, photoUrl: true } },
            },
          },
        },
      }),
      this.prisma.employee.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 4,
        select: {
          id: true,
          createdAt: true,
          firstName: true,
          lastName: true,
          middleName: true,
          position: { select: { name: true } },
        },
      }),
    ]);

    /* ---------- attendance series ---------- */
    const byDay = new Map<string, DayCounts>();
    for (const g of dayGroups) {
      const key = g.workDate.toISOString().slice(0, 10);
      const c = byDay.get(key) ?? { present: 0, absent: 0, late: 0, away: 0 };
      const n = g._count._all;
      if (PRESENT.includes(g.status)) c.present += n;
      if (g.status === DayStatus.absent) c.absent += n;
      if (g.status === DayStatus.late) c.late += n;
      if (AWAY.includes(g.status)) c.away += n;
      byDay.set(key, c);
    }
    const dayOf = (date: Date) =>
      byDay.get(date.toISOString().slice(0, 10)) ?? { present: 0, absent: 0, late: 0, away: 0 };

    const monthSeries = (start: Date, lastDay: number) =>
      Array.from({ length: lastDay }, (_, i) => {
        const c = dayOf(utcDay(start.getUTCFullYear(), start.getUTCMonth(), i + 1));
        return { day: i + 1, present: c.present, absent: c.absent };
      });

    const byMonth = new Map<string, DayCounts & { days: number }>();
    for (const [key, c] of byDay) {
      const mk = key.slice(0, 7);
      const acc = byMonth.get(mk) ?? { present: 0, absent: 0, late: 0, away: 0, days: 0 };
      acc.present += c.present;
      acc.absent += c.absent;
      acc.late += c.late;
      acc.away += c.away;
      if (c.present + c.absent > 0) acc.days += 1;
      byMonth.set(mk, acc);
    }
    const monthTotals = (date: Date) =>
      byMonth.get(ymKey(date)) ?? { present: 0, absent: 0, late: 0, away: 0, days: 0 };

    const yearSeries = Array.from({ length: m + 1 }, (_, i) => {
      const t = monthTotals(utcDay(y, i, 1));
      const div = t.days || 1;
      return {
        month: i + 1,
        present: Math.round(t.present / div),
        absent: Math.round(t.absent / div),
      };
    });

    const historyMonths = Array.from({ length: HISTORY_MONTHS }, (_, i) =>
      utcDay(y, m - (HISTORY_MONTHS - 1) + i, 1),
    );

    /* ---------- payroll ---------- */
    const periodKey = new Map(payrollPeriods.map((p) => [p.id, `${p.year}-${String(p.month).padStart(2, '0')}`]));
    const payrollByPeriod = periodKey.size
      ? await this.prisma.payrollLine.groupBy({
          by: ['periodId'],
          where: {
            tenantId,
            periodId: { in: [...periodKey.keys()] },
            type: { in: FOT_TYPES },
            status: { not: 'cancelled' },
          },
          _sum: { amount: true },
        })
      : [];
    const payrollEmployees = periodKey.size
      ? await this.prisma.payrollLine.groupBy({
          by: ['periodId', 'employeeId'],
          where: {
            tenantId,
            periodId: { in: [...periodKey.keys()] },
            type: { in: FOT_TYPES },
            status: { not: 'cancelled' },
          },
        })
      : [];
    const fund = new Map<string, number>();
    for (const r of payrollByPeriod) {
      const key = periodKey.get(r.periodId);
      if (key) fund.set(key, Number(r._sum.amount ?? 0));
    }
    const paidHeads = new Map<string, number>();
    for (const r of payrollEmployees) {
      const key = periodKey.get(r.periodId);
      if (key) paidHeads.set(key, (paidHeads.get(key) ?? 0) + 1);
    }
    const avgSalaryAt = (date: Date): number | null => {
      const key = ymKey(date);
      const heads = paidHeads.get(key) ?? 0;
      return heads ? Math.round((fund.get(key) ?? 0) / heads) : null;
    };
    const avgSalaryHistory = historyMonths.map((d) => avgSalaryAt(d) ?? 0);
    const baseAvg = Math.round(Number(salaryAgg._avg.baseSalary ?? 0));

    /* ---------- divisions ---------- */
    const divisionIds = divisionGroups
      .map((g) => g.divisionId)
      .filter((id): id is string => Boolean(id));
    const divisionNames = new Map(
      (
        await this.prisma.division.findMany({
          where: { tenantId, id: { in: divisionIds } },
          select: { id: true, name: true },
        })
      ).map((x) => [x.id, x.name]),
    );
    const sortedDivisions = divisionGroups
      .map((g) => ({
        id: g.divisionId ?? 'none',
        name: g.divisionId ? divisionNames.get(g.divisionId) ?? '—' : null,
        count: g._count._all,
      }))
      .sort((a, b) => b.count - a.count);
    const divisions = sortedDivisions.slice(0, TOP_DIVISIONS);
    const restCount = sortedDivisions.slice(TOP_DIVISIONS).reduce((s, x) => s + x.count, 0);
    if (restCount > 0) divisions.push({ id: 'other', name: null, count: restCount });

    /* ---------- calendar ---------- */
    type CalendarItem = {
      id: string;
      date: string;
      kind: 'birthday' | 'holiday' | 'absence';
      title: string;
      subtitle: string | null;
      employeeId: string | null;
    };
    const calendar: CalendarItem[] = [];
    for (const e of birthEmployees) {
      const bd = e.person?.birthDate;
      if (!bd) continue;
      let next = utcDay(y, bd.getUTCMonth(), bd.getUTCDate());
      if (next < today) next = utcDay(y + 1, bd.getUTCMonth(), bd.getUTCDate());
      if (next > weekAhead) continue;
      calendar.push({
        id: `b-${e.id}`,
        date: next.toISOString().slice(0, 10),
        kind: 'birthday',
        title: fullName(e),
        subtitle: e.position?.name ?? null,
        employeeId: e.id,
      });
    }
    for (const h of holidays) {
      calendar.push({
        id: `h-${h.day.toISOString()}`,
        date: h.day.toISOString().slice(0, 10),
        kind: 'holiday',
        title: h.name || 'Праздничный день',
        subtitle: null,
        employeeId: null,
      });
    }
    for (const a of upcomingAbsences) {
      calendar.push({
        id: `a-${a.id}`,
        date: a.startDate.toISOString().slice(0, 10),
        kind: 'absence',
        title: fullName(a.employee),
        subtitle: a.absenceType.name,
        employeeId: a.employee.id,
      });
    }
    const kindOrder = { holiday: 0, birthday: 1, absence: 2 } as const;
    calendar.sort((a, b) => a.date.localeCompare(b.date) || kindOrder[a.kind] - kindOrder[b.kind]);

    /* ---------- activity ---------- */
    type ActivityItem = {
      id: string;
      at: string;
      kind: 'mark_in' | 'mark_out' | 'mark' | 'absence' | 'hire';
      name: string;
      detail: string | null;
      photoUrl: string | null;
      employeeId: string | null;
    };
    const activity: ActivityItem[] = [
      ...latestMarks
        .filter((x) => x.employee)
        .map((x) => ({
          id: `m-${x.id}`,
          at: x.occurredAt.toISOString(),
          kind: (x.direction === 'IN' ? 'mark_in' : x.direction === 'OUT' ? 'mark_out' : 'mark') as ActivityItem['kind'],
          name: fullName(x.employee!),
          detail: x.device?.name ?? null,
          photoUrl: this.storage.mediaUrl(x.employee!.faceProfile?.photoKey, x.employee!.faceProfile?.photoUrl),
          employeeId: x.employee!.id,
        })),
      ...latestAbsences.map((x) => ({
        id: `a-${x.id}`,
        at: x.createdAt.toISOString(),
        kind: 'absence' as const,
        name: fullName(x.employee),
        detail: x.absenceType.name,
        photoUrl: this.storage.mediaUrl(x.employee.faceProfile?.photoKey, x.employee.faceProfile?.photoUrl),
        employeeId: x.employee.id,
      })),
      ...latestEmployees.map((x) => ({
        id: `e-${x.id}`,
        at: x.createdAt.toISOString(),
        kind: 'hire' as const,
        name: fullName(x),
        detail: x.position?.name ?? null,
        photoUrl: null,
        employeeId: x.id,
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 6);

    /* ---------- assemble ---------- */
    const todayCounts = dayOf(today);
    const yesterdayCounts = dayOf(yesterday);
    const cur = monthTotals(monthStart);
    const prev = monthTotals(prevMonthStart);
    const planned = staffPlanned._sum.headcount ?? 0;
    const staffingPct = planned ? Math.round((staffOccupied / planned) * 1000) / 10 : null;
    const newThreshold = new Date(today.getTime() - 30 * DAY_MS);

    return {
      date: ymd,
      kpi: {
        headcount,
        headcountPrev,
        present: todayCounts.present,
        presentPrev: yesterdayCounts.present,
        away: absentToday,
        awayPrev: absentPrevMonth,
        payroll: fund.get(ymKey(monthStart)) ?? 0,
        payrollPrev: fund.get(ymKey(prevMonthStart)) ?? 0,
      },
      attendance: {
        month: monthSeries(monthStart, utcDay(y, m + 1, 0).getUTCDate()),
        prev: monthSeries(prevMonthStart, prevMonthEnd.getUTCDate()),
        year: yearSeries,
      },
      divisions,
      recentEmployees: recentHires.slice(0, 8).map((e) => ({
        id: e.id,
        fullName: fullName(e),
        position: e.position?.name ?? null,
        division: e.division?.name ?? null,
        hiredAt: e.hiredAt ? e.hiredAt.toISOString().slice(0, 10) : null,
        photoUrl: this.storage.mediaUrl(e.faceProfile?.photoKey, e.faceProfile?.photoUrl),
        status:
          e.status === EmploymentStatus.leave || e.absences.length
            ? 'leave'
            : e.hiredAt && e.hiredAt >= newThreshold
              ? 'new'
              : 'active',
      })),
      metrics: {
        avgSalary: {
          // Current period only — null when payroll not posted (UI shows "—").
          value: avgSalaryAt(monthStart),
          prev: avgSalaryAt(prevMonthStart),
          history: avgSalaryHistory,
          baseFallback: baseAvg,
        },
        staffing: { value: staffingPct, planned, occupied: staffOccupied },
        late: {
          value: cur.late,
          prev: prev.late,
          history: historyMonths.map((x) => monthTotals(x).late),
        },
        leaveDays: {
          value: cur.away,
          prev: prev.away,
          history: historyMonths.map((x) => monthTotals(x).away),
        },
      },
      calendar: calendar.slice(0, 6),
      activity,
    };
  }
}
