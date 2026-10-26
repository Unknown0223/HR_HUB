import { randomUUID } from 'crypto';
import { apiAllowed, pagesForApi, type MyAccess } from './ai-access';
import { apiOps, describeOp, excludedPath, matchOp, normalizeApiPath, searchApi, type HttpMethod } from './api-catalog';
import { dropNulls, type ToolSpec } from './llm-client';

export const API_SEARCH_TOOL = 'api_search';
export const API_CALL_TOOL = 'api_call';
/** One new employee with photo, location and device sync is four writes. */
export const MAX_WRITES_PER_TURN = 20;

/** `{{A1.id}}` — a value from the response of an earlier action of the same reply. */
const REF_RE = /\{\{\s*(A\d+)(?:\.([\w.]+))?\s*\}\}/g;
const REF_ONLY_RE = /^\{\{\s*(A\d+)(?:\.([\w.]+))?\s*\}\}$/;
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ActionStatus = 'awaiting' | 'running' | 'done' | 'error' | 'cancelled';

/** A write the assistant prepared or performed; stored in the reply's meta. */
export type AiAction = {
  id: string;
  /** A1, A2… within the reply; later actions refer to its response as {{A1.id}} */
  ref?: string;
  method: HttpMethod;
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  /** Multipart form field → chat attachment id */
  files?: Record<string, string>;
  summary: string;
  status: ActionStatus;
  httpStatus?: number;
  result?: string;
  /** UI page where the change shows up, so the user can open or refresh it. */
  page?: string;
  /** The exact record page once known (e.g. the created employee's card). */
  view?: string;
  at: string;
};

export const ACTION_TOOL_SPECS: ToolSpec[] = [
  {
    type: 'function',
    function: {
      name: API_SEARCH_TOOL,
      description:
        'Поиск методов REST API платформы для выполнения задач (создание/изменение записей, получение ID). Ищи английскими словами из адресов: "employees", "absence requests", "vacancies candidates". Возвращает метод, путь, параметры и схему тела.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Ключевые слова на английском' },
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: API_CALL_TOOL,
      description:
        'Вызов REST API платформы от имени пользователя (с его правами). GET выполняется сразу. POST/PUT/PATCH/DELETE — изменения: требуют summary и, как правило, подтверждения пользователя. Каждое изменение получает ref (A1, A2…); если следующему шагу нужен ID из ответа ещё не выполненного шага, пиши {{A1.id}} в path или body.',
      parameters: {
        type: 'object',
        properties: {
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
          path: { type: 'string', description: 'Путь с подставленными ID, например /api/employees/3f0c… или /api/employees/{{A1.id}}/face' },
          query: { type: 'object', description: 'Query-параметры' },
          body: { type: 'object', description: 'JSON-тело по схеме из api_search (для multipart — обычные поля формы)' },
          files: {
            type: 'object',
            description: 'Только для multipart-методов: поле формы → attachmentId изображения из вложений пользователя, например {"file": "9b1e…"}',
          },
          summary: { type: 'string', description: 'Для изменений: что будет сделано, одним предложением по-русски' },
        },
        required: ['method', 'path'],
      },
    },
  },
];

export type ParsedCall =
  | { error: string }
  | {
      method: HttpMethod;
      path: string;
      query?: Record<string, unknown>;
      body?: unknown;
      files?: Record<string, string>;
      summary: string;
      write: boolean;
    };

const asObject = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Validates an api_call against the catalog, exclusions and the user's page grants. */
export function parseApiCall(rawArgs: string, access: MyAccess): ParsedCall {
  let a: Record<string, unknown>;
  try {
    a = dropNulls(asObject(JSON.parse(rawArgs || '{}')) ?? {});
  } catch {
    return { error: 'Аргументы api_call — некорректный JSON' };
  }
  const method = String(a.method ?? 'GET').toUpperCase() as HttpMethod;
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return { error: `Неизвестный метод ${method}` };
  if (typeof a.path !== 'string' || !a.path.trim()) return { error: 'Не указан path' };
  const path = normalizeApiPath(a.path);
  const refs = [...path.matchAll(REF_RE)].map((m) => m[1]);
  if (refs.length && method === 'GET') return { error: 'Ссылки {{A1.id}} работают только в изменениях. Для GET подставь реальный ID.' };
  const concrete = path.replace(REF_RE, PLACEHOLDER_ID);
  if (/\{[^}]*\}|:[a-z]\w*/i.test(concrete)) return { error: 'В path остались шаблоны — подставь реальные ID из ответов API' };
  if (excludedPath(concrete)) return { error: 'Этот раздел API недоступен ассистенту (учётные данные, сессии, файлы, служебные методы)' };
  const op = matchOp(method, concrete);
  if (!op) return { error: `Метод ${method} ${path} не найден. Используй api_search.` };
  if (!apiAllowed(access, concrete)) {
    return { error: 'Нет доступа: этот раздел не разрешён пользователю настройками доступа. Сообщи пользователю.' };
  }
  const rawFiles = asObject(a.files);
  let files: Record<string, string> | undefined;
  if (op.multipart) {
    const entries = Object.entries(rawFiles ?? {}).filter(([, v]) => typeof v === 'string' && UUID_RE.test(v)) as [string, string][];
    if (!entries.length) {
      return { error: `Метод принимает файл. Передай files: { "${op.fileFields[0] ?? 'file'}": "<attachmentId изображения из вложений>" }` };
    }
    const unknown = entries.map(([k]) => k).filter((k) => !op.fileFields.includes(k));
    if (unknown.length) return { error: `Неизвестное поле файла: ${unknown.join(', ')}. Допустимо: ${op.fileFields.join(', ')}` };
    files = Object.fromEntries(entries);
  } else if (rawFiles && Object.keys(rawFiles).length) {
    return { error: 'Этот метод не принимает файлы — убери files' };
  }
  const write = method !== 'GET';
  const summary = typeof a.summary === 'string' ? a.summary.trim().slice(0, 300) : '';
  if (write && !summary) return { error: 'Для изменения обязательно заполни summary' };
  const query = asObject(a.query);
  const body = write && method !== 'DELETE' ? (a.body ?? {}) : undefined;
  return {
    method,
    path,
    ...(query ? { query } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(files ? { files } : {}),
    summary,
    write,
  };
}

/** Refs (A1, A2…) an action depends on. */
export function actionRefs(a: Pick<AiAction, 'path' | 'body' | 'query'>): string[] {
  const text = JSON.stringify([a.path, a.body ?? null, a.query ?? null]);
  return [...new Set([...text.matchAll(REF_RE)].map((m) => m[1]))];
}

function pick(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * Replaces {{A1.id}} with values from earlier actions' responses. A string that is only a ref
 * takes the value as is (numbers, arrays); refs inside text are interpolated.
 */
export function resolveRefs<T>(value: T, actions: AiAction[]): T {
  const lookup = (ref: string, field = 'id'): unknown => {
    const src = actions.find((x) => x.ref === ref);
    if (!src) throw new Error(`Шаг ${ref} не найден`);
    if (src.status !== 'done') throw new Error(`Шаг ${ref} («${src.summary}») не выполнен`);
    let data: unknown;
    try {
      data = JSON.parse(src.result ?? '');
    } catch {
      throw new Error(`Ответ шага ${ref} не JSON — нельзя взять ${field}`);
    }
    const v = pick(data, field) ?? (field === 'id' ? pick(data, 'employee.id') ?? pick(data, 'data.id') : undefined);
    if (v === undefined || v === null || v === '') throw new Error(`В ответе шага ${ref} нет поля ${field}`);
    return v;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const only = REF_ONLY_RE.exec(v);
      if (only) return lookup(only[1], only[2]);
      return v.replace(REF_RE, (_, ref: string, field?: string) => String(lookup(ref, field)));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** The concrete request of an action once its refs are known; throws if a dependency failed. */
export function prepareRequest(a: AiAction, all: AiAction[]) {
  const path = resolveRefs(a.path, all);
  if (path.includes('..') || path.includes('?') || excludedPath(path) || matchOp(a.method, path)?.path !== matchOp(a.method, a.path.replace(REF_RE, PLACEHOLDER_ID))?.path) {
    throw new Error(`Некорректный путь после подстановки: ${path}`);
  }
  return {
    method: a.method,
    path,
    ...(a.query ? { query: resolveRefs(a.query, all) } : {}),
    ...(a.body !== undefined ? { body: resolveRefs(a.body, all) } : {}),
  };
}

const VIEW_ROUTES: [RegExp, string][] = [
  [/^\/api\/employees\/([0-9a-f-]{36})(?:\/|$)/i, '/employees/$1'],
  [/^\/api\/attendance\/devices\/([0-9a-f-]{36})(?:\/|$)/i, '/catalog/devices/$1'],
];

/**
 * Some endpoints answer 2xx while the work itself failed (a terminal sync that did not reach
 * the device, `ok: false`); such actions must not look done.
 */
export function softFailure(text?: string): string | null {
  let j: unknown;
  try {
    j = JSON.parse(text ?? '');
  } catch {
    return null;
  }
  const o = asObject(j);
  if (!o) return null;
  const reason = (x: Record<string, unknown>) =>
    [x.lastError, x.error, x.message].find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? null;
  if (o.ok === false || o.success === false) return reason(o) ?? 'операция не выполнена';
  for (const x of [o, asObject(o.profile), asObject(o.data)]) {
    if (x?.syncStatus === 'failed') return reason(x) ?? 'синхронизация не выполнена';
  }
  return null;
}

/** The record page to show after an action: the touched or created record, else its section. */
export function viewFor(a: Pick<AiAction, 'method' | 'path' | 'result' | 'page'>): string | undefined {
  const route = (path: string) => {
    for (const [re, to] of VIEW_ROUTES) {
      const m = re.exec(path);
      if (m) return to.replace('$1', m[1]);
    }
    return undefined;
  };
  if (a.method === 'DELETE') return a.page;
  const direct = route(a.path);
  if (direct) return direct;
  if (a.method === 'POST' && a.result) {
    try {
      const id = pick(JSON.parse(a.result), 'id');
      if (typeof id === 'string' && UUID_RE.test(id)) return route(`${a.path}/${id}`) ?? a.page;
    } catch {
      /* not JSON */
    }
  }
  return a.page;
}

export function runApiSearch(rawArgs: string, access: MyAccess): string {
  let a: Record<string, unknown> = {};
  try {
    a = asObject(JSON.parse(rawArgs || '{}')) ?? {};
  } catch {
    /* empty query */
  }
  if (!apiOps().length) return JSON.stringify({ error: 'Каталог API ещё не загружен' });
  const query = typeof a.query === 'string' ? a.query : '';
  const found = searchApi(query, { method: typeof a.method === 'string' ? a.method : undefined, limit: 40 })
    .filter((o) => apiAllowed(access, o.path))
    .slice(0, 12);
  if (!found.length) return JSON.stringify({ error: 'Ничего не найдено (или нет доступа). Попробуй другие английские слова.' });
  const methods: string[] = [];
  let size = 0;
  for (const op of found) {
    const line = describeOp(op);
    if (methods.length && size + line.length > MAX_SEARCH_CHARS) break;
    methods.push(line);
    size += line.length;
  }
  return JSON.stringify({ methods, ...(methods.length < found.length ? { more: 'Есть ещё методы — уточни запрос' } : {}) });
}

/** Search results ride along in every later step of the turn, so they stay small. */
const MAX_SEARCH_CHARS = 4000;

export function newAction(p: Extract<ParsedCall, { write: boolean }>, index = 0): AiAction {
  const pages = pagesForApi(p.path.replace(REF_RE, PLACEHOLDER_ID));
  return {
    id: randomUUID(),
    ref: `A${index + 1}`,
    method: p.method,
    path: p.path,
    ...(p.query ? { query: p.query } : {}),
    ...(p.body !== undefined ? { body: p.body } : {}),
    ...(p.files ? { files: p.files } : {}),
    ...(Array.isArray(pages) && pages[0] ? { page: pages[0] } : {}),
    summary: p.summary,
    status: 'awaiting',
    at: new Date().toISOString(),
  };
}

/** Short error text from an API error body (Nest's {message} shape). */
export function apiErrorText(status: number, text: string): string {
  try {
    const j = JSON.parse(text) as { message?: string | string[] };
    const m = Array.isArray(j.message) ? j.message.join('; ') : j.message;
    if (m) return `HTTP ${status}: ${m}`.slice(0, 600);
  } catch {
    /* not JSON */
  }
  return `HTTP ${status}: ${text}`.slice(0, 600);
}

const FAKE_CALL_RE = /"method"\s*:\s*"(GET|POST|PUT|PATCH|DELETE)"|"path"\s*:\s*"\/api\/|awaiting_confirmation|\bapi_(call|search)\b/i;

/** The model wrote the request into its answer instead of calling the tool, so nothing was done. */
export function looksLikeFakeCall(text: string): boolean {
  return FAKE_CALL_RE.test(text);
}

const NO_METHOD_RE =
  /(api|metod|метод|endpoint)[^.\n]{0,80}(mavjud emas|yo[ʻʼ‘’`']?q|topilmadi|нет|не существует|отсутству|не предусмотр)|нет (такого |подходящего |отдельного )?(метода|api)|imkon(i|iyat) yo[ʻʼ‘’`']?q|невозможно сделать|нельзя сделать/i;

/** "There is no method for that" said without searching the API catalog first. */
export function claimsNoMethod(text: string): boolean {
  return NO_METHOD_RE.test(text);
}

const APOS = /[ʻʼ‘’`']/g;
const CONFIRM_WORDS = new Set([
  'ha', 'xa', 'haa', 'ha tasdiqlayman', 'tasdiqlash', 'tasdiqlayman', 'tasdiqlang', 'togri', 'ha togri', 'mayli', 'bajar', 'bajaring', 'xop', 'hop',
  'да', 'подтверждаю', 'подтвердить', 'верно', 'да верно', 'выполняй', 'выполнить', 'ок', 'ok', 'yes',
]);
const REJECT_WORDS = new Set(['yoq', 'yo q', 'bekor', 'bekor qilish', 'bekor qil', 'kerak emas', 'нет', 'отмена', 'отменить', 'не надо', 'no']);

/** A bare "yes"/"no" typed in the chat while actions wait for confirmation; null for anything else. */
export function confirmationReply(text: string): boolean | null {
  const t = text.toLowerCase().replace(APOS, '').replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (CONFIRM_WORDS.has(t)) return true;
  if (REJECT_WORDS.has(t)) return false;
  return null;
}
