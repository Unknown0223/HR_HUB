import { NAV_SECTIONS } from './nav-registry';

export type ChartKind = 'bar' | 'column' | 'line' | 'pie' | 'doughnut';

export type Slide = {
  type: 'title' | 'kpis' | 'bullets' | 'chart' | 'table';
  title: string;
  subtitle?: string;
  bullets?: string[];
  kpis?: { label: string; value: string; hint?: string }[];
  chart?: { kind: ChartKind; labels: string[]; series: { name: string; values: number[] }[]; unit?: string };
  table?: { columns: string[]; rows: (string | number)[][] };
  notes?: string;
};

export type Presentation = {
  title: string;
  subtitle?: string;
  slides: Slide[];
  createdAt: string;
  warnings?: string[];
};

export type AiStep = { at: string; text: string; kind?: 'tool' | 'provider' | 'warn' | 'action' };

export type AiActionStatus = 'awaiting' | 'running' | 'done' | 'error' | 'cancelled';

export type AiAction = {
  id: string;
  /** A1, A2… — order of the step within the reply */
  ref?: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  files?: Record<string, string>;
  summary: string;
  status: AiActionStatus;
  httpStatus?: number;
  result?: string;
  page?: string;
  /** Record page of the result, e.g. the created employee's card */
  view?: string;
  at: string;
};

/** Conversation shared by the full page and the floating dock, so a running task follows the user. */
export const AI_ACTIVE_CONV_KEY = 'hrhub.ai.dock.conv';

/** Conversation whose progress the web follows page by page («Смотреть на сайте»). */
export const AI_WATCH_KEY = 'hrhub.ai.watch';
export const AI_WATCH_EVENT = 'hrhub:ai-watch';
/** Pages remount their data when the assistant changed what they show. */
export const AI_DATA_CHANGED_EVENT = 'hrhub:ai-data-changed';

export function startWatch(convId: string) {
  window.localStorage.setItem(AI_WATCH_KEY, convId);
  window.localStorage.setItem(AI_ACTIVE_CONV_KEY, convId);
  window.dispatchEvent(new Event(AI_WATCH_EVENT));
}

export function stopWatch() {
  window.localStorage.removeItem(AI_WATCH_KEY);
  window.dispatchEvent(new Event(AI_WATCH_EVENT));
}

/** Whether `page` is a real menu page or a record inside one (e.g. /employees/<id>). */
export function menuHasPage(page: string): boolean {
  return NAV_SECTIONS.some((s) =>
    s.groups.some((g) => g.items.some((i) => {
      const href = i.href.split('?')[0];
      return href === page || href.startsWith(`${page}/`) || (href.length > 1 && page.startsWith(`${href}/`));
    })),
  );
}

export type AiAttachment = { id: string; name: string; mime: string; size: number; kind: 'image' | 'file' };

export type AiMessageError = {
  title: string;
  hint?: string;
  stopped?: boolean;
  retryAt?: string;
  providers?: { label: string; model: string; kind?: string; reason: string; detail?: string }[];
};

export type AiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'pending' | 'done' | 'error';
  presentation: Presentation | null;
  meta: {
    steps?: AiStep[];
    provider?: string;
    model?: string;
    tools?: string[];
    failedAttempts?: { label: string; model: string; kind?: string; error?: string }[];
    actions?: AiAction[];
    error?: AiMessageError;
  } | null;
  attachments?: AiAttachment[];
  createdAt: string;
};

export type AiFilters = { from?: string; to?: string; divisionIds?: string[] };

export type AiConversation = {
  id: string;
  title: string;
  filters: AiFilters;
  autoApprove: boolean;
  updatedAt: string;
  messages: AiMessage[];
  pendingAttachments: AiAttachment[];
};

export type AiPageContext = { path: string; title?: string };

export const ATTACH_ACCEPT =
  'image/*,.xlsx,.docx,.pdf,.csv,.tsv,.txt,.json,.md,.xml';

export const attachmentUrl = (id: string) => `/api/ai/attachments/${id}/preview`;

export function fileIcon(a: Pick<AiAttachment, 'name' | 'kind'>): string {
  if (a.kind === 'image') return 'fa-file-image';
  const n = a.name.toLowerCase();
  if (n.endsWith('.xlsx') || n.endsWith('.csv') || n.endsWith('.tsv')) return 'fa-file-excel';
  if (n.endsWith('.docx')) return 'fa-file-word';
  if (n.endsWith('.pdf')) return 'fa-file-pdf';
  return 'fa-file-alt';
}

export const fmtSize = (n: number) =>
  n < 1024 ? `${n} Б` : n < 1024 * 1024 ? `${Math.round(n / 1024)} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`;

export type AiConversationItem = { id: string; title: string; updatedAt: string; createdAt: string };

export type AiStatus = { configured: boolean; providers: { label: string; model: string; cooling: boolean }[] };

export type ProviderPreset = {
  kind: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  keyUrl: string;
  note: string;
};

export type ProviderStatus = { cooldownUntil: string; cooldownReason: string; cooldownKind: string } | null;

export type ProviderRow = {
  id: string;
  kind: string;
  label: string;
  baseUrl: string;
  model: string;
  keyHint: string;
  keyReadable: boolean;
  enabled: boolean;
  lastOkAt: string | null;
  lastError: string | null;
  lastErrorReason?: string | null;
  lastErrorAt: string | null;
  status: ProviderStatus;
};

export type ProvidersResponse = {
  presets: ProviderPreset[];
  providers: ProviderRow[];
  serverProviders: { id: string; kind: string; label: string; model: string; status: ProviderStatus }[];
};

/** The live menu as plain text, so answers to "where is X" match what the user sees. */
export function buildNavMap(tr: (ru: string) => string = (ru) => ru): string {
  return NAV_SECTIONS.map(
    (s) => `${tr(s.label)}: ${s.groups.flatMap((g) => g.items).map((i) => `${tr(i.label)} (${i.href})`).join('; ')}`,
  ).join('\n');
}

/** Menu label of the page at `pathname` (longest matching href), for the assistant's page context. */
export function pageTitleFor(pathname: string): string | undefined {
  let best: { label: string; len: number } | undefined;
  for (const s of NAV_SECTIONS) {
    for (const item of s.groups.flatMap((g) => g.items)) {
      const href = item.href.split('?')[0];
      if ((pathname === href || pathname.startsWith(`${href}/`)) && href.length > (best?.len ?? 0)) {
        best = { label: `${s.label} → ${item.label}`, len: href.length };
      }
    }
  }
  return best?.label;
}

/** Groups conversations like the reference design: today, last 7 days, older. */
export function groupConversations(items: AiConversationItem[], now = new Date()) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekAgo = startOfToday - 6 * 864e5;
  const groups: { label: string; items: AiConversationItem[] }[] = [
    { label: 'Сегодня', items: [] },
    { label: 'Последние 7 дней', items: [] },
    { label: 'Ранее', items: [] },
  ];
  for (const c of items) {
    const t = new Date(c.updatedAt).getTime();
    groups[t >= startOfToday ? 0 : t >= weekAgo ? 1 : 2].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

export const SUGGESTIONS = [
  'Сделай презентацию по персоналу за текущий месяц: численность, приём и увольнения, посещаемость',
  'Презентация для руководства: итоги года по текучести и дисциплине',
  'Какие подразделения чаще всего опаздывают за последний месяц?',
  'Создай новость для сотрудников: «Завтра офис работает до 17:00»',
];

export const PALETTE = ['#1768f5', '#16a34a', '#e5484d', '#e39b0b', '#7c3aed', '#0ea5e9', '#14b8a6', '#ec4899'];
