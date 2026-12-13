import type { Prisma } from '@prisma/client';
import type { EmployeeScope } from '../common/data-scope';
import { scopedEmployeeWhere } from '../common/data-scope';
import { averageScore, lessonComplete } from './learning-progress';

export const NO_DIVISION_LABEL = 'Без подразделения';

export function divisionLabel(name: string | null | undefined): string {
  if (!name || !name.trim()) {
    return NO_DIVISION_LABEL;
  }
  return name;
}

export function courseStats(
  rows: { completed: boolean; score: number | null }[],
): {
  assigned: number;
  completed: number;
  completionPercent: number;
  averageScore: number | null;
} {
  const assigned = rows.length;
  const completed = rows.filter((row) => row.completed).length;
  const completionPercent =
    assigned === 0 ? 0 : Math.round((100 * completed) / assigned);
  const scores = rows
    .map((row) => row.score)
    .filter((score): score is number => score !== null);
  return {
    assigned,
    completed,
    completionPercent,
    averageScore: averageScore(scores),
  };
}

export function progressEmployeeWhere(scope: EmployeeScope): Prisma.EmployeeWhereInput {
  return scopedEmployeeWhere(scope);
}

export function employeeProgressCounts(
  lessons: { id: string; passScore: number; questionCount: number }[],
  viewedLessonIds: Iterable<string>,
  bestScores: Map<string, number>,
): {
  lessonsViewed: number;
  testsPassed: number;
  testsTotal: number;
  score: number | null;
} {
  const viewed = new Set(viewedLessonIds);
  let lessonsViewed = 0;
  let testsPassed = 0;
  let testsTotal = 0;
  const testPercents: number[] = [];
  for (const lesson of lessons) {
    const isViewed = viewed.has(lesson.id);
    if (isViewed) {
      lessonsViewed += 1;
    }
    const best = bestScores.get(lesson.id) ?? null;
    if (lesson.questionCount > 0) {
      testsTotal += 1;
      if (best !== null) {
        testPercents.push(best);
      }
      if (
        lessonComplete({
          viewed: isViewed,
          questionCount: lesson.questionCount,
          passScore: lesson.passScore,
          bestScorePercent: best,
        })
      ) {
        testsPassed += 1;
      }
    }
  }
  return { lessonsViewed, testsPassed, testsTotal, score: averageScore(testPercents) };
}

export function lessonCompletionRows(
  lessons: {
    id: string;
    title: string;
    required: boolean;
    passScore: number;
    questionCount: number;
  }[],
  assignments: {
    viewedLessonIds: Iterable<string>;
    bestScores: Map<string, number>;
  }[],
): {
  id: string;
  title: string;
  required: boolean;
  completed: number;
  completionPercent: number;
  averageScore: number | null;
}[] {
  const assigned = assignments.length;
  return lessons.map((lesson) => {
    let completed = 0;
    const scores: number[] = [];
    for (const row of assignments) {
      const viewed = new Set(row.viewedLessonIds);
      const isViewed = viewed.has(lesson.id);
      const best = row.bestScores.get(lesson.id) ?? null;
      if (lesson.questionCount > 0 && best !== null) {
        scores.push(best);
      }
      if (
        lessonComplete({
          viewed: isViewed,
          questionCount: lesson.questionCount,
          passScore: lesson.passScore,
          bestScorePercent: best,
        })
      ) {
        completed += 1;
      }
    }
    return {
      id: lesson.id,
      title: lesson.title,
      required: lesson.required,
      completed,
      completionPercent: assigned === 0 ? 0 : Math.round((100 * completed) / assigned),
      averageScore: averageScore(scores),
    };
  });
}

export function groupProgressByDivision<
  T extends {
    divisionId: string | null;
    divisionName: string | null;
    completed: boolean;
    score: number | null;
  },
>(
  rows: T[],
): {
  divisionId: string | null;
  label: string;
  assigned: number;
  completed: number;
  completionPercent: number;
  averageScore: number | null;
}[] {
  const groups = new Map<string | null, T[]>();
  for (const row of rows) {
    const list = groups.get(row.divisionId) ?? [];
    list.push(row);
    groups.set(row.divisionId, list);
  }
  return [...groups.entries()]
    .map(([divisionId, group]) => {
      const stats = courseStats(group);
      return {
        divisionId,
        label: divisionLabel(group[0]?.divisionName ?? null),
        ...stats,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
}