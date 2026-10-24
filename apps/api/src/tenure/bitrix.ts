/** Bitrix24 REST via an incoming webhook (`https://<portal>/rest/<user>/<token>/`). */

import { isIP } from 'node:net';

export type BitrixUser = {
  id: string;
  name: string;
  email: string | null;
  phones: string[];
};

export type BitrixTask = {
  responsibleId: string;
  status: string;
  deadline: Date | null;
  closedDate: Date | null;
  createdDate: Date | null;
};

export type TaskStats = { total: number; done: number; doneOnTime: number; overdue: number };

const WEBHOOK_PATH = /^\/rest\/\d+\/[A-Za-z0-9_-]{6,}\/?$/;

/** Throws a user-facing message when the URL is not a Bitrix24 incoming webhook on a public host. */
export function normalizeWebhook(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('Неверная ссылка вебхука');
  }
  if (u.protocol !== 'https:') throw new Error('Вебхук должен начинаться с https://');
  const host = u.hostname.toLowerCase();
  if (
    isIP(host.replace(/^\[|\]$/g, '')) ||
    host === 'localhost' ||
    !host.includes('.') ||
    /\.(local|internal|lan|localhost)$/.test(host)
  ) {
    throw new Error('Укажите адрес портала Bitrix24, а не локальный адрес');
  }
  if (!WEBHOOK_PATH.test(u.pathname)) {
    throw new Error('Ожидается входящий вебхук вида https://портал.bitrix24.ru/rest/1/xxxxxxxx/');
  }
  return `${u.origin}${u.pathname.replace(/\/?$/, '/')}`;
}

/** Portal host only — the token part of the webhook is a secret. */
export function webhookPortal(webhook: string | null | undefined) {
  if (!webhook) return null;
  try {
    return new URL(webhook).host;
  } catch {
    return null;
  }
}

function str(v: unknown) {
  return v == null ? '' : String(v).trim();
}

function date(v: unknown) {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseUser(raw: Record<string, unknown>): BitrixUser {
  const name = [raw.LAST_NAME, raw.NAME, raw.SECOND_NAME].map(str).filter(Boolean).join(' ');
  return {
    id: str(raw.ID),
    name: name || str(raw.EMAIL) || `#${str(raw.ID)}`,
    email: str(raw.EMAIL).toLowerCase() || null,
    phones: [raw.PERSONAL_MOBILE, raw.WORK_PHONE, raw.PERSONAL_PHONE, raw.UF_PHONE_INNER].map(str).filter(Boolean),
  };
}

/** `tasks.task.list` answers in camelCase, older portals in UPPER_CASE. */
export function parseTask(raw: Record<string, unknown>): BitrixTask {
  return {
    responsibleId: str(raw.responsibleId ?? raw.RESPONSIBLE_ID),
    status: str(raw.status ?? raw.STATUS),
    deadline: date(raw.deadline ?? raw.DEADLINE),
    closedDate: date(raw.closedDate ?? raw.CLOSED_DATE),
    createdDate: date(raw.createdDate ?? raw.CREATED_DATE),
  };
}

/** Bitrix task statuses: 4 = awaiting control, 5 = completed, 7 = declined. */
const DONE = new Set(['4', '5']);
const SKIP = new Set(['7']);

export function aggregateTasks(tasks: BitrixTask[], from: Date, now: Date): Map<string, TaskStats> {
  const out = new Map<string, TaskStats>();
  for (const t of tasks) {
    if (!t.responsibleId || SKIP.has(t.status)) continue;
    const inWindow =
      (t.closedDate != null && t.closedDate >= from) ||
      (t.createdDate != null && t.createdDate >= from) ||
      (t.deadline != null && t.deadline >= from && t.deadline <= now);
    if (!inWindow) continue;
    const s = out.get(t.responsibleId) ?? { total: 0, done: 0, doneOnTime: 0, overdue: 0 };
    s.total += 1;
    const done = DONE.has(t.status);
    if (done) {
      s.done += 1;
      if (!t.deadline || (t.closedDate != null && t.closedDate <= t.deadline)) s.doneOnTime += 1;
      else s.overdue += 1;
    } else if (t.deadline && t.deadline < now) {
      s.overdue += 1;
    }
    out.set(t.responsibleId, s);
  }
  return out;
}

export function phoneKey(v: string | null | undefined) {
  const digits = (v ?? '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : '';
}

export function nameKey(...parts: (string | null | undefined)[]) {
  return parts
    .map((p) => (p ?? '').toLowerCase().replace(/[ʻʼ'`‘’]/g, '').replace(/ё/g, 'е').trim())
    .filter(Boolean)
    .join(' ');
}

export type MatchEmployee = {
  id: string;
  emails: string[];
  phone: string | null;
  lastName: string;
  firstName: string;
};

export type Match = { bitrixUserId: string; bitrixName: string; matchedBy: 'email' | 'phone' | 'name' };

/** Email first, then phone, then «Фамилия Имя» when it is unique on both sides. */
export function matchUsers(employees: MatchEmployee[], users: BitrixUser[]): Map<string, Match> {
  const byEmail = new Map<string, BitrixUser>();
  const byPhone = new Map<string, BitrixUser | null>();
  const byName = new Map<string, BitrixUser | null>();
  for (const u of users) {
    if (u.email) byEmail.set(u.email, u);
    for (const p of u.phones) {
      const k = phoneKey(p);
      if (k) byPhone.set(k, byPhone.has(k) && byPhone.get(k)?.id !== u.id ? null : u);
    }
    const parts = u.name.split(/\s+/);
    const k = nameKey(parts[0], parts[1]);
    if (k) byName.set(k, byName.has(k) ? null : u);
  }
  const empNames = new Map<string, number>();
  for (const e of employees) {
    const k = nameKey(e.lastName, e.firstName);
    empNames.set(k, (empNames.get(k) ?? 0) + 1);
  }
  const taken = new Set<string>();
  const out = new Map<string, Match>();
  const take = (empId: string, u: BitrixUser | null | undefined, by: Match['matchedBy']) => {
    if (!u || taken.has(u.id) || out.has(empId)) return;
    taken.add(u.id);
    out.set(empId, { bitrixUserId: u.id, bitrixName: u.name, matchedBy: by });
  };
  for (const e of employees) {
    for (const m of e.emails) take(e.id, byEmail.get(m.toLowerCase()), 'email');
  }
  for (const e of employees) {
    const k = phoneKey(e.phone);
    if (k) take(e.id, byPhone.get(k), 'phone');
  }
  for (const e of employees) {
    const k = nameKey(e.lastName, e.firstName);
    if (k && empNames.get(k) === 1) take(e.id, byName.get(k), 'name');
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class BitrixApi {
  constructor(
    private readonly webhook: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.webhook}${method}.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
        signal: ctrl.signal,
        redirect: 'error',
      });
    } catch (e) {
      throw new Error(ctrl.signal.aborted ? 'Bitrix24 не ответил за 20 секунд' : `Bitrix24 недоступен: ${e instanceof Error ? e.message : e}`);
    } finally {
      clearTimeout(timer);
    }
    const body = (await res.json().catch(() => null)) as
      | { result?: T; next?: number; total?: number; error?: string; error_description?: string }
      | null;
    if (!res.ok || !body || body.error) {
      const msg = body?.error_description || body?.error || `HTTP ${res.status}`;
      if (res.status === 401 || body?.error === 'INVALID_CREDENTIALS' || body?.error === 'NO_AUTH_FOUND') {
        throw new Error('Вебхук отклонён Bitrix24 — проверьте ссылку и права (user, task)');
      }
      throw new Error(`Bitrix24: ${msg}`);
    }
    return { result: body.result as T, next: body.next, total: body.total };
  }

  async profile() {
    const r = await this.call<Record<string, unknown>>('profile');
    return parseUser(r.result ?? {});
  }

  async users(limit = 5000) {
    const out: BitrixUser[] = [];
    let start: number | undefined = 0;
    while (start != null && out.length < limit) {
      const r: { result: Record<string, unknown>[]; next?: number } = await this.call<Record<string, unknown>[]>('user.get', {
        FILTER: { ACTIVE: true },
        start,
      });
      out.push(...(r.result ?? []).map(parseUser).filter((u) => u.id));
      start = r.next;
      if (start != null) await sleep(300);
    }
    return out;
  }

  async tasksChangedSince(from: Date, maxPages = 200) {
    const out: BitrixTask[] = [];
    let start: number | undefined = 0;
    let pages = 0;
    while (start != null && pages < maxPages) {
      const r: { result: { tasks?: Record<string, unknown>[] } | Record<string, unknown>[]; next?: number } = await this.call(
        'tasks.task.list',
        {
          filter: { '>=CHANGED_DATE': from.toISOString() },
          select: ['ID', 'RESPONSIBLE_ID', 'STATUS', 'DEADLINE', 'CLOSED_DATE', 'CREATED_DATE'],
          start,
        },
      );
      const list = Array.isArray(r.result) ? r.result : (r.result?.tasks ?? []);
      out.push(...list.map(parseTask));
      start = r.next;
      pages += 1;
      if (start != null) await sleep(300);
    }
    return { tasks: out, truncated: start != null };
  }
}
