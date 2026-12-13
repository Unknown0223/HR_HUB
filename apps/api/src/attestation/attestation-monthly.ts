export const MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
] as const;

export type MonthScoreValue = number | null | 'skip';

export type MonthlyAttempt = {
  id?: string;
  examType: string;
  examTitle?: string;
  finishedAt: string;
  scorePercent: number | null;
  passed?: boolean;
};

export type MonthlyImportEmployee = { id: string; fullName: string };

export type MonthlyImportScore = {
  employeeId: string;
  month: number;
  score: number | null;
  skipped: boolean;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function parseAttestationYear(raw: string | undefined, fallback: number): number {
  const year = Number(raw);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return fallback;
  return year;
}

export function attemptAfterYearClear(finishedAt: string, clearedAt: string | null): boolean {
  if (!clearedAt) return true;
  const finished = new Date(finishedAt).getTime();
  const cleared = new Date(clearedAt).getTime();
  if (Number.isNaN(finished) || Number.isNaN(cleared)) return false;
  return finished > cleared;
}

export function tashkentYearMonth(value: Date | string): { year: number; month: number } | null {
  const finished = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(finished.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(finished);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;
  return { year, month };
}

export function monthlyAverage(values: MonthScoreValue[]): number | null {
  const nums = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (!nums.length) return null;
  return round2(nums.reduce((sum, value) => sum + value, 0) / nums.length);
}

export function monthlyTestsInMonth(attempts: MonthlyAttempt[], year: number, month: number): MonthlyAttempt[] {
  return attempts.filter((attempt) => {
    if (attempt.examType !== 'monthly' || attempt.scorePercent == null) return false;
    const finished = tashkentYearMonth(attempt.finishedAt);
    return Boolean(finished && finished.year === year && finished.month === month);
  });
}

export function monthlyTestAverage(attempts: MonthlyAttempt[], year: number, month: number): number | null {
  return monthlyAverage(monthlyTestsInMonth(attempts, year, month).map((attempt) => attempt.scorePercent));
}

export function resolveMonthCell(input: {
  storedScore: number | null;
  storedSkipped: boolean;
  testScore: number | null;
}): { score: MonthScoreValue; source: 'manual' | 'test' } {
  if (input.storedSkipped) return { score: 'skip', source: 'manual' };
  if (input.storedScore != null) return { score: input.storedScore, source: 'manual' };
  if (input.testScore != null) return { score: input.testScore, source: 'test' };
  return { score: null, source: 'manual' };
}

export function formatMonthlyCell(score: MonthScoreValue, source: 'manual' | 'test'): string {
  if (score === null) return '—';
  if (score === 'skip') return 'НЕ проходил';
  const text = `${score.toFixed(2)}%`;
  return source === 'test' ? `${text}•тест` : text;
}

export function quarterMonths(quarter: number): number[] {
  const start = (quarter - 1) * 3 + 1;
  return [start, start + 1, start + 2];
}

export function quarterTestAttempt(
  attempts: MonthlyAttempt[],
  year: number,
  quarter: number,
): MonthlyAttempt | null {
  const months = new Set(quarterMonths(quarter));
  let latest: { at: number; attempt: MonthlyAttempt } | null = null;
  for (const attempt of attempts) {
    if (attempt.examType !== 'quarterly' || attempt.scorePercent == null) continue;
    const finished = tashkentYearMonth(attempt.finishedAt);
    if (!finished) continue;
    if (finished.year !== year) continue;
    if (!months.has(finished.month)) continue;
    const at = new Date(attempt.finishedAt).getTime();
    if (Number.isNaN(at)) continue;
    if (!latest || at > latest.at) latest = { at, attempt };
  }
  return latest ? latest.attempt : null;
}

export function quarterTestScore(attempts: MonthlyAttempt[], year: number, quarter: number): number | null {
  return quarterTestAttempt(attempts, year, quarter)?.scorePercent ?? null;
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');
}

function parseScoreCell(raw: string): { score: number | null; skipped: boolean } | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^не\s*проходил$/i.test(text.replace(/ё/g, 'е'))) {
    return { score: null, skipped: true };
  }
  const numeric = Number(text.replace('%', '').replace(',', '.'));
  if (!Number.isFinite(numeric)) return null;
  return { score: numeric, skipped: false };
}

export function parseMonthlyImportRows(
  rows: string[][],
  employees: MonthlyImportEmployee[],
): { rows: MonthlyImportScore[]; errors: { row: number; message: string }[] } {
  const header = rows[0] ?? [];
  const nameIndex = header.findIndex((cell) => /сотрудник/i.test(cell));
  const monthIndexes = MONTH_NAMES.map((name) => header.findIndex((cell) => cell.trim() === name));
  const byName = new Map<string, MonthlyImportEmployee[]>();
  for (const employee of employees) {
    const key = normalizeName(employee.fullName);
    byName.set(key, [...(byName.get(key) ?? []), employee]);
  }

  const out: MonthlyImportScore[] = [];
  const errors: { row: number; message: string }[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const name = nameIndex >= 0 ? String(row[nameIndex] ?? '').trim() : '';
    if (!name && row.every((cell) => !String(cell ?? '').trim())) continue;
    const matches = byName.get(normalizeName(name)) ?? [];
    if (matches.length !== 1) {
      errors.push({ row: i + 1, message: `Сотрудник не найден: ${name || '—'}` });
      continue;
    }
    MONTH_NAMES.forEach((_, monthIndex) => {
      const col = monthIndexes[monthIndex];
      if (col < 0) return;
      const parsed = parseScoreCell(String(row[col] ?? ''));
      if (!parsed) return;
      out.push({
        employeeId: matches[0].id,
        month: monthIndex + 1,
        score: parsed.score,
        skipped: parsed.skipped,
      });
    });
  }

  return { rows: out, errors };
}
