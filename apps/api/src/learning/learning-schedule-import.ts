import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { memoryStorage } from 'multer';
import {
  EXCEL_IMPORT_MAX_BYTES,
  EXCEL_IMPORT_MAX_COLS,
  EXCEL_IMPORT_MAX_ROWS,
  EXCEL_IMPORT_MAX_SHEETS,
  hasXlsxZipMagic,
  isExcelImportMime,
} from '../common/excel-import';

export const SCHEDULE_IMPORT_HEADER = [
  'Месяц',
  'Неделя',
  'День',
  'Дата',
  'Время',
  'Место',
  'Тема',
  'Аудитория',
] as const;

export const DEFAULT_SCHEDULE_AUDIENCE = 'Торговые представители';

const XLS_MIME = new Set([
  'application/vnd.ms-excel',
  'application/octet-stream',
]);

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0];

export type ScheduleImportRow = {
  year: number;
  month: number;
  weekNumber: number;
  weekday: string;
  sessionDate: string;
  time: string | null;
  location: string | null;
  topic: string;
  audience: string;
};

export function isLearningScheduleExcelFileName(name: string | undefined): boolean {
  const n = (name || '').trim().toLowerCase();
  if (n.includes('..')) return false;
  if (n.endsWith('.xlsm')) return false;
  return n.endsWith('.xlsx') || n.endsWith('.xls');
}

export function isLearningScheduleExcelMime(
  mime: string | undefined,
  fileName: string,
): boolean {
  const n = fileName.trim().toLowerCase();
  if (n.endsWith('.xlsx')) {
    return isExcelImportMime(mime);
  }
  if (n.endsWith('.xls')) {
    if (!mime) return true;
    const m = mime.split(';')[0].trim().toLowerCase();
    return XLS_MIME.has(m);
  }
  return false;
}

/** Accept .xlsx and .xls for training schedule import only. */
export function assertLearningScheduleExcelUpload(
  originalname: string | undefined,
  mimetype: string | undefined,
): void {
  const name = (originalname || '').trim();
  if (!isLearningScheduleExcelFileName(name)) {
    throw new BadRequestException('Разрешён только файл Excel (.xlsx или .xls)');
  }
  if (!isLearningScheduleExcelMime(mimetype, name)) {
    throw new BadRequestException('Разрешён только файл Excel (.xlsx или .xls)');
  }
}

export function hasXlsOleMagic(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  return (
    buf[0] === OLE_MAGIC[0] &&
    buf[1] === OLE_MAGIC[1] &&
    buf[2] === OLE_MAGIC[2] &&
    buf[3] === OLE_MAGIC[3]
  );
}

export function assertLearningScheduleImportBuffer(buf: Buffer, fileName: string): void {
  if (!buf?.length) {
    throw new BadRequestException('file is required');
  }
  if (buf.length > EXCEL_IMPORT_MAX_BYTES) {
    throw new BadRequestException('Файл слишком большой (макс. 5 МБ)');
  }
  const n = fileName.trim().toLowerCase();
  if (n.endsWith('.xlsx')) {
    if (!hasXlsxZipMagic(buf)) {
      throw new BadRequestException('Файл не является корректным Excel (.xlsx)');
    }
    return;
  }
  if (n.endsWith('.xls')) {
    if (!hasXlsOleMagic(buf)) {
      throw new BadRequestException('Файл не является корректным Excel (.xls)');
    }
    return;
  }
  throw new BadRequestException('Разрешён только файл Excel (.xlsx или .xls)');
}

export const learningScheduleImportMulterOptions = {
  storage: memoryStorage(),
  limits: {
    fileSize: EXCEL_IMPORT_MAX_BYTES,
    files: 1,
    fields: 16,
  },
  fileFilter: (
    _req: unknown,
    file: { originalname: string; mimetype: string },
    cb: (error: Error | null, acceptFile: boolean) => void,
  ) => {
    try {
      assertLearningScheduleExcelUpload(file.originalname, file.mimetype);
      cb(null, true);
    } catch (err) {
      cb(err as Error, false);
    }
  },
};

function cellText(value: ExcelJS.CellValue | unknown): string {
  if (value == null) return '';
  if (value instanceof Date) {
    return formatRuDate(value);
  }
  if (typeof value === 'object') {
    if ('result' in (value as object) && (value as { result?: unknown }).result != null) {
      return cellText((value as { result: unknown }).result);
    }
    if ('text' in (value as object)) {
      return String((value as { text: unknown }).text ?? '').trim();
    }
    if ('richText' in (value as object)) {
      const parts = (value as { richText: Array<{ text?: string }> }).richText;
      return parts.map((p) => p.text ?? '').join('').trim();
    }
  }
  return String(value).trim();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatRuDate(d: Date): string {
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

const RU_MONTHS: Record<string, number> = {
  январь: 1,
  февраль: 2,
  март: 3,
  апрель: 4,
  май: 5,
  июнь: 6,
  июль: 7,
  август: 8,
  сентябрь: 9,
  октябрь: 10,
  ноябрь: 11,
  декабрь: 12,
};

function parseMonthYear(raw: string): { year: number; month: number } | null {
  const s = raw.trim();
  if (!s) return null;
  let m = s.match(/^(\d{1,2})[./\-](\d{4})$/);
  if (m) {
    const month = Number(m[1]);
    const year = Number(m[2]);
    if (month >= 1 && month <= 12) return { year, month };
  }
  m = s.match(/^(\d{4})[./\-](\d{1,2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (month >= 1 && month <= 12) return { year, month };
  }
  const lower = s.toLowerCase().replace(/\s+/g, ' ');
  for (const [name, month] of Object.entries(RU_MONTHS)) {
    if (lower.includes(name)) {
      const yearMatch = lower.match(/(20\d{2})/);
      if (yearMatch) return { year: Number(yearMatch[1]), month };
    }
  }
  return null;
}

function parseSessionDate(raw: string): { iso: string; year: number; month: number } | null {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return {
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        year,
        month,
      };
    }
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return {
      iso: `${year}-${pad2(month)}-${pad2(day)}`,
      year,
      month,
    };
  }
  return null;
}

function rowIsEmpty(cells: string[]): boolean {
  return cells.every((c) => !c.trim());
}

function headerMatches(row: string[]): boolean {
  if (row.length < SCHEDULE_IMPORT_HEADER.length) return false;
  return SCHEDULE_IMPORT_HEADER.every((h, i) => (row[i] ?? '').trim() === h);
}

export function parseScheduleRows(rows: string[][]): {
  sessions: ScheduleImportRow[];
  errors: { row: number; message: string }[];
} {
  const sessions: ScheduleImportRow[] = [];
  const errors: { row: number; message: string }[] = [];
  if (!rows.length) return { sessions, errors };

  const header = (rows[0] ?? []).map((c) => String(c ?? '').trim());
  if (!headerMatches(header)) {
    errors.push({
      row: 1,
      message: `Ожидается заголовок: ${SCHEDULE_IMPORT_HEADER.join(', ')}`,
    });
    return { sessions, errors };
  }

  for (let i = 1; i < rows.length; i++) {
    const rowNum = i + 1;
    const cells = (rows[i] ?? []).map((c) => String(c ?? '').trim());
    if (rowIsEmpty(cells)) continue;

    const [
      monthCell,
      weekCell,
      weekdayCell,
      dateCell,
      timeCell,
      locationCell,
      topicCell,
      audienceCell,
    ] = cells;

    const topic = (topicCell ?? '').trim();
    if (!topic) {
      errors.push({ row: rowNum, message: 'Тема обязательна' });
      continue;
    }

    const parsedDate = parseSessionDate(dateCell ?? '');
    const parsedMonth = parseMonthYear(monthCell ?? '');
    const year = parsedMonth?.year ?? parsedDate?.year;
    const month = parsedMonth?.month ?? parsedDate?.month;
    if (year == null || month == null) {
      errors.push({ row: rowNum, message: 'Не удалось определить месяц или дату' });
      continue;
    }
    if (!parsedDate) {
      errors.push({ row: rowNum, message: 'Некорректная дата' });
      continue;
    }
    if (scheduleSessionDateMonthError(year, month, parsedDate.iso)) {
      errors.push({ row: rowNum, message: 'Дата не входит в указанный месяц' });
      continue;
    }

    const weekNumber = Number((weekCell ?? '').replace(/\s/g, ''));
    if (!Number.isFinite(weekNumber) || weekNumber < 1 || weekNumber > 5) {
      errors.push({ row: rowNum, message: 'Неделя должна быть от 1 до 5' });
      continue;
    }

    const weekday = (weekdayCell ?? '').trim();
    if (!weekday) {
      errors.push({ row: rowNum, message: 'День обязателен' });
      continue;
    }

    const audience = (audienceCell ?? '').trim();

    sessions.push({
      year,
      month,
      weekNumber,
      weekday,
      sessionDate: parsedDate.iso,
      time: (timeCell ?? '').trim() || null,
      location: (locationCell ?? '').trim() || null,
      topic,
      audience,
    });
  }

  return { sessions, errors };
}

/** Omitted audience defaults; explicit empty string stays empty (all employees). */
export function resolveScheduleAudienceOnCreate(audience: string | undefined): string {
  if (audience === undefined) return DEFAULT_SCHEDULE_AUDIENCE;
  return audience.trim();
}

/** Explicit empty string clears audience; undefined means leave unchanged at call site. */
export function resolveScheduleAudienceOnUpdate(audience: string): string {
  return audience.trim();
}

export function nextScheduleSessionMonth(
  current: { year: number; month: number; sessionDate: string },
  patch?: { year?: number; month?: number; sessionDate?: string },
): { year: number; month: number; sessionDate: string } {
  const sessionDate = patch?.sessionDate?.trim() || current.sessionDate;
  let year = patch?.year ?? current.year;
  let month = patch?.month ?? current.month;
  if (patch?.sessionDate && patch.year == null && patch.month == null) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sessionDate);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
    }
  }
  return { year, month, sessionDate };
}

export function scheduleSessionDateMonthError(
  year: number,
  month: number,
  sessionDateIso: string,
): string | null {
  const m = sessionDateIso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 'sessionDate must be YYYY-MM-DD';
  const dateYear = Number(m[1]);
  const dateMonth = Number(m[2]);
  if (dateYear !== year || dateMonth !== month) {
    return 'sessionDate must fall within the stated year and month';
  }
  return null;
}

export function employeeSeesSession(input: {
  monthVisible: boolean;
  audience: string;
  positionName: string | null;
}): boolean {
  if (!input.monthVisible) return false;
  const audience = (input.audience ?? '').trim();
  if (!audience) return true;
  const position = (input.positionName ?? '').trim();
  return position.length > 0 && position === audience;
}

async function rowsFromXlsxBuffer(buf: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  } catch {
    throw new BadRequestException('Не удалось прочитать Excel (.xlsx)');
  }
  if (wb.worksheets.length > EXCEL_IMPORT_MAX_SHEETS) {
    throw new BadRequestException('Слишком много листов в книге');
  }
  const ws = wb.worksheets[0];
  if (!ws) return [];
  if ((ws.columnCount || 0) > EXCEL_IMPORT_MAX_COLS) {
    throw new BadRequestException('Слишком много столбцов в файле');
  }
  if ((ws.rowCount || 0) > EXCEL_IMPORT_MAX_ROWS) {
    throw new BadRequestException('Слишком много строк в файле');
  }

  const out: string[][] = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber > EXCEL_IMPORT_MAX_ROWS) return;
    const cells: string[] = [];
    for (let c = 1; c <= SCHEDULE_IMPORT_HEADER.length; c++) {
      cells.push(cellText(row.getCell(c).value));
    }
    out.push(cells);
  });
  return out;
}

async function rowsFromXlsBuffer(buf: Buffer): Promise<string[][]> {
  const XLSX = await import('xlsx');
  let wb: import('xlsx').WorkBook;
  try {
    wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  } catch {
    throw new BadRequestException('Не удалось прочитать Excel (.xls)');
  }
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const sheet = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: false,
  });
  if (matrix.length > EXCEL_IMPORT_MAX_ROWS) {
    throw new BadRequestException('Слишком много строк в файле');
  }
  return matrix.map((row) =>
    Array.from({ length: SCHEDULE_IMPORT_HEADER.length }, (_, i) => {
      const v = row[i];
      if (v instanceof Date) return formatRuDate(v);
      return v == null ? '' : String(v).trim();
    }),
  );
}

/** Load the first worksheet as string rows for schedule import (.xlsx or .xls). */
export async function loadLearningScheduleImportRows(
  buf: Buffer,
  fileName: string,
): Promise<string[][]> {
  assertLearningScheduleImportBuffer(buf, fileName);
  const n = fileName.trim().toLowerCase();
  if (n.endsWith('.xls')) {
    return rowsFromXlsBuffer(buf);
  }
  return rowsFromXlsxBuffer(buf);
}