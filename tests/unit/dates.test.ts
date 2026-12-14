import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { compareWithManual } from '../../src/core/compare';
import { classifyTextDate, resolveUnclearDate } from '../../src/core/dates';
import { parseManual } from '../../src/core/parseManual';
import { parsePack } from '../../src/core/parsePack';
import { processCount } from '../../src/core/process';
import type { ProcessSettings, SamoohaRow } from '../../src/core/types';
import { writeExceptionsWorkbook, writeOutputCsv, writeOutputWorkbook } from '../../src/core/writeOutput';

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

const BASE_SETTINGS: ProcessSettings = {
  stockTakeName: 'STK-25120001',
  startNumber: 0,
  padding: 0,
  uom: 'blank',
};

const EMPTY_SAMOOHA: SamoohaRow[] = [];

function readXlsxDateDisplay(xlsxBytes: Uint8Array, rowIdx: number, colLetter: string): {
  type: string;
  text: string;
  parsed?: { y: number; m: number; d: number };
} {
  const wb = XLSX.read(xlsxBytes, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]!]!;
  const cell = ws[`${colLetter}${rowIdx + 2}`] as XLSX.CellObject;
  if (cell.t === 'n' && typeof cell.v === 'number') {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    return {
      type: 'n',
      text: XLSX.utils.format_cell(cell),
      parsed: { y: parsed.y, m: parsed.m, d: parsed.d },
    };
  }
  return { type: cell.t, text: String(cell.v) };
}

describe('Text date classification and file order (§4.3)', () => {
  it('reads all §4.3 clear formats with /, -, . separators, 2-digit years, and time parts', () => {
    const cases: Array<[string, string]> = [
      ['01-Dec-2025', '2025-12-01'],
      ['1-Dec-25', '2025-12-01'],
      ['1 December 2025', '2025-12-01'],
      ['Dec 1, 2025', '2025-12-01'],
      ['2025-12-01', '2025-12-01'],
      ['2025/12/01', '2025-12-01'],
      ['2025.12.01', '2025-12-01'],
      ['2025-12-01 0:00:00', '2025-12-01'],
      ['45992', '2025-12-01'],
      ['01-Dec-2025 14:30:00', '2025-12-01'],
      ['05/05/2025', '2025-05-05'],
      ['05-05-25', '2025-05-05'],
      ['05.05.2025', '2025-05-05'],
      ['31/12/2025', '2025-12-31'],
      ['31-12-25', '2025-12-31'],
      ['31.12.2025 08:15', '2025-12-31'],
      ['12/31/2025', '2025-12-31'],
    ];

    for (const [input, expectedIso] of cases) {
      const c = classifyTextDate(input);
      expect(c.kind, `Expected ${input} to be clear`).toBe('clear');
      if (c.kind === 'clear') {
        expect(c.iso).toBe(expectedIso);
      }
    }
  });

  it('rejects impossible calendar dates and non-date strings without rolling over', () => {
    const invalidCases = [
      '45/13/2025',
      '31/02/2025',
      '2025-13-45',
      'Feb 30, 2025',
      'Dec-25',
      'N/A',
      '29/02/2027',
    ];
    for (const input of invalidCases) {
      expect(classifyTextDate(input).kind, `Expected ${input} to be invalid`).toBe('invalid');
    }

    const leap = classifyTextDate('29/02/2028');
    expect(leap.kind).toBe('clear');
    if (leap.kind === 'clear') {
      expect(leap.iso).toBe('2028-02-29');
      expect(leap.evidenceOrder).toBe('dmy');
    }
  });

  it('determines file order: day first, month first, unclear only, mixed, same-number only, impossible date', () => {
    const dmyCsv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,31/12/2025,05/12/2025',
    ].join('\n');
    const dmy = parsePack(encodeUtf8(dmyCsv));
    expect(dmy.dateInfo.order).toBe('dmy');
    expect(dmy.dateInfo.needsChoice).toBe(false);
    expect(dmy.dateInfo.mixed).toBe(false);
    expect(dmy.dateInfo.evidence).toBe('31/12/2025');
    expect(dmy.rows[0]!.mfgDate).toBe('2025-12-31');
    expect(dmy.rows[0]!.expiryDate).toBe('2025-12-05');

    const mdyCsv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,05/12/2025,12/31/2025',
    ].join('\n');
    const mdy = parsePack(encodeUtf8(mdyCsv));
    expect(mdy.dateInfo.order).toBe('mdy');
    expect(mdy.dateInfo.needsChoice).toBe(false);
    expect(mdy.dateInfo.evidence).toBe('12/31/2025');
    expect(mdy.rows[0]!.mfgDate).toBe('2025-05-12');
    expect(mdy.rows[0]!.expiryDate).toBe('2025-12-31');

    const unclearCsv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,05/12/2025,',
    ].join('\n');
    const unclear = parsePack(encodeUtf8(unclearCsv));
    expect(unclear.dateInfo.order).toBeNull();
    expect(unclear.dateInfo.needsChoice).toBe(true);
    expect(unclear.dateInfo.mixed).toBe(false);
    expect(unclear.dateInfo.example).toBe('05/12/2025');
    expect(unclear.rows[0]!.mfgDate).toBe('05/12/2025');

    const mixedCsv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,31/12/2025,12/31/2025',
      'L1,P2,Item,1,05/12/2025,',
    ].join('\n');
    const mixed = parsePack(encodeUtf8(mixedCsv));
    expect(mixed.dateInfo.order).toBeNull();
    expect(mixed.dateInfo.mixed).toBe(true);
    expect(mixed.dateInfo.needsChoice).toBe(true);

    const sameNumCsv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,05/05/2025,',
    ].join('\n');
    const sameNum = parsePack(encodeUtf8(sameNumCsv));
    expect(sameNum.dateInfo.order).toBeNull();
    expect(sameNum.dateInfo.needsChoice).toBe(false);
    expect(sameNum.rows[0]!.mfgDate).toBe('2025-05-05');

    const impossibleCsv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,31/02/2025,05/12/2025',
    ].join('\n');
    const impossible = parsePack(encodeUtf8(impossibleCsv));
    expect(impossible.dateInfo.order).toBeNull();
    expect(impossible.dateInfo.needsChoice).toBe(true);
    expect(impossible.dateInfo.evidence).toBeNull();
  });

  it('never changes a clear date regardless of user pick', () => {
    expect(resolveUnclearDate('31/12/2025', 'mdy')).toBe('2025-12-31');
    expect(resolveUnclearDate('12/31/2025', 'dmy')).toBe('2025-12-31');

    const csv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Item,1,31/12/2025,12/31/2025',
      'L1,P2,Item,1,05/12/2025,',
    ].join('\n');
    const pack = parsePack(encodeUtf8(csv));
    const processed = processCount(
      EMPTY_SAMOOHA,
      pack.rows,
      { ...BASE_SETTINGS, dateOrder: 'mdy' },
      {},
      pack.dateInfo,
    );
    expect(processed.rows[0]!.mfgDate).toBe('2025-12-31');
    expect(processed.rows[0]!.expiryDate).toBe('2025-12-31');
    expect(processed.rows[1]!.mfgDate).toBe('2025-05-12');
  });

  it('sets dateCheck correctly for invalid text, mixed unclear dates, non-mixed unclear dates, and zero-qty rows', () => {
    const csv = [
      'Locator,Product,Description,Quantity,Mfg Date,Expiry Date',
      'L1,P1,Valid clear,1,31/12/2025,12/31/2025',
      'L1,P2,Unclear in mixed,1,05/12/2025,',
      'L1,P3,Invalid text,1,45/13/2025,Feb 30, 2025',
      'L1,P4,Zero qty invalid,0,N/A,',
    ].join('\n');
    const pack = parsePack(encodeUtf8(csv));
    const res = processCount(
      EMPTY_SAMOOHA,
      pack.rows,
      { ...BASE_SETTINGS, dateOrder: 'dmy' },
      {},
      pack.dateInfo,
    );

    expect(res.rows[0]!.flags).not.toContain('dateCheck');
    expect(res.rows[1]!.flags).toContain('dateCheck');
    expect(res.rows[1]!.dateIssues).toEqual([
      { column: 'Mfg Date', originalText: '05/12/2025', resolvedDate: '2025-12-05' },
    ]);
    expect(res.rows[2]!.flags).toContain('dateCheck');
    expect(res.rows[3]!.flags).not.toContain('dateCheck');

    // Non-mixed unclear file: resolved via user pick, NOT flagged dateCheck
    const nonMixedCsv = [
      'Locator,Product,Description,Quantity,Mfg Date',
      'L1,P1,Unclear only,1,05/12/2025',
    ].join('\n');
    const nonMixed = parsePack(encodeUtf8(nonMixedCsv));
    const resNonMixed = processCount(
      EMPTY_SAMOOHA,
      nonMixed.rows,
      { ...BASE_SETTINGS, dateOrder: 'dmy' },
      {},
      nonMixed.dateInfo,
    );
    expect(resNonMixed.rows[0]!.flags).not.toContain('dateCheck');

    // Exceptions workbook includes dateCheck rows
    const excBytes = writeExceptionsWorkbook(res.rows, 'STK-25120001');
    const excWb = XLSX.read(excBytes, { type: 'array' });
    const excRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      excWb.Sheets[excWb.SheetNames[0]!]!,
    );
    const excProducts = excRows.map((r) => r['Product']);
    expect(excProducts).toContain('P2');
    expect(excProducts).toContain('P3');
  });

  it('downloads §10 items 23–26 accurately in both .xlsx and .csv', () => {
    // §10 item 23: day first vs month first
    const dmyPack = parsePack(
      encodeUtf8('Locator,Product,Description,Quantity,Mfg Date,Expiry Date\nL1,P1,Item,1,31/12/2025,05/12/2025'),
    );
    const dmyRes = processCount(EMPTY_SAMOOHA, dmyPack.rows, BASE_SETTINGS, {}, dmyPack.dateInfo);
    const dmyXlsx = writeOutputWorkbook(dmyRes.rows, 'STK-25120001');
    expect(readXlsxDateDisplay(dmyXlsx, 0, 'G').parsed).toEqual({ y: 2025, m: 12, d: 31 });
    expect(readXlsxDateDisplay(dmyXlsx, 0, 'H').parsed).toEqual({ y: 2025, m: 12, d: 5 });
    const dmyCsvText = new TextDecoder().decode(writeOutputCsv(dmyRes.rows));
    expect(dmyCsvText).toContain('31-Dec-2025,05-Dec-2025');

    // §10 item 26: invalid dates written as typed in both formats
    const invalidPack = parsePack(
      encodeUtf8(
        'Locator,Product,Description,Quantity,Mfg Date,Expiry Date\n' +
          'L1,P1,Item,1,45/13/2025,"Feb 30, 2025"\n' +
          'L1,P2,Item,1,Dec-25,',
      ),
    );
    const invalidRes = processCount(
      EMPTY_SAMOOHA,
      invalidPack.rows,
      BASE_SETTINGS,
      {},
      invalidPack.dateInfo,
    );
    const invalidXlsx = writeOutputWorkbook(invalidRes.rows, 'STK-25120001');
    expect(readXlsxDateDisplay(invalidXlsx, 0, 'G')).toEqual({ type: 's', text: '45/13/2025' });
    expect(readXlsxDateDisplay(invalidXlsx, 0, 'H')).toEqual({ type: 's', text: 'Feb 30, 2025' });
    expect(readXlsxDateDisplay(invalidXlsx, 1, 'G')).toEqual({ type: 's', text: 'Dec-25' });
    const invalidCsvText = new TextDecoder().decode(writeOutputCsv(invalidRes.rows));
    expect(invalidCsvText).toContain('45/13/2025,"Feb 30, 2025"');
    expect(invalidCsvText).toContain('Dec-25');
  });

  it('compares month-first manual file with day-first Pack file with no date differences (§10 item 27)', () => {
    const pack = parsePack(
      encodeUtf8(
        'Locator,Product,Description,Quantity,Mfg Date,Expiry Date\n' +
          'OB1-A01,P1,Item,5,31/12/2025,05/12/2025',
      ),
    );
    const processed = processCount(EMPTY_SAMOOHA, pack.rows, BASE_SETTINGS, {}, pack.dateInfo);

    const manual = parseManual(
      encodeUtf8(
        'Locator,Product,Description,Quantity,Batch Number,Mfg Date,Expiry Date\n' +
          'OB1-A01,P1,Item,5,STK-25120001-0,12/31/2025,12/05/2025',
      ),
    );
    expect(pack.dateInfo.order).toBe('dmy');
    expect(manual.dateInfo.order).toBe('mdy');

    const cmp = compareWithManual(processed.rows, manual, BASE_SETTINGS);
    expect(cmp.totals.toCheck).toBe(0);
    expect(cmp.totals.match).toBe(1);
  });

  it('treats text dates in .xlsx the same as in CSV', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Locator', 'Product', 'Description', 'Quantity', 'Mfg Date', 'Expiry Date'],
      ['OB1-A01', 'P1', 'Item', 2, '31/12/2025', '05/12/2025'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

    const parsed = parsePack(xlsxBytes);
    expect(parsed.dateInfo.order).toBe('dmy');
    expect(parsed.rows[0]!.mfgDate).toBe('2025-12-31');
    expect(parsed.rows[0]!.expiryDate).toBe('2025-12-05');
  });

  it('parses and processes 10,000 CSV rows with numeric dates in under 3 seconds', () => {
    const lines = ['Locator,Product,Description,Quantity,Mfg Date,Expiry Date'];
    for (let i = 0; i < 10000; i++) {
      lines.push(`OB1-A01,P-${i},Item ${i},5,31/12/2025,05/12/2025`);
    }
    const bytes = encodeUtf8(lines.join('\n'));

    const start = performance.now();
    const pack = parsePack(bytes);
    const res = processCount(EMPTY_SAMOOHA, pack.rows, BASE_SETTINGS, {}, pack.dateInfo);
    const elapsedMs = performance.now() - start;

    expect(res.rows).toHaveLength(10000);
    expect(res.rows[0]!.expiryDate).toBe('2025-12-05');
    expect(elapsedMs).toBeLessThan(3000);
  });
});
