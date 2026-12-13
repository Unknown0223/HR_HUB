export type ScheduleSession = {
  id: string;
  weekNumber: number;
  weekday: string;
  sessionDate: string;
  time: string | null;
  location: string | null;
  topic: string;
  audience: string;
};

export type ScheduleMonth = {
  id: string;
  year: number;
  month: number;
  visible: boolean;
  sessions: ScheduleSession[];
};

export type ScheduleWeekSession = ScheduleSession & {
  monthId: string;
  year: number;
  month: number;
  monthVisible: boolean;
};

const MONTHS_SHORT = ['янв.', 'фев.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сен.', 'окт.', 'ноя.', 'дек.'];
const MONTHS_LONG = [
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
];
const WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const WEEKDAY_LONG: Record<string, string> = {
  Пн: 'Понедельник',
  Вт: 'Вторник',
  Ср: 'Среда',
  Чт: 'Четверг',
  Пт: 'Пятница',
  Сб: 'Суббота',
  Вс: 'Воскресенье',
};

export const SCHEDULE_WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function formatScheduleDate(value: string): string {
  const date = parseIsoDate(value);
  if (!date) return value;
  return `${date.getUTCDate()} ${MONTHS_SHORT[date.getUTCMonth()]}`;
}

export function monthLabel(year: number, month: number): string {
  const name = MONTHS_LONG[month - 1];
  return name ? `${name} ${year}` : `${year}-${String(month).padStart(2, '0')}`;
}

export function weekdayFromDate(value: string): string | null {
  const date = parseIsoDate(value);
  if (!date) return null;
  return WEEKDAYS[date.getUTCDay()] ?? null;
}

export function weekdayLabel(value: string): string {
  return WEEKDAY_LONG[value] ?? value;
}

export function groupScheduleWeeks(
  months: ScheduleMonth[],
  monthId: string,
  query: string,
): { weekNumber: number; sessions: ScheduleWeekSession[] }[] {
  const needle = query.trim().toLocaleLowerCase('ru-RU');
  const sessions = months
    .filter((month) => !monthId || month.id === monthId)
    .flatMap((month) =>
      month.sessions.map((session) => ({
        ...session,
        monthId: month.id,
        year: month.year,
        month: month.month,
        monthVisible: month.visible,
      })),
    )
    .filter((session) => {
      if (!needle) return true;
      return [session.topic, session.location, session.audience, session.weekday]
        .filter((value): value is string => Boolean(value && value.trim()))
        .some((value) => value.toLocaleLowerCase('ru-RU').includes(needle));
    })
    .sort(
      (a, b) =>
        a.weekNumber - b.weekNumber ||
        a.sessionDate.localeCompare(b.sessionDate) ||
        (a.time ?? '').localeCompare(b.time ?? ''),
    );

  const weeks = new Map<number, ScheduleWeekSession[]>();
  for (const session of sessions) {
    const list = weeks.get(session.weekNumber) ?? [];
    list.push(session);
    weeks.set(session.weekNumber, list);
  }
  return [...weeks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([weekNumber, rows]) => ({ weekNumber, sessions: rows }));
}
