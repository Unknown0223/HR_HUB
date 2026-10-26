import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import sharp from 'sharp';
// The package entry runs a debug self-test when loaded without a parent module.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require('pdf-parse/lib/pdf-parse.js') as typeof import('pdf-parse');

export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 60_000;
const MAX_ROWS_PER_SHEET = 1500;
const IMAGE_SIDE = 1600;

export type Extracted = { kind: 'image' | 'file'; mime: string; text: string | null; data: Buffer | null };

export class UnsupportedFileError extends Error {}

const TEXT_EXT = /\.(txt|csv|tsv|json|md|xml|log|html?)$/i;
const IMAGE_MIME = /^image\/(png|jpe?g|webp|gif|bmp|tiff|heic|heif|avif)$/i;

const cap = (s: string) => (s.length > MAX_TEXT_CHARS ? `${s.slice(0, MAX_TEXT_CHARS)}\n…(текст обрезан)` : s);

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v && v.result !== undefined) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('error' in v) return String(v.error);
    return '';
  }
  return String(v).replace(/[\t\r\n]+/g, ' ');
}

async function xlsxText(buf: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const parts: string[] = [];
  wb.eachSheet((ws) => {
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n > MAX_ROWS_PER_SHEET) return;
      const values = (row.values as ExcelJS.CellValue[]).slice(1).map(cellText);
      if (values.some(Boolean)) rows.push(values.join('\t'));
    });
    const more = ws.actualRowCount > MAX_ROWS_PER_SHEET ? `\n…(ещё ${ws.actualRowCount - MAX_ROWS_PER_SHEET} строк)` : '';
    parts.push(`### Лист «${ws.name}» (${ws.actualRowCount} строк)\n${rows.join('\n')}${more}`);
  });
  return parts.join('\n\n');
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

async function docxText(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new UnsupportedFileError('Не удалось прочитать документ Word');
  return decodeXml(
    xml
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<\/w:tc>/g, '\t')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Re-encodes images (drops EXIF, bounds size) and turns documents into plain text for the model. */
export async function extractAttachment(file: { originalname: string; mimetype: string; buffer: Buffer }): Promise<Extracted> {
  const name = file.originalname.toLowerCase();
  const mime = file.mimetype || 'application/octet-stream';
  if (IMAGE_MIME.test(mime) || /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|avif)$/.test(name)) {
    try {
      const data = await sharp(file.buffer, { animated: false })
        .rotate()
        .resize(IMAGE_SIDE, IMAGE_SIDE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();
      return { kind: 'image', mime: 'image/jpeg', text: null, data };
    } catch {
      throw new UnsupportedFileError('Не удалось прочитать изображение');
    }
  }
  if (name.endsWith('.xlsx') || mime.includes('spreadsheetml')) {
    return { kind: 'file', mime, text: cap(await xlsxText(file.buffer)), data: null };
  }
  if (name.endsWith('.docx') || mime.includes('wordprocessingml')) {
    return { kind: 'file', mime, text: cap(await docxText(file.buffer)), data: null };
  }
  if (name.endsWith('.pdf') || mime === 'application/pdf') {
    const out = await pdfParse(file.buffer).catch(() => null);
    const text = out?.text?.replace(/\n{3,}/g, '\n\n').trim();
    if (!text) throw new UnsupportedFileError('В PDF нет текстового слоя (скан). Пришлите страницы как изображения.');
    return { kind: 'file', mime, text: cap(`(${out!.numpages} стр.)\n${text}`), data: null };
  }
  if (TEXT_EXT.test(name) || mime.startsWith('text/') || mime === 'application/json') {
    return { kind: 'file', mime, text: cap(file.buffer.toString('utf8').replace(/^\uFEFF/, '')), data: null };
  }
  if (/\.(xls|doc|ppt|pptx)$/.test(name)) {
    throw new UnsupportedFileError('Старые форматы Office и презентации не поддерживаются — сохраните как .xlsx, .docx или PDF');
  }
  throw new UnsupportedFileError('Формат не поддерживается. Можно: изображения, .xlsx, .docx, .pdf, .csv, .txt, .json');
}
