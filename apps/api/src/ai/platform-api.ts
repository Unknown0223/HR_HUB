/**
 * Calls the platform's own REST API over loopback with the user's token, so every guard,
 * validation, data scope and audit hook applies exactly as if the user clicked in the UI.
 */

export type Caller = { token: string; tenantId: string };

export type ApiResult = { ok: boolean; status: number; text: string };

const TIMEOUT_MS = 60_000;
/** Free-tier models get ~8K tokens per request in total, prompt and tools included. */
export const MAX_RESULT_CHARS = 6_000;

const baseUrl = () => `http://127.0.0.1:${Number(process.env.PORT ?? process.env.API_PORT ?? 3002)}`;

const NOISE_KEYS = new Set(['createdAt', 'updatedAt', 'deletedAt']);

/** Empty values and bookkeeping timestamps cost tokens and tell the model nothing. */
function slim(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(slim);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (NOISE_KEYS.has(k) || v === null || v === undefined || v === '') continue;
    const s = slim(v);
    if (Array.isArray(s) && !s.length) continue;
    if (s && typeof s === 'object' && !Array.isArray(s) && !Object.keys(s).length) continue;
    out[k] = s;
  }
  return out;
}

/** Large lists are cut to the first rows with a note, so the model knows there is more. */
export function compactResult(raw: string, max = MAX_RESULT_CHARS): string {
  if (raw.length <= max) return raw;
  try {
    const data = slim(JSON.parse(raw));
    const slimmed = JSON.stringify(data);
    if (slimmed.length <= max) return slimmed;
    const obj = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
    const key = obj ? Object.keys(obj).find((k) => Array.isArray(obj[k])) : undefined;
    const list = Array.isArray(data) ? data : key ? (obj![key] as unknown[]) : null;
    if (list) {
      let n = list.length;
      while (n > 1) {
        n = Math.ceil(n / 2);
        const text = JSON.stringify(key ? { ...obj, [key]: list.slice(0, n) } : list.slice(0, n));
        if (text.length <= max) return `${text}\n…(показаны первые ${n} из ${list.length} записей; уточни фильтры или используй пагинацию)`;
      }
    }
  } catch {
    /* not JSON */
  }
  return `${raw.slice(0, max)}…(обрезано)`;
}

export type UploadFile = { field: string; name: string; mime: string; data: Buffer };

/** Multipart body: plain fields as text (objects as JSON), files as blobs. */
function formData(body: unknown, files: UploadFile[]): FormData {
  const form = new FormData();
  const fields = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  for (const f of files) form.append(f.field, new Blob([new Uint8Array(f.data)], { type: f.mime }), f.name);
  return form;
}

export async function callPlatformApi(
  caller: Caller,
  req: { method: string; path: string; query?: Record<string, unknown>; body?: unknown; files?: UploadFile[] },
): Promise<ApiResult> {
  const url = new URL(`${baseUrl()}${req.path}`);
  for (const [k, v] of Object.entries(req.query ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, String(x)));
    else url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  const multipart = Boolean(req.files?.length);
  const hasBody = !multipart && req.method !== 'GET' && req.method !== 'DELETE' && req.body !== undefined;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: req.method,
      headers: {
        Authorization: `Bearer ${caller.token}`,
        'X-Tenant-Id': caller.tenantId,
        'X-Requested-By': 'ai-assistant',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      },
      body: multipart ? formData(req.body, req.files!) : hasBody ? JSON.stringify(req.body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text: compactResult(text || (res.ok ? '{"ok":true}' : '')) };
  } catch (e) {
    const aborted = (e as Error).name === 'AbortError';
    return { ok: false, status: 0, text: aborted ? 'Таймаут запроса (60 с)' : `Сбой запроса: ${(e as Error).message}` };
  } finally {
    clearTimeout(timer);
  }
}
