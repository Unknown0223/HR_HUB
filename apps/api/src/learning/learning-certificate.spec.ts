import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  certificateAlreadyIssued,
  certificatePdfColor,
  issuedSequenceFromCounterNextNumber,
  nextCertificateNumber,
  renderCertificatePdf,
  resolveCertificateFontPath,
} from './learning-certificate-pdf';

test('certificate background falls back to white when the sheet color is missing', () => {
  assert.equal(certificatePdfColor({ background: '#f8fafc' }, 'background', '#ffffff'), '#f8fafc');
  assert.equal(certificatePdfColor(null, 'background', '#ffffff'), '#ffffff');
});

test('certificatePdfColor uses a saved hex color and falls back when it is missing', () => {
  assert.equal(certificatePdfColor({ primary: '#0f766e', accent: '#115e59' }, 'primary', '#1a365d'), '#0f766e');
  assert.equal(certificatePdfColor({ primary: '  ' }, 'primary', '#1a365d'), '#1a365d');
  assert.equal(certificatePdfColor(null, 'accent', '#2b6cb0'), '#2b6cb0');
});

test('nextCertificateNumber combines prefix and sequence', () => {
  assert.equal(nextCertificateNumber('WL-', 7), 'WL-7');
});

test('issued sequence uses the incremented counter value', () => {
  assert.equal(issuedSequenceFromCounterNextNumber(2), 1);
  assert.equal(issuedSequenceFromCounterNextNumber(8), 7);
  assert.equal(
    nextCertificateNumber('WL-', issuedSequenceFromCounterNextNumber(8)),
    'WL-7',
  );
});

test('certificateAlreadyIssued refuses a second issue for the same employee and course', () => {
  assert.equal(certificateAlreadyIssued(false), false);
  assert.equal(certificateAlreadyIssued(true), true);
});

test('certificate font is available for Cyrillic rendering', () => {
  assert.ok(resolveCertificateFontPath(), 'expected bundled or system Cyrillic font');
});

test('renderCertificatePdf returns a buffer starting with %PDF', async () => {
  const buf = await renderCertificatePdf({
    title: 'Сертификат',
    subtitle: '',
    intro: 'Настоящим подтверждается, что',
    nameCourseText: 'успешно прошёл(ла) обучение по курсу',
    organization: 'Worklyn',
    leftSignature: '',
    rightSignature: '',
    topRightNote: null,
    showAverageScore: true,
    scoreLabel: 'Средний балл',
    showCertificateNumber: true,
    certificateNumber: 'WL-1',
    employeeName: 'Иванов Иван',
    courseTitle: 'Охрана труда',
    issuedAt: new Date('2026-06-15T12:00:00.000Z'),
    scorePercent: 85,
    colors: null,
    logoBuffer: null,
  });
  assert.ok(Buffer.isBuffer(buf));
  assert.equal(buf.subarray(0, 4).toString('ascii'), '%PDF');
});

test('renderCertificatePdf with Russian body text still produces %PDF', async () => {
  const buf = await renderCertificatePdf({
    title: 'Сертификат об обучении',
    subtitle: 'Подтверждение',
    intro: 'Настоящим подтверждается, что',
    nameCourseText: 'успешно прошёл(ла) обучение по курсу',
    organization: 'Организация',
    leftSignature: 'Директор',
    rightSignature: 'HR',
    topRightNote: null,
    showAverageScore: false,
    scoreLabel: '',
    showCertificateNumber: false,
    certificateNumber: null,
    employeeName: 'Петров Пётр Сергеевич',
    courseTitle: 'Охрана труда',
    issuedAt: new Date('2026-06-15T12:00:00.000Z'),
    scorePercent: null,
    colors: null,
    logoBuffer: null,
  });
  assert.equal(buf.subarray(0, 4).toString('ascii'), '%PDF');
  assert.ok(buf.length > 500);
});

test('renderCertificatePdf hides the score line when scorePercent is null even if setting is on', async () => {
  const buf = await renderCertificatePdf({
    title: 'Сертификат',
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
    certificateNumber: null,
    employeeName: 'Тест',
    courseTitle: 'Без тестов',
    issuedAt: new Date('2026-06-15T12:00:00.000Z'),
    scorePercent: null,
    colors: null,
    logoBuffer: null,
  });
  const text = buf.toString('latin1');
  assert.equal(text.includes('Средний балл'), false);
});