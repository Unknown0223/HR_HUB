import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreLabel, scoreTone } from './candidate-score';

test('missing score is shown as a dash', () => {
  assert.equal(scoreLabel(null), '—');
  assert.equal(scoreLabel(undefined), '—');
});

test('score bands match the recruitment colors', () => {
  assert.equal(scoreTone(70), 'high');
  assert.equal(scoreTone(69), 'mid');
  assert.equal(scoreTone(40), 'mid');
  assert.equal(scoreTone(39), 'low');
  assert.equal(scoreLabel(82), '82%');
});
