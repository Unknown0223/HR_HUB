import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatMonthlyCell,
  monthlyAverage,
  monthlyTestAverage,
  monthlyTestsInMonth,
  parseAttestationYear,
  parseMonthlyImportRows,
  quarterTestAttempt,
  quarterTestScore,
  resolveMonthCell,
  tashkentYearMonth,
  attemptAfterYearClear,
} from './attestation-monthly';

test('a missing or invalid year falls back to the current year', () => {
  assert.equal(parseAttestationYear(undefined, 2026), 2026);
  assert.equal(parseAttestationYear('2025', 2026), 2025);
  assert.equal(parseAttestationYear('nope', 2026), 2026);
});

test('monthly average ignores empty months and skipped months', () => {
  assert.equal(monthlyAverage([null, 'skip', 80, 100, 52]), 77.33);
  assert.equal(monthlyAverage([null, 'skip']), null);
});

test('a month cell shows a dash, a skip, or a percent with the test mark', () => {
  assert.equal(formatMonthlyCell(null, 'manual'), '—');
  assert.equal(formatMonthlyCell('skip', 'manual'), 'НЕ проходил');
  assert.equal(formatMonthlyCell(52, 'test'), '52.00%•тест');
  assert.equal(formatMonthlyCell(80, 'manual'), '80.00%');
});

test('a month with finished monthly tests uses their average when nothing was imported', () => {
  assert.equal(
    monthlyTestAverage(
      [
        { examType: 'monthly', finishedAt: '2026-07-02T10:00:00.000Z', scorePercent: 50 },
        { examType: 'monthly', finishedAt: '2026-07-20T10:00:00.000Z', scorePercent: 70 },
        { examType: 'quarterly', finishedAt: '2026-07-20T10:00:00.000Z', scorePercent: 100 },
        { examType: 'monthly', finishedAt: '2026-08-02T10:00:00.000Z', scorePercent: 10 },
      ],
      2026,
      7,
    ),
    60,
  );
  assert.deepEqual(resolveMonthCell({ storedScore: null, storedSkipped: false, testScore: 60 }), {
    score: 60,
    source: 'test',
  });
});

test('an imported month score stays ahead of the automatic test score', () => {
  assert.deepEqual(resolveMonthCell({ storedScore: 80, storedSkipped: false, testScore: 60 }), {
    score: 80,
    source: 'manual',
  });
  assert.deepEqual(resolveMonthCell({ storedScore: null, storedSkipped: true, testScore: 60 }), {
    score: 'skip',
    source: 'manual',
  });
});

test('quarter test score keeps the latest finished quarterly attempt in that quarter', () => {
  assert.equal(
    quarterTestScore(
      [
        { examType: 'quarterly', finishedAt: '2026-10-02T00:00:00.000Z', scorePercent: 80 },
        { examType: 'quarterly', finishedAt: '2026-11-02T00:00:00.000Z', scorePercent: 100 },
        { examType: 'monthly', finishedAt: '2026-10-02T00:00:00.000Z', scorePercent: 40 },
        { examType: 'quarterly', finishedAt: '2026-07-02T00:00:00.000Z', scorePercent: 10 },
      ],
      2026,
      4,
    ),
    100,
  );
});

test('a finish just after Tashkent midnight belongs to the new month and year', () => {
  assert.deepEqual(tashkentYearMonth('2025-12-31T19:30:00.000Z'), { year: 2026, month: 1 });
  assert.deepEqual(tashkentYearMonth('2026-01-31T19:30:00.000Z'), { year: 2026, month: 2 });
  assert.equal(
    quarterTestScore(
      [{ examType: 'quarterly', finishedAt: '2026-09-30T19:30:00.000Z', scorePercent: 70 }],
      2026,
      4,
    ),
    70,
  );
});

test('a year clear drops monthly tests finished before the clear', () => {
  assert.equal(attemptAfterYearClear('2026-03-02T10:00:00.000Z', null), true);
  assert.equal(attemptAfterYearClear('2026-03-02T10:00:00.000Z', '2026-03-02T10:00:00.000Z'), false);
  assert.equal(attemptAfterYearClear('2026-03-02T10:00:01.000Z', '2026-03-02T10:00:00.000Z'), true);
});

test('a month score lists the finished monthly tests that entered its average', () => {
  const tests = monthlyTestsInMonth(
    [
      { id: 'a', examType: 'monthly', examTitle: 'Июль', finishedAt: '2026-07-02T10:00:00.000Z', scorePercent: 50, passed: false },
      { id: 'b', examType: 'monthly', examTitle: 'Повтор', finishedAt: '2026-07-20T10:00:00.000Z', scorePercent: 70, passed: true },
      { id: 'c', examType: 'quarterly', examTitle: 'Квартал', finishedAt: '2026-07-20T10:00:00.000Z', scorePercent: 100, passed: true },
      { id: 'd', examType: 'monthly', examTitle: 'Август', finishedAt: '2026-08-02T10:00:00.000Z', scorePercent: 10, passed: false },
      { id: 'e', examType: 'monthly', examTitle: 'Без балла', finishedAt: '2026-07-21T10:00:00.000Z', scorePercent: null, passed: false },
    ],
    2026,
    7,
  );
  assert.deepEqual(
    tests.map((item) => item.id),
    ['a', 'b'],
  );
  assert.equal(tests[0]?.scorePercent, 50);
  assert.equal(tests[1]?.examTitle, 'Повтор');
});

test('a quarter score names the latest finished quarterly test in that quarter', () => {
  const latest = quarterTestAttempt(
    [
      { id: 'oct', examType: 'quarterly', examTitle: 'Октябрь', finishedAt: '2026-10-02T00:00:00.000Z', scorePercent: 80, passed: true },
      { id: 'nov', examType: 'quarterly', examTitle: 'Ноябрь', finishedAt: '2026-11-02T00:00:00.000Z', scorePercent: 100, passed: true },
      { id: 'month', examType: 'monthly', examTitle: 'Месяц', finishedAt: '2026-11-03T00:00:00.000Z', scorePercent: 40, passed: false },
      { id: 'jul', examType: 'quarterly', examTitle: 'Июль', finishedAt: '2026-07-02T00:00:00.000Z', scorePercent: 10, passed: false },
    ],
    2026,
    4,
  );
  assert.equal(latest?.id, 'nov');
  assert.equal(latest?.scorePercent, 100);
  assert.equal(
    quarterTestAttempt(
      [{ id: 'empty', examType: 'quarterly', examTitle: 'Пусто', finishedAt: '2026-11-02T00:00:00.000Z', scorePercent: null, passed: false }],
      2026,
      4,
    ),
    null,
  );
});

test('monthly import matches the employee name and keeps a skipped month', () => {
  const parsed = parseMonthlyImportRows(
    [
      ['Сотрудник', 'Январь', 'Февраль'],
      ['Иванов Иван', '80%', 'НЕ проходил'],
      ['Нет такого', '10%', ''],
    ],
    [{ id: 'e1', fullName: 'Иванов Иван' }],
  );
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[0], { employeeId: 'e1', month: 1, score: 80, skipped: false });
  assert.deepEqual(parsed.rows[1], { employeeId: 'e1', month: 2, score: null, skipped: true });
  assert.equal(parsed.errors[0]?.row, 3);
});
