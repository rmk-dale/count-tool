import * as XLSX from 'xlsx';
import type { ProcessedRow } from './types';

export const OUTPUT_HEADERS = [
  'Locator',
  'Product',
  'Description',
  'UOM',
  'Quantity',
  'Batch Number',
  'Mfg Date',
  'Expiry Date',
  'Remarks',
] as const;

export function sanitizeSheetName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[[\]:*?/\\]/g, '')
    .slice(0, 31)
    .trim();
  return cleaned || 'Count';
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 100);
  return cleaned || 'count-output';
}

/**
 * Converts an ISO YYYY-MM-DD date string to an Excel serial date number (1900 date system)
 * so that dates are written cleanly with zero local-timezone drift.
 */
function isoToExcelSerial(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  // Excel epoch: 1899-12-30 UTC (accounts for Excel's 1900 leap year bug)
  const excelEpochMs = Date.UTC(1899, 11, 30);
  return Math.round((utcMs - excelEpochMs) / 86400000);
}

function makeDateCell(iso: string | null): XLSX.CellObject | null {
  if (!iso) return null;
  const serial = isoToExcelSerial(iso);
  if (serial !== null) {
    return { t: 'n', v: serial, z: 'dd-mmm-yyyy' };
  }
  return { t: 's', v: iso };
}

function makeTextCell(value: string | null): XLSX.CellObject | null {
  if (value === null || value === '') return null;
  return { t: 's', v: value };
}

function buildWorksheet(rows: ProcessedRow[], includeFlags: boolean): XLSX.WorkSheet {
  const headers: string[] = includeFlags ? [...OUTPUT_HEADERS, 'Flags'] : [...OUTPUT_HEADERS];
  const sheet: XLSX.WorkSheet = {};

  // Header row (row 0)
  for (let c = 0; c < headers.length; c++) {
    const addr = XLSX.utils.encode_cell({ r: 0, c });
    sheet[addr] = { t: 's', v: headers[c]! };
  }

  // Data rows
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const r = i + 1;

    const setCell = (c: number, cell: XLSX.CellObject | null) => {
      if (cell !== null) {
        sheet[XLSX.utils.encode_cell({ r, c })] = cell;
      }
    };

    setCell(0, makeTextCell(row.locator));
    setCell(1, makeTextCell(row.product));
    setCell(2, makeTextCell(row.description));
    setCell(3, makeTextCell(row.uom));
    if (row.quantity !== null && !Number.isNaN(row.quantity)) {
      setCell(4, { t: 'n', v: row.quantity });
    }
    setCell(5, makeTextCell(row.batchNumber));
    setCell(6, makeDateCell(row.mfgDate));
    setCell(7, makeDateCell(row.expiryDate));
    setCell(8, makeTextCell(row.remarks));

    if (includeFlags) {
      setCell(9, makeTextCell(row.flags.join(', ')));
    }
  }

  sheet['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: rows.length, c: headers.length - 1 },
  });

  return sheet;
}

export function exportableRows(rows: ProcessedRow[]): ProcessedRow[] {
  // Zero-quantity rows are flagged in the review but left out of the download (§5.6).
  return rows.filter((r) => !r.flags.includes('zeroQty'));
}

export interface CsvFormulaRow {
  index: number;
  locator: string;
  product: string;
  columns: string[];
}

const CSV_FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

function isRiskyCsvText(value: string | null): boolean {
  if (value === null || value.length < 2) return false;
  return CSV_FORMULA_PREFIXES.has(value[0]!);
}

/**
 * Finds exportable rows containing text that Excel could interpret as a formula when opening a CSV (§7.4).
 */
export function findCsvFormulaRows(rows: ProcessedRow[]): CsvFormulaRow[] {
  const result: CsvFormulaRow[] = [];
  for (const row of exportableRows(rows)) {
    const columns: string[] = [];
    const textFields: Array<[string, string | null]> = [
      ['Locator', row.locator],
      ['Product', row.product],
      ['Description', row.description],
      ['UOM', row.uom],
      ['Batch Number', row.batchNumber],
    ];
    for (const [header, value] of textFields) {
      if (isRiskyCsvText(value)) {
        columns.push(header);
      }
    }
    const dateFields: Array<[string, string | null]> = [
      ['Mfg Date', row.mfgDate],
      ['Expiry Date', row.expiryDate],
    ];
    for (const [header, iso] of dateFields) {
      const cell = makeDateCell(iso);
      if (cell?.t === 's' && isRiskyCsvText(String(cell.v))) {
        columns.push(header);
      }
    }
    if (isRiskyCsvText(row.remarks)) {
      columns.push('Remarks');
    }
    if (columns.length > 0) {
      result.push({
        index: row.index,
        locator: row.locator,
        product: row.product,
        columns,
      });
    }
  }
  return result;
}

export function writeOutputWorkbook(rows: ProcessedRow[], stockTakeName: string): Uint8Array {
  const wb = XLSX.utils.book_new();
  const sheetName = sanitizeSheetName(stockTakeName);
  const ws = buildWorksheet(exportableRows(rows), false);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const raw = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}

export function writeOutputCsv(rows: ProcessedRow[]): Uint8Array {
  const ws = buildWorksheet(exportableRows(rows), false);
  const csv = XLSX.utils.sheet_to_csv(ws);
  return new TextEncoder().encode(csv);
}

export function writeExceptionsWorkbook(rows: ProcessedRow[], stockTakeName: string): Uint8Array {
  const flaggedRows = rows.filter(
    (r) =>
      r.flags.includes('na') ||
      r.flags.includes('multiBatch') ||
      r.flags.includes('duplicateBatch') ||
      r.flags.includes('zeroQty') ||
      r.flags.includes('noDescription') ||
      r.flags.includes('duplicateRow') ||
      r.flags.includes('clash'),
  );
  const wb = XLSX.utils.book_new();
  const sheetName = sanitizeSheetName(`${stockTakeName}-exc`);
  const ws = buildWorksheet(flaggedRows, true);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const raw = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}
