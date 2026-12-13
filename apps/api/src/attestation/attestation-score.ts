export type AttestationQuestionType =
  | 'single'
  | 'multiple'
  | 'true_false'
  | 'text'
  | 'number'
  | 'video';

export type ScoreQuestion = {
  id: string;
  type: AttestationQuestionType;
  points: number;
  correct: number | number[] | boolean | null;
};

export type ScoreResult = {
  pendingReview: boolean;
  scorePercent: number | null;
  passed: boolean;
  earned: number;
  total: number;
};

function sameIndexes(answer: unknown, correct: number[]): boolean {
  if (!Array.isArray(answer)) return false;
  const got = [...new Set(answer.map((item) => Number(item)).filter((item) => Number.isInteger(item)))].sort(
    (a, b) => a - b,
  );
  const want = [...new Set(correct)].sort((a, b) => a - b);
  return got.length === want.length && got.every((item, index) => item === want[index]);
}

function autoEarned(question: ScoreQuestion, answer: unknown): number {
  if (question.type === 'single') {
    return Number(answer) === Number(question.correct) ? question.points : 0;
  }
  if (question.type === 'multiple') {
    const want = Array.isArray(question.correct) ? question.correct : [];
    return sameIndexes(answer, want) ? question.points : 0;
  }
  if (question.type === 'true_false') {
    return answer === question.correct ? question.points : 0;
  }
  if (question.type === 'number') {
    if (answer === '' || answer == null) return 0;
    return Number(answer) === Number(question.correct) ? question.points : 0;
  }
  return 0;
}

export function scoreAttestationAttempt(
  questions: Array<{ id: string; type: string; points: number; correct: unknown }>,
  answers: Record<string, unknown>,
  passScore: number,
  reviewPoints?: Record<string, number>,
): ScoreResult {
  let earned = 0;
  let total = 0;
  let pendingReview = false;

  for (const raw of questions) {
    const question: ScoreQuestion = {
      id: raw.id,
      type: raw.type as AttestationQuestionType,
      points: raw.points,
      correct: raw.correct as ScoreQuestion['correct'],
    };
    const points = Math.max(0, Number(question.points) || 0);
    total += points;
    if (question.type === 'text' || question.type === 'video') {
      const awarded = reviewPoints?.[question.id];
      if (awarded == null || !Number.isFinite(Number(awarded))) {
        pendingReview = true;
        continue;
      }
      earned += Math.max(0, Math.min(points, Number(awarded)));
      continue;
    }
    earned += autoEarned({ ...question, points }, answers[question.id]);
  }

  if (pendingReview) {
    return { pendingReview: true, scorePercent: null, passed: false, earned, total };
  }

  const scorePercent = total === 0 ? 0 : Math.round((earned / total) * 10000) / 100;
  return {
    pendingReview: false,
    scorePercent,
    passed: scorePercent >= passScore,
    earned,
    total,
  };
}
