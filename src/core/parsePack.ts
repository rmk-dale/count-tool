import * as XLSX from 'xlsx';
import { ParseError, type PackParseResult, type PackRow } from './types';

function cellToTrimmedString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

export function normalizeHeader(val: unknown): string {
  return cellToTrimmedString(val).replace(/\s+/g, ' ').toLowerCase();
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function formatYmd(y: number, m: number, d: number): string {
  const yy = String(y).padStart(4, '0');
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function parseExcelDateToIso(cell: XLSX.CellObject | undefined): string | null {
  if (!cell || cell.v === null || cell.v === undefined || cell.v === '') {
    return null;
  }

  // Real Excel numeric date serial
  if (cell.t === 'n' && typeof cell.v === 'number') {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return formatYmd(parsed.y, parsed.m, parsed.d);
    }
    return null;
  }

  // JS Date object (if cellDates was used)
  if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    return formatYmd(cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate());
  }

  // Text date parsing
  const raw = String(cell.w ?? cell.v).trim();
  if (!raw) return null;

  // YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (isoMatch) {
    return formatYmd(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD-MMM-YYYY (e.g. 20-Feb-2026) or DD MMM YYYY
  const dmyTextMatch = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s](\d{2,4})$/.exec(raw);
  if (dmyTextMatch) {
    const day = Number(dmyTextMatch[1]);
    const monKey = dmyTextMatch[2]!.slice(0, 3).toLowerCase();
    const month = MONTHS[monKey];
    let year = Number(dmyTextMatch[3]);
    if (year < 100) year += 2000;
    if (month) {
      return formatYmd(year, month, day);
    }
  }

  // MM/DD/YYYY or M/D/YYYY
  const mdySlashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(raw);
  if (mdySlashMatch) {
    const month = Number(mdySlashMatch[1]);
    const day = Number(mdySlashMatch[2]);
    let year = Number(mdySlashMatch[3]);
    if (year < 100) year += 2000;
    return formatYmd(year, month, day);
  }

  // Fallback: native Date parse
  const fallback = new Date(raw);
  if (!Number.isNaN(fallback.getTime())) {
    return formatYmd(fallback.getFullYear(), fallback.getMonth() + 1, fallback.getDate());
  }

  return raw;
}

function parseQuantity(cell: XLSX.CellObject | undefined): number | null {
  if (!cell || cell.v === null || cell.v === undefined || cell.v === '') {
    return null;
  }
  if (typeof cell.v === 'number') {
    return Number.isNaN(cell.v) ? null : cell.v;
  }
  const str = String(cell.v).trim().replace(/,/g, '');
  if (!str) return null;
  const num = Number(str);
  return Number.isNaN(num) ? null : num;
}

function getCellText(sheet: XLSX.WorkSheet, r: number, c: number | undefined): string {
  if (c === undefined) return '';
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
  if (!cell || cell.v === null || cell.v === undefined) return '';
  return String(cell.v).trim();
}

export function getCellObj(
  sheet: XLSX.WorkSheet,
  r: number,
  c: number | undefined,
): XLSX.CellObject | undefined {
  if (c === undefined) return undefined;
  const addr = XLSX.utils.encode_cell({ r, c });
  return sheet[addr] as XLSX.CellObject | undefined;
}

export function parsePack(data: ArrayBuffer | Uint8Array): PackParseResult {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: 'array', cellDates: false });
  } catch {
    throw new ParseError('Could not read The Pack file. Please upload a valid .xlsx, .xls, or .csv file.');
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new ParseError('The Pack file contains no sheets.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet || !sheet['!ref']) {
    throw new ParseError('The Pack file contains an empty sheet.');
  }

  const range = XLSX.utils.decode_range(sheet['!ref']);

  // 1. Find the first row that contains both "Locator" and "Product"
  let headerRowIdx = -1;
  let sawLocator = false;
  let sawProduct = false;

  for (let r = range.s.r; r <= range.e.r; r++) {
    let rowHasLocator = false;
    let rowHasProduct = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const h = normalizeHeader(getCellText(sheet, r, c));
      if (h === 'locator') {
        rowHasLocator = true;
        sawLocator = true;
      }
      if (h === 'product') {
        rowHasProduct = true;
        sawProduct = true;
      }
    }
    if (rowHasLocator && rowHasProduct) {
      headerRowIdx = r;
      break;
    }
  }

  if (headerRowIdx === -1) {
    if (sawProduct && !sawLocator) {
      throw new ParseError('Column "Locator" not found in The Pack file');
    }
    if (sawLocator && !sawProduct) {
      throw new ParseError('Column "Product" not found in The Pack file');
    }
    throw new ParseError('Column "Locator" not found in The Pack file');
  }

  // Map columns by header text
  const colMap: Record<string, number> = {};
  for (let c = range.s.c; c <= range.e.c; c++) {
    const h = normalizeHeader(getCellText(sheet, headerRowIdx, c));
    if (h && !(h in colMap)) {
      colMap[h] = c;
    }
  }

  const locatorCol = colMap['locator'];
  const productCol = colMap['product'];
  const descCol = colMap['description'];
  const uomCol = colMap['uom'];
  const qtyCol = colMap['quantity'];
  const mfgCol = colMap['mfg date'];
  const expiryCol = colMap['expiry date'];
  const remarksCol = colMap['remarks'];

  const rows: PackRow[] = [];
  const locators = new Set<string>();

  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    const locator = getCellText(sheet, r, locatorCol);
    const product = getCellText(sheet, r, productCol);

    // 2. Every row with a non-empty Locator AND Product is a count row
    if (!locator || !product) {
      continue;
    }

    const description = getCellText(sheet, r, descCol);
    const uomRaw = getCellText(sheet, r, uomCol);
    const remarksRaw = getCellText(sheet, r, remarksCol);

    const quantity = parseQuantity(getCellObj(sheet, r, qtyCol));
    const mfgDate = parseExcelDateToIso(getCellObj(sheet, r, mfgCol));
    const expiryDate = parseExcelDateToIso(getCellObj(sheet, r, expiryCol));

    locators.add(locator.replace(/\s+/g, ' ').toUpperCase());

    rows.push({
      index: rows.length,
      sourceRow: r + 1,
      locator,
      product,
      description,
      uom: uomRaw || null,
      quantity,
      mfgDate,
      expiryDate,
      remarks: remarksRaw || null,
    });
  }

  return {
    locatorCount: locators.size,
    rowCount: rows.length,
    rows,
  };
}
