import { Injectable } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from '../catalog/catalog.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { RecruitmentService } from '../recruitment/recruitment.service';
import { TenureService } from '../tenure/tenure.service';
import { divisionSubtree } from '../catalog/manager-turnover';
import { dropNulls, type ToolSpec } from './llm-client';

export type AiFilters = { from?: string; to?: string; divisionIds?: string[] };

export type ToolContext = { tenantId: string; role: Role; filters: AiFilters };

type Args = Record<string, unknown>;

const HR_ROLES: Role[] = [Role.platform_admin, Role.tenant_admin, Role.hr];
const MAX_TOOL_OUTPUT = 14_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

const PERIOD_PROPS = {
  from: { type: 'string', description: 'Начало периода YYYY-MM-DD. Если не указано — из фильтров беседы.' },
  to: { type: 'string', description: 'Конец периода YYYY-MM-DD. Если не указано — из фильтров беседы.' },
};
const DIVISIONS_PROP = {
  divisions: {
    type: 'array',
    items: { type: 'string' },
    description: 'Названия подразделений (с дочерними). Если не указано — из фильтров беседы.',
  },
};

const fn = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolSpec => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

const SLIDE_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['title', 'kpis', 'bullets', 'chart', 'table'] },
    title: { type: 'string' },
    subtitle: { type: 'string' },
    bullets: { type: 'array', items: { type: 'string' }, description: 'До 8 коротких пунктов' },
    kpis: {
      type: 'array',
      description: 'До 6 показателей для type=kpis',
      items: {
        type: 'object',
        properties: { label: { type: 'string' }, value: { type: 'string' }, hint: { type: 'string' } },
        required: ['label', 'value'],
      },
    },
    chart: {
      type: 'object',
      description: 'Для type=chart. Число значений в каждом ряду = числу labels.',
      properties: {
        kind: { type: 'string', enum: ['bar', 'column', 'line', 'pie', 'doughnut'] },
        labels: { type: 'array', items: { type: 'string' } },
        series: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } },
            required: ['name', 'values'],
          },
        },
        unit: { type: 'string' },
      },
      required: ['kind', 'labels', 'series'],
    },
    table: {
      type: 'object',
      description: 'Для type=table, до 30 строк',
      properties: {
        columns: { type: 'array', items: { type: 'string' } },
        rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } },
      },
      required: ['columns', 'rows'],
    },
    notes: { type: 'string', description: 'Выводы / заметки докладчика' },
  },
  required: ['type', 'title'],
};

export const PRESENTATION_TOOL = 'create_presentation';

export const TOOL_SPECS: ToolSpec[] = [
  fn('list_divisions', 'Список подразделений компании (названия, родитель, руководитель, численность).'),
  fn(
    'headcount_snapshot',
    'Численность персонала на сегодня: всего, штат/ГПХ, в отпуске, по подразделениям, должностям, полу, возрасту и стажу.',
    { ...DIVISIONS_PROP },
  ),
  fn(
    'attendance_today',
    'Посещаемость за день: пришли вовремя, опоздали, отсутствуют, в отпуске/больничном/командировке, проценты.',
    { date: { type: 'string', description: 'YYYY-MM-DD, по умолчанию сегодня' }, ...DIVISIONS_PROP },
  ),
  fn(
    'attendance_period',
    'Посещаемость и дисциплина за период: план/факт часов, опоздания, прогулы, ранние уходы — итоги, по подразделениям и худшие сотрудники.',
    { ...PERIOD_PROPS, ...DIVISIONS_PROP },
  ),
  fn(
    'hires_dismissals',
    'Приём и увольнения за период: количество, по месяцам, подразделениям, должностям, причинам увольнения, стаж уволенных, текучесть.',
    { ...PERIOD_PROPS, ...DIVISIONS_PROP },
  ),
  fn(
    'manager_turnover',
    'Матрица «руководитель × месяц» за год: сколько принято и уволено у каждого руководителя.',
    { year: { type: 'integer' }, ...DIVISIONS_PROP },
  ),
  fn(
    'year_summary',
    'Итоги года: динамика численности по месяцам, возраст, пол, текучесть по месяцам, нарушения посещаемости, причины отсутствий, выплаты.',
    { year: { type: 'integer' } },
  ),
  fn(
    'recruitment_funnel',
    'Подбор персонала за период: воронка (отклик → собеседование → стажировка → принят), источники, вакансии, рекрутеры, причины отказов.',
    { ...PERIOD_PROPS },
  ),
  fn(
    'tenure_overview',
    'Выслуга лет: распределение сотрудников по этапам стажа, средний стаж, рекомендации к повышению зарплаты. Только для HR/админа.',
    { ...DIVISIONS_PROP },
  ),
  fn(
    'payroll_summary',
    'Зарплата: фонд выплат по месяцам за год, средний оклад, оклады по подразделениям. Только для HR/админа.',
    { year: { type: 'integer' }, ...DIVISIONS_PROP },
  ),
  fn(
    'find_employees',
    'Поиск сотрудников по ФИО, табельному номеру, должности или подразделению (до 30 строк).',
    {
      query: { type: 'string' },
      status: { type: 'string', enum: ['active', 'dismissed', 'all'] },
      ...DIVISIONS_PROP,
    },
  ),
  fn(
    PRESENTATION_TOOL,
    'Создать презентацию из уже полученных данных. Вызывать в конце, когда все цифры получены инструментами.',
    {
      title: { type: 'string' },
      subtitle: { type: 'string', description: 'Период и фильтры' },
      slides: { type: 'array', items: SLIDE_SCHEMA, description: '5–12 слайдов' },
    },
    ['title', 'slides'],
  ),
];

const fio = (e: { lastName: string; firstName: string; middleName?: string | null }) =>
  [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');

const ymd = (d: Date) => d.toISOString().slice(0, 10);

function topN<T>(items: T[], n: number, score: (x: T) => number): T[] {
  return [...items].sort((a, b) => score(b) - score(a)).slice(0, n);
}

function countBy<T>(items: T[], key: (x: T) => string): { label: string; count: number }[] {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 1000) / 10 : 0);

const MONTHS = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

export class ToolInputError extends Error {}

@Injectable()
export class AiToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly dashboard: DashboardService,
    private readonly recruitment: RecruitmentService,
    private readonly tenure: TenureService,
  ) {}

  specsFor(role: Role): ToolSpec[] {
    if (HR_ROLES.includes(role)) return TOOL_SPECS;
    // Analytics tools aggregate company-wide data; employees only get their own data via the API.
    if (role === Role.employee) return TOOL_SPECS.filter((t) => t.function.name === PRESENTATION_TOOL);
    return TOOL_SPECS.filter((t) => !['tenure_overview', 'payroll_summary'].includes(t.function.name));
  }

  /** Runs a data tool; the JSON string goes back to the model verbatim. */
  async run(name: string, rawArgs: string, ctx: ToolContext): Promise<string> {
    let args: Args;
    try {
      args = rawArgs?.trim() ? (JSON.parse(rawArgs) as Args) : {};
      if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
      args = dropNulls(args);
    } catch {
      return JSON.stringify({ error: 'Аргументы должны быть корректным JSON-объектом' });
    }
    try {
      const out = await this.dispatch(name, args, ctx);
      const text = JSON.stringify(out);
      return text.length > MAX_TOOL_OUTPUT ? `${text.slice(0, MAX_TOOL_OUTPUT)}…(обрезано)` : text;
    } catch (e) {
      if (e instanceof ToolInputError) return JSON.stringify({ error: e.message });
      return JSON.stringify({ error: `Не удалось получить данные: ${(e as Error).message}`.slice(0, 300) });
    }
  }

  private async dispatch(name: string, a: Args, ctx: ToolContext): Promise<unknown> {
    if (ctx.role === Role.employee) {
      throw new ToolInputError('Нет доступа: сводная аналитика компании сотруднику недоступна');
    }
    if ((name === 'tenure_overview' || name === 'payroll_summary') && !HR_ROLES.includes(ctx.role)) {
      throw new ToolInputError('Нет доступа: данные доступны только HR и администраторам');
    }
    switch (name) {
      case 'list_divisions':
        return this.listDivisions(ctx);
      case 'headcount_snapshot':
        return this.headcount(a, ctx);
      case 'attendance_today':
        return this.attendanceToday(a, ctx);
      case 'attendance_period':
        return this.attendancePeriod(a, ctx);
      case 'hires_dismissals':
        return this.hiresDismissals(a, ctx);
      case 'manager_turnover':
        return this.managerTurnover(a, ctx);
      case 'year_summary':
        return this.yearSummary(a, ctx);
      case 'recruitment_funnel':
        return this.recruitmentFunnel(a, ctx);
      case 'tenure_overview':
        return this.tenureOverview(a, ctx);
      case 'payroll_summary':
        return this.payrollSummary(a, ctx);
      case 'find_employees':
        return this.findEmployees(a, ctx);
      default:
        throw new ToolInputError(`Неизвестный инструмент: ${name}`);
    }
  }

  // ───────────── argument helpers ─────────────

  private period(a: Args, ctx: ToolContext): { from: string; to: string } {
    const today = ymd(new Date());
    const pick = (v: unknown) => (typeof v === 'string' && YMD.test(v) ? v : undefined);
    const from = pick(a.from) ?? ctx.filters.from ?? `${today.slice(0, 8)}01`;
    const to = pick(a.to) ?? ctx.filters.to ?? today;
    if (from > to) throw new ToolInputError(`Начало периода (${from}) позже конца (${to})`);
    return { from, to };
  }

  private year(a: Args, ctx: ToolContext): number {
    const y = Number(a.year);
    if (Number.isInteger(y) && y >= 2000 && y <= 2100) return y;
    const fromFilter = ctx.filters.to ?? ctx.filters.from;
    return fromFilter ? Number(fromFilter.slice(0, 4)) : new Date().getFullYear();
  }

  private allDivisions(tenantId: string) {
    return this.prisma.division.findMany({
      where: { tenantId },
      select: { id: true, name: true, parentId: true, managerId: true, isActive: true },
    });
  }

  /** Division names → ids including children. `null` = no division filter. */
  private async divisionScope(a: Args, ctx: ToolContext) {
    const all = await this.allDivisions(ctx.tenantId);
    const names = Array.isArray(a.divisions)
      ? a.divisions.filter((x): x is string => typeof x === 'string' && !!x.trim())
      : [];
    let roots: string[] = [];
    const notFound: string[] = [];
    if (names.length) {
      const norm = (s: string) => s.toLowerCase().replace(/[«»"'`ʻʼ‘’]/g, '').replace(/\s+/g, ' ').trim();
      for (const n of names) {
        const q = norm(n);
        const exact = all.filter((d) => norm(d.name) === q);
        const hits = exact.length ? exact : all.filter((d) => norm(d.name).includes(q) || q.includes(norm(d.name)));
        if (hits.length) roots.push(...hits.map((d) => d.id));
        else notFound.push(n);
      }
      if (!roots.length) {
        throw new ToolInputError(
          `Подразделения не найдены: ${notFound.join(', ')}. Вызови list_divisions, чтобы увидеть точные названия.`,
        );
      }
    } else if (ctx.filters.divisionIds?.length) {
      roots = ctx.filters.divisionIds;
    }
    if (!roots.length) return { ids: null as string[] | null, names: [] as string[], notFound, all };
    const ids = new Set<string>();
    for (const r of roots) for (const id of divisionSubtree(r, all)) ids.add(id);
    const byId = new Map(all.map((d) => [d.id, d.name]));
    return { ids: [...ids], names: [...new Set(roots)].map((r) => byId.get(r) ?? r), notFound, all };
  }

  private scopeNote(scope: { names: string[]; notFound: string[] }) {
    return {
      ...(scope.names.length ? { divisionFilter: scope.names } : { divisionFilter: 'все подразделения' }),
      ...(scope.notFound.length ? { divisionsNotFound: scope.notFound } : {}),
    };
  }

  // ───────────── tools ─────────────

  private async listDivisions(ctx: ToolContext) {
    const all = await this.allDivisions(ctx.tenantId);
    const counts = await this.prisma.employee.groupBy({
      by: ['divisionId'],
      where: { tenantId: ctx.tenantId, status: { not: 'dismissed' } },
      _count: { _all: true },
    });
    const countBy = new Map(counts.map((c) => [c.divisionId, c._count._all]));
    const managerIds = all.map((d) => d.managerId).filter((x): x is string => !!x);
    const managers = managerIds.length
      ? await this.prisma.employee.findMany({
          where: { tenantId: ctx.tenantId, id: { in: managerIds } },
          select: { id: true, lastName: true, firstName: true, middleName: true },
        })
      : [];
    const mName = new Map(managers.map((m) => [m.id, fio(m)]));
    const byId = new Map(all.map((d) => [d.id, d.name]));
    return {
      divisions: all
        .filter((d) => d.isActive)
        .map((d) => ({
          name: d.name,
          parent: d.parentId ? byId.get(d.parentId) ?? null : null,
          manager: d.managerId ? mName.get(d.managerId) ?? null : null,
          employees: countBy.get(d.id) ?? 0,
        })),
      withoutDivision: countBy.get(null) ?? 0,
    };
  }

  private async headcount(a: Args, ctx: ToolContext) {
    const scope = await this.divisionScope(a, ctx);
    const rows = await this.prisma.employee.findMany({
      where: {
        tenantId: ctx.tenantId,
        status: { not: 'dismissed' },
        ...(scope.ids ? { divisionId: { in: scope.ids } } : {}),
      },
      select: {
        status: true,
        employmentType: true,
        hiredAt: true,
        isKeyEmployee: true,
        division: { select: { name: true } },
        position: { select: { name: true } },
        person: { select: { gender: true, birthDate: true } },
      },
    });
    const now = Date.now();
    const yearMs = 365.25 * 864e5;
    const ageBucket = (b: Date | null | undefined) => {
      if (!b) return 'Не указан';
      const age = (now - b.getTime()) / yearMs;
      return age < 25 ? 'до 25' : age < 35 ? '25–34' : age < 45 ? '35–44' : age < 55 ? '45–54' : '55+';
    };
    const tenureBucket = (h: Date | null) => {
      if (!h) return 'Нет даты приёма';
      const y = (now - h.getTime()) / yearMs;
      return y < 1 ? 'до 1 года' : y < 3 ? '1–3 года' : y < 5 ? '3–5 лет' : '5+ лет';
    };
    const gender = (g: string | null | undefined) => {
      const s = (g ?? '').toLowerCase();
      if (/^(м|m|муж|male|erkak)/.test(s)) return 'Мужчины';
      if (/^(ж|f|жен|female|ayol)/.test(s)) return 'Женщины';
      return 'Не указан';
    };
    return {
      date: ymd(new Date()),
      ...this.scopeNote(scope),
      total: rows.length,
      staff: rows.filter((r) => r.employmentType === 'staff').length,
      gph: rows.filter((r) => r.employmentType === 'gph').length,
      onLeave: rows.filter((r) => r.status === 'leave').length,
      keyEmployees: rows.filter((r) => r.isKeyEmployee).length,
      byDivision: countBy(rows, (r) => r.division?.name ?? 'Без подразделения').slice(0, 25),
      byPosition: countBy(rows, (r) => r.position?.name ?? 'Без должности').slice(0, 20),
      byGender: countBy(rows, (r) => gender(r.person?.gender)),
      byAge: countBy(rows, (r) => ageBucket(r.person?.birthDate)),
      byTenure: countBy(rows, (r) => tenureBucket(r.hiredAt)),
    };
  }

  private async attendanceToday(a: Args, ctx: ToolContext) {
    const scope = await this.divisionScope(a, ctx);
    const date = typeof a.date === 'string' && YMD.test(a.date) ? a.date : undefined;
    const s = (await this.dashboard.stats(ctx.tenantId, {
      date,
      divisionIds: scope.ids ?? undefined,
    })) as unknown as {
      date: string;
      headcount: number;
      attendance: Record<string, number>;
      lists?: Record<string, Array<{ fullName?: string; division?: string | null; firstIn?: string | null; lateMin?: number | null }>>;
    };
    const late = (s.lists?.lateOrEarly ?? [])
      .filter((r) => (r.lateMin ?? 0) > 0)
      .slice(0, 10)
      .map((r) => ({ name: r.fullName, division: r.division, firstIn: r.firstIn, lateMin: r.lateMin }));
    return { date: s.date, ...this.scopeNote(scope), headcount: s.headcount, attendance: s.attendance, lateToday: late };
  }

  private async attendancePeriod(a: Args, ctx: ToolContext) {
    const { from, to } = this.period(a, ctx);
    const scope = await this.divisionScope(a, ctx);
    const divisionIds = scope.ids?.join(',');
    const [overview, discipline] = (await Promise.all([
      this.catalog.attendanceOverview(ctx.tenantId, { from, to, divisionIds }),
      this.catalog.disciplineReport(ctx.tenantId, { from, to, divisionIds }),
    ])) as unknown as [
      {
        rows: Array<{
          employee: string;
          division: string;
          planned: number;
          hoursWorked: number;
          lateMinutes: number;
          earlyMinutes: number;
          absentNoReason: number;
          absentReason: number;
          daysWorked: number;
          plannedDays: number;
          overtime: number;
        }>;
      },
      {
        rows: Array<{
          fullName: string;
          division: string;
          lateCount: number;
          lateAvgMinutes: number;
          absentCount: number;
          earlyCount: number;
          onTimeCount: number;
        }>;
      },
    ];
    const rows = overview.rows ?? [];
    const sum = (k: keyof (typeof rows)[number]) => Math.round(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0) * 10) / 10;
    const byDiv = new Map<string, { employees: number; planned: number; worked: number; lateMinutes: number; absentHours: number }>();
    for (const r of rows) {
      const k = r.division || 'Без подразделения';
      const d = byDiv.get(k) ?? { employees: 0, planned: 0, worked: 0, lateMinutes: 0, absentHours: 0 };
      d.employees += 1;
      d.planned += r.planned || 0;
      d.worked += r.hoursWorked || 0;
      d.lateMinutes += r.lateMinutes || 0;
      d.absentHours += r.absentNoReason || 0;
      byDiv.set(k, d);
    }
    const disc = discipline.rows ?? [];
    const lateEvents = disc.reduce((s, r) => s + (r.lateCount || 0), 0);
    const onTimeEvents = disc.reduce((s, r) => s + (r.onTimeCount || 0), 0);
    const planned = sum('planned');
    const worked = sum('hoursWorked');
    return {
      from,
      to,
      ...this.scopeNote(scope),
      employees: rows.length,
      totals: {
        plannedHours: planned,
        workedHours: worked,
        workedPctOfPlan: pct(worked, planned),
        lateMinutes: sum('lateMinutes'),
        earlyLeaveMinutes: sum('earlyMinutes'),
        overtimeHours: sum('overtime'),
        absentNoReasonHours: sum('absentNoReason'),
        absentWithReasonHours: sum('absentReason'),
        lateCases: lateEvents,
        onTimeCases: onTimeEvents,
        latePctOfArrivals: pct(lateEvents, lateEvents + onTimeEvents),
        absentDays: disc.reduce((s, r) => s + (r.absentCount || 0), 0),
      },
      byDivision: [...byDiv.entries()]
        .map(([division, d]) => ({
          division,
          employees: d.employees,
          plannedHours: Math.round(d.planned * 10) / 10,
          workedHours: Math.round(d.worked * 10) / 10,
          workedPctOfPlan: pct(d.worked, d.planned),
          lateMinutes: Math.round(d.lateMinutes),
          absentNoReasonHours: Math.round(d.absentHours * 10) / 10,
        }))
        .sort((x, y) => y.employees - x.employees)
        .slice(0, 20),
      mostLate: topN(disc, 10, (r) => r.lateCount)
        .filter((r) => r.lateCount > 0)
        .map((r) => ({ name: r.fullName, division: r.division, lateCount: r.lateCount, lateAvgMinutes: r.lateAvgMinutes })),
      mostAbsent: topN(disc, 10, (r) => r.absentCount)
        .filter((r) => r.absentCount > 0)
        .map((r) => ({ name: r.fullName, division: r.division, absentDays: r.absentCount })),
    };
  }

  private async hiresDismissals(a: Args, ctx: ToolContext) {
    const { from, to } = this.period(a, ctx);
    const scope = await this.divisionScope(a, ctx);
    const gte = new Date(`${from}T00:00:00.000Z`);
    const lte = new Date(`${to}T23:59:59.999Z`);
    const div = scope.ids ? { divisionId: { in: scope.ids } } : {};
    const select = {
      hiredAt: true,
      dismissedAt: true,
      division: { select: { name: true } },
      position: { select: { name: true } },
      dismissalReason: { select: { name: true } },
      employmentSource: true,
    } as const;
    const [hired, dismissed, headStart, headEnd] = await Promise.all([
      this.prisma.employee.findMany({ where: { tenantId: ctx.tenantId, hiredAt: { gte, lte }, ...div }, select }),
      this.prisma.employee.findMany({ where: { tenantId: ctx.tenantId, dismissedAt: { gte, lte }, ...div }, select }),
      this.headcountAt(ctx.tenantId, gte, scope.ids),
      this.headcountAt(ctx.tenantId, lte, scope.ids),
    ]);
    const month = (d: Date | null) => (d ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : '—');
    const monthKey = (d: Date | null) => (d ? d.toISOString().slice(0, 7) : '');
    const months = new Map<string, { month: string; hired: number; dismissed: number }>();
    for (const e of hired) {
      const k = monthKey(e.hiredAt);
      const m = months.get(k) ?? { month: month(e.hiredAt), hired: 0, dismissed: 0 };
      m.hired += 1;
      months.set(k, m);
    }
    for (const e of dismissed) {
      const k = monthKey(e.dismissedAt);
      const m = months.get(k) ?? { month: month(e.dismissedAt), hired: 0, dismissed: 0 };
      m.dismissed += 1;
      months.set(k, m);
    }
    const yearMs = 365.25 * 864e5;
    const tenures = dismissed
      .filter((e) => e.hiredAt && e.dismissedAt)
      .map((e) => (e.dismissedAt!.getTime() - e.hiredAt!.getTime()) / yearMs);
    const avgHead = (headStart + headEnd) / 2;
    return {
      from,
      to,
      ...this.scopeNote(scope),
      hired: hired.length,
      dismissed: dismissed.length,
      net: hired.length - dismissed.length,
      headcountAtStart: headStart,
      headcountAtEnd: headEnd,
      turnoverPct: avgHead ? Math.round((dismissed.length / avgHead) * 1000) / 10 : 0,
      byMonth: [...months.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([, m]) => m),
      hiredByDivision: countBy(hired, (e) => e.division?.name ?? 'Без подразделения').slice(0, 15),
      dismissedByDivision: countBy(dismissed, (e) => e.division?.name ?? 'Без подразделения').slice(0, 15),
      dismissedByPosition: countBy(dismissed, (e) => e.position?.name ?? 'Без должности').slice(0, 15),
      dismissalReasons: countBy(dismissed, (e) => e.dismissalReason?.name ?? 'Не указана').slice(0, 15),
      hiringSources: countBy(hired, (e) => e.employmentSource || 'Не указан').slice(0, 10),
      dismissedAvgTenureYears: tenures.length
        ? Math.round((tenures.reduce((s, x) => s + x, 0) / tenures.length) * 10) / 10
        : null,
      dismissedTenure: countBy(
        tenures.map((y) => (y < 0.25 ? 'до 3 мес.' : y < 1 ? '3–12 мес.' : y < 3 ? '1–3 года' : '3+ лет')),
        (x) => x,
      ),
    };
  }

  private headcountAt(tenantId: string, at: Date, divisionIds: string[] | null) {
    return this.prisma.employee.count({
      where: {
        tenantId,
        ...(divisionIds ? { divisionId: { in: divisionIds } } : {}),
        OR: [{ hiredAt: null }, { hiredAt: { lte: at } }],
        AND: [{ OR: [{ dismissedAt: null }, { dismissedAt: { gt: at } }] }],
      },
    });
  }

  private async managerTurnover(a: Args, ctx: ToolContext) {
    const year = this.year(a, ctx);
    const scope = await this.divisionScope(a, ctx);
    const roots = scope.ids ? scope.all.filter((d) => scope.ids!.includes(d.id) && !scope.ids!.includes(d.parentId ?? '')) : [];
    const matrices = roots.length
      ? await Promise.all(roots.map((r) => this.catalog.managerTurnoverMatrix(ctx.tenantId, { year, divisionId: r.id })))
      : [await this.catalog.managerTurnoverMatrix(ctx.tenantId, { year })];
    const rows = matrices.flatMap((m) => m.rows);
    const months = (v: number[]) =>
      Object.fromEntries(v.map((n, i) => [MONTHS[i], n]).filter(([, n]) => n));
    return {
      year,
      ...this.scopeNote(scope),
      managers: rows.slice(0, 25).map((r) => ({
        manager: r.manager,
        hired: r.hiredTotal,
        dismissed: r.dismissedTotal,
        net: r.net,
        hiredByMonth: months(r.hired),
        dismissedByMonth: months(r.dismissed),
      })),
      totals: {
        hired: rows.reduce((s, r) => s + r.hiredTotal, 0),
        dismissed: rows.reduce((s, r) => s + r.dismissedTotal, 0),
      },
    };
  }

  private async yearSummary(a: Args, ctx: ToolContext) {
    const year = this.year(a, ctx);
    const r = (await this.catalog.yearSummaryDashboard(ctx.tenantId, year)) as Record<string, unknown>;
    const { queries: _q, fetchedAt: _f, ...rest } = r;
    if (!HR_ROLES.includes(ctx.role)) delete rest.payroll;
    return { ...rest, note: 'Данные по всей доступной вам организации; фильтр подразделений здесь не применяется.' };
  }

  private async recruitmentFunnel(a: Args, ctx: ToolContext) {
    const { from, to } = this.period(a, ctx);
    const r = (await this.recruitment.analytics(ctx.tenantId, { from, to })) as Record<string, unknown> & {
      byVacancy?: Array<Record<string, unknown>>;
      byRecruiter?: Array<Record<string, unknown>>;
    };
    const strip = (rows?: Array<Record<string, unknown>>) =>
      (rows ?? []).slice(0, 15).map(({ vacancyId: _v, recruiterId: _r, ...x }) => x);
    return { ...r, from, to, byVacancy: strip(r.byVacancy), byRecruiter: strip(r.byRecruiter) };
  }

  private async tenureOverview(a: Args, ctx: ToolContext) {
    const scope = await this.divisionScope(a, ctx);
    const r = (await this.tenure.overview(ctx.tenantId, {})) as unknown as {
      asOf: string;
      noHireDate: number;
      stages: Array<{ key: string; label: string; title: string }>;
      rows: Array<{
        name: string;
        division: string | null;
        stage: string | null;
        totalDays: number;
        raise?: { eligible: boolean } | null;
      }>;
      pendingRecommendations: number;
    };
    const inScope = scope.ids ? new Set(scope.all.filter((d) => scope.ids!.includes(d.id)).map((d) => d.name)) : null;
    const rows = inScope ? r.rows.filter((x) => x.division && inScope.has(x.division)) : r.rows;
    const days = rows.map((x) => x.totalDays).filter((d) => d > 0);
    const dated = rows.filter((x) => x.stage);
    return {
      asOf: r.asOf,
      ...this.scopeNote(scope),
      employees: rows.length,
      withoutHireDate: rows.length - dated.length,
      stages: r.stages.map((s) => {
        const count = dated.filter((x) => x.stage === s.key).length;
        return { stage: s.label, title: s.title, count, percent: pct(count, dated.length) };
      }),
      avgTenureYears: days.length ? Math.round((days.reduce((s, d) => s + d, 0) / days.length / 365.25) * 10) / 10 : null,
      longestServing: topN(rows, 5, (x) => x.totalDays).map((x) => ({
        name: x.name,
        division: x.division,
        years: Math.round((x.totalDays / 365.25) * 10) / 10,
      })),
      eligibleForRaise: rows.filter((x) => x.raise?.eligible).length,
      pendingRaiseRecommendations: r.pendingRecommendations,
    };
  }

  private async payrollSummary(a: Args, ctx: ToolContext) {
    const year = this.year(a, ctx);
    const scope = await this.divisionScope(a, ctx);
    const [summary, salaries] = await Promise.all([
      this.catalog.yearSummaryDashboard(ctx.tenantId, year) as Promise<{
        payroll?: { hasData: boolean; payments: Array<{ label: string; amount: number }>; accrued: unknown; withheld: unknown };
      }>,
      this.prisma.employee.findMany({
        where: {
          tenantId: ctx.tenantId,
          status: { not: 'dismissed' },
          baseSalary: { not: null },
          ...(scope.ids ? { divisionId: { in: scope.ids } } : {}),
        },
        select: { baseSalary: true, division: { select: { name: true } } },
      }),
    ]);
    const vals = salaries.map((s) => Number(s.baseSalary));
    const byDiv = new Map<string, number[]>();
    for (const s of salaries) {
      const k = s.division?.name ?? 'Без подразделения';
      byDiv.set(k, [...(byDiv.get(k) ?? []), Number(s.baseSalary)]);
    }
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0);
    return {
      year,
      ...this.scopeNote(scope),
      currency: 'UZS',
      payments: summary.payroll?.hasData ? summary.payroll.payments : 'Нет данных о выплатах за год',
      accrued: summary.payroll?.accrued ?? null,
      withheld: summary.payroll?.withheld ?? null,
      employeesWithSalary: vals.length,
      avgBaseSalary: avg(vals),
      minBaseSalary: vals.length ? Math.min(...vals) : 0,
      maxBaseSalary: vals.length ? Math.max(...vals) : 0,
      monthlyBaseSalaryFund: Math.round(vals.reduce((s, x) => s + x, 0)),
      avgBaseSalaryByDivision: [...byDiv.entries()]
        .map(([division, xs]) => ({ division, employees: xs.length, avgBaseSalary: avg(xs) }))
        .sort((x, y) => y.employees - x.employees)
        .slice(0, 20),
    };
  }

  private async findEmployees(a: Args, ctx: ToolContext) {
    const scope = await this.divisionScope(a, ctx);
    const q = typeof a.query === 'string' ? a.query.trim().slice(0, 80) : '';
    const status = a.status === 'dismissed' ? 'dismissed' : a.status === 'all' ? null : 'active';
    const words = q.split(/\s+/).filter(Boolean).slice(0, 3);
    const rows = await this.prisma.employee.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(status === 'active' ? { status: { not: 'dismissed' } } : status ? { status } : {}),
        ...(scope.ids ? { divisionId: { in: scope.ids } } : {}),
        AND: words.map((w) => ({
          OR: [
            { lastName: { contains: w, mode: 'insensitive' as const } },
            { firstName: { contains: w, mode: 'insensitive' as const } },
            { middleName: { contains: w, mode: 'insensitive' as const } },
            { tabNumber: { contains: w } },
            { position: { name: { contains: w, mode: 'insensitive' as const } } },
            { division: { name: { contains: w, mode: 'insensitive' as const } } },
          ],
        })),
      },
      select: {
        lastName: true,
        firstName: true,
        middleName: true,
        tabNumber: true,
        status: true,
        hiredAt: true,
        dismissedAt: true,
        division: { select: { name: true } },
        position: { select: { name: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 30,
    });
    return {
      ...this.scopeNote(scope),
      found: rows.length,
      employees: rows.map((e) => ({
        name: fio(e),
        tabNumber: e.tabNumber,
        division: e.division?.name ?? null,
        position: e.position?.name ?? null,
        status: e.status,
        hiredAt: e.hiredAt ? ymd(e.hiredAt) : null,
        dismissedAt: e.dismissedAt ? ymd(e.dismissedAt) : null,
      })),
    };
  }
}
