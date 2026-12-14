import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parsePack } from '../../src/core/parsePack';
import { parseSamooha } from '../../src/core/parseSamooha';
import { processCount } from '../../src/core/process';
import { ParseError, type PackRow, type ProcessOverrides, type ProcessSettings, type ProcessedRow, type SamoohaRow } from '../../src/core/types';
import {
  OUTPUT_HEADERS,
  findCsvFormulaRows,
  sanitizeSheetName,
  writeExceptionsWorkbook,
  writeOutputCsv,
  writeOutputWorkbook,
} from '../../src/core/writeOutput';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

function readFixtureBuffer(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(FIXTURES_DIR, name)));
}

interface ExpectedFile {
  settings: ProcessSettings & {
    mode?: 'keep' | 'batch' | 'all';
    duplicateKey?: string;
  };
  rows: Array<{
    locator: string;
    product: string;
    description: string;
    uom: string | null;
    quantity: number | null;
    batchNumber: string | null;
    mfgDate: string | null;
    expiryDate: string | null;
    remarks: string | null;
    flags: string[];
  }>;
}

function readExpectedJson(name: string): ExpectedFile {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, name), 'utf-8')) as ExpectedFile;
}

describe('Core parsing and processing against 2025 fixtures', () => {
  const samooha = parseSamooha(readFixtureBuffer('samooha-STK-25120001.xlsx'));
  const pack = parsePack(readFixtureBuffer('pack-STK-25120001.xlsx'));

  it('parses samooha-STK-25120001.xlsx metadata and counts', () => {
    expect(samooha.documentNumber).toBe('STK-25120001');
    expect(samooha.locatorCount).toBe(8);
    expect(samooha.rowCount).toBe(74);
  });

  it('parses pack-STK-25120001.xlsx counts', () => {
    expect(pack.rowCount).toBe(74);
    expect(pack.locatorCount).toBe(8);
  });

  it.each<
    [string, string, Partial<ProcessOverrides>, number, number]
  >([
    ['default', 'expected-keep.json', { fixDuplicates: false, replaceAll: false }, 0, 73],
    ['replace batch', 'expected-replace-batch.json', { bulkReplaced: ['PUI-000001495'] }, 71, 2],
    ['replace all', 'expected-replace-all.json', { fixDuplicates: false, replaceAll: true }, 73, 0],
  ])(
    'matches %s expected JSON row-by-row (%s)',
    (_scenario, expectedFile, options, expectedGenerated, expectedKept) => {
      const expected = readExpectedJson(expectedFile);
      const settings: ProcessSettings = {
        stockTakeName: expected.settings.stockTakeName,
        startNumber: expected.settings.startNumber,
        padding: expected.settings.padding,
        uom: expected.settings.uom,
      };
      const result = processCount(samooha.rows, pack.rows, settings, options);

      expect(result.rows).toHaveLength(expected.rows.length);
      expect(result.summary.generatedCount).toBe(expectedGenerated);
      expect(result.summary.keptCount).toBe(expectedKept);
      // OB1-A03 / HMR11066WHT0M is only under OB1-A04 and OB1-A05 in Samooha, so it is N/A.
      // Its quantity is 0, so it gets no generated batch either.
      expect(result.summary.flagCounts.found).toBe(73);
      expect(result.summary.flagCounts.na).toBe(1);
      // Different products/locators share PUI-000001495, so none are duplicates (§5.5).
      expect(result.summary.flagCounts.duplicateBatch).toBe(0);
      expect(result.summary.duplicateBatchValues).toEqual([]);
      expect(result.summary.flagCounts.zeroQty).toBe(1);
      expect(result.summary.flagCounts.multiBatch).toBe(0);

      const comparable = result.rows.map((r) => ({
        locator: r.locator,
        product: r.product,
        description: r.description,
        uom: r.uom,
        quantity: r.quantity,
        batchNumber: r.batchNumber,
        mfgDate: r.mfgDate,
        expiryDate: r.expiryDate,
        remarks: r.remarks,
        flags: r.flags,
      }));

      expect(comparable).toEqual(expected.rows);
    },
  );

  it('fixDuplicates changes nothing on the 2025 pair', () => {
    const expected = readExpectedJson('expected-keep.json');
    const result = processCount(
      samooha.rows,
      pack.rows,
      {
        stockTakeName: expected.settings.stockTakeName,
        startNumber: expected.settings.startNumber,
        padding: expected.settings.padding,
        uom: expected.settings.uom,
      },
      { fixDuplicates: true },
    );
    expect(result.summary.generatedCount).toBe(0);
    expect(result.summary.keptCount).toBe(73);
    expect(result.summary.flagCounts.duplicateBatch).toBe(0);
    expect(result.summary.duplicateBatchValues).toEqual([]);
  });
});

describe('2026 real Samooha export parsing & multiple batches', () => {
  const samooha2026 = parseSamooha(readFixtureBuffer('samooha-STK-26120001-test.xlsx'));

  it('extracts Document # STK-26120001 and reads merged UOM/Mfg Date cells', () => {
    expect(samooha2026.documentNumber).toBe('STK-26120001');
    expect(samooha2026.rowCount).toBeGreaterThan(0);
    expect(samooha2026.locatorCount).toBeGreaterThan(0);

    // Every row has a non-empty locator and product
    for (const row of samooha2026.rows) {
      expect(row.locator.length).toBeGreaterThan(0);
      expect(row.product.length).toBeGreaterThan(0);
    }

    // At least some rows have UOM read from merged cell
    expect(samooha2026.rows.some((r) => r.uom.length > 0)).toBe(true);
  });

  it('uses the first listed batch for OB1-A01 / HMR11106WHT0M, which has 2 batches (§5.2)', () => {
    const syntheticPack: PackRow[] = [
      {
        index: 0,
        sourceRow: 2,
        locator: 'OB1-A01',
        product: 'HMR11106WHT0M',
        description: 'Test product',
        uom: null,
        quantity: 5,
        mfgDate: '2026-01-01',
        expiryDate: '2031-01-01',
        remarks: null,
      },
    ];

    const settings: ProcessSettings = {
      stockTakeName: 'STK-26120001',
      startNumber: 0,
      padding: 0,
      uom: 'fill',
    };

    const res = processCount(samooha2026.rows, syntheticPack, settings);
    expect(res.rows[0]?.flags).toEqual(['found', 'multiBatch']);
    expect(res.rows[0]?.batchNumber).toBe('STK-25120001-6');
    expect(res.rows[0]?.isGenerated).toBe(false);
    expect(res.rows[0]?.uom).toBeTruthy();

    // Replace all still numbers it
    const allMode = processCount(samooha2026.rows, syntheticPack, settings, { replaceAll: true });
    expect(allMode.rows[0]?.batchNumber).toBe('STK-26120001-0');
  });
});

describe('Processing rules: padding, startNumber, bulk replace, clash, duplicates, UOM', () => {
  const samoohaRows: SamoohaRow[] = [
    {
      locator: 'A1',
      product: 'P1',
      name: 'Prod 1',
      batch: 'B-SHARED',
      uom: 'Piece',
      mfg: '',
      expiry: '',
      sourceRow: 5,
    },
    {
      locator: 'A2',
      product: 'P2',
      name: 'Prod 2',
      batch: 'B-SHARED',
      uom: 'Box',
      mfg: '',
      expiry: '',
      sourceRow: 6,
    },
    {
      locator: 'A3',
      product: 'P3',
      name: 'Prod 3',
      batch: 'STK-TEST-010',
      uom: 'Pack',
      mfg: '',
      expiry: '',
      sourceRow: 7,
    },
    {
      locator: 'A4',
      product: 'P4',
      name: 'Prod 4 (no batch)',
      batch: '',
      uom: 'Each',
      mfg: '',
      expiry: '',
      sourceRow: 8,
    },
  ];

  const packRows: PackRow[] = [
    {
      index: 0,
      sourceRow: 2,
      locator: 'A1',
      product: 'P1',
      description: 'Prod 1',
      uom: null,
      quantity: 5,
      mfgDate: '2026-01-15',
      expiryDate: '2030-01-15',
      remarks: null,
    },
    {
      index: 1,
      sourceRow: 3,
      locator: 'A2',
      product: 'P2',
      description: 'Prod 2',
      uom: null,
      quantity: 3,
      mfgDate: null,
      expiryDate: null,
      remarks: null,
    },
    {
      index: 2,
      sourceRow: 4,
      locator: 'A9',
      product: 'P4',
      description: 'Prod 4, no batch anywhere',
      uom: null,
      quantity: 2,
      mfgDate: null,
      expiryDate: null,
      remarks: null,
    },
  ];

  it('supports padding, startNumber, clash detection, and UOM fallback by product', () => {
    const res = processCount(samoohaRows, packRows, {
      stockTakeName: 'stk-test',
      startNumber: 10,
      padding: 3,
      uom: 'fill',
    });

    // Row 2 is na -> gets STK-TEST-010, which clashes with Samooha row 3!
    expect(res.rows[2]?.batchNumber).toBe('STK-TEST-010');
    expect(res.rows[2]?.flags).toContain('na');
    expect(res.rows[2]?.flags).toContain('clash');
    expect(res.rows[2]?.uom).toBe('Each'); // fallback by product P4
    expect(res.rows[0]?.uom).toBe('Piece');
    expect(res.rows[1]?.uom).toBe('Box');
  });

  it('supports bulk replace and computes duplicates after bulk replace (§5.5, §5.7)', () => {
    const res = processCount(
      samoohaRows,
      packRows,
      {
        stockTakeName: 'STK-BULK',
        startNumber: 1,
        padding: 2,
        uom: 'blank',
      },
      {
        bulkReplaced: ['B-SHARED'],
      },
    );

    expect(res.rows.map((r) => r.batchNumber)).toEqual([
      'STK-BULK-01',
      'STK-BULK-02',
      'STK-BULK-03',
    ]);
    // Because B-SHARED was bulk-replaced, duplicate check (§5.5) sees no remaining duplicate groups
    expect(res.summary.flagCounts.duplicateBatch).toBe(0);
    expect(res.summary.duplicateBatchValues).toEqual([]);
  });

  it('flags duplicate batches by exact match after trimming and keeps flag when fixDuplicates is on', () => {
    const sameLocSamooha: SamoohaRow[] = [
      { ...samoohaRows[0]! },
      { ...samoohaRows[3]! },
    ];
    const sameLocPack: PackRow[] = [
      { ...packRows[0]! },
      { ...packRows[1]!, locator: 'A1', product: 'P1' },
      { ...packRows[2]! },
    ];

    const defaultRes = processCount(sameLocSamooha, sameLocPack, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(defaultRes.summary.flagCounts.duplicateBatch).toBe(2);
    expect(defaultRes.summary.duplicateBatchValues).toEqual(['B-SHARED']);
    expect(defaultRes.rows[0]?.batchNumber).toBe('B-SHARED');
    expect(defaultRes.rows[1]?.batchNumber).toBe('B-SHARED');

    const fixedRes = processCount(
      sameLocSamooha,
      sameLocPack,
      {
        stockTakeName: 'STK-X',
        startNumber: 0,
        padding: 0,
        uom: 'blank',
      },
      { fixDuplicates: true },
    );
    expect(fixedRes.summary.flagCounts.duplicateBatch).toBe(2);
    expect(fixedRes.rows.map((r) => r.batchNumber)).toEqual(['STK-X-0', 'STK-X-1', 'STK-X-2']);
  });

  it('does not flag the same batch in two different locators and keeps both with fixDuplicates on', () => {
    const defaultRes = processCount(samoohaRows, packRows, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(defaultRes.summary.flagCounts.duplicateBatch).toBe(0);
    expect(defaultRes.summary.duplicateBatchValues).toEqual([]);

    const fixedRes = processCount(
      samoohaRows,
      packRows,
      { stockTakeName: 'STK-X', startNumber: 0, padding: 0, uom: 'blank' },
      { fixDuplicates: true },
    );
    expect(fixedRes.summary.flagCounts.duplicateBatch).toBe(0);
    expect(fixedRes.rows[0]?.batchNumber).toBe('B-SHARED');
    expect(fixedRes.rows[1]?.batchNumber).toBe('B-SHARED');
    expect(fixedRes.rows[2]?.batchNumber).toBe('STK-X-0');
  });

  it('bulk replace clears same-locator duplicates and still replaces rows across all locators', () => {
    const multiLocSamooha: SamoohaRow[] = [
      { ...samoohaRows[0]! },
      { ...samoohaRows[1]!, locator: 'A2', product: 'P3', sourceRow: 7 },
    ];
    const multiLocPack: PackRow[] = [
      { ...packRows[0]! },
      { ...packRows[1]!, locator: 'A1', product: 'P1' },
      { ...packRows[1]!, index: 2, sourceRow: 4, locator: 'A2', product: 'P3' },
    ];
    const settings: ProcessSettings = {
      stockTakeName: 'STK-BULK',
      startNumber: 1,
      padding: 2,
      uom: 'blank',
    };

    const before = processCount(multiLocSamooha, multiLocPack, settings);
    expect(before.summary.flagCounts.duplicateBatch).toBe(2);
    expect(before.summary.duplicateBatchValues).toEqual(['B-SHARED']);

    const after = processCount(multiLocSamooha, multiLocPack, settings, {
      bulkReplaced: ['B-SHARED'],
    });
    expect(after.rows.map((r) => r.batchNumber)).toEqual([
      'STK-BULK-01',
      'STK-BULK-02',
      'STK-BULK-03',
    ]);
    expect(after.summary.flagCounts.duplicateBatch).toBe(0);
    expect(after.summary.duplicateBatchValues).toEqual([]);
  });

  it('treats locators differing only in case or spacing as the same locator for duplicates', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'OB1-A01', product: 'P1', batch: 'B-1' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, locator: 'OB1-A01', product: 'P1' },
      { ...packRows[1]!, locator: '  ob1-a01 ', product: 'P1' },
    ];
    const res = processCount(sam, pk, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(res.summary.flagCounts.duplicateBatch).toBe(2);
    expect(res.summary.duplicateBatchValues).toEqual(['B-1']);
    expect(res.rows.every((r) => r.flags.includes('duplicateBatch'))).toBe(true);
  });

  it('lists a batch duplicated in two locators once in duplicateBatchValues and flags all its rows', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'A1', product: 'P1', batch: 'B-DUP' },
      { ...samoohaRows[0]!, locator: 'A2', product: 'P3', batch: 'B-DUP' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, index: 0, locator: 'A1', product: 'P1' },
      { ...packRows[0]!, index: 1, locator: 'A1', product: 'P1' },
      { ...packRows[0]!, index: 2, locator: 'A2', product: 'P3' },
      { ...packRows[0]!, index: 3, locator: 'A2', product: 'P3' },
    ];
    const res = processCount(sam, pk, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(res.summary.flagCounts.duplicateBatch).toBe(4);
    expect(res.summary.duplicateBatchValues).toEqual(['B-DUP']);
    expect(res.rows.every((r) => r.flags.includes('duplicateBatch'))).toBe(true);
  });

  it('does not let a zero-quantity row make another row in its locator a duplicate', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'A1', product: 'P1', batch: 'B-ONE' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, index: 0, locator: 'A1', product: 'P1', quantity: 5 },
      { ...packRows[0]!, index: 1, locator: 'A1', product: 'P1', quantity: 0 },
    ];
    const res = processCount(sam, pk, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(res.summary.flagCounts.duplicateBatch).toBe(0);
    expect(res.summary.duplicateBatchValues).toEqual([]);
    expect(res.rows[0]?.flags).not.toContain('duplicateBatch');
    expect(res.rows[1]?.flags).toContain('zeroQty');
    expect(res.rows[1]?.flags).not.toContain('duplicateBatch');
  });

  it('does not flag same locator + same batch + different product and keeps both with fixDuplicates on', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'A1', product: 'P1', batch: 'B-SHARED' },
      { ...samoohaRows[0]!, locator: 'A1', product: 'P2', batch: 'B-SHARED' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, index: 0, locator: 'A1', product: 'P1' },
      { ...packRows[1]!, index: 1, locator: 'A1', product: 'P2' },
    ];
    const settings: ProcessSettings = {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    };
    const defaultRes = processCount(sam, pk, settings);
    expect(defaultRes.summary.flagCounts.duplicateBatch).toBe(0);
    expect(defaultRes.summary.duplicateBatchValues).toEqual([]);

    const fixedRes = processCount(sam, pk, settings, { fixDuplicates: true });
    expect(fixedRes.summary.flagCounts.duplicateBatch).toBe(0);
    expect(fixedRes.rows.map((r) => r.batchNumber)).toEqual(['B-SHARED', 'B-SHARED']);
  });

  it('does not flag same product + same batch + different locator', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'A1', product: 'P1', batch: 'B-SHARED' },
      { ...samoohaRows[0]!, locator: 'A2', product: 'P1', batch: 'B-SHARED' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, index: 0, locator: 'A1', product: 'P1' },
      { ...packRows[1]!, index: 1, locator: 'A2', product: 'P1' },
    ];
    const res = processCount(sam, pk, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(res.summary.flagCounts.duplicateBatch).toBe(0);
    expect(res.summary.duplicateBatchValues).toEqual([]);
  });

  it('flags same Locator + Product on two rows with both duplicateBatch and duplicateRow, and fixDuplicates numbers both in row order', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'A1', product: 'P1', batch: 'B-SHARED' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, index: 0, locator: 'A1', product: 'P1' },
      { ...packRows[1]!, index: 1, locator: 'A1', product: 'P1' },
    ];
    const settings: ProcessSettings = {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    };
    const defaultRes = processCount(sam, pk, settings);
    expect(defaultRes.summary.flagCounts.duplicateBatch).toBe(2);
    expect(defaultRes.summary.flagCounts.duplicateRow).toBe(2);
    expect(defaultRes.rows[0]?.flags).toContain('duplicateBatch');
    expect(defaultRes.rows[0]?.flags).toContain('duplicateRow');
    expect(defaultRes.rows[1]?.flags).toContain('duplicateBatch');
    expect(defaultRes.rows[1]?.flags).toContain('duplicateRow');

    const fixedRes = processCount(sam, pk, settings, { fixDuplicates: true });
    expect(fixedRes.rows.map((r) => r.batchNumber)).toEqual(['STK-X-0', 'STK-X-1']);
    expect(fixedRes.rows.every((r) => r.flags.includes('duplicateBatch'))).toBe(true);
  });

  it('treats products differing only in case or spacing as the same product for duplicates', () => {
    const sam: SamoohaRow[] = [
      { ...samoohaRows[0]!, locator: 'A1', product: 'PROD  1', batch: 'B-1' },
    ];
    const pk: PackRow[] = [
      { ...packRows[0]!, index: 0, locator: 'A1', product: 'PROD 1' },
      { ...packRows[1]!, index: 1, locator: 'A1', product: '  prod   1 ' },
    ];
    const res = processCount(sam, pk, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(res.summary.flagCounts.duplicateBatch).toBe(2);
    expect(res.summary.duplicateBatchValues).toEqual(['B-1']);
  });

  it('flags zero-qty rows, gives them no batch, skips them in duplicates and numbering, and leaves them out of the download', () => {
    const rows: PackRow[] = packRows.map((r, i) => (i === 1 ? { ...r, quantity: 0 } : r));
    const res = processCount(
      samoohaRows,
      rows,
      { stockTakeName: 'STK-X', startNumber: 0, padding: 0, uom: 'blank' },
      { replaceAll: true },
    );
    expect(res.rows[1]?.flags).toContain('zeroQty');
    expect(res.rows[1]?.batchNumber).toBeNull();
    expect(res.rows[1]?.isGenerated).toBe(false);
    expect(res.rows.map((r) => r.batchNumber)).toEqual(['STK-X-0', null, 'STK-X-1']);
    expect(res.summary.flagCounts.duplicateBatch).toBe(0);
    expect(res.summary.generatedCount).toBe(2);

    const wb = XLSX.read(writeOutputWorkbook(res.rows, 'STK-X'), { type: 'array' });
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]!]!, { header: 1 });
    expect(matrix.length).toBe(3); // header + 2 rows
  });

  it('flags a row with a quantity but no description, and still exports it (§5.6)', () => {
    const rows: PackRow[] = [
      { ...packRows[0]!, description: '' },
      { ...packRows[1]!, description: '   ' },
      { ...packRows[2]!, description: '', quantity: 0 },
      { ...packRows[2]!, index: 3, locator: 'A8', description: '', quantity: null },
      { ...packRows[2]!, index: 4, locator: 'A7' },
    ];
    const settings = { stockTakeName: 'STK-X', startNumber: 0, padding: 0, uom: 'blank' } as const;
    const res = processCount(samoohaRows, rows, settings);
    expect(res.rows.map((r) => r.flags.includes('noDescription'))).toEqual([
      true,
      true,
      false, // zero quantity: not exported, so no warning
      false, // empty quantity
      false, // has a description
    ]);
    expect(res.summary.flagCounts.noDescription).toBe(2);
    expect(res.rows[0]?.batchNumber).toBe('B-SHARED');

    const read = (bytes: Uint8Array) => {
      const wb = XLSX.read(bytes, { type: 'array' });
      return XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]!]!);
    };
    expect(read(writeOutputWorkbook(res.rows, 'STK-X')).map((r) => r.Locator)).toEqual(['A1', 'A2', 'A7']);
    expect(read(writeExceptionsWorkbook(res.rows, 'STK-X'))[0]?.Flags).toContain('noDescription');
  });
});

describe('Output workbook writer', () => {
  it('sanitizes sheet names to <=31 chars without illegal characters', () => {
    expect(sanitizeSheetName('STK:25/12*00?01[test]\\extra_long_name_here')).toBe(
      'STK25120001testextra_long_name_',
    );
    expect(sanitizeSheetName('STK:25/12*00?01[test]\\extra_long_name_here').length).toBeLessThanOrEqual(
      31,
    );
  });

  it('writes valid .xlsx with 9 headers, numeric qty, and real Excel dates', () => {
    const samooha = parseSamooha(readFixtureBuffer('samooha-STK-25120001.xlsx'));
    const pack = parsePack(readFixtureBuffer('pack-STK-25120001.xlsx'));
    const result = processCount(samooha.rows, pack.rows, {
      stockTakeName: 'STK-25120001',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });

    const bytes = writeOutputWorkbook(result.rows, 'STK-25120001');
    const wb = XLSX.read(bytes, { type: 'array', cellDates: false, cellNF: true });
    expect(wb.SheetNames).toEqual(['STK-25120001']);

    const sheet = wb.Sheets['STK-25120001']!;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
    expect(matrix[0]).toEqual([...OUTPUT_HEADERS]);
    expect(matrix.length).toBe(74); // 1 header + 73 rows (zero-qty row left out)
    expect(matrix.some((r) => r[1] === 'HMR11066WHT0M' && r[0] === 'OB1-A03')).toBe(false);

    // Check first data row types: numeric qty, numeric Excel date with dd-mmm-yyyy format
    expect(sheet['E2']?.t).toBe('n');
    expect(sheet['E2']?.v).toBe(10);
    expect(sheet['F2']?.v).toBe('PUI-000001495');
    expect(sheet['G2']?.t).toBe('n');
    expect(sheet['G2']?.z).toBe('dd-mmm-yyyy');
    const parsedMfg = XLSX.SSF.parse_date_code(sheet['G2']!.v as number);
    expect(parsedMfg.y).toBe(2025);
    expect(parsedMfg.m).toBe(12);
    expect(parsedMfg.d).toBe(1);

    // Exceptions workbook only includes flagged rows + Flags column
    const excBytes = writeExceptionsWorkbook(result.rows, 'STK-25120001');
    const excWb = XLSX.read(excBytes, { type: 'array' });
    const excSheet = excWb.Sheets[excWb.SheetNames[0]!]!;
    const excMatrix = XLSX.utils.sheet_to_json<unknown[]>(excSheet, { header: 1 });
    expect(excMatrix[0]).toEqual([...OUTPUT_HEADERS, 'Flags']);
    // 1 na/zeroQty row = 1 flagged row + header (clean found rows excluded)
    expect(excMatrix.length).toBe(2);
  });

  it('writes valid CSV without BOM, matching .xlsx cells and formatting', () => {
    const samooha = parseSamooha(readFixtureBuffer('samooha-STK-25120001.xlsx'));
    const pack = parsePack(readFixtureBuffer('pack-STK-25120001.xlsx'));
    const result = processCount(samooha.rows, pack.rows, {
      stockTakeName: 'STK-25120001',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });

    const csvBytes = writeOutputCsv(result.rows);
    // No UTF-8 BOM (EF BB BF)
    expect(Array.from(csvBytes.slice(0, 3))).not.toEqual([0xef, 0xbb, 0xbf]);

    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    const lines = csvText.replace(/\n$/, '').split('\n');
    expect(lines[0]).toBe(
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
    );
    expect(lines.length).toBe(74); // header + 73 rows
    expect(csvText).not.toContain('OB1-A03,HMR11066WHT0M'); // zero-qty row left out
    expect(lines[1]).toContain('01-Dec-2025');

    // Compare every cell in CSV against the formatted text of the same cell in .xlsx
    const xlsxBytes = writeOutputWorkbook(result.rows, 'STK-25120001');
    const wb = XLSX.read(xlsxBytes, { type: 'array', cellDates: false, cellNF: true });
    const sheet = wb.Sheets['STK-25120001']!;
    const range = XLSX.utils.decode_range(sheet['!ref']!);

    const parseCsv = (text: string): string[][] => {
      const rows: string[][] = [];
      let row: string[] = [];
      let cell = '';
      let inQuotes = false;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (inQuotes) {
          if (ch === '"' && text[i + 1] === '"') {
            cell += '"';
            i++;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            cell += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(cell);
          cell = '';
        } else if (ch === '\n') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
      if (cell.length > 0 || row.length > 0) {
        row.push(cell);
        rows.push(row);
      }
      return rows;
    };

    const csvRows = parseCsv(csvText);
    expect(csvRows.length).toBe(range.e.r + 1);
    for (let r = 0; r <= range.e.r; r++) {
      for (let c = 0; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const xlsxFormatted = sheet[addr] ? XLSX.utils.format_cell(sheet[addr]) : '';
        expect(csvRows[r]?.[c] ?? '').toBe(xlsxFormatted);
      }
    }
  });

  it('quotes commas, quotes, and newlines, preserves leading zeros, and encodes UTF-8 in CSV', () => {
    const csvBytes = writeOutputCsv([
      {
        index: 0,
        locator: 'OB1-A01',
        product: '00123',
        description: 'Widget, "Deluxe"\nPiñata',
        uom: 'Piece',
        quantity: 5,
        batchNumber: 'B-001',
        isGenerated: false,
        samoohaBatch: 'B-001',
        mfgDate: '2025-12-01',
        expiryDate: '2026-12-01',
        remarks: null,
        flags: ['found'],
      },
    ]);

    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    expect(csvText).toContain(',00123,');
    expect(csvText).toContain('"Widget, ""Deluxe""\nPiñata"');
    expect(csvText).toContain('01-Dec-2025');
    // UTF-8 encoding of ñ is C3 B1
    const idx = csvText.indexOf('ñ');
    expect(idx).toBeGreaterThan(-1);
    expect(csvBytes).toContain(0xc3);
    expect(csvBytes).toContain(0xb1);
  });
});

describe('CSV formula warning check (§7.4)', () => {
  const makeRow = (overrides: Partial<ProcessedRow> = {}): ProcessedRow => ({
    index: 0,
    locator: 'OB1-A01',
    product: 'PROD-1',
    description: 'Safe description',
    uom: 'Piece',
    quantity: 5,
    batchNumber: 'B-001',
    isGenerated: false,
    samoohaBatch: 'B-001',
    mfgDate: '2025-12-01',
    expiryDate: '2026-12-01',
    remarks: null,
    flags: ['found'],
    ...overrides,
  });

  it('finds values starting with =, +, -, @, tab, and carriage return', () => {
    const prefixes = ['=1+1', '+1', '-1', '@SUM(A1)', '\t1', '\r1'];
    const rows = prefixes.map((remarks, index) => makeRow({ index, locator: `LOC-${index}`, remarks }));
    const found = findCsvFormulaRows(rows);
    expect(found).toHaveLength(6);
    expect(found.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(found.every((r) => r.columns.length === 1 && r.columns[0] === 'Remarks')).toBe(true);
  });

  it('ignores lone "-", empty/null values, "A-1", negative Quantity, and valid dates', () => {
    const rows: ProcessedRow[] = [
      makeRow({ index: 0, remarks: '-', uom: '', description: 'A-1', quantity: -5 }),
      makeRow({ index: 1, remarks: null, mfgDate: '2025-12-01', expiryDate: '2026-01-15' }),
    ];
    expect(findCsvFormulaRows(rows)).toEqual([]);
  });

  it('returns one entry with both columns in output order when Description and Remarks are risky', () => {
    const rows = [makeRow({ index: 3, description: '=CMD()', remarks: '+1+1' })];
    expect(findCsvFormulaRows(rows)).toEqual([
      {
        index: 3,
        locator: 'OB1-A01',
        product: 'PROD-1',
        columns: ['Description', 'Remarks'],
      },
    ]);
  });

  it('finds risky Batch Number and text-written dates', () => {
    const rows = [
      makeRow({ index: 0, batchNumber: '@BATCH', mfgDate: '=NOTADATE', expiryDate: '+BAD' }),
    ];
    expect(findCsvFormulaRows(rows)).toEqual([
      {
        index: 0,
        locator: 'OB1-A01',
        product: 'PROD-1',
        columns: ['Batch Number', 'Mfg Date', 'Expiry Date'],
      },
    ]);
  });

  it('skips zero-quantity rows with risky text', () => {
    const rows = [
      makeRow({ index: 0, quantity: 0, remarks: '=1+1', flags: ['na', 'zeroQty'] }),
      makeRow({ index: 1, quantity: 3, remarks: 'Safe' }),
    ];
    expect(findCsvFormulaRows(rows)).toEqual([]);
  });

  it('returns an empty list for the 2025 fixture pair', () => {
    const samooha = parseSamooha(readFixtureBuffer('samooha-STK-25120001.xlsx'));
    const pack = parsePack(readFixtureBuffer('pack-STK-25120001.xlsx'));
    const result = processCount(samooha.rows, pack.rows, {
      stockTakeName: 'STK-25120001',
      startNumber: 0,
      padding: 0,
      uom: 'blank',
    });
    expect(findCsvFormulaRows(result.rows)).toEqual([]);
  });

  it('writeOutputCsv still writes =1+1 unchanged with no added quote', () => {
    const csvBytes = writeOutputCsv([makeRow({ remarks: '=1+1' })]);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    const dataLine = csvText.trim().split('\n')[1]!;
    expect(dataLine.endsWith(',=1+1')).toBe(true);
    expect(dataLine).not.toContain("'=1+1");
  });
});

describe('Error handling & 10,000-row performance', () => {
  it('throws specific ParseError for invalid Samooha and Pack files', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([['Foo', 'Bar'], ['1', '2']]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const badBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

    expect(() => parseSamooha(badBytes)).toThrow(ParseError);
    expect(() => parseSamooha(badBytes)).toThrow(/No "Part Number" header found/);

    expect(() => parsePack(badBytes)).toThrow(ParseError);
    expect(() => parsePack(badBytes)).toThrow(/Column "Locator" not found in The Pack file/);
  });

  it('processes 10,000 Pack rows well under 3 seconds', () => {
    const samoohaRows: SamoohaRow[] = Array.from({ length: 5000 }, (_, i) => ({
      locator: `LOC-${i % 100}`,
      product: `PROD-${i}`,
      name: `Product ${i}`,
      batch: `BATCH-${i % 200}`,
      uom: 'Piece',
      mfg: '',
      expiry: '',
      sourceRow: i + 5,
    }));

    const packRows: PackRow[] = Array.from({ length: 10000 }, (_, i) => ({
      index: i,
      sourceRow: i + 2,
      locator: `LOC-${i % 100}`,
      product: `PROD-${i % 6000}`,
      description: `Product ${i}`,
      uom: null,
      quantity: i % 50,
      mfgDate: '2026-01-01',
      expiryDate: '2030-01-01',
      remarks: null,
    }));

    const start = performance.now();
    const res = processCount(
      samoohaRows,
      packRows,
      {
        stockTakeName: 'STK-PERF',
        startNumber: 0,
        padding: 0,
        uom: 'fill',
      },
      { fixDuplicates: true },
    );
    const elapsed = performance.now() - start;

    expect(res.rows).toHaveLength(10000);
    expect(elapsed).toBeLessThan(3000);
  });
});

describe('Strict Locator + Product matching on the 2026 physical pair (§5.1)', () => {
  const settings: ProcessSettings = { stockTakeName: 'STK-26120001', startNumber: 0, padding: 0, uom: 'blank' };
  const samooha = parseSamooha(readFixtureBuffer('samooha-STK-26120001-physical.xls'));
  const pack = parsePack(readFixtureBuffer('pack-STK-26120001.csv'));
  const res = processCount(samooha.rows, pack.rows, settings);
  const row = (locator: string, product: string) =>
    res.rows.find((r) => r.locator === locator && r.product === product)!;

  it('gives the same product its own batch in each locator', () => {
    // HMR11106WHT0M is listed under OB1-A01 first (2 batches), then OB1-A04
    expect(row('OB1-A01', 'HMR11106WHT0M').batchNumber).toBe('STK-25120001-6');
    expect(row('OB1-A01', 'HMR11106WHT0M').flags).toEqual(['found', 'multiBatch']);
    expect(row('OB1-A04', 'HMR11106WHT0M').batchNumber).toBe('STK-25120001-26');
    expect(row('OB1-A04', 'HMR11106WHT0M').flags).toEqual(['found']);
  });

  it('never takes a batch from another locator: the row is N/A and gets an STK number', () => {
    // Samooha has HMR11106WHT0L under OB1-A01 and OB1-A04 only
    const r = row('OB1-A02', 'HMR11106WHT0L');
    expect(r.flags).toEqual(['na']);
    expect(r.isGenerated).toBe(true);
    expect(r.samoohaBatch).toBeNull();
    expect(r.batchNumber).toBe('STK-26120001-13');
    // Also when the product has a single batch in the whole file (OB1-A01)
    expect(row('OB1-A02', 'HMH13033HGY28').flags).toEqual(['na']);
  });

  it('every kept batch is listed in Samooha under the same locator and product', () => {
    const kept = res.rows.filter((r) => r.batchNumber !== null && !r.isGenerated);
    expect(kept).toHaveLength(12);
    for (const r of kept) {
      expect(
        samooha.rows.some(
          (s) => s.locator === r.locator && s.product === r.product && s.batch === r.batchNumber,
        ),
      ).toBe(true);
    }
  });

  it('totals: 12 found (1 with multiple batches), 62 N/A', () => {
    const c = res.summary.flagCounts;
    expect(c.found).toBe(12);
    expect(c.na).toBe(62);
    expect(c.multiBatch).toBe(1);
    // One N/A row has zero quantity: left out of the download, no STK number used.
    expect(c.zeroQty).toBe(1);
    expect(res.summary.generatedCount).toBe(61);
    expect(res.summary.keptCount).toBe(12);
  });

  it('finds 0 duplicates, so fixDuplicates changes nothing', () => {
    expect(res.summary.flagCounts.duplicateBatch).toBe(0);
    expect(res.summary.duplicateBatchValues).toEqual([]);
    const fixed = processCount(samooha.rows, pack.rows, settings, { fixDuplicates: true });
    expect(fixed.rows).toEqual(res.rows);
  });
});
