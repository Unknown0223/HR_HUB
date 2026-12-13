import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishBlockReason } from './learning-publish';

test('empty lesson title blocks publish', () => {
  assert.equal(
    publishBlockReason([
      { title: '', required: true, blockCount: 1, questionCount: 0 },
    ]),
    'Не указано название урока',
  );
});

test('a lesson with no block and no question blocks publish', () => {
  assert.equal(
    publishBlockReason([
      { title: 'Введение', required: true, blockCount: 0, questionCount: 0 },
    ]),
    'Урок без блоков и вопросов',
  );
});

test('no required lesson blocks publish', () => {
  assert.equal(
    publishBlockReason([
      { title: 'Введение', required: false, blockCount: 1, questionCount: 0 },
    ]),
    'Нет обязательных уроков',
  );
});

test('a titled required lesson with one block allows publish', () => {
  assert.equal(
    publishBlockReason([
      { title: 'Введение', required: true, blockCount: 1, questionCount: 0 },
    ]),
    null,
  );
});