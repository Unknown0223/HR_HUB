import { API_URL, getAccessToken } from '@/lib/api';

export const LEARN_CHUNK_BYTES = 8 * 1024 * 1024;

export type LearningUploadKind = 'video' | 'cover' | 'presentation' | 'material';

function authHeadersForBinary(): Headers {
  const headers = new Headers();
  const token = getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const raw = typeof window !== 'undefined' ? localStorage.getItem('hrhub_session') : null;
  if (raw) {
    try {
      const tenantId =
        JSON.parse(raw)?.tenant?.id ?? JSON.parse(raw)?.user?.tenantId ?? null;
      if (tenantId) headers.set('X-Tenant-Id', tenantId);
    } catch {
      /* ignore */
    }
  }
  return headers;
}

export function learningFileSrc(
  key: string | null | undefined,
  surface: 'admin' | 'me',
): string | null {
  if (!key) return null;
  const base =
    surface === 'me'
      ? `/api/me/learning/files?key=${encodeURIComponent(key)}`
      : `/api/learning/files?key=${encodeURIComponent(key)}`;
  const token = getAccessToken();
  if (!token) return `${API_URL}${base}`;
  return `${API_URL}${base}&access_token=${encodeURIComponent(token)}`;
}

export async function uploadLearningFile(
  file: File,
  kind: LearningUploadKind,
  durationSeconds?: number,
): Promise<{ key: string }> {
  const startRes = await fetch(`${API_URL}/api/learning/uploads/start`, {
    method: 'POST',
    headers: (() => {
      const h = authHeadersForBinary();
      h.set('Content-Type', 'application/json');
      return h;
    })(),
    credentials: 'include',
    body: JSON.stringify({
      kind,
      mime: file.type || 'application/octet-stream',
      size: file.size,
      fileName: file.name,
      ...(durationSeconds != null ? { durationSeconds } : {}),
    }),
  });
  if (!startRes.ok) {
    const body = await startRes.json().catch(() => ({}));
    const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(msg || startRes.statusText || 'Ошибка загрузки');
  }
  const start = (await startRes.json()) as {
    sessionId: string;
    key: string;
    chunkBytes: number;
  };
  const chunkSize = start.chunkBytes || LEARN_CHUNK_BYTES;
  const parts: { partNumber: number; etag: string }[] = [];
  let partNumber = 1;
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const chunk = file.slice(offset, offset + chunkSize);
    const headers = authHeadersForBinary();
    let partRes = await fetch(
      `${API_URL}/api/learning/uploads/${start.sessionId}/parts/${partNumber}`,
      {
        method: 'PUT',
        headers,
        body: chunk,
        credentials: 'include',
      },
    );
    if (!partRes.ok) {
      partRes = await fetch(
        `${API_URL}/api/learning/uploads/${start.sessionId}/parts/${partNumber}`,
        {
          method: 'PUT',
          headers: authHeadersForBinary(),
          body: chunk,
          credentials: 'include',
        },
      );
    }
    if (!partRes.ok) {
      const body = await partRes.json().catch(() => ({}));
      const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
      throw new Error(msg || partRes.statusText || 'Ошибка части загрузки');
    }
    const part = (await partRes.json()) as { partNumber: number; etag: string };
    parts.push({ partNumber: part.partNumber, etag: part.etag });
    partNumber += 1;
  }
  const completeRes = await fetch(
    `${API_URL}/api/learning/uploads/${start.sessionId}/complete`,
    {
      method: 'POST',
      headers: (() => {
        const h = authHeadersForBinary();
        h.set('Content-Type', 'application/json');
        return h;
      })(),
      credentials: 'include',
      body: JSON.stringify({ parts }),
    },
  );
  if (!completeRes.ok) {
    const body = await completeRes.json().catch(() => ({}));
    const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(msg || completeRes.statusText || 'Ошибка завершения загрузки');
  }
  const done = (await completeRes.json()) as { key: string };
  return { key: done.key ?? start.key };
}

export async function openLearningPdf(path: string, method: 'GET' | 'POST' = 'GET') {
  const headers = authHeadersForBinary();
  const res = await fetch(`${API_URL}${path.startsWith('/') ? path : `/${path}`}`, {
    method,
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('Не удалось открыть PDF');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}