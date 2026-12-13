import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slideTextsFromXml, studyFileKind } from './learning-study-file';

test('studyFileKind treats a Word file with an empty type as a document', () => {
  assert.equal(studyFileKind('urok.docx', ''), 'word');
});

test('studyFileKind treats PowerPoint as slides and Excel as a sheet', () => {
  assert.equal(studyFileKind('urok.pptx', ''), 'slides');
  assert.equal(studyFileKind('urok.xlsx', ''), 'sheet');
  assert.equal(studyFileKind('photo.png', 'image/png'), 'image');
});

test('slideTextsFromXml keeps the visible slide text', () => {
  assert.deepEqual(
    slideTextsFromXml('<p:sp><a:t>Тема</a:t><a:t>Шаг 1</a:t></p:sp>'),
    ['Тема', 'Шаг 1'],
  );
});
