import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { memoryStorage } from 'multer';
import { EXCEL_IMPORT_MAX_BYTES, hasXlsxZipMagic, isExcelImportMime } from '../common/excel-import';

export const attestationImportMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: EXCEL_IMPORT_MAX_BYTES },
};

export const attestationVideoMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024, files: 3 },
};

export const attestationImageMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
};

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') return value.text;
  if (typeof value === 'object' && 'result' in value && value.result != null) return String(value.result);
  return '';
}

export async function readMonthlyWorkbook(buffer: Buffer, fileName: string): Promise<string[][]> {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.xlsx') && !hasXlsxZipMagic(buffer)) {
    throw new BadRequestException('Файл не является Excel');
  }
  if (!isExcelImportMime('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') && !lower.endsWith('.xlsx')) {
    throw new BadRequestException('Нужен файл Excel');
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('Не удалось прочитать Excel');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const rows: string[][] = [];
  sheet.eachRow((row) => {
    const cells: string[] = [];
    const width = Math.max(row.cellCount, 13);
    for (let c = 1; c <= width; c++) cells.push(cellText(row.getCell(c).value));
    rows.push(cells);
  });
  return rows;
}

export async function workbookBuffer(headers: string[], rows: Array<Array<string | number | null>>): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Аттестация');
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(row);
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
