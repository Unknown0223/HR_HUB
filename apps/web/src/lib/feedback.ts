export type FeedbackType = 'suggestion' | 'complaint' | 'question' | 'gratitude';
export type FeedbackStatus = 'new' | 'in_progress' | 'resolved' | 'rejected';

export const FEEDBACK_TYPES: FeedbackType[] = ['complaint', 'suggestion', 'question', 'gratitude'];
export const FEEDBACK_STATUSES: FeedbackStatus[] = ['new', 'in_progress', 'resolved', 'rejected'];

export const TYPE_LABELS: Record<FeedbackType, string> = {
  suggestion: 'Предложение',
  complaint: 'Жалоба',
  question: 'Вопрос',
  gratitude: 'Благодарность',
};

export const TYPE_ICONS: Record<FeedbackType, string> = {
  suggestion: 'fa-lightbulb',
  complaint: 'fa-exclamation-circle',
  question: 'fa-question-circle',
  gratitude: 'fa-heart',
};

export const TYPE_COLORS: Record<FeedbackType, string> = {
  suggestion: '#1768f5',
  complaint: '#e5484d',
  question: '#7c3aed',
  gratitude: '#0ca678',
};

export const STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'Новое',
  in_progress: 'В работе',
  resolved: 'Решено',
  rejected: 'Отклонено',
};

export const STATUS_COLORS: Record<FeedbackStatus, string> = {
  new: '#1768f5',
  in_progress: '#d97706',
  resolved: '#0ca678',
  rejected: '#64748b',
};

export const CHANNEL_LABELS: Record<string, string> = {
  app: 'Мобильное приложение',
  web: 'Веб',
  telegram: 'Telegram',
};

export const CHANNEL_ICONS: Record<string, string> = {
  app: 'fas fa-mobile-alt',
  web: 'fas fa-globe',
  telegram: 'fab fa-telegram-plane',
};

export type FeedbackAuthor = {
  employeeId: string | null;
  name: string;
  tabNumber: string | null;
  phone: string | null;
  position: string | null;
  division: string | null;
};

export type StaffUser = { id: string; fullName: string; role?: string };

export type FeedbackRow = {
  id: string;
  number: number;
  type: FeedbackType;
  status: FeedbackStatus;
  subject: string | null;
  preview: string;
  anonymous: boolean;
  channel: string;
  author: FeedbackAuthor | null;
  assignee: StaffUser | null;
  rating: number | null;
  replies: number;
  createdAt: string;
  lastMessageAt: string;
  firstResponseAt: string | null;
  overdue: boolean;
  unread: boolean;
};

export type FeedbackCounts = Record<FeedbackStatus | 'open' | 'overdue', number>;

export type FeedbackMessage = {
  id: string;
  side: 'author' | 'staff' | 'system';
  body: string;
  internal: boolean;
  channel: string;
  createdAt: string;
  authorName: string | null;
};

export type FeedbackDetail = Omit<FeedbackRow, 'preview' | 'replies' | 'lastMessageAt' | 'unread'> & {
  body: string;
  authorHistory: number;
  resolvedAt: string | null;
  slaHours: number;
  messages: FeedbackMessage[];
};

export type FeedbackStats = {
  from: string;
  to: string;
  slaHours: number;
  total: number;
  openNow: number;
  overdueNow: number;
  anonymous: number;
  byType: Record<FeedbackType, number>;
  byStatus: Record<FeedbackStatus, number>;
  byChannel: Record<string, number>;
  avgFirstResponseHours: number | null;
  avgResolveHours: number | null;
  slaPercent: number | null;
  rating: { avg: number | null; count: number };
  byDivision: { name: string; total: number; complaints: number }[];
  byMonth: { month: string; count: number }[];
};

export type BroadcastKind = 'news' | 'decision';

export const BROADCAST_KIND_LABELS: Record<BroadcastKind, string> = {
  news: 'Новость',
  decision: 'Решение / приказ',
};

export type Audience = { all: boolean; positionIds: string[]; divisionIds: string[] };

export type AudiencePreview = { employees: number; recipients: number; withoutAccount: number; telegram: number };

export type BroadcastRow = {
  id: string;
  kind: BroadcastKind;
  kindLabel: string;
  title: string;
  body: string;
  audience: Audience;
  audienceLabels: string[];
  telegram: boolean;
  requireAck: boolean;
  author: string | null;
  createdAt: string;
  recipients: number;
  telegramSent: number;
  read: number;
  acked: number;
};

export type BroadcastRecipient = {
  userId: string;
  employeeId: string | null;
  name: string;
  tabNumber: string | null;
  position: string | null;
  division: string | null;
  telegramSent: boolean;
  readAt: string | null;
  ackAt: string | null;
};

export type BroadcastDetail = Omit<BroadcastRow, 'recipients' | 'read' | 'acked' | 'telegramSent' | 'audience' | 'kindLabel'> & {
  recipients: BroadcastRecipient[];
};

export function hoursLabel(h: number | null | undefined) {
  if (h == null) return '—';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} мин`;
  if (h < 48) return `${Math.round(h * 10) / 10} ч`;
  return `${Math.round(h / 24)} дн`;
}

export function pct(part: number, total: number) {
  return total ? Math.round((part / total) * 100) : 0;
}
