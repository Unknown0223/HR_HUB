import assert from 'node:assert/strict';
import { test } from 'node:test';
import { averageScore, courseProgress, lessonComplete } from './learning-progress';

test('a score equal to the pass score completes a viewed lesson', () => {
  assert.equal(lessonComplete({ viewed: true, questionCount: 2, passScore: 70, bestScorePercent: 70 }), true);
  assert.equal(lessonComplete({ viewed: true, questionCount: 2, passScore: 70, bestScorePercent: 69 }), false);
  assert.equal(lessonComplete({ viewed: false, questionCount: 0, passScore: 70, bestScorePercent: null }), false);
  assert.equal(lessonComplete({ viewed: true, questionCount: 0, passScore: 70, bestScorePercent: null }), true);
});

test('progress uses required lessons only and 100 means completed', () => {
  const result = courseProgress([
    { required: true, viewed: true, questionCount: 1, passScore: 70, bestScorePercent: 80 },
    { required: true, viewed: true, questionCount: 1, passScore: 70, bestScorePercent: 40 },
    { required: false, viewed: false, questionCount: 0, passScore: 70, bestScorePercent: null },
  ]);
  assert.equal(result.progressPercent, 50);
  assert.equal(result.completed, false);
});

test('progress stays below 100 until every required lesson is complete', () => {
  const lessons = Array.from({ length: 200 }, (_, i) => ({
    required: true,
    viewed: true,
    questionCount: 0,
    passScore: 70,
    bestScorePercent: null as number | null,
  }));
  lessons[199].viewed = false;
  const result = courseProgress(lessons);
  assert.equal(result.completed, false);
  assert.equal(result.progressPercent, 99);
});

test('no required lesson is not complete', () => {
  assert.deepEqual(courseProgress([{ required: false, viewed: true, questionCount: 0, passScore: 70, bestScorePercent: null }]), {
    progressPercent: 0,
    completed: false,
  });
});

test('average score is null when there are no test percents', () => {
  assert.equal(averageScore([]), null);
  assert.equal(averageScore([70, 80]), 75);
});