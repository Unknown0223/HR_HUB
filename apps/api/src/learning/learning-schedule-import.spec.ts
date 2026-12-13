import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SCHEDULE_AUDIENCE,
  SCHEDULE_IMPORT_HEADER,
  employeeSeesSession,
  parseScheduleRows,
  resolveScheduleAudienceOnCreate,
  resolveScheduleAudienceOnUpdate,
  nextScheduleSessionMonth,
  scheduleSessionDateMonthError,
} from './learning-schedule-import';

test('schedule import header is fixed', () => {
  assert.deepEqual(SCHEDULE_IMPORT_HEADER, [
    'Месяц',
    'Неделя',
    'День',
    'Дата',
    'Время',
    'Место',
    'Тема',
    'Аудитория',
  ]);
});

test('parseScheduleRows rejects a data row with empty Тема and names the row number', () => {
  const rows = [
    [...SCHEDULE_IMPORT_HEADER],
    ['12.2025', '1', 'Пн', '01.12.2025', '10:00', 'Зал', '', ''],
  ];
  const result = parseScheduleRows(rows);
  assert.equal(result.sessions.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0]?.row, 2);
  assert.match(result.errors[0]?.message ?? '', /Тема/i);
});

test('parseScheduleRows rejects a date outside the stated month', () => {
  const rows = [
    [...SCHEDULE_IMPORT_HEADER],
    ['12.2025', '1', 'Пн', '02.01.2026', '10:00', 'Зал', 'Охрана труда', ''],
  ];
  const result = parseScheduleRows(rows);
  assert.equal(result.sessions.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0]?.row, 2);
  assert.match(result.errors[0]?.message ?? '', /месяц/i);
});

test('parseScheduleRows rejects a row with an empty weekday', () => {
  const rows = [
    [...SCHEDULE_IMPORT_HEADER],
    ['12.2025', '1', '', '10.12.2025', '10:00', 'Зал', 'Охрана труда', ''],
  ];
  const result = parseScheduleRows(rows);
  assert.equal(result.sessions.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0]?.row, 2);
  assert.match(result.errors[0]?.message ?? '', /День/i);
});

test('parseScheduleRows imports a valid row', () => {
  const rows = [
    [...SCHEDULE_IMPORT_HEADER],
    [
      '12.2025',
      '2',
      'Вт',
      '10.12.2025',
      '14:30',
      'Офис',
      'Охрана труда',
      'Торговые представители',
    ],
  ];
  const result = parseScheduleRows(rows);
  assert.equal(result.errors.length, 0);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0]?.topic, 'Охрана труда');
  assert.equal(result.sessions[0]?.year, 2025);
  assert.equal(result.sessions[0]?.month, 12);
  assert.equal(result.sessions[0]?.weekNumber, 2);
});

test('employeeSeesSession hides everything when the month is not visible', () => {
  assert.equal(
    employeeSeesSession({ monthVisible: false, audience: '', positionName: 'X' }),
    false,
  );
});

test('employeeSeesSession shows any employee when audience is empty on a visible month', () => {
  assert.equal(
    employeeSeesSession({ monthVisible: true, audience: '', positionName: 'X' }),
    true,
  );
});

test('employeeSeesSession limits Торговые представители to matching position names', () => {
  assert.equal(
    employeeSeesSession({
      monthVisible: true,
      audience: DEFAULT_SCHEDULE_AUDIENCE,
      positionName: DEFAULT_SCHEDULE_AUDIENCE,
    }),
    true,
  );
  assert.equal(
    employeeSeesSession({
      monthVisible: true,
      audience: DEFAULT_SCHEDULE_AUDIENCE,
      positionName: 'Кассир',
    }),
    false,
  );
});

test('resolveScheduleAudienceOnCreate defaults when omitted and preserves explicit empty', () => {
  assert.equal(resolveScheduleAudienceOnCreate(undefined), DEFAULT_SCHEDULE_AUDIENCE);
  assert.equal(resolveScheduleAudienceOnCreate(''), '');
  assert.equal(resolveScheduleAudienceOnCreate('  '), '');
  assert.equal(resolveScheduleAudienceOnCreate('Кассир'), 'Кассир');
});

test('resolveScheduleAudienceOnUpdate preserves explicit empty audience', () => {
  assert.equal(resolveScheduleAudienceOnUpdate(''), '');
  assert.equal(resolveScheduleAudienceOnUpdate(' Менеджер '), 'Менеджер');
});

test('schedule update keeps the old month unless a new date or month is sent', () => {
  assert.deepEqual(
    nextScheduleSessionMonth({
      year: 2025,
      month: 12,
      sessionDate: '2025-12-10',
    }),
    { year: 2025, month: 12, sessionDate: '2025-12-10' },
  );
  assert.deepEqual(
    nextScheduleSessionMonth(
      { year: 2025, month: 12, sessionDate: '2025-12-10' },
      { sessionDate: '2026-01-04', year: 2026, month: 1 },
    ),
    { year: 2026, month: 1, sessionDate: '2026-01-04' },
  );
});

test('scheduleSessionDateMonthError rejects a date outside the stated month', () => {
  assert.equal(scheduleSessionDateMonthError(2025, 12, '2025-12-10'), null);
  assert.match(scheduleSessionDateMonthError(2025, 12, '2026-01-02') ?? '', /month/i);
  assert.match(scheduleSessionDateMonthError(2025, 11, '2025-12-01') ?? '', /month/i);
});

test('employeeSeesSession matches a non-empty audience to position name', () => {
  assert.equal(
    employeeSeesSession({
      monthVisible: true,
      audience: 'Менеджер',
      positionName: 'Менеджер',
    }),
    true,
  );
  assert.equal(
    employeeSeesSession({
      monthVisible: true,
      audience: 'Менеджер',
      positionName: null,
    }),
    false,
  );
});