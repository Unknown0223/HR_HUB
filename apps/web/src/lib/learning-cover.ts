export const COVER_IMAGE_MAX = 10 * 1024 * 1024;
export const COVER_VIDEO_MAX = 20 * 1024 * 1024;
export const COVER_VIDEO_SECONDS = 10;

const VIDEO_EXT = ['.mp4', '.webm', '.mov'];

export function coverIsVideo(keyOrName: string | null | undefined, mime?: string | null): boolean {
  const type = (mime || '').toLowerCase();
  if (type.startsWith('video/')) return true;
  const name = (keyOrName || '').toLowerCase();
  return VIDEO_EXT.some((ext) => name.endsWith(ext));
}

export function coverFileProblem(
  file: { type: string; size: number; name: string },
  durationSeconds: number | null,
): string | null {
  const video = coverIsVideo(file.name, file.type);
  const image =
    file.type.startsWith('image/') ||
    ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp'].some((ext) =>
      file.name.toLowerCase().endsWith(ext),
    );
  if (!video && !image) return 'Можно загрузить изображение или видео';
  if (video) {
    if (file.size > COVER_VIDEO_MAX) return 'Видео обложки не должно превышать 20 МБ';
    if (durationSeconds == null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return 'Не удалось прочитать длительность видео';
    }
    if (durationSeconds > COVER_VIDEO_SECONDS) {
      return 'Видео обложки должно быть не длиннее 10 секунд';
    }
    return null;
  }
  if (file.size > COVER_IMAGE_MAX) return 'Изображение обложки не должно превышать 10 МБ';
  return null;
}

export function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const duration = video.duration;
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать длительность видео'));
    };
    video.src = url;
  });
}
