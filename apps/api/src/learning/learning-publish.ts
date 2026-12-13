export type PublishLessonSnapshot = {
  title: string;
  required: boolean;
  blockCount: number;
  questionCount: number;
};

/** Returns a Russian reason when publish must be blocked, else null. */
export function publishBlockReason(lessons: PublishLessonSnapshot[]): string | null {
  if (!lessons.length) {
    return 'Нет обязательных уроков';
  }
  for (const lesson of lessons) {
    if (!lesson.title.trim()) {
      return 'Не указано название урока';
    }
    if (lesson.blockCount === 0 && lesson.questionCount === 0) {
      return 'Урок без блоков и вопросов';
    }
  }
  if (!lessons.some((lesson) => lesson.required)) {
    return 'Нет обязательных уроков';
  }
  return null;
}