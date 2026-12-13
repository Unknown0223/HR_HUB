import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { StorageService } from '../storage/storage.service';
import {
  assertCoverVideoDuration,
  assertLearningUpload,
  assertStorageReady,
  isLearningKey,
  learningTenantId,
} from './learning-files';

test('video limit is 2 GB and a 13 MB video is allowed', () => {
  assert.doesNotThrow(() => assertLearningUpload('video', 'video/mp4', 13 * 1024 * 1024));
  assert.doesNotThrow(() => assertLearningUpload('video', 'video/mp4', 2 * 1024 * 1024 * 1024));
  assert.throws(() => assertLearningUpload('video', 'video/mp4', 2 * 1024 * 1024 * 1024 + 1));
});

test('learning keys are not face keys', () => {
  assert.equal(isLearningKey('learn/11111111-1111-1111-1111-111111111111/a.mp4'), true);
  assert.equal(isLearningKey('faces/11111111-1111-1111-1111-111111111111/a.jpg'), false);
});

test('storage down refuses the upload', () => {
  assert.throws(() => assertStorageReady(false), /Хранилище файлов недоступно/);
});

test('cover over 10 MB fails', () => {
  assert.throws(() => assertLearningUpload('cover', 'image/jpeg', 10 * 1024 * 1024 + 1));
});

test('presentation over 50 MB fails', () => {
  assert.throws(() => assertLearningUpload('presentation', 'application/pdf', 50 * 1024 * 1024 + 1));
});

test('material accepts Word even when the browser sends an empty type', () => {
  assert.doesNotThrow(() =>
    assertLearningUpload(
      'material',
      '',
      1024,
      'instrukciya.docx',
    ),
  );
});

test('material rejects an executable file', () => {
  assert.throws(() =>
    assertLearningUpload('material', 'application/octet-stream', 1024, 'setup.exe'),
  );
});

test('presentation accepts PowerPoint and rejects Word', () => {
  assert.doesNotThrow(() =>
    assertLearningUpload(
      'presentation',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      1024,
      'urok.pptx',
    ),
  );
  assert.throws(() =>
    assertLearningUpload(
      'presentation',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      1024,
      'urok.docx',
    ),
  );
});

test('video/quicktime is allowed', () => {
  assert.doesNotThrow(() => assertLearningUpload('video', 'video/quicktime', 1024));
});

test('learningTenantId reads company id from learn key', () => {
  const id = '11111111-1111-1111-1111-111111111111';
  assert.equal(learningTenantId(`learn/${id}/a.mp4`), id);
  assert.equal(learningTenantId('faces/' + id + '/a.jpg'), null);
});

test('learning key keeps a cover filename that contains spaces', () => {
  assert.equal(
    isLearningKey(
      'learn/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/Sleekshot 2026-11-27 21-28-06.png',
    ),
    true,
  );
});

test('learning key still rejects parent path segments', () => {
  assert.equal(isLearningKey('learn/11111111-1111-1111-1111-111111111111/../secret.png'), false);
});

test('cover accepts webp, gif, and a short video within the size limits', () => {
  assert.doesNotThrow(() => assertLearningUpload('cover', 'image/webp', 1024, 'cover.webp'));
  assert.doesNotThrow(() => assertLearningUpload('cover', 'image/gif', 1024, 'cover.gif'));
  assert.doesNotThrow(() => assertLearningUpload('cover', '', 1024, 'cover.avif'));
  assert.doesNotThrow(() => assertLearningUpload('cover', 'video/mp4', 1024, 'cover.mp4'));
  assert.throws(() => assertLearningUpload('cover', 'image/webp', 10 * 1024 * 1024 + 1, 'cover.webp'));
  assert.throws(() => assertLearningUpload('cover', 'video/mp4', 20 * 1024 * 1024 + 1, 'cover.mp4'));
  assert.throws(() => assertLearningUpload('cover', 'application/pdf', 1024, 'cover.pdf'));
});

test('cover video longer than 10 seconds is refused', () => {
  assert.doesNotThrow(() => assertCoverVideoDuration('cover', 'video/mp4', 10));
  assert.throws(() => assertCoverVideoDuration('cover', 'video/mp4', 10.01));
  assert.throws(() => assertCoverVideoDuration('cover', 'video/mp4', undefined));
  assert.doesNotThrow(() => assertCoverVideoDuration('cover', 'image/png', undefined));
});

test('storage isSafeKey rejects learn prefix', () => {
  const storage = new StorageService({ get: () => undefined } as unknown as ConfigService);
  assert.equal(
    storage.isSafeKey('learn/11111111-1111-1111-1111-111111111111/a.mp4'),
    false,
  );
});