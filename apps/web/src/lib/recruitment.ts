export type CandidateStage = 'response' | 'interview' | 'internship' | 'hired' | 'rejected' | 'reserve';
export type VacancyStatus = 'open' | 'paused' | 'filled' | 'cancelled';
export type QuestionType = 'text' | 'textarea' | 'choice' | 'yesno' | 'number';

export type RecruitQuestion = {
  id: string;
  label: string;
  type: QuestionType;
  options?: string[];
  required: boolean;
};

export type CandidateAnswer = { questionId: string; label: string; value: string };

export type RecruitMeta = {
  stages: { id: CandidateStage; label: string; funnel: boolean }[];
  channels: { id: string; label: string }[];
  careerToken: string;
  botUsername: string | null;
  defaultQuestions: RecruitQuestion[];
  recruiters: { id: string; fullName: string; role: string }[];
  divisions: { id: string; name: string }[];
  positions: { id: string; name: string }[];
  schedules: { id: string; name: string }[];
};

export type Vacancy = {
  id: string;
  title: string;
  status: VacancyStatus;
  divisionId: string | null;
  positionId: string | null;
  recruiterId: string | null;
  headcount: number;
  salaryFrom: string | number | null;
  salaryTo: string | number | null;
  description: string | null;
  requirements: string | null;
  questions: RecruitQuestion[] | null;
  publicToken: string;
  openedAt: string;
  closedAt: string | null;
  note: string | null;
  division?: { id: string; name: string } | null;
  position?: { id: string; name: string } | null;
  recruiter?: { id: string; fullName: string } | null;
  stageCounts?: Partial<Record<CandidateStage, number>>;
  candidatesTotal?: number;
  hired?: number;
};

export type Candidate = {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  stage: CandidateStage;
  channel: string;
  vacancyId: string | null;
  recruiterId: string | null;
  answers: CandidateAnswer[] | null;
  aiScore: number | null;
  aiSummary: string | null;
  aiReasoning: string | null;
  aiScoredAt: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  employeeId: string | null;
  rejectReason: string | null;
  interviewAt: string | null;
  stageChangedAt: string | null;
  hiredAt: string | null;
  createdAt: string;
  note: string | null;
  birthDate: string | null;
  gender: string | null;
  education: string | null;
  vacancy?: { id: string; title: string } | null;
  recruiter?: { id: string; fullName: string } | null;
  employee?: { id: string; tabNumber: string } | null;
  stageEvents?: {
    id: string;
    fromStage: CandidateStage | null;
    toStage: CandidateStage;
    note: string | null;
    createdAt: string;
    user?: { fullName: string } | null;
  }[];
};

export const STAGES: CandidateStage[] = ['response', 'interview', 'internship', 'hired', 'rejected', 'reserve'];
export const FUNNEL: CandidateStage[] = ['response', 'interview', 'internship', 'hired'];

export const STAGE_LABELS: Record<CandidateStage, string> = {
  response: 'Отклик',
  interview: 'Собеседование',
  internship: 'Стажировка',
  hired: 'Принят',
  rejected: 'Отказ',
  reserve: 'Резерв',
};

export const STAGE_ICONS: Record<CandidateStage, string> = {
  response: 'fa-inbox',
  interview: 'fa-comments',
  internship: 'fa-user-graduate',
  hired: 'fa-user-check',
  rejected: 'fa-user-times',
  reserve: 'fa-archive',
};

export const STAGE_COLORS: Record<CandidateStage, string> = {
  response: '#1768f5',
  interview: '#7c3aed',
  internship: '#e39b0b',
  hired: '#0ca678',
  rejected: '#e5484d',
  reserve: '#64748b',
};

export const CHANNEL_LABELS: Record<string, string> = {
  web: 'Сайт',
  telegram: 'Telegram',
  manual: 'Вручную',
  hr_request: 'Заявка HR',
};

export const CHANNEL_ICONS: Record<string, string> = {
  web: 'fas fa-globe',
  telegram: 'fab fa-telegram-plane',
  manual: 'fas fa-pen',
  hr_request: 'fas fa-file-signature',
};

export const VACANCY_STATUS_LABELS: Record<VacancyStatus, string> = {
  open: 'Открыта',
  paused: 'Приостановлена',
  filled: 'Закрыта (набрано)',
  cancelled: 'Отменена',
};

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  text: 'Короткий ответ',
  textarea: 'Развёрнутый ответ',
  choice: 'Выбор из списка',
  yesno: 'Да / Нет',
  number: 'Число',
};

export function fmtSalary(from?: string | number | null, to?: string | number | null, suffix = 'сум') {
  const f = (v: string | number) => Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 0 });
  if (from != null && to != null) return `${f(from)} – ${f(to)} ${suffix}`;
  if (from != null) return `от ${f(from)} ${suffix}`;
  if (to != null) return `до ${f(to)} ${suffix}`;
  return '';
}

export function newQuestionId() {
  return `q${Math.random().toString(36).slice(2, 8)}`;
}

/** Absolute URL of the public application page for a career/vacancy token. */
export function applyUrl(token: string) {
  if (typeof window === 'undefined') return `/apply/${token}`;
  return `${window.location.origin}/apply/${token}`;
}

export function botUrl(botUsername: string | null, start: string) {
  return botUsername ? `https://t.me/${botUsername}?start=${start}` : '';
}

/** Candidate card opened from the applications table stays on that page. */
export function applicationsCardLocation(candidateId: string) {
  const id = candidateId.trim();
  return {
    pathname: '/catalog/applications' as const,
    search: id ? `?candidate=${encodeURIComponent(id)}` : '',
  };
}
