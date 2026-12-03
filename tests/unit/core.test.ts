import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parsePack } from '../../src/core/parsePack';
import { parseSamooha } from '../../src/core/parseSamooha';
import { processCount } from '../../src/core/process';
import { ParseError, type PackRow, type ProcessSettings, type SamoohaRow } from '../../src/core/types';
import {
  OUTPUT_HEADERS,
  sanitizeSheetName,
  writeExceptionsWorkbook,
  writeOutputWorkbook,
} from '../../src/core/writeOutput';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

function readFixtureBuffer(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(FIXTURES_DIR, name)));
}

interface ExpectedFile {
  settings: ProcessSettings;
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

  it.each([
    ['keep', 'expected-keep.json', 1, 73],
    ['dup', 'expected-fix-duplicates.json', 72, 2],
    ['all', 'expected-replace-all.json', 74, 0],
  ] as const)(
    'matches %s expected JSON row-by-row (%s)',
    (mode, expectedFile, expectedGenerated, expectedKept) => {
      const expected = readExpectedJson(expectedFile);
      const result = processCount(samooha.rows, pack.rows, {
        ...expected.settings,
        mode,
      });

      expect(result.rows).toHaveLength(expected.rows.length);
      expect(result.summary.generatedCount).toBe(expectedGenerated);
      expect(result.summary.keptCount).toBe(expectedKept);
      expect(result.summary.unresolvedConflicts).toBe(0);
      expect(result.summary.flagCounts.found).toBe(73);
      expect(result.summary.flagCounts.na).toBe(1);
      expect(result.summary.flagCounts.duplicateBatch).toBe(71);
      expect(result.summary.flagCounts.zeroQty).toBe(1);
      expect(result.summary.flagCounts.conflict).toBe(0);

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
});

describe('2026 real Samooha export parsing & conflicts', () => {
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

  it('creates conflict row for OB1-A01 / HMR11106WHT0M with 2 batches', () => {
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
      mode: 'keep',
      duplicateKey: 'batch',
      uom: 'fill',
    };

    const unresolved = processCount(samooha2026.rows, syntheticPack, settings);
    expect(unresolved.rows[0]?.flags).toContain('conflict');
    expect(unresolved.rows[0]?.conflictOptions).toEqual(['STK-25120001-6', 'STK-25120245-422']);
    expect(unresolved.rows[0]?.batchNumber).toBeNull();
    expect(unresolved.summary.unresolvedConflicts).toBe(1);
    expect(unresolved.rows[0]?.uom).toBeTruthy();

    // Resolve by choosing a batch
    const resolvedBatch = processCount(samooha2026.rows, syntheticPack, settings, {
      conflictChoices: { 0: { type: 'batch', value: 'STK-25120001-6' } },
      replacedBatches: [],
    });
    expect(resolvedBatch.rows[0]?.batchNumber).toBe('STK-25120001-6');
    expect(resolvedBatch.rows[0]?.isGenerated).toBe(false);
    expect(resolvedBatch.summary.unresolvedConflicts).toBe(0);

    // Resolve by generating
    const resolvedGen = processCount(samooha2026.rows, syntheticPack, settings, {
      conflictChoices: { 0: { type: 'generate' } },
      replacedBatches: [],
    });
    expect(resolvedGen.rows[0]?.batchNumber).toBe('STK-26120001-0');
    expect(resolvedGen.rows[0]?.isGenerated).toBe(true);
    expect(resolvedGen.summary.unresolvedConflicts).toBe(0);

    // In 'all' mode, conflicts need no choice
    const allMode = processCount(samooha2026.rows, syntheticPack, { ...settings, mode: 'all' });
    expect(allMode.rows[0]?.batchNumber).toBe('STK-26120001-0');
    expect(allMode.summary.unresolvedConflicts).toBe(0);
  });
});

describe('Processing rules: padding, startNumber, bulk replace, clash, duplicateKey, UOM', () => {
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
      product: 'P1',
      description: 'Prod 1 missing locator',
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
      mode: 'keep',
      duplicateKey: 'batch',
      uom: 'fill',
    });

    // Row 2 is na -> gets STK-TEST-010, which clashes with Samooha row 3!
    expect(res.rows[2]?.batchNumber).toBe('STK-TEST-010');
    expect(res.rows[2]?.flags).toContain('na');
    expect(res.rows[2]?.flags).toContain('clash');
    expect(res.rows[2]?.uom).toBe('Piece'); // fallback by product P1
    expect(res.rows[0]?.uom).toBe('Piece');
    expect(res.rows[1]?.uom).toBe('Box');
  });

  it('supports bulk replace in keep mode and keeps numbering contiguous', () => {
    const res = processCount(
      samoohaRows,
      packRows,
      {
        stockTakeName: 'STK-BULK',
        startNumber: 1,
        padding: 2,
        mode: 'keep',
        duplicateKey: 'batch',
        uom: 'blank',
      },
      {
        conflictChoices: {},
        replacedBatches: ['B-SHARED'],
      },
    );

    expect(res.rows.map((r) => r.batchNumber)).toEqual([
      'STK-BULK-01',
      'STK-BULK-02',
      'STK-BULK-03',
    ]);
  });

  it('distinguishes duplicateKey modes (batch vs product+batch)', () => {
    const byBatch = processCount(samoohaRows, packRows, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      mode: 'keep',
      duplicateKey: 'batch',
      uom: 'blank',
    });
    expect(byBatch.summary.flagCounts.duplicateBatch).toBe(2);

    const byProdBatch = processCount(samoohaRows, packRows, {
      stockTakeName: 'STK-X',
      startNumber: 0,
      padding: 0,
      mode: 'keep',
      duplicateKey: 'product+batch',
      uom: 'blank',
    });
    expect(byProdBatch.summary.flagCounts.duplicateBatch).toBe(0);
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
      mode: 'keep',
      duplicateKey: 'batch',
      uom: 'blank',
    });

    const bytes = writeOutputWorkbook(result.rows, 'STK-25120001');
    const wb = XLSX.read(bytes, { type: 'array', cellDates: false, cellNF: true });
    expect(wb.SheetNames).toEqual(['STK-25120001']);

    const sheet = wb.Sheets['STK-25120001']!;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
    expect(matrix[0]).toEqual([...OUTPUT_HEADERS]);
    expect(matrix.length).toBe(75); // 1 header + 74 rows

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
    // 71 duplicateBatch + 1 na/zeroQty = 72 flagged rows (2 clean found rows excluded)
    expect(excMatrix.length).toBe(73);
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
    const res = processCount(samoohaRows, packRows, {
      stockTakeName: 'STK-PERF',
      startNumber: 0,
      padding: 0,
      mode: 'dup',
      duplicateKey: 'batch',
      uom: 'fill',
    });
    const elapsed = performance.now() - start;

    expect(res.rows).toHaveLength(10000);
    expect(elapsed).toBeLessThan(3000);
  });
});
