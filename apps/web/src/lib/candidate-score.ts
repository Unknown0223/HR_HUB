export type ScoreTone = 'high' | 'mid' | 'low';

export function scoreLabel(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return '—';
  return `${Math.round(score)}%`;
}

/** Score bands: 70 and above green, 40–69 yellow, below 40 red. */
export function scoreTone(score: number): ScoreTone {
  if (score >= 70) return 'high';
  if (score >= 40) return 'mid';
  return 'low';
}

export const SCORE_COLORS: Record<ScoreTone, string> = {
  high: '#15803d',
  mid: '#b45309',
  low: '#b91c1c',
};
