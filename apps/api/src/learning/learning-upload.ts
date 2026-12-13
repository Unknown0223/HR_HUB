import { LEARN_CHUNK_BYTES } from './learning-files';

/** Returns a Russian error when uploaded parts do not cover totalSize, else null. */
export function multipartCoverageError(
  totalSize: number,
  partSizes: Record<number, number>,
  chunkBytes = LEARN_CHUNK_BYTES,
): string | null {
  const partNumbers = Object.keys(partSizes)
    .map((k) => Number(k))
    .filter((n) => Number.isFinite(n) && n >= 1)
    .sort((a, b) => a - b);

  if (!partNumbers.length) {
    return 'Не загружены все части файла';
  }

  for (let i = 0; i < partNumbers.length; i++) {
    if (partNumbers[i] !== i + 1) {
      return 'Не загружены все части файла';
    }
  }

  let sum = 0;
  const lastIndex = partNumbers.length - 1;
  for (let i = 0; i < partNumbers.length; i++) {
    const size = partSizes[partNumbers[i]!]!;
    if (!Number.isFinite(size) || size < 1) {
      return 'Не загружены все части файла';
    }
    if (i < lastIndex) {
      if (size !== chunkBytes) {
        return 'Не загружены все части файла';
      }
    } else if (size > chunkBytes) {
      return 'Не загружены все части файла';
    }
    sum += size;
  }

  if (sum !== totalSize) {
    return 'Размер загруженных частей не совпадает с файлом';
  }

  return null;
}