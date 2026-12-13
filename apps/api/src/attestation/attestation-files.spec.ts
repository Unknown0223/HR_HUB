import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeAttemptAnswers, mergeVideoKeys } from './attestation-files';

test('a later video upload keeps the videos already saved', () => {
  assert.deepEqual(mergeVideoKeys({ keys: ['attest/t/a.mp4'] }, ['attest/t/b.mp4']), [
    'attest/t/a.mp4',
    'attest/t/b.mp4',
  ]);
});

test('a stale answer save keeps videos that were uploaded after that save started', () => {
  const merged = mergeAttemptAnswers(
    { q1: { keys: ['attest/t/a.mp4'] }, q2: 'old' },
    { q2: 'new' },
  );
  assert.deepEqual(merged.q1, { keys: ['attest/t/a.mp4'] });
  assert.equal(merged.q2, 'new');
});

test('a video answer cannot grow past three files', () => {
  assert.throws(
    () => mergeVideoKeys({ keys: ['a', 'b'] }, ['c', 'd']),
    /до 3 видео/,
  );
});
