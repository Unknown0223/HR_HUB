import { ATTENDANCE_TZ, ymdInTz } from '../attendance/attendance-day';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function zonedParts(when: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(when);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const dayIndex = Math.max(0, WEEKDAYS.indexOf(weekday as (typeof WEEKDAYS)[number]));
  return { dayIndex, hour: Number.isFinite(hour) ? hour % 24 : 0 };
}

const CLOSED_STAGES = new Set(['hired', 'rejected', 'reserve']);

function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round(((to.getTime() - from.getTime()) / 86400000) * 10) / 10);
}

function dwellEnd(row: { stage: string; stageChangedAt: Date }, now: Date): Date {
  return CLOSED_STAGES.has(row.stage) ? row.stageChangedAt : now;
}

export function applicationHeatmap(
  dates: Date[],
  timeZone = ATTENDANCE_TZ,
): { cells: number[][]; max: number } {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const d of dates) {
    const { dayIndex, hour } = zonedParts(d, timeZone);
    cells[dayIndex][hour] += 1;
  }
  const max = cells.reduce((m, row) => Math.max(m, ...row), 0);
  return { cells, max };
}

export function avgDaysOnStage(
  rows: {
    stage: string;
    createdAt: Date;
    stageChangedAt: Date;
    stageEvents: { toStage: string; createdAt: Date }[];
  }[],
  now: Date,
): { stage: string; avgDays: number | null }[] {
  const sums = new Map<string, { total: number; n: number }>();
  const add = (stage: string, days: number) => {
    const cur = sums.get(stage) ?? { total: 0, n: 0 };
    cur.total += days;
    cur.n += 1;
    sums.set(stage, cur);
  };

  for (const row of rows) {
    const events = [...row.stageEvents].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const openEnd = dwellEnd(row, now);
    if (!events.length) {
      add(row.stage, daysBetween(row.createdAt, openEnd));
      continue;
    }
    for (let i = 0; i < events.length; i++) {
      const start = i === 0 ? row.createdAt : events[i].createdAt;
      const end = i + 1 < events.length ? events[i + 1].createdAt : openEnd;
      add(events[i].toStage, daysBetween(start, end));
    }
  }

  const stages = [...new Set([...sums.keys(), 'response', 'interview', 'internship', 'hired', 'rejected', 'reserve'])];
  return stages.map((stage) => {
    const s = sums.get(stage);
    return { stage, avgDays: s && s.n ? Math.round((s.total / s.n) * 10) / 10 : null };
  });
}

export function dailyApplicationTrend(
  rows: { createdAt: Date; hiredAt: Date | null; stage: string }[],
  fromYmd: string,
  toYmd: string,
  timeZone = ATTENDANCE_TZ,
): { day: string; applications: number; hired: number }[] {
  const days: { day: string; applications: number; hired: number }[] = [];
  const cursor = new Date(`${fromYmd}T00:00:00.000Z`);
  const end = new Date(`${toYmd}T00:00:00.000Z`);
  while (cursor.getTime() <= end.getTime()) {
    days.push({ day: cursor.toISOString().slice(0, 10), applications: 0, hired: 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  const byDay = new Map(days.map((d) => [d.day, d]));
  for (const row of rows) {
    const created = ymdInTz(row.createdAt, timeZone);
    const app = byDay.get(created);
    if (app) app.applications += 1;
    if (row.stage === 'hired' && row.hiredAt) {
      const hiredDay = ymdInTz(row.hiredAt, timeZone);
      const hire = byDay.get(hiredDay);
      if (hire) hire.hired += 1;
    }
  }
  return days;
}
