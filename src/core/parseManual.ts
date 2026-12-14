import * as XLSX from 'xlsx';
import { DateInfoCollector, parseCellDate, resolveUnclearDate } from './dates';
import { getCellObj, normalizeHeader } from './parsePack';
import { readWorkbook } from './readWorkbook';
import {
  ParseError,
  type ManualOptionalColumn,
  type ManualParseResult,
  type ManualRow,
} from './types';

const OPTIONAL_COLUMNS: Array<{ label: ManualOptionalColumn; key: string }> = [
  { label: 'Description', key: 'description' },
  { label: 'UOM', key: 'uom' },
  { label: 'Quantity', key: 'quantity' },
  { label: 'Mfg Date', key: 'mfg date' },
  { label: 'Expiry Date', key: 'expiry date' },
  { label: 'Remarks', key: 'remarks' },
];

function getManualCellText(sheet: XLSX.WorkSheet, r: number, c: number | undefined): string {
  const cell = getCellObj(sheet, r, c);
  if (!cell) return '';
  if (cell.t === 'e') {
    return String(cell.w ?? XLSX.utils.format_cell(cell)).trim();
  }
  if (cell.v === null || cell.v === undefined) return '';
  return String(cell.v).trim();
}

function parseManualQuantity(
  cell: XLSX.CellObject | undefined,
): { quantity: number | null; quantityText: string | null } {
  if (!cell || cell.v === null || cell.v === undefined || cell.v === '') {
    return { quantity: null, quantityText: null };
  }
  if (cell.t === 'e') {
    const errText = String(cell.w ?? XLSX.utils.format_cell(cell)).trim();
    return { quantity: null, quantityText: errText || null };
  }
  if (typeof cell.v === 'number') {
    return Number.isNaN(cell.v)
      ? { quantity: null, quantityText: null }
      : { quantity: cell.v, quantityText: null };
  }
  const raw = String(cell.v).trim();
  if (!raw) {
    return { quantity: null, quantityText: null };
  }
  const cleaned = raw.replace(/,/g, '');
  const num = Number(cleaned);
  if (cleaned !== '' && Number.isFinite(num)) {
    return { quantity: num, quantityText: null };
  }
  return { quantity: null, quantityText: raw };
}

export function parseManual(data: ArrayBuffer | Uint8Array): ManualParseResult & { dateInfo: NonNullable<ManualParseResult['dateInfo']> } {
  let workbook: XLSX.WorkBook;

  try {
    workbook = readWorkbook(data, { cellDates: false });
  } catch {
    throw new ParseError(
      'Could not read the manual file. Please upload a valid .xlsx, .xls, or .csv file.',
    );
  }

  let matchedSheetName: string | null = null;
  let matchedSheet: XLSX.WorkSheet | null = null;
  let matchedRange: XLSX.Range | null = null;
  let headerRowIdx = -1;

  // 1. Go through sheets in order; use the first one with Locator, Product, and Batch Number
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet['!ref']) continue;

    const range = XLSX.utils.decode_range(sheet['!ref']);
    for (let r = range.s.r; r <= range.e.r; r++) {
      let hasLocator = false;
      let hasProduct = false;
      let hasBatch = false;

      for (let c = range.s.c; c <= range.e.c; c++) {
        const h = normalizeHeader(getManualCellText(sheet, r, c));
        if (h === 'locator') hasLocator = true;
        else if (h === 'product') hasProduct = true;
        else if (h === 'batch number') hasBatch = true;
      }

      if (hasLocator && hasProduct && hasBatch) {
        matchedSheetName = sheetName;
        matchedSheet = sheet;
        matchedRange = range;
        headerRowIdx = r;
        break;
      }
    }

    if (matchedSheet) break;
  }

  if (!matchedSheet || !matchedRange || matchedSheetName === null || headerRowIdx === -1) {
    throw new ParseError(
      'No header row with "Locator", "Product" and "Batch Number" found — is this the finished manual file?',
    );
  }

  // Map columns by header text (first occurrence wins)
  const colMap: Record<string, number> = {};
  for (let c = matchedRange.s.c; c <= matchedRange.e.c; c++) {
    const h = normalizeHeader(getManualCellText(matchedSheet, headerRowIdx, c));
    if (h && !(h in colMap)) {
      colMap[h] = c;
    }
  }

  const missingColumns: ManualOptionalColumn[] = [];
  for (const opt of OPTIONAL_COLUMNS) {
    if (!(opt.key in colMap)) {
      missingColumns.push(opt.label);
    }
  }

  const locatorCol = colMap['locator'];
  const productCol = colMap['product'];
  const descCol = colMap['description'];
  const uomCol = colMap['uom'];
  const qtyCol = colMap['quantity'];
  const batchCol = colMap['batch number'];
  const mfgCol = colMap['mfg date'];
  const expiryCol = colMap['expiry date'];
  const remarksCol = colMap['remarks'];

  const rows: ManualRow[] = [];
  let hasAnyBatch = false;
  const dateCollector = new DateInfoCollector();

  for (let r = headerRowIdx + 1; r <= matchedRange.e.r; r++) {
    const locator = getManualCellText(matchedSheet, r, locatorCol);
    const product = getManualCellText(matchedSheet, r, productCol);
    if (!locator || !product) continue;

    const descRaw = getManualCellText(matchedSheet, r, descCol);
    const uomRaw = getManualCellText(matchedSheet, r, uomCol);
    const batchRaw = getManualCellText(matchedSheet, r, batchCol);
    const remarksRaw = getManualCellText(matchedSheet, r, remarksCol);

    const { quantity, quantityText } = parseManualQuantity(getCellObj(matchedSheet, r, qtyCol));
    const mfg =
      mfgCol !== undefined
        ? parseCellDate(getCellObj(matchedSheet, r, mfgCol))
        : { value: null, textClassification: null };
    const expiry =
      expiryCol !== undefined
        ? parseCellDate(getCellObj(matchedSheet, r, expiryCol))
        : { value: null, textClassification: null };
    if (mfg.textClassification) dateCollector.add(mfg.textClassification);
    if (expiry.textClassification) dateCollector.add(expiry.textClassification);

    const batchNumber = batchRaw || null;
    if (batchNumber) hasAnyBatch = true;

    rows.push({
      index: rows.length,
      sourceRow: r + 1,
      locator,
      product,
      description: descRaw || null,
      uom: uomRaw || null,
      quantity,
      quantityText,
      batchNumber,
      mfgDate: mfg.value,
      expiryDate: expiry.value,
      remarks: remarksRaw || null,
    });
  }

  if (rows.length === 0) {
    throw new ParseError('The manual file has a header but no count rows.');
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
    sheetName: matchedSheetName,
    rowCount: rows.length,
    rows,
    missingColumns,
    allBatchesEmpty: !hasAnyBatch,
    dateInfo,
  };
}
