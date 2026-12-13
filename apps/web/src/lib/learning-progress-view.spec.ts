import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  filterProgressEmployees,
  formatProgressScore,
  formatTests,
  formatViewedLessons,
  pickDefaultProgressCourseId,
  progressStatus,
} from './learning-progress-view';

test('progress opens the first course that already has learners', () => {
  assert.equal(
    pickDefaultProgressCourseId([
      { id: 'empty', assignedCount: 0 },
      { id: 'busy', assignedCount: 1 },
    ]),
    'busy',
  );
});

test('progress keeps the requested course when it is in the list', () => {
  assert.equal(
    pickDefaultProgressCourseId(
      [
        { id: 'empty', assignedCount: 0 },
        { id: 'busy', assignedCount: 1 },
      ],
      'empty',
    ),
    'empty',
  );
});

test('learner search matches name, position, and division', () => {
  const rows = [
    { fullName: 'Рустамов Ойбек', positionName: 'Менеджер', divisionName: 'Boshqaruv' },
    { fullName: 'Алиева', positionName: 'Кассир', divisionName: 'Касса' },
  ];
  assert.deepEqual(
    filterProgressEmployees(rows, 'ойбек').map((row) => row.fullName),
    ['Рустамов Ойбек'],
  );
  assert.deepEqual(
    filterProgressEmployees(rows, 'кассир').map((row) => row.fullName),
    ['Алиева'],
  );
  assert.equal(filterProgressEmployees(rows, 'нет такого').length, 0);
});

test('a partial course stays below completed even when the platform shows 25%', () => {
  assert.equal(progressStatus({ completed: false, progressPercent: 25 }), 'in_progress');
  assert.equal(progressStatus({ completed: true, progressPercent: 100 }), 'completed');
  assert.equal(progressStatus({ completed: false, progressPercent: 0 }), 'not_started');
});

test('empty average score is a dash, and lesson counts use the course totals', () => {
  assert.equal(formatProgressScore(null), '—');
  assert.equal(formatProgressScore(80), '80%');
  assert.equal(formatViewedLessons(1, 2), '1 / 2');
  assert.equal(formatTests(0, 2), '0 / 2');
});
