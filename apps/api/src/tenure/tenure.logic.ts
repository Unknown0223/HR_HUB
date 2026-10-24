/** Tenure stages, exact durations and the salary raise formula. No I/O: everything here is unit-tested. */

export type StageKey = 'd7' | 'd31' | 'd62' | 'm3' | 'm6' | 'y1' | 'y2' | 'y3' | 'y3plus';

type Until = { days: number } | { months: number } | null;

export type TenureStage = {
  key: StageKey;
  until: Until;
  label: string;
  title: string;
  labelUz: string;
  titleUz: string;
  color: string;
};

export const TENURE_STAGES: TenureStage[] = [
  { key: 'd7', until: { days: 7 }, label: 'До 7 дней', title: 'Первая неделя', labelUz: '7 kungacha', titleUz: 'Birinchi hafta', color: '#e5484d' },
  { key: 'd31', until: { days: 31 }, label: 'До 31 дня', title: 'Первый месяц', labelUz: '31 kungacha', titleUz: 'Birinchi oy', color: '#f76b15' },
  { key: 'd62', until: { days: 62 }, label: 'До 62 дней', title: 'Второй месяц', labelUz: '62 kungacha', titleUz: 'Ikkinchi oy', color: '#f59f00' },
  { key: 'm3', until: { months: 3 }, label: 'До 3 мес.', title: 'Конец испытательного', labelUz: '3 oygacha', titleUz: 'Sinov muddati yakuni', color: '#74b816' },
  { key: 'm6', until: { months: 6 }, label: 'До 6 мес.', title: 'Полная адаптация', labelUz: '6 oygacha', titleUz: 'To‘liq moslashuv', color: '#12b886' },
  { key: 'y1', until: { months: 12 }, label: 'До 1 года', title: 'Часть команды', labelUz: '1 yilgacha', titleUz: 'Jamoa a’zosi', color: '#475569' },
  { key: 'y2', until: { months: 24 }, label: 'До 2 лет', title: 'Опытный сотрудник', labelUz: '2 yilgacha', titleUz: 'Tajribali xodim', color: '#0ca678' },
  { key: 'y3', until: { months: 36 }, label: 'До 3 лет', title: 'Старший сотрудник', labelUz: '3 yilgacha', titleUz: 'Katta xodim', color: '#099268' },
  { key: 'y3plus', until: null, label: 'После 3 лет', title: 'Ветеран компании', labelUz: '3 yildan ortiq', titleUz: 'Kompaniya faxriysi', color: '#1e293b' },
];

const DAY = 86_400_000;

/** All dates are UTC midnights (Prisma `@db.Date`). */
export function addDays(d: Date, n: number) {
  return new Date(d.getTime() + n * DAY);
}

/** Calendar months; the 31st plus one month lands on the last day of a shorter month. */
export function addMonths(d: Date, n: number) {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}

export function stageEnd(hiredAt: Date, stage: TenureStage): Date | null {
  if (!stage.until) return null;
  return 'days' in stage.until ? addDays(hiredAt, stage.until.days) : addMonths(hiredAt, stage.until.months);
}

export function stageIndex(hiredAt: Date, asOf: Date) {
  const i = TENURE_STAGES.findIndex((s) => {
    const end = stageEnd(hiredAt, s);
    return end != null && asOf < end;
  });
  return i === -1 ? TENURE_STAGES.length - 1 : i;
}

export function stageOf(hiredAt: Date, asOf: Date) {
  return TENURE_STAGES[stageIndex(hiredAt, asOf)];
}

export type Ymd = { years: number; months: number; days: number; totalDays: number };

export function diffYmd(from: Date, to: Date): Ymd {
  const totalDays = Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY));
  if (to <= from) return { years: 0, months: 0, days: 0, totalDays: 0 };
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (addMonths(from, months) > to) months -= 1;
  const days = Math.round((to.getTime() - addMonths(from, months).getTime()) / DAY);
  return { years: Math.floor(months / 12), months: months % 12, days, totalDays };
}

export function fullMonths(from: Date, to: Date) {
  const d = diffYmd(from, to);
  return d.years * 12 + d.months;
}

function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

export function formatYmd(d: Ymd, lang: 'ru' | 'uz' = 'ru') {
  const parts: string[] = [];
  if (lang === 'uz') {
    if (d.years) parts.push(`${d.years} yil`);
    if (d.months) parts.push(`${d.months} oy`);
    if (d.days || !parts.length) parts.push(`${d.days} kun`);
    return parts.join(' ');
  }
  if (d.years) parts.push(`${d.years} ${plural(d.years, 'год', 'года', 'лет')}`);
  if (d.months) parts.push(`${d.months} мес.`);
  if (d.days || !parts.length) parts.push(`${d.days} дн.`);
  return parts.join(' ');
}

export type StagePoint = {
  key: StageKey;
  title: string;
  titleUz: string;
  label: string;
  labelUz: string;
  color: string;
  startsAt: string;
  endsAt: string | null;
  reached: boolean;
  current: boolean;
};

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function stageTimeline(hiredAt: Date, asOf: Date): StagePoint[] {
  const cur = stageIndex(hiredAt, asOf);
  let start = hiredAt;
  return TENURE_STAGES.map((s, i) => {
    const end = stageEnd(hiredAt, s);
    const point: StagePoint = {
      key: s.key,
      title: s.title,
      titleUz: s.titleUz,
      label: s.label,
      labelUz: s.labelUz,
      color: s.color,
      startsAt: ymd(start),
      endsAt: end ? ymd(end) : null,
      reached: i <= cur,
      current: i === cur,
    };
    if (end) start = end;
    return point;
  });
}

/** Where the employee is now and how far the next stage is. `to` is the dismissal date for former staff. */
export function tenureSnapshot(hiredAt: Date, to: Date) {
  const idx = stageIndex(hiredAt, to);
  const stage = TENURE_STAGES[idx];
  const end = stageEnd(hiredAt, stage);
  const prevEnd = idx > 0 ? stageEnd(hiredAt, TENURE_STAGES[idx - 1]) : hiredAt;
  const span = end && prevEnd ? end.getTime() - prevEnd.getTime() : 0;
  const progress = end && prevEnd && span > 0 ? Math.min(1, (to.getTime() - prevEnd.getTime()) / span) : 1;
  const duration = diffYmd(hiredAt, to);
  return {
    duration,
    stage,
    stageProgress: Math.round(progress * 100),
    next: end
      ? {
          stage: TENURE_STAGES[idx + 1],
          date: ymd(end),
          daysLeft: Math.max(0, Math.round((end.getTime() - to.getTime()) / DAY)),
        }
      : null,
  };
}

// ───────────────────────── salary raise ─────────────────────────

export type RaiseSettings = {
  enabled: boolean;
  /** Tenure points that trigger a review, e.g. 12 months → +10 %. */
  milestones: { months: number; percent: number }[];
  /** After the last milestone: one more review every N months (0 = off). */
  repeatEveryMonths: number;
  repeatPercent: number;
  /** No suggestion until this long after the last posted wage change (or hire). */
  minMonthsSinceRaise: number;
  /** Window for Bitrix tasks, lateness and incidents. */
  lookbackMonths: number;
  /** Fewer Bitrix tasks than this and the Bitrix factor is ignored. */
  minTasks: number;
  weights: { bitrix: number; discipline: number; incidents: number };
  /** Score thresholds for the bands; below `fair` nothing is suggested. */
  bands: { excellent: number; good: number; fair: number };
  multipliers: { excellent: number; good: number; fair: number };
  /** Suggested salary is rounded to this step (sum). */
  roundTo: number;
  /** Congratulate employees on work anniversaries (app + Telegram). */
  notifyEmployees: boolean;
};

export const DEFAULT_RAISE_SETTINGS: RaiseSettings = {
  enabled: true,
  milestones: [
    { months: 12, percent: 10 },
    { months: 24, percent: 10 },
    { months: 36, percent: 15 },
  ],
  repeatEveryMonths: 12,
  repeatPercent: 7,
  minMonthsSinceRaise: 12,
  lookbackMonths: 6,
  minTasks: 5,
  weights: { bitrix: 50, discipline: 30, incidents: 20 },
  bands: { excellent: 85, good: 70, fair: 50 },
  multipliers: { excellent: 1.25, good: 1, fair: 0.5 },
  roundTo: 10_000,
  notifyEmployees: true,
};

function num(v: unknown, def: number, min: number, max: number) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function mergeRaiseSettings(raw: unknown): RaiseSettings {
  const r = obj(raw);
  const d = DEFAULT_RAISE_SETTINGS;
  const w = obj(r.weights);
  const b = obj(r.bands);
  const m = obj(r.multipliers);
  const milestones = Array.isArray(r.milestones)
    ? r.milestones
        .map((x) => obj(x))
        .map((x) => ({ months: Math.round(num(x.months, 0, 0, 600)), percent: num(x.percent, 0, 0, 100) }))
        .filter((x) => x.months > 0)
        .sort((a, c) => a.months - c.months)
        .filter((x, i, a) => i === 0 || a[i - 1].months !== x.months)
    : d.milestones;
  const fair = num(b.fair, d.bands.fair, 0, 100);
  const good = Math.max(fair, num(b.good, d.bands.good, 0, 100));
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    milestones,
    repeatEveryMonths: Math.round(num(r.repeatEveryMonths, d.repeatEveryMonths, 0, 120)),
    repeatPercent: num(r.repeatPercent, d.repeatPercent, 0, 100),
    minMonthsSinceRaise: Math.round(num(r.minMonthsSinceRaise, d.minMonthsSinceRaise, 0, 120)),
    lookbackMonths: Math.round(num(r.lookbackMonths, d.lookbackMonths, 1, 36)),
    minTasks: Math.round(num(r.minTasks, d.minTasks, 0, 1000)),
    weights: {
      bitrix: num(w.bitrix, d.weights.bitrix, 0, 100),
      discipline: num(w.discipline, d.weights.discipline, 0, 100),
      incidents: num(w.incidents, d.weights.incidents, 0, 100),
    },
    bands: { excellent: Math.max(good, num(b.excellent, d.bands.excellent, 0, 100)), good, fair },
    multipliers: {
      excellent: num(m.excellent, d.multipliers.excellent, 0, 5),
      good: num(m.good, d.multipliers.good, 0, 5),
      fair: num(m.fair, d.multipliers.fair, 0, 5),
    },
    roundTo: Math.round(num(r.roundTo, d.roundTo, 1, 10_000_000)),
    notifyEmployees: typeof r.notifyEmployees === 'boolean' ? r.notifyEmployees : d.notifyEmployees,
  };
}

export type Milestone = { key: string; months: number; percent: number };

/** Highest milestone reached at `tenureMonths`, including the repeating ones after the list. */
export function milestoneFor(tenureMonths: number, s: RaiseSettings): Milestone | null {
  let best: Milestone | null = null;
  for (const m of s.milestones) {
    if (m.months <= tenureMonths) best = { key: `m${m.months}`, months: m.months, percent: m.percent };
  }
  const last = s.milestones[s.milestones.length - 1];
  if (last && s.repeatEveryMonths > 0) {
    for (let k = last.months + s.repeatEveryMonths; k <= tenureMonths; k += s.repeatEveryMonths) {
      best = { key: `m${k}`, months: k, percent: s.repeatPercent };
    }
  }
  return best;
}

export type BitrixStats = { total: number; done: number; doneOnTime: number; overdue: number };
export type AttendanceStats = { worked: number; late: number };
export type Band = 'excellent' | 'good' | 'fair' | 'low';

export type Factor = {
  key: 'bitrix' | 'discipline' | 'incidents';
  score: number | null;
  weight: number;
  detail: string;
};

export type RaiseInput = {
  hiredAt: Date;
  asOf: Date;
  lastRaiseAt: Date | null;
  baseSalary: number | null;
  bitrix: BitrixStats | null;
  attendance: AttendanceStats | null;
  incidents: number;
};

export type RaiseResult = {
  eligible: boolean;
  /** why there is no suggestion: no_milestone | recent_raise | low_score | disabled */
  reason: string | null;
  milestone: Milestone | null;
  tenureMonths: number;
  monthsSinceRaise: number;
  nextReviewAt: string | null;
  score: number | null;
  band: Band | null;
  lowData: boolean;
  factors: Factor[];
  basePercent: number;
  percent: number;
  recommendedSalary: number | null;
};

export function scoreFactors(input: Pick<RaiseInput, 'bitrix' | 'attendance' | 'incidents'>, s: RaiseSettings) {
  const factors: Factor[] = [];
  const b = input.bitrix;
  factors.push(
    b && b.total >= Math.max(1, s.minTasks)
      ? {
          key: 'bitrix',
          score: Math.round((100 * (b.doneOnTime + 0.5 * Math.max(0, b.done - b.doneOnTime))) / b.total),
          weight: s.weights.bitrix,
          detail: `Задач ${b.total}: выполнено ${b.done}, в срок ${b.doneOnTime}, просрочено ${b.overdue}`,
        }
      : {
          key: 'bitrix',
          score: null,
          weight: s.weights.bitrix,
          detail: b ? `Мало задач (${b.total} < ${s.minTasks})` : 'Нет данных Bitrix24',
        },
  );
  const a = input.attendance;
  factors.push(
    a && a.worked >= 10
      ? {
          key: 'discipline',
          score: Math.round(100 * Math.max(0, 1 - (2 * a.late) / a.worked)),
          weight: s.weights.discipline,
          detail: `Рабочих дней ${a.worked}, опозданий ${a.late}`,
        }
      : {
          key: 'discipline',
          score: null,
          weight: s.weights.discipline,
          detail: a ? `Мало отмеченных дней (${a.worked})` : 'Нет данных посещаемости',
        },
  );
  factors.push({
    key: 'incidents',
    score: Math.max(0, 100 - 25 * input.incidents),
    weight: s.weights.incidents,
    detail: input.incidents ? `Инцидентов: ${input.incidents}` : 'Инцидентов нет',
  });
  const used = factors.filter((f) => f.score != null && f.weight > 0);
  const totalWeight = used.reduce((acc, f) => acc + f.weight, 0);
  const score = totalWeight ? Math.round(used.reduce((acc, f) => acc + f.weight * (f.score as number), 0) / totalWeight) : null;
  const lowData = !factors.some((f) => f.key !== 'incidents' && f.score != null);
  return { factors, score, lowData };
}

export function bandOf(score: number | null, s: RaiseSettings): Band | null {
  if (score == null) return null;
  if (score >= s.bands.excellent) return 'excellent';
  if (score >= s.bands.good) return 'good';
  if (score >= s.bands.fair) return 'fair';
  return 'low';
}

export function roundSalary(value: number, step: number) {
  return Math.round(value / step) * step;
}

export function evaluateRaise(input: RaiseInput, s: RaiseSettings): RaiseResult {
  const tenureMonths = fullMonths(input.hiredAt, input.asOf);
  const since = input.lastRaiseAt && input.lastRaiseAt > input.hiredAt ? input.lastRaiseAt : input.hiredAt;
  const monthsSinceRaise = fullMonths(since, input.asOf);
  const milestone = milestoneFor(tenureMonths, s);
  const { factors, score, lowData } = scoreFactors(input, s);
  const band = bandOf(score, s);

  const upcoming = [...s.milestones.map((m) => m.months)];
  const last = s.milestones[s.milestones.length - 1];
  if (last && s.repeatEveryMonths > 0) {
    for (let k = last.months + s.repeatEveryMonths; k <= tenureMonths + s.repeatEveryMonths; k += s.repeatEveryMonths) {
      upcoming.push(k);
    }
  }
  const nextMonths = upcoming.find((m) => m > tenureMonths);
  const cooldownEnd = addMonths(since, s.minMonthsSinceRaise);
  const nextMilestoneAt = nextMonths != null ? addMonths(input.hiredAt, nextMonths) : null;

  const base: RaiseResult = {
    eligible: false,
    reason: null,
    milestone,
    tenureMonths,
    monthsSinceRaise,
    nextReviewAt: null,
    score,
    band,
    lowData,
    factors,
    basePercent: milestone?.percent ?? 0,
    percent: 0,
    recommendedSalary: null,
  };

  if (!s.enabled) return { ...base, reason: 'disabled' };

  const milestoneAt = milestone ? addMonths(input.hiredAt, milestone.months) : null;
  const consumed = milestoneAt != null && input.lastRaiseAt != null && input.lastRaiseAt >= milestoneAt;
  if (!milestone || consumed) {
    const at = nextMilestoneAt && nextMilestoneAt > cooldownEnd ? nextMilestoneAt : nextMilestoneAt ? cooldownEnd : null;
    return { ...base, reason: 'no_milestone', nextReviewAt: at ? ymd(at) : null };
  }
  if (monthsSinceRaise < s.minMonthsSinceRaise) {
    return { ...base, reason: 'recent_raise', nextReviewAt: ymd(cooldownEnd) };
  }
  // With neither Bitrix nor attendance data, a clean incident record alone does not earn the bonus.
  const mult = band === 'low' ? 0 : band == null || lowData ? s.multipliers.good : s.multipliers[band];
  if (mult <= 0) return { ...base, reason: 'low_score' };

  const percent = Math.round(milestone.percent * mult * 10) / 10;
  return {
    ...base,
    eligible: percent > 0,
    reason: percent > 0 ? null : 'low_score',
    percent,
    recommendedSalary:
      input.baseSalary && input.baseSalary > 0
        ? roundSalary(input.baseSalary * (1 + percent / 100), s.roundTo)
        : null,
  };
}

export const REASON_LABELS: Record<string, string> = {
  no_milestone: 'Срок пересмотра ещё не наступил',
  recent_raise: 'Недавно было повышение',
  low_score: 'Низкая оценка — повышение не рекомендуется',
  disabled: 'Рекомендации отключены',
};

export const BAND_LABELS: Record<Band, string> = {
  excellent: 'Отлично',
  good: 'Хорошо',
  fair: 'Удовлетворительно',
  low: 'Низкая',
};

/** Work anniversary on `asOf`, if any (whole years since hire). */
export function anniversaryYears(hiredAt: Date, asOf: Date) {
  const d = diffYmd(hiredAt, asOf);
  return d.years > 0 && d.months === 0 && d.days === 0 ? d.years : 0;
}
