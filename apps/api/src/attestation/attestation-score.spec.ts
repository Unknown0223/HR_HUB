import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreAttestationAttempt } from './attestation-score';

const questions = [
  { id: 'q1', type: 'single', points: 1, correct: 1 },
  { id: 'q2', type: 'multiple', points: 2, correct: [0, 2] },
  { id: 'q3', type: 'true_false', points: 1, correct: true },
  { id: 'q4', type: 'number', points: 1, correct: 6 },
];

test('a full set of correct answers scores 100 and passes the pass score', () => {
  const result = scoreAttestationAttempt(questions, {
    q1: 1,
    q2: [2, 0],
    q3: true,
    q4: 6,
  }, 70);
  assert.equal(result.pendingReview, false);
  assert.equal(result.scorePercent, 100);
  assert.equal(result.passed, true);
});

test('a score equal to the pass score passes', () => {
  const result = scoreAttestationAttempt(
    [{ id: 'q1', type: 'single', points: 1, correct: 0 }],
    { q1: 0 },
    100,
  );
  assert.equal(result.scorePercent, 100);
  assert.equal(result.passed, true);
});

test('text and video answers stay pending and do not pass yet', () => {
  const result = scoreAttestationAttempt(
    [
      { id: 'q1', type: 'single', points: 1, correct: 0 },
      { id: 'q2', type: 'text', points: 2, correct: null },
    ],
    { q1: 0, q2: 'ответ' },
    70,
  );
  assert.equal(result.pendingReview, true);
  assert.equal(result.passed, false);
  assert.equal(result.scorePercent, null);
});

test('manual review points finish a pending attempt', () => {
  const result = scoreAttestationAttempt(
    [
      { id: 'q1', type: 'single', points: 1, correct: 0 },
      { id: 'q2', type: 'video', points: 1, correct: null },
    ],
    { q1: 0, q2: { key: 'learn/t/a.mp4' } },
    70,
    { q2: 1 },
  );
  assert.equal(result.pendingReview, false);
  assert.equal(result.scorePercent, 100);
  assert.equal(result.passed, true);
});
