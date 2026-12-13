/**
 * Learning MinIO keys and upload limits — pure helpers, tested without Nest DI.
 */

export const LEARN_VIDEO_MAX = 2 * 1024 * 1024 * 1024;
export const LEARN_COVER_MAX = 10 * 1024 * 1024;
export const LEARN_COVER_VIDEO_MAX = 20 * 1024 * 1024;
export const LEARN_COVER_VIDEO_SECONDS = 10;
export const LEARN_FILE_MAX = 50 * 1024 * 1024;
export const LEARN_CHUNK_BYTES = 8 * 1024 * 1024;

const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const COVER_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/x-ms-bmp',
]);
const COVER_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp']);
const COVER_VIDEO_EXT = new Set(['.mp4', '.webm', '.mov']);

const PRESENTATION_EXT = new Set(['.pdf', '.ppt', '.pptx']);
const MATERIAL_EXT = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.txt',
  '.md',
  '.csv',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]);

const PRESENTATION_MIMES = new Set([
  'application/pdf',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const MATERIAL_MIMES = new Set([
  ...PRESENTATION_MIMES,
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/markdown',
  'text/csv',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function fileExt(fileName: string | undefined): string {
  const name = (fileName ?? '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot) : '';
}

function uploadAllowed(
  mime: string,
  fileName: string | undefined,
  mimes: Set<string>,
  exts: Set<string>,
): boolean {
  const ext = fileExt(fileName);
  if (ext && exts.has(ext)) return true;
  const m = (mime || '').trim().toLowerCase();
  return Boolean(m) && mimes.has(m);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isLearningKey(key: string): boolean {
  const k = (key || '').replace(/^\/+/, '');
  if (!k || k.includes('..') || k.length > 512) return false;
  if (/[\u0000-\u001f]/.test(k)) return false;
  return k.startsWith('learn/') && k.split('/').length >= 3;
}

export function learningTenantId(key: string): string | null {
  const k = (key || '').replace(/^\/+/, '');
  if (!isLearningKey(k)) return null;
  const tenantId = k.split('/')[1];
  if (!tenantId || !UUID_RE.test(tenantId)) return null;
  return tenantId;
}

export function assertLearningUpload(
  kind: 'video' | 'cover' | 'presentation' | 'material',
  mime: string,
  size: number,
  fileName?: string,
): void {
  const m = (mime || '').trim().toLowerCase();
  if (!Number.isFinite(size) || size < 0) {
    throw new Error('invalid size');
  }

  switch (kind) {
    case 'video':
      if (!VIDEO_MIMES.has(m) || size > LEARN_VIDEO_MAX) {
        throw new Error('invalid learning video upload');
      }
      return;
    case 'cover': {
      const video = uploadAllowed(mime, fileName, VIDEO_MIMES, COVER_VIDEO_EXT);
      const image = uploadAllowed(mime, fileName, COVER_MIMES, COVER_IMAGE_EXT);
      if (video) {
        if (size > LEARN_COVER_VIDEO_MAX) throw new Error('invalid learning cover upload');
        return;
      }
      if (!image || size > LEARN_COVER_MAX) {
        throw new Error('invalid learning cover upload');
      }
      return;
    }
    case 'presentation':
      if (size > LEARN_FILE_MAX || !uploadAllowed(mime, fileName, PRESENTATION_MIMES, PRESENTATION_EXT)) {
        throw new Error('invalid learning file upload');
      }
      return;
    case 'material':
      if (size > LEARN_FILE_MAX || !uploadAllowed(mime, fileName, MATERIAL_MIMES, MATERIAL_EXT)) {
        throw new Error('invalid learning file upload');
      }
      return;
    default:
      throw new Error('invalid kind');
  }
}

export function coverUploadIsVideo(mime: string, fileName?: string): boolean {
  return uploadAllowed(mime, fileName, VIDEO_MIMES, COVER_VIDEO_EXT);
}

export function assertCoverVideoDuration(
  kind: 'video' | 'cover' | 'presentation' | 'material',
  mime: string,
  durationSeconds: number | undefined,
  fileName?: string,
): void {
  if (kind !== 'cover' || !coverUploadIsVideo(mime, fileName)) return;
  if (
    durationSeconds == null ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    durationSeconds > LEARN_COVER_VIDEO_SECONDS
  ) {
    throw new Error('Видео обложки должно быть не длиннее 10 секунд');
  }
}

export function assertStorageReady(ready: boolean): void {
  if (!ready) {
    throw new Error('Хранилище файлов недоступно');
  }
}