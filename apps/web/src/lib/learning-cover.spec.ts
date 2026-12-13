import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverFileProblem, coverIsVideo } from './learning-cover';

test('cover video longer than 10 seconds is refused', () => {
  assert.equal(coverFileProblem({ type: 'video/mp4', size: 1024, name: 'cover.mp4' }, 10), null);
  assert.match(
    coverFileProblem({ type: 'video/mp4', size: 1024, name: 'cover.mp4' }, 10.2) ?? '',
    /10 секунд/,
  );
});

test('cover image over 10 MB and video over 20 MB are refused', () => {
  assert.match(
    coverFileProblem({ type: 'image/webp', size: 10 * 1024 * 1024 + 1, name: 'cover.webp' }, null) ?? '',
    /10 МБ/,
  );
  assert.match(
    coverFileProblem({ type: 'video/mp4', size: 20 * 1024 * 1024 + 1, name: 'cover.mp4' }, 4) ?? '',
    /20 МБ/,
  );
});

test('cover rejects a file that is not an image or video', () => {
  assert.match(
    coverFileProblem({ type: 'application/pdf', size: 1024, name: 'cover.pdf' }, null) ?? '',
    /изображение или видео/,
  );
});

test('cover key ending in mp4 is treated as video', () => {
  assert.equal(coverIsVideo('learn/a/b/cover.mp4'), true);
  assert.equal(coverIsVideo('learn/a/b/cover.png'), false);
});
