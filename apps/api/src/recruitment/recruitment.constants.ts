import { CandidateStage } from '@prisma/client';
import { randomBytes } from 'crypto';

/** Funnel order; rejected / reserve sit outside it. */
export const FUNNEL_STAGES: CandidateStage[] = [
  CandidateStage.response,
  CandidateStage.interview,
  CandidateStage.internship,
  CandidateStage.hired,
];

export const STAGE_LABELS: Record<CandidateStage, string> = {
  response: 'Отклик',
  interview: 'Собеседование',
  internship: 'Стажировка',
  hired: 'Принят',
  rejected: 'Отказ',
  reserve: 'Резерв',
};

/** What the candidate is told in Telegram when HR moves them. */
export const STAGE_CANDIDATE_MESSAGES: Partial<Record<CandidateStage, string>> = {
  interview: 'Sizni suhbatga taklif qilamiz.',
  internship: 'Tabriklaymiz! Siz stajirovkaga qabul qilindingiz.',
  hired: 'Tabriklaymiz! Siz ishga qabul qilindingiz.',
  rejected: 'Afsuski, hozircha sizning nomzodingiz bo‘yicha ijobiy qaror qabul qilinmadi. Qiziqishingiz uchun rahmat!',
  reserve: 'Sizning anketangiz zaxira ro‘yxatiga olindi. Mos o‘rin bo‘lganda siz bilan bog‘lanamiz.',
};

export const CHANNEL_LABELS: Record<string, string> = {
  web: 'Сайт (анкета)',
  telegram: 'Telegram-бот',
  manual: 'Вручную',
  hr_request: 'Кадровая заявка',
};

export const QUESTION_TYPES = ['text', 'textarea', 'choice', 'yesno', 'number'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type RecruitQuestion = {
  id: string;
  label: string;
  type: QuestionType;
  options?: string[];
  required: boolean;
};

export type CandidateAnswer = { questionId: string; label: string; value: string };

export const DEFAULT_QUESTIONS: RecruitQuestion[] = [
  { id: 'age', label: 'Yoshingiz', type: 'number', required: true },
  { id: 'city', label: 'Qaysi shahar / tumanda yashaysiz?', type: 'text', required: true },
  {
    id: 'experience',
    label: 'Shu sohada ish tajribangiz',
    type: 'choice',
    options: ['Tajribam yo‘q', '1 yilgacha', '1–3 yil', '3 yildan ko‘p'],
    required: true,
  },
  {
    id: 'education',
    label: 'Ma’lumotingiz',
    type: 'choice',
    options: ['O‘rta', 'O‘rta maxsus', 'Oliy'],
    required: false,
  },
  {
    id: 'start',
    label: 'Qachon ishni boshlay olasiz?',
    type: 'choice',
    options: ['Darhol', '1 haftadan keyin', '2 haftadan keyin yoki kechroq'],
    required: false,
  },
  {
    id: 'source',
    label: 'Vakansiya haqida qayerdan bildingiz?',
    type: 'choice',
    options: ['Telegram', 'Instagram', 'OLX / hh.uz', 'Tanishlardan', 'Boshqa'],
    required: false,
  },
];

export function newToken(bytes = 9) {
  return randomBytes(bytes).toString('base64url');
}

/** Cleans questionnaire JSON coming from the admin UI or the database. */
export function normalizeQuestions(raw: unknown): RecruitQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: RecruitQuestion[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const label = String(q.label ?? '').trim().slice(0, 300);
    if (!label) continue;
    const type = (QUESTION_TYPES as readonly string[]).includes(String(q.type))
      ? (q.type as QuestionType)
      : 'text';
    let id = String(q.id ?? '').trim().slice(0, 40) || newToken(4);
    while (seen.has(id)) id = newToken(4);
    seen.add(id);
    const options =
      type === 'choice' && Array.isArray(q.options)
        ? q.options.map((o) => String(o ?? '').trim().slice(0, 120)).filter(Boolean).slice(0, 12)
        : undefined;
    if (type === 'choice' && !options?.length) continue;
    out.push({ id, label, type, required: Boolean(q.required), ...(options ? { options } : {}) });
    if (out.length >= 30) break;
  }
  return out;
}

export function yesNoOptions() {
  return ['Ha', 'Yo‘q'];
}

/** Validates answers against the questionnaire; returns cleaned answers or an error message. */
export function validateAnswers(
  questions: RecruitQuestion[],
  raw: unknown,
): { answers: CandidateAnswer[] } | { error: string } {
  const given = new Map<string, string>();
  if (Array.isArray(raw)) {
    for (const a of raw) {
      if (!a || typeof a !== 'object') continue;
      const r = a as Record<string, unknown>;
      given.set(String(r.questionId ?? ''), String(r.value ?? '').trim().slice(0, 2000));
    }
  }
  const answers: CandidateAnswer[] = [];
  for (const q of questions) {
    const value = given.get(q.id) ?? '';
    if (!value) {
      if (q.required) return { error: `Javob kerak: «${q.label}»` };
      continue;
    }
    if (q.type === 'number' && !/^\d+([.,]\d+)?$/.test(value)) {
      return { error: `«${q.label}» — raqam kiriting` };
    }
    const allowed = q.type === 'choice' ? q.options ?? [] : q.type === 'yesno' ? yesNoOptions() : null;
    if (allowed && !allowed.includes(value)) {
      return { error: `«${q.label}» — ro‘yxatdan tanlang` };
    }
    answers.push({ questionId: q.id, label: q.label, value });
  }
  return { answers };
}

export function splitFullName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    lastName: parts[0] ?? '',
    firstName: parts[1] ?? parts[0] ?? '',
    middleName: parts.slice(2).join(' ') || undefined,
  };
}

export function normalizePhone(raw: string) {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 9) return `+998${digits}`;
  if (digits.length === 12 && digits.startsWith('998')) return `+${digits}`;
  return raw.trim();
}

export function isValidPhone(raw: string) {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 15;
}
