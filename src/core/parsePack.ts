import * as XLSX from 'xlsx';
import { DateInfoCollector, parseCellDate, resolveUnclearDate } from './dates';
import { readWorkbook } from './readWorkbook';
import { ParseError, type PackParseResult, type PackRow } from './types';

function cellToTrimmedString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

export function normalizeHeader(val: unknown): string {
  return cellToTrimmedString(val).replace(/\s+/g, ' ').toLowerCase();
}

function parseQuantity(cell: XLSX.CellObject | undefined): number | null {
  if (!cell || cell.v === null || cell.v === undefined || cell.v === '') {
    return null;
  }
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? cell.v : null;
  }
  const str = String(cell.v).trim().replace(/,/g, '');
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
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
    workbook = readWorkbook(data, { cellDates: false });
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
  const dateCollector = new DateInfoCollector();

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
    const mfg = parseCellDate(getCellObj(sheet, r, mfgCol));
    const expiry = parseCellDate(getCellObj(sheet, r, expiryCol));
    if (mfg.textClassification) dateCollector.add(mfg.textClassification);
    if (expiry.textClassification) dateCollector.add(expiry.textClassification);

    locators.add(locator.replace(/\s+/g, ' ').toUpperCase());

    rows.push({
      index: rows.length,
      sourceRow: r + 1,
      locator,
      product,
      description,
      uom: uomRaw || null,
      quantity,
      mfgDate: mfg.value,
      expiryDate: expiry.value,
      remarks: remarksRaw || null,
    });
  }

  const dateInfo = dateCollector.build();
  if (dateInfo.order !== null && dateInfo.unclearCount > 0) {
    for (const row of rows) {
      if (row.mfgDate) {
        const resolved = resolveUnclearDate(row.mfgDate, dateInfo.order);
        if (resolved !== null) row.mfgDate = resolved;
      }
      if (row.expiryDate) {
        const resolved = resolveUnclearDate(row.expiryDate, dateInfo.order);
        if (resolved !== null) row.expiryDate = resolved;
      }
    }
  }

  return {
    locatorCount: locators.size,
    rowCount: rows.length,
    rows,
    dateInfo,
  };
}
