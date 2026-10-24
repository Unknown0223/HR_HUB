import type { FeedbackStatus, FeedbackType } from '@prisma/client';

export const FEEDBACK_TYPES: FeedbackType[] = ['suggestion', 'complaint', 'question', 'gratitude'];
export const FEEDBACK_STATUSES: FeedbackStatus[] = ['new', 'in_progress', 'resolved', 'rejected'];
export const FEEDBACK_CHANNELS = ['app', 'web', 'telegram'] as const;
export type FeedbackChannel = (typeof FEEDBACK_CHANNELS)[number];

export const TYPE_LABELS_RU: Record<FeedbackType, string> = {
  suggestion: 'Предложение',
  complaint: 'Жалоба',
  question: 'Вопрос',
  gratitude: 'Благодарность',
};

export const TYPE_LABELS_UZ: Record<FeedbackType, string> = {
  suggestion: 'Taklif',
  complaint: 'Shikoyat',
  question: 'Savol',
  gratitude: 'Minnatdorchilik',
};

export const TYPE_ICONS: Record<FeedbackType, string> = {
  suggestion: '💡',
  complaint: '⚠️',
  question: '❓',
  gratitude: '🙏',
};

export const STATUS_LABELS_RU: Record<FeedbackStatus, string> = {
  new: 'Новое',
  in_progress: 'В работе',
  resolved: 'Решено',
  rejected: 'Отклонено',
};

export const STATUS_LABELS_UZ: Record<FeedbackStatus, string> = {
  new: 'Yangi',
  in_progress: 'Ko‘rib chiqilmoqda',
  resolved: 'Hal qilindi',
  rejected: 'Rad etildi',
};

export const CHANNEL_LABELS_RU: Record<FeedbackChannel, string> = {
  app: 'Мобильное приложение',
  web: 'Веб',
  telegram: 'Telegram-бот',
};

/** A new request without any staff reply turns overdue after this many hours. */
export const FEEDBACK_SLA_HOURS = 48;
/** Anti-spam cap per author. */
export const FEEDBACK_DAILY_LIMIT = 10;
export const FEEDBACK_MIN_LENGTH = 10;
export const FEEDBACK_MAX_LENGTH = 4000;

export const BROADCAST_KINDS = ['news', 'decision'] as const;
export type BroadcastKind = (typeof BROADCAST_KINDS)[number];
export const BROADCAST_KIND_LABELS_RU: Record<BroadcastKind, string> = {
  news: 'Новость',
  decision: 'Решение / приказ',
};

export function isClosed(status: FeedbackStatus) {
  return status === 'resolved' || status === 'rejected';
}

export function isOverdue(
  row: { status: FeedbackStatus; firstResponseAt: Date | null; createdAt: Date },
  now = new Date(),
) {
  return (
    row.status === 'new' &&
    !row.firstResponseAt &&
    now.getTime() - row.createdAt.getTime() > FEEDBACK_SLA_HOURS * 3_600_000
  );
}

export type Audience = { all: boolean; positionIds: string[]; divisionIds: string[] };

/** `{all}` wins; an empty selection means nobody, never "everyone". */
export function normalizeAudience(raw: unknown): Audience {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const ids = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))] : [];
  if (o.all === true) return { all: true, positionIds: [], divisionIds: [] };
  return { all: false, positionIds: ids(o.positionIds), divisionIds: ids(o.divisionIds) };
}

/** Division ids plus all of their nested children. */
export function withDescendants(rootIds: string[], divisions: { id: string; parentId: string | null }[]) {
  const children = new Map<string, string[]>();
  for (const d of divisions) {
    if (!d.parentId) continue;
    children.set(d.parentId, [...(children.get(d.parentId) ?? []), d.id]);
  }
  const out = new Set<string>();
  const stack = [...rootIds];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return [...out];
}

/** Telegram plain text is capped at 4096 chars. */
export function clip(text: string, max = 3500) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * System lines are stored in Russian for HR. The author sees them in Uzbek, and
 * assignment lines are hidden from the author entirely (null).
 */
export function systemTextForAuthor(body: string): string | null {
  const status = /^Статус: (.+)$/.exec(body);
  if (status) {
    const key = (Object.keys(STATUS_LABELS_RU) as FeedbackStatus[]).find((k) => STATUS_LABELS_RU[k] === status[1]);
    return key ? `Holat: ${STATUS_LABELS_UZ[key]}` : null;
  }
  if (body === 'Сотрудник возобновил обращение') return 'Murojaat qayta ochildi';
  const stars = /^Оценка сотрудника: (.+)$/.exec(body);
  if (stars) return `Sizning bahoyingiz: ${stars[1]}`;
  return null;
}
