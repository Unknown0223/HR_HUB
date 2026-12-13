import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lessonUpdateModuleError } from './learning-lesson-module';

test('lesson update keeps the lesson module when moduleId is omitted', () => {
  assert.equal(lessonUpdateModuleError('module-b'), null);
});

test('lesson update accepts a matching moduleId', () => {
  assert.equal(lessonUpdateModuleError('module-b', 'module-b'), null);
});

test('lesson update rejects a different moduleId', () => {
  assert.equal(
    lessonUpdateModuleError('module-b', 'module-a'),
    'Модуль не совпадает с уроком',
  );
});