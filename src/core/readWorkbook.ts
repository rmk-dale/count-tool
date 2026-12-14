import * as XLSX from 'xlsx';

function isXlsxOrXlsSignature(bytes: Uint8Array): boolean {
  const isXlsx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isXls =
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;
  return isXlsx || isXls;
}

function decodeCsvText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const EXCEL_TEXT_CELL_RE = /^="((?:[^"]|"")*)"$/;

function unwrapExcelTextCells(workbook: XLSX.WorkBook): void {
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    for (const addr of Object.keys(sheet)) {
      if (addr.startsWith('!')) continue;
      const cell = sheet[addr] as XLSX.CellObject | undefined;
      if (!cell || typeof cell.v !== 'string') continue;
      const match = cell.v.trim().match(EXCEL_TEXT_CELL_RE);
      if (!match) continue;
      const unwrapped = match[1]!.replace(/""/g, '"');
      cell.t = 's';
      cell.v = unwrapped;
      cell.w = unwrapped;
    }
  }
}

export interface ReadWorkbookBinaryOptions {
  raw?: boolean;
  cellDates?: boolean;
}

/**
 * Opens .xlsx, .xls, and .csv files for all three parsers (§4.2).
 * Detects binary Excel files by content signature or zero bytes; everything else is
 * decoded as UTF-8 (falling back to Windows-1252), parsed as plain text (raw: true),
 * and unwrapped for Excel text cells (="...") once per cell.
 */
export function readWorkbook(
  data: ArrayBuffer | Uint8Array,
  binaryOptions: ReadWorkbookBinaryOptions = { cellDates: false },
): XLSX.WorkBook {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (!isXlsxOrXlsSignature(bytes) && !bytes.includes(0)) {
    const text = decodeCsvText(bytes);
    const workbook = XLSX.read(text, { type: 'string', raw: true });
    unwrapExcelTextCells(workbook);
    return workbook;
  }
  return XLSX.read(bytes, { type: 'array', ...binaryOptions });
}
