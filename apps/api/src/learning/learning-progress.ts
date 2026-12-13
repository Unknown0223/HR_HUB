export function lessonComplete(input: {
  viewed: boolean;
  questionCount: number;
  passScore: number;
  bestScorePercent: number | null;
}): boolean {
  if (!input.viewed) {
    return false;
  }
  if (input.questionCount === 0) {
    return true;
  }
  return input.bestScorePercent !== null && input.bestScorePercent >= input.passScore;
}

export function courseProgress(
  lessons: {
    required: boolean;
    viewed: boolean;
    questionCount: number;
    passScore: number;
    bestScorePercent: number | null;
  }[],
): { progressPercent: number; completed: boolean } {
  const required = lessons.filter((lesson) => lesson.required);
  const requiredCount = required.length;
  if (requiredCount === 0) {
    return { progressPercent: 0, completed: false };
  }
  const completedRequired = required.filter((lesson) => lessonComplete(lesson)).length;
  const rounded = Math.round((100 * completedRequired) / requiredCount);
  const completed = completedRequired === requiredCount;
  const progressPercent = completed ? 100 : Math.min(99, rounded);
  return { progressPercent, completed };
}

export function averageScore(bestPercents: number[]): number | null {
  if (bestPercents.length === 0) {
    return null;
  }
  const sum = bestPercents.reduce((acc, value) => acc + value, 0);
  return sum / bestPercents.length;
}