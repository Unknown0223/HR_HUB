export type ProgressCourseOption = {
  id: string;
  assignedCount?: number;
};

export type ProgressEmployeeSearch = {
  fullName: string;
  positionName?: string | null;
  divisionName?: string | null;
};

export type ProgressStatus = 'completed' | 'in_progress' | 'not_started';

export function pickDefaultProgressCourseId(
  courses: ProgressCourseOption[],
  preferredId?: string,
): string {
  if (preferredId && courses.some((course) => course.id === preferredId)) {
    return preferredId;
  }
  const withLearners = courses.find((course) => (course.assignedCount ?? 0) > 0);
  return withLearners?.id ?? courses[0]?.id ?? '';
}

export function filterProgressEmployees<T extends ProgressEmployeeSearch>(
  rows: T[],
  query: string,
): T[] {
  const needle = query.trim().toLocaleLowerCase('ru-RU');
  if (!needle) return rows;
  return rows.filter((row) =>
    [row.fullName, row.positionName, row.divisionName]
      .filter((value): value is string => Boolean(value && value.trim()))
      .some((value) => value.toLocaleLowerCase('ru-RU').includes(needle)),
  );
}

export function progressStatus(input: {
  completed: boolean;
  progressPercent: number;
}): ProgressStatus {
  if (input.completed) return 'completed';
  if (input.progressPercent > 0) return 'in_progress';
  return 'not_started';
}

export function formatProgressScore(score: number | null): string {
  if (score == null) return '—';
  return `${Math.round(score)}%`;
}

export function formatViewedLessons(viewed: number, total: number): string {
  return `${viewed} / ${total}`;
}

export function formatTests(passed: number, total: number): string {
  return `${passed} / ${total}`;
}
