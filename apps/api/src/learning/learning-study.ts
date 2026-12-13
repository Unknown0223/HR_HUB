import { LearningCourseStatus } from '@prisma/client';
import { certificateAlreadyIssued } from './learning-certificate-pdf';

export type StudyQuestionOption = { id: string; text: string; correct: boolean };
export type StudyQuestion = { id: string; points: number; options: StudyQuestionOption[] };
export type StudyAnswer = { questionId: string; optionId: string };

export function missingEmployeeMessage(_employee: null): string {
  return 'Учётная запись сотрудника не найдена';
}

export function visibleToEmployee(
  course: { id?: string; status: LearningCourseStatus },
  assignment: { removedAt: Date | null } | null,
): boolean {
  if (!assignment || assignment.removedAt !== null) {
    return false;
  }
  return course.status === LearningCourseStatus.published;
}

export function employeeCourseRows<
  T extends {
    course: { id: string; status: LearningCourseStatus };
    assignment: { removedAt: Date | null } | null;
  },
>(rows: T[]): T[] {
  return rows.filter((row) => visibleToEmployee(row.course, row.assignment));
}

/** Russian message when answers are not a 1:1 match with lesson questions, or null if valid. */
export function lessonAttemptAnswersError(
  questions: StudyQuestion[],
  answers: StudyAnswer[],
): 'Ответьте на все вопросы' | 'Неизвестный вопрос' | 'Недопустимый вариант ответа' | null {
  if (answers.length !== questions.length) {
    return 'Ответьте на все вопросы';
  }
  const byId = new Map(questions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  for (const answer of answers) {
    if (seen.has(answer.questionId)) {
      return 'Ответьте на все вопросы';
    }
    seen.add(answer.questionId);
    const question = byId.get(answer.questionId);
    if (!question) {
      return 'Неизвестный вопрос';
    }
    if (!question.options.some((o) => o.id === answer.optionId)) {
      return 'Недопустимый вариант ответа';
    }
  }
  if (seen.size !== questions.length) {
    return 'Ответьте на все вопросы';
  }
  return null;
}

export function scoreLessonAttempt(
  questions: StudyQuestion[],
  answers: StudyAnswer[],
  passScore: number,
): { scorePercent: number; passed: boolean; answers: StudyAnswer[] } {
  const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);
  if (totalPoints === 0) {
    return { scorePercent: 0, passed: passScore <= 0, answers };
  }
  const chosenByQuestion = new Map(answers.map((a) => [a.questionId, a.optionId]));
  let earned = 0;
  for (const q of questions) {
    const chosen = chosenByQuestion.get(q.id);
    if (chosen && q.options.some((o) => o.id === chosen && o.correct)) {
      earned += q.points;
    }
  }
  const rawPercent = (100 * earned) / totalPoints;
  const scorePercent = Math.round(rawPercent);
  return {
    scorePercent,
    passed: rawPercent >= passScore,
    answers,
  };
}

export function bestAttemptScorePercents(
  attempts: { lessonId: string; scorePercent: number }[],
): Map<string, number> {
  const best = new Map<string, number>();
  for (const attempt of attempts) {
    const prev = best.get(attempt.lessonId);
    if (prev === undefined || attempt.scorePercent > prev) {
      best.set(attempt.lessonId, attempt.scorePercent);
    }
  }
  return best;
}

export function stripCorrectFromOptions(
  options: StudyQuestionOption[],
): { id: string; text: string }[] {
  return options.map(({ id, text }) => ({ id, text }));
}

export async function issueCertificateIfDue(input: {
  tenantId: string;
  employeeId: string;
  courseId: string;
  completed: boolean;
  hadCertificate: boolean;
  issue?: () => Promise<void>;
}): Promise<void> {
  if (!input.completed || certificateAlreadyIssued(input.hadCertificate)) {
    return;
  }
  if (input.issue) {
    await input.issue();
  }
}