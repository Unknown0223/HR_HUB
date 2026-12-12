import type { CandidateAnswer, RecruitQuestion } from './recruitment.constants';

export type CandidateScore = {
  score: number;
  summary: string;
  reasoning: string;
};

export type CandidateScoreInput = {
  fullName: string;
  vacancyTitle: string;
  requirements?: string | null;
  description?: string | null;
  questions: RecruitQuestion[];
  answers: CandidateAnswer[];
};

const EMPTY = '(javob yo‘q)';

export function buildCandidateScorePrompt(input: CandidateScoreInput): string {
  const byId = new Map(input.answers.map((a) => [a.questionId, a.value.trim()]));
  const lines = input.questions.map((q) => {
    const value = byId.get(q.id);
    const answer = value ? value : EMPTY;
    const need = q.required ? 'majburiy' : 'ixtiyoriy';
    return `- ${q.label} (${need}): ${answer}`;
  });
  const known = new Set(input.questions.map((q) => q.id));
  for (const answer of input.answers) {
    if (known.has(answer.questionId)) continue;
    lines.push(`- ${answer.label}: ${answer.value.trim() || EMPTY}`);
  }
  return [
    'Sen HR tahlilchisan. Nomzodni shu vakansiya uchun bahola.',
    'Faqat berilgan talablar va anketa javoblariga tayan. Fakt o‘ylab topma.',
    'Bo‘sh yoki talabga mos kelmagan javob ballni pasaytiradi.',
    'Javob faqat JSON bo‘lsin: {"score": 0-100 butun son, "summary": "qisqa xulosa", "reasoning": "sabab"}.',
    `Nomzod: ${input.fullName}`,
    `Vakansiya: ${input.vacancyTitle}`,
    `Talablar: ${input.requirements?.trim() || 'ko‘rsatilmagan'}`,
    `Tavsif: ${input.description?.trim() || 'ko‘rsatilmagan'}`,
    'Anketa:',
    lines.length ? lines.join('\n') : EMPTY,
  ].join('\n');
}

function jsonObject(text: string): Record<string, unknown> {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = (fenced?.[1] ?? text).trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI reply has no JSON object');
  const parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AI reply has no JSON object');
  }
  return parsed as Record<string, unknown>;
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`AI reply is missing ${field}`);
  const text = value.trim();
  if (!text) throw new Error(`AI reply is missing ${field}`);
  return text.slice(0, field === 'summary' ? 400 : 2000);
}

export function parseCandidateScore(text: string): CandidateScore {
  const row = jsonObject(text);
  const raw = typeof row.score === 'number' ? row.score : Number(row.score);
  if (!Number.isFinite(raw)) throw new Error('AI reply is missing score');
  return {
    score: Math.min(100, Math.max(0, Math.round(raw))),
    summary: requiredText(row.summary, 'summary'),
    reasoning: requiredText(row.reasoning, 'reasoning'),
  };
}
