export type AssignmentPrevious = { active: boolean; notified: boolean } | null;

/** Whether to send a course-assignment notice after upserting the row. */
export function shouldNotifyAssignment(previous: AssignmentPrevious): boolean {
  if (!previous) return true;
  if (previous.active) return false;
  return true;
}

export function assignmentNotice(
  courseTitle: string,
  courseId: string,
): {
  title: string;
  body: string;
  entity: 'learning';
  entityId: string;
  href: string;
} {
  const title = `Назначен курс: ${courseTitle}`;
  return {
    title,
    body: 'Откройте раздел «Мои курсы», чтобы начать обучение.',
    entity: 'learning',
    entityId: courseId,
    href: `/learning/my-courses/${courseId}`,
  };
}