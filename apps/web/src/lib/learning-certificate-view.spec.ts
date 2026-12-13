import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  certificatePreview,
  filterIssuedCertificates,
  formatCertificateScore,
} from './learning-certificate-view';

test('certificate preview uses the typed title and hides an empty score line', () => {
  const preview = certificatePreview({
    title: 'СЕРТИФИКАТ',
    subtitle: 'о прохождении обучения',
    intro: 'Настоящий сертификат подтверждает, что',
    nameCourseText: 'успешно завершил(а) курс',
    organization: 'Worklyn',
    leftSignature: 'Дата завершения',
    rightSignature: 'Корпоративная академия',
    topRightNote: '',
    showAverageScore: true,
    scoreLabel: '',
    showCertificateNumber: true,
    numberPrefix: 'WL-',
    colors: { primary: '#1a365d', accent: '#2b6cb0', background: '#ffffff' },
  });
  assert.equal(preview.title, 'СЕРТИФИКАТ');
  assert.equal(preview.employeeName, 'Иванов Иван Иванович');
  assert.equal(preview.scoreLine, null);
  assert.equal(preview.number, 'WL-1001');
  assert.equal(preview.background, '#ffffff');
});

test('certificate preview shows the sample score when the label is filled', () => {
  const preview = certificatePreview({
    title: '',
    subtitle: '',
    intro: '',
    nameCourseText: '',
    organization: '',
    leftSignature: '',
    rightSignature: '',
    topRightNote: null,
    showAverageScore: true,
    scoreLabel: 'Средний балл',
    showCertificateNumber: false,
    numberPrefix: '',
    colors: null,
  });
  assert.equal(preview.title, 'Заголовок');
  assert.equal(preview.scoreLine, 'Средний балл: 92%');
  assert.equal(preview.number, null);
});

test('issued certificate search matches employee, course, and number', () => {
  const rows = [
    { employeeName: 'Rustamov Oybek', courseTitle: 'Excel', certificateNumber: '1' },
    { employeeName: 'Алиева', courseTitle: 'Касса', certificateNumber: 'WL-2' },
  ];
  assert.deepEqual(
    filterIssuedCertificates(rows, 'oybek').map((row) => row.certificateNumber),
    ['1'],
  );
  assert.deepEqual(
    filterIssuedCertificates(rows, 'wl-2').map((row) => row.employeeName),
    ['Алиева'],
  );
  assert.equal(filterIssuedCertificates(rows, 'нет').length, 0);
});

test('issued score stays a dash when the course had no test', () => {
  assert.equal(formatCertificateScore(null), '—');
  assert.equal(formatCertificateScore(100), '100%');
});
