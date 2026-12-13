import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatScheduleDate,
  groupScheduleWeeks,
  monthLabel,
  weekdayFromDate,
} from './learning-schedule-view';

const months = [
  {
    id: 'm1',
    year: 2026,
    month: 6,
    visible: false,
    sessions: [
      {
        id: 's2',
        weekNumber: 2,
        weekday: 'Пн',
        sessionDate: '2026-06-08',
        time: '17:00-18:00',
        location: 'Онлайн',
        topic: 'Ликато',
        audience: 'Торговые представители',
      },
      {
        id: 's1',
        weekNumber: 1,
        weekday: 'Пн',
        sessionDate: '2026-06-01',
        time: '16:00-17:00',
        location: 'Ташкент',
        topic: 'ACTIVE',
        audience: '',
      },
    ],
  },
  {
    id: 'm2',
    year: 2026,
    month: 7,
    visible: true,
    sessions: [
      {
        id: 's3',
        weekNumber: 1,
        weekday: 'Ср',
        sessionDate: '2026-07-01',
        time: null,
        location: null,
        topic: 'Касса',
        audience: 'Кассир',
      },
    ],
  },
];

test('schedule dates use the Russian short month', () => {
  assert.equal(formatScheduleDate('2026-06-01'), '1 июн.');
  assert.equal(monthLabel(2026, 6), 'Июнь 2026');
  assert.equal(weekdayFromDate('2026-06-01'), 'Пн');
});

test('editor groups sessions by week and keeps hidden months', () => {
  const weeks = groupScheduleWeeks(months, '', '');
  assert.deepEqual(
    weeks.map((week) => week.weekNumber),
    [1, 2],
  );
  assert.equal(weeks[0]?.sessions.length, 2);
  assert.equal(weeks[0]?.sessions[0]?.topic, 'ACTIVE');
  assert.equal(weeks[1]?.sessions[0]?.monthVisible, false);
});

test('month filter and topic search narrow the week groups', () => {
  const june = groupScheduleWeeks(months, 'm1', 'ликат');
  assert.equal(june.length, 1);
  assert.equal(june[0]?.weekNumber, 2);
  assert.equal(june[0]?.sessions[0]?.topic, 'Ликато');
  assert.equal(groupScheduleWeeks(months, 'm2', 'нет').length, 0);
});
