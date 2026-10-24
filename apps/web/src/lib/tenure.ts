export type StageKey = 'd7' | 'd31' | 'd62' | 'm3' | 'm6' | 'y1' | 'y2' | 'y3' | 'y3plus';

export type Ymd = { years: number; months: number; days: number; totalDays: number };

export type Factor = { key: 'bitrix' | 'discipline' | 'incidents'; score: number | null; weight: number; detail: string };

export type Band = 'excellent' | 'good' | 'fair' | 'low';

export type RaiseView = {
  eligible: boolean;
  reason: string | null;
  reasonLabel: string | null;
  milestoneKey: string | null;
  milestoneMonths: number | null;
  score: number | null;
  band: Band | null;
  bandLabel: string | null;
  lowData: boolean;
  basePercent: number;
  percent: number;
  recommendedSalary: number | null;
  nextReviewAt: string | null;
  monthsSinceRaise: number;
  factors: Factor[];
};

export type TenureRow = {
  id: string;
  name: string;
  tabNumber: string;
  division: string | null;
  position: string | null;
  status: string;
  hiredAt: string;
  dismissedAt: string | null;
  totalDays: number;
  duration: Ymd;
  durationLabel: string;
  stage: StageKey;
  stageProgress: number;
  next: { stage: StageKey; title: string; date: string; daysLeft: number } | null;
  baseSalary: number | null;
  lastRaiseAt: string | null;
  bitrix: {
    name: string | null;
    matchedBy: string;
    total: number;
    done: number;
    doneOnTime: number;
    overdue: number;
    syncedAt: string | null;
  } | null;
  raise: RaiseView | null;
  recommendation: {
    id: string;
    status: string;
    percent: number;
    recommendedSalary: number | null;
    postponedUntil: string | null;
  } | null;
};

export type StageCount = { key: StageKey; label: string; title: string; color: string; count: number; percent: number };

export type TenureOverview = {
  asOf: string;
  total: number;
  noHireDate: number;
  stages: StageCount[];
  rows: TenureRow[];
  bitrixConnected: boolean;
  lookbackMonths: number;
  pendingRecommendations: number;
};

export type TimelinePoint = {
  key: StageKey;
  title: string;
  label: string;
  color: string;
  startsAt: string;
  endsAt: string | null;
  reached: boolean;
  current: boolean;
};

export type Recommendation = {
  id: string;
  milestoneKey: string;
  milestoneMonths: number;
  tenureMonths: number;
  basePercent: number;
  score: number | null;
  percent: number;
  baseSalary: number | null;
  recommendedSalary: number | null;
  factors: { factors?: Factor[]; band?: Band | null; lowData?: boolean };
  status: string;
  postponedUntil: string | null;
  wageChangeId: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  createdAt: string;
};

export type RecommendationRow = Recommendation & {
  employee: {
    id: string;
    name: string;
    tabNumber: string;
    division: string | null;
    position: string | null;
    hiredAt: string | null;
    currentSalary: number | null;
    durationLabel: string | null;
  };
  wageChange: { id: string; status: string; newAmount: number | null; effectiveAt: string | null } | null;
};

export type EmployeeTenure = {
  id: string;
  name: string;
  tabNumber: string;
  division: string | null;
  position: string | null;
  status: string;
  hiredAt: string | null;
  dismissedAt: string | null;
  durationLabel: string | null;
  duration: Ymd | null;
  stage: StageKey | null;
  timeline: TimelinePoint[];
  baseSalary: number | null;
  lastRaiseAt: string | null;
  attendance: { worked: number; late: number } | null;
  incidents: number;
  lookbackMonths: number;
  bitrix: {
    bitrixUserId: string;
    bitrixName: string | null;
    matchedBy: string;
    tasksTotal: number;
    tasksDone: number;
    tasksDoneOnTime: number;
    tasksOverdue: number;
    syncedAt: string | null;
  } | null;
  raise: RaiseView | null;
  wageChanges: {
    id: string;
    status: string;
    oldAmount: number | null;
    newAmount: number | null;
    effectiveAt: string | null;
    reason: string | null;
  }[];
  recommendations: Recommendation[];
};

export type RaiseSettings = {
  enabled: boolean;
  milestones: { months: number; percent: number }[];
  repeatEveryMonths: number;
  repeatPercent: number;
  minMonthsSinceRaise: number;
  lookbackMonths: number;
  minTasks: number;
  weights: { bitrix: number; discipline: number; incidents: number };
  bands: { excellent: number; good: number; fair: number };
  multipliers: { excellent: number; good: number; fair: number };
  roundTo: number;
  notifyEmployees: boolean;
};

export type BitrixStatus = {
  configured: boolean;
  portal: string | null;
  portalUser: string | null;
  isActive: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  lastSummary: { users: number; tasks: number; truncated: boolean; matched: number; unmatched: number; from: string } | null;
  linked: number;
  byMethod: Record<string, number>;
  users: { id: string; name: string; email: string | null }[];
  employees: {
    id: string;
    name: string;
    tabNumber: string;
    email: string | null;
    bitrixUserId: string | null;
    bitrixName: string | null;
    matchedBy: string | null;
    tasksTotal: number | null;
  }[];
};

export const STAGE_COLORS: Record<StageKey, string> = {
  d7: '#e5484d',
  d31: '#f76b15',
  d62: '#f59f00',
  m3: '#74b816',
  m6: '#12b886',
  y1: '#475569',
  y2: '#0ca678',
  y3: '#099268',
  y3plus: '#1e293b',
};

export const BAND_COLORS: Record<Band, string> = {
  excellent: '#0ca678',
  good: '#1768f5',
  fair: '#d97706',
  low: '#e5484d',
};

export const REC_STATUS_LABELS: Record<string, string> = {
  pending: 'Ожидает решения',
  postponed: 'Отложена',
  accepted: 'Принята',
  rejected: 'Отклонена',
  expired: 'Неактуальна',
};

export const REC_STATUS_COLORS: Record<string, string> = {
  pending: '#1768f5',
  postponed: '#d97706',
  accepted: '#0ca678',
  rejected: '#e5484d',
  expired: '#64748b',
};

export const FACTOR_LABELS: Record<Factor['key'], string> = {
  bitrix: 'Задачи Bitrix24',
  discipline: 'Дисциплина (опоздания)',
  incidents: 'Инциденты',
};

export const MATCHED_BY_LABELS: Record<string, string> = {
  email: 'по e-mail',
  phone: 'по телефону',
  name: 'по ФИО',
  manual: 'вручную',
};

export const WAGE_STATUS_LABELS: Record<string, string> = {
  draft: 'Черновик',
  posted: 'Проведён',
  cancelled: 'Отменён',
};

export function fmtMoney(v: number | null | undefined) {
  if (v == null) return '—';
  return `${Math.round(v).toLocaleString('ru-RU')}`;
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

export function monthsLabel(months: number) {
  if (months % 12 === 0) {
    const y = months / 12;
    const a = y % 100;
    const b = y % 10;
    const word = a > 10 && a < 20 ? 'лет' : b === 1 ? 'год' : b >= 2 && b <= 4 ? 'года' : 'лет';
    return `${y} ${word}`;
  }
  return `${months} мес.`;
}
