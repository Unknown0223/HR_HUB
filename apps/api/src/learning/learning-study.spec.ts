import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LearningCourseStatus } from '@prisma/client';
import {
  employeeCourseRows,
  issueCertificateIfDue,
  lessonAttemptAnswersError,
  missingEmployeeMessage,
  scoreLessonAttempt,
  visibleToEmployee,
} from './learning-study';

test('missing employee message', () => {
  assert.equal(missingEmployeeMessage(null), 'Учётная запись сотрудника не найдена');
});

test('draft course is not visible to the employee', () => {
  assert.equal(
    visibleToEmployee(
      { id: 'draft-id', status: LearningCourseStatus.draft },
      { removedAt: null },
    ),
    false,
  );
});

test('published course with an active assignment is visible', () => {
  assert.equal(
    visibleToEmployee(
      { id: 'pub-id', status: LearningCourseStatus.published },
      { removedAt: null },
    ),
    true,
  );
});

test('removed assignment hides a published course', () => {
  assert.equal(
    visibleToEmployee(
      { id: 'pub-id', status: LearningCourseStatus.published },
      { removedAt: new Date() },
    ),
    false,
  );
});

test('employee course filter drops draft ids', () => {
  const rows = employeeCourseRows([
    {
      course: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', status: LearningCourseStatus.draft },
      assignment: { removedAt: null },
    },
    {
      course: { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', status: LearningCourseStatus.published },
      assignment: { removedAt: null },
    },
  ]);
  assert.deepEqual(
    rows.map((r) => r.course.id),
    ['bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'],
  );
});

test('duplicate question ids in attempt answers are rejected', () => {
  const questions = [
    {
      id: 'q1',
      points: 1,
      options: [
        { id: 'a', text: 'A', correct: true },
        { id: 'b', text: 'B', correct: false },
      ],
    },
    {
      id: 'q2',
      points: 1,
      options: [
        { id: 'c', text: 'C', correct: true },
        { id: 'd', text: 'D', correct: false },
      ],
    },
  ];
  assert.equal(
    lessonAttemptAnswersError(questions, [
      { questionId: 'q1', optionId: 'a' },
      { questionId: 'q1', optionId: 'c' },
    ]),
    'Ответьте на все вопросы',
  );
});

test('attempt answers must use an option from the same question', () => {
  const questions = [
    {
      id: 'q1',
      points: 1,
      options: [{ id: 'a', text: 'A', correct: true }],
    },
  ];
  assert.equal(
    lessonAttemptAnswersError(questions, [{ questionId: 'q1', optionId: 'other' }]),
    'Недопустимый вариант ответа',
  );
});

test('attempt scoring uses question points and rounds the percent', () => {
  const questions = [
    {
      id: 'q1',
      points: 2,
      options: [
        { id: 'a', text: 'A', correct: true },
        { id: 'b', text: 'B', correct: false },
      ],
    },
    {
      id: 'q2',
      points: 1,
      options: [
        { id: 'c', text: 'C', correct: false },
        { id: 'd', text: 'D', correct: true },
      ],
    },
  ];
  const perfect = scoreLessonAttempt(questions, [
    { questionId: 'q1', optionId: 'a' },
    { questionId: 'q2', optionId: 'd' },
  ], 70);
  assert.equal(perfect.scorePercent, 100);
  assert.equal(perfect.passed, true);

  const half = scoreLessonAttempt(questions, [
    { questionId: 'q1', optionId: 'b' },
    { questionId: 'q2', optionId: 'd' },
  ], 70);
  assert.equal(half.scorePercent, 33);
  assert.equal(half.passed, false);

  const borderline = scoreLessonAttempt(
    [
      {
        id: 'only',
        points: 3,
        options: [
          { id: 'x', text: 'X', correct: true },
          { id: 'y', text: 'Y', correct: false },
        ],
      },
    ],
    [{ questionId: 'only', optionId: 'x' }],
    100,
  );
  assert.equal(borderline.scorePercent, 100);
  assert.equal(borderline.passed, true);

  const justUnder = scoreLessonAttempt(
    [
      {
        id: 'a',
        points: 2,
        options: [
          { id: 'yes', text: 'Y', correct: true },
          { id: 'no', text: 'N', correct: false },
        ],
      },
      {
        id: 'b',
        points: 1,
        options: [
          { id: 'yes2', text: 'Y', correct: true },
          { id: 'no2', text: 'N', correct: false },
        ],
      },
    ],
    [
      { questionId: 'a', optionId: 'yes' },
      { questionId: 'b', optionId: 'no2' },
    ],
    67,
  );
  assert.equal(justUnder.scorePercent, 67);
  assert.equal(justUnder.passed, false);
});

test('issueCertificateIfDue skips when not completed or certificate exists', async () => {
  let called = 0;
  const issue = async () => {
    called += 1;
  };
  await issueCertificateIfDue({
    tenantId: '00000000-0000-0000-0000-000000000001',
    employeeId: '00000000-0000-0000-0000-000000000002',
    courseId: '00000000-0000-0000-0000-000000000003',
    completed: false,
    hadCertificate: false,
    issue,
  });
  await issueCertificateIfDue({
    tenantId: '00000000-0000-0000-0000-000000000001',
    employeeId: '00000000-0000-0000-0000-000000000002',
    courseId: '00000000-0000-0000-0000-000000000003',
    completed: true,
    hadCertificate: true,
    issue,
  });
  assert.equal(called, 0);

  await issueCertificateIfDue({
    tenantId: '00000000-0000-0000-0000-000000000001',
    employeeId: '00000000-0000-0000-0000-000000000002',
    courseId: '00000000-0000-0000-0000-000000000003',
    completed: true,
    hadCertificate: false,
    issue,
  });
  assert.equal(called, 1);
});