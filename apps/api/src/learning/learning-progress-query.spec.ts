import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scopedEmployeeWhere } from '../common/data-scope';
import {
  courseStats,
  divisionLabel,
  employeeProgressCounts,
  lessonCompletionRows,
  progressEmployeeWhere,
} from './learning-progress-query';

test('courseStats: two assigned, one completed yields 50% completion', () => {
  const stats = courseStats([
    { completed: true, score: 80 },
    { completed: false, score: 60 },
  ]);
  assert.equal(stats.assigned, 2);
  assert.equal(stats.completed, 1);
  assert.equal(stats.completionPercent, 50);
  assert.equal(stats.averageScore, 70);
});

test('divisionLabel uses Без подразделения when name is empty', () => {
  assert.equal(divisionLabel(null), 'Без подразделения');
  assert.equal(divisionLabel(''), 'Без подразделения');
  assert.equal(divisionLabel('   '), 'Без подразделения');
  assert.equal(divisionLabel('Продажи'), 'Продажи');
});

test('lessonCompletionRows counts a viewed lesson without questions as complete', () => {
  const rows = lessonCompletionRows(
    [
      {
        id: 'l1',
        title: 'Введение',
        required: true,
        passScore: 70,
        questionCount: 0,
      },
    ],
    [
      { viewedLessonIds: ['l1'], bestScores: new Map() },
      { viewedLessonIds: [], bestScores: new Map() },
    ],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Введение');
  assert.equal(rows[0].completed, 1);
  assert.equal(rows[0].completionPercent, 50);
  assert.equal(rows[0].averageScore, null);
});

test('employeeProgressCounts reports tests on the course, not only passed tests', () => {
  const counts = employeeProgressCounts(
    [
      { id: 'l1', passScore: 70, questionCount: 1 },
      { id: 'l2', passScore: 70, questionCount: 0 },
      { id: 'l3', passScore: 70, questionCount: 2 },
    ],
    ['l1'],
    new Map([['l1', 80]]),
  );
  assert.equal(counts.lessonsViewed, 1);
  assert.equal(counts.testsPassed, 1);
  assert.equal(counts.testsTotal, 2);
  assert.equal(counts.score, 80);
});

test('progressEmployeeWhere matches scopedEmployeeWhere', () => {
  const scope = { locationIds: ['l1'], employeeIds: ['e1', 'e2'] };
  assert.deepEqual(progressEmployeeWhere(scope), scopedEmployeeWhere(scope));
});