import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEARN_CHUNK_BYTES } from './learning-files';
import { multipartCoverageError } from './learning-upload';

test('multipart complete rejects a subset of parts for the declared file size', () => {
  const total = LEARN_CHUNK_BYTES + 1024;
  assert.equal(
    multipartCoverageError(total, { 1: LEARN_CHUNK_BYTES }),
    'Размер загруженных частей не совпадает с файлом',
  );
});

test('multipart complete accepts parts whose sizes sum to totalSize', () => {
  const total = LEARN_CHUNK_BYTES + 1024;
  assert.equal(
    multipartCoverageError(total, {
      1: LEARN_CHUNK_BYTES,
      2: 1024,
    }),
    null,
  );
});

test('multipart complete accepts a single part equal to the whole file', () => {
  assert.equal(multipartCoverageError(1024, { 1: 1024 }), null);
});