import * as XLSX from 'xlsx';
import { readWorkbook } from './readWorkbook';
import { ParseError, type SamoohaParseResult, type SamoohaRow } from './types';

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normalizeHeader(val: unknown): string {
  return cellToString(val).replace(/\s+/g, ' ').toLowerCase();
}

const FOOTER_PREFIXES = ['stock take date', 'stock taker', 'signature'];

function isFooterCell(val: string): boolean {
  const lower = val.toLowerCase();
  return FOOTER_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function parseSamooha(data: ArrayBuffer | Uint8Array): SamoohaParseResult {
  let workbook: XLSX.WorkBook;
  try {
    workbook = readWorkbook(data, { raw: false });
  } catch {
    throw new ParseError('Could not read the Samooha file. Please upload a valid .xlsx, .xls, or .csv file.');
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new ParseError('The Samooha file contains no sheets.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) {
    throw new ParseError('The Samooha file contains an empty sheet.');
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });

  // 1. Find header row: first row with a cell equal to "Part Number" (trimmed, case-insensitive)
  let headerRowIdx = -1;
  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      if (normalizeHeader(row[c]) === 'part number') {
        headerRowIdx = r;
        break;
      }
    }
    if (headerRowIdx !== -1) break;
  }

  if (headerRowIdx === -1) {
    throw new ParseError(
      'No "Part Number" header found — is this a Samooha Locator Count Sheet?',
    );
  }

  // 2. Search rows above header for Document #
  let documentNumber: string | null = null;
  const docRegex = /Document\s*#\s*:\s*(\S+)/i;
  for (let r = 0; r < headerRowIdx; r++) {
    const row = matrix[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const text = cellToString(row[c]);
      const match = docRegex.exec(text);
      if (match?.[1]) {
        documentNumber = match[1].trim();
        break;
      }
    }
    if (documentNumber) break;
  }

  // Map column indices by header text
  const headerRow = matrix[headerRowIdx] ?? [];
  const colMap: Record<string, number> = {};
  for (let c = 0; c < headerRow.length; c++) {
    const h = normalizeHeader(headerRow[c]);
    if (h && !(h in colMap)) {
      colMap[h] = c;
    }
  }

  const partCol = colMap['part number'];
  const nameCol = colMap['product name'];
  const batchCol = colMap['batch number'];
  const mfgCol = colMap['mfg date'];
  const expiryCol = colMap['expiry date'];
  const uomCol = colMap['uom'];

  if (partCol === undefined) {
    throw new ParseError('Column "Part Number" not found in the Samooha file.');
  }
  if (nameCol === undefined) {
    throw new ParseError('Column "Product Name" not found in the Samooha file.');
  }
  if (batchCol === undefined) {
    throw new ParseError('Column "Batch Number" not found in the Samooha file.');
  }

  const rows: SamoohaRow[] = [];
  const locators = new Set<string>();
  let currentLocator: string | null = null;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row) continue;

    const col0 = cellToString(row[0]);
    const partVal = cellToString(row[partCol]);

    // 5. Stop at footer row
    if ((col0 && isFooterCell(col0)) || (partVal && isFooterCell(partVal))) {
      break;
    }

    const nameVal = cellToString(row[nameCol]);
    const batchVal = cellToString(row[batchCol]);

    // Skip blank rows
    if (!partVal && !nameVal && !batchVal) {
      continue;
    }

    // 3. Locator row: Part Number is filled, Product Name and Batch Number are both empty
    if (partVal && !nameVal && !batchVal) {
      currentLocator = partVal;
      locators.add(partVal.replace(/\s+/g, ' ').toUpperCase());
      continue;
    }

    // 4. Product row: Part Number and Product Name are filled
    if (partVal && nameVal) {
      const sourceRow = r + 1;
      if (!currentLocator) {
        throw new ParseError(
          `Product row found at row ${sourceRow} ("${partVal}") before any locator row.`,
        );
      }

      rows.push({
        locator: currentLocator,
        product: partVal,
        name: nameVal,
        batch: batchVal,
        uom: uomCol !== undefined ? cellToString(row[uomCol]) : '',
        mfg: mfgCol !== undefined ? cellToString(row[mfgCol]) : '',
        expiry: expiryCol !== undefined ? cellToString(row[expiryCol]) : '',
        sourceRow,
      });
    }
  }

  return {
    documentNumber,
    locatorCount: locators.size,
    rowCount: rows.length,
    rows,
  };
}
