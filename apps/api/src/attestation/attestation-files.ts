const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ATTEST_VIDEO_MAX = 200 * 1024 * 1024;
export const ATTEST_IMAGE_MAX = 10 * 1024 * 1024;
export const ATTEST_VIDEO_FILES_MAX = 3;

const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function isAttestationKey(key: string): boolean {
  const k = (key || '').replace(/^\/+/, '');
  if (!k || k.includes('..') || k.length > 512) return false;
  if (/[\u0000-\u001f]/.test(k)) return false;
  return k.startsWith('attest/') && k.split('/').length >= 3;
}

export function attestationTenantId(key: string): string | null {
  const k = (key || '').replace(/^\/+/, '');
  if (!isAttestationKey(k)) return null;
  const tenantId = k.split('/')[1];
  if (!tenantId || !UUID_RE.test(tenantId)) return null;
  return tenantId;
}

export function videoKeysOf(answer: unknown): string[] {
  if (!answer || typeof answer !== 'object') return [];
  const keys = (answer as { keys?: unknown }).keys;
  if (!Array.isArray(keys)) return [];
  return keys.filter((key): key is string => typeof key === 'string' && key.length > 0);
}

export function mergeAttemptAnswers(
  existing: unknown,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const next = { ...base, ...incoming };
  for (const [id, value] of Object.entries(base)) {
    const prevKeys = videoKeysOf(value);
    if (!prevKeys.length) continue;
    if (!videoKeysOf(next[id]).length) next[id] = { keys: prevKeys };
  }
  return next;
}

export function mergeVideoKeys(existing: unknown, added: string[], max = ATTEST_VIDEO_FILES_MAX): string[] {
  const keys = [...videoKeysOf(existing), ...added];
  if (keys.length > max) {
    throw new Error('Можно загрузить до 3 видео');
  }
  return keys;
}

export function assertAttestationUpload(
  kind: 'image' | 'video',
  mime: string,
  size: number,
): void {
  const m = (mime || '').trim().toLowerCase();
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error('Некорректный файл');
  }
  if (kind === 'video') {
    if (!VIDEO_MIMES.has(m) || size > ATTEST_VIDEO_MAX) {
      throw new Error('Видео должно быть MP4, WebM или MOV и не больше 200 МБ');
    }
    return;
  }
  if (!IMAGE_MIMES.has(m) || size > ATTEST_IMAGE_MAX) {
    throw new Error('Изображение должно быть JPEG, PNG, WebP или GIF и не больше 10 МБ');
  }
}
