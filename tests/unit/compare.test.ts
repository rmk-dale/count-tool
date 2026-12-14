import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { compareWithManual } from '../../src/core/compare';
import { parseManual } from '../../src/core/parseManual';
import { parsePack } from '../../src/core/parsePack';
import { parseSamooha } from '../../src/core/parseSamooha';
import { processCount } from '../../src/core/process';
import {
  ParseError,
  type ManualParseResult,
  type PackRow,
  type ProcessSettings,
  type ProcessedRow,
} from '../../src/core/types';
import { writeOutputCsv, writeOutputWorkbook } from '../../src/core/writeOutput';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

function readFixtureBuffer(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(FIXTURES_DIR, name)));
}

function makeWorkbookBytes(
  sheets: Array<{ name: string; rows: unknown[][]; cells?: Record<string, XLSX.CellObject> }>,
): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    if (s.cells) {
      for (const [addr, cell] of Object.entries(s.cells)) {
        ws[addr] = cell;
      }
    }
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  const raw = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}

const DEFAULT_SETTINGS: ProcessSettings = {
  stockTakeName: 'STK-25120001',
  startNumber: 0,
  padding: 0,
  uom: 'blank',
};

describe('Compare §8 totals on 2025 fixtures', () => {
  const samooha = parseSamooha(readFixtureBuffer('samooha-STK-25120001.xlsx'));
  const pack = parsePack(readFixtureBuffer('pack-STK-25120001.xlsx'));
  const manual = parseManual(readFixtureBuffer('manual-STK-25120001.xlsx'));

  it('matches §8 totals for default scenario', () => {
    const processed = processCount(samooha.rows, pack.rows, DEFAULT_SETTINGS, {});
    const cmp = compareWithManual(processed.rows, manual, DEFAULT_SETTINGS);

    expect(cmp.totals).toEqual({
      match: 2,
      batch: 71,
      quantity: 1,
      other: 0,
      stkNumber: 0,
      onlyApp: 0,
      onlyManual: 0,
      zeroQty: 0,
      toCheck: 71,
      manualRows: 73,
      appRows: 73,
      hasSharedKeys: true,
    });
  });

  it('matches §8 totals for replace batch PUI-000001495', () => {
    const processed = processCount(samooha.rows, pack.rows, DEFAULT_SETTINGS, {
      bulkReplaced: ['PUI-000001495'],
    });
    const cmp = compareWithManual(processed.rows, manual, DEFAULT_SETTINGS);

    expect(cmp.totals).toEqual({
      match: 72,
      batch: 0,
      quantity: 1,
      other: 0,
      stkNumber: 0,
      onlyApp: 0,
      onlyManual: 0,
      zeroQty: 0,
      toCheck: 1,
      manualRows: 73,
      appRows: 73,
      hasSharedKeys: true,
    });

    const toCheckRows = cmp.rows.filter((r) => r.toCheck);
    expect(toCheckRows).toHaveLength(1);
    expect(toCheckRows[0]!.locator).toBe('OB1-A07');
    expect(toCheckRows[0]!.product).toBe('HMM11136WHT0M');
    expect(toCheckRows[0]!.manualQty).toBe(2);
    expect(toCheckRows[0]!.appQty).toBe(4);
  });

  it('matches §8 totals for replace all', () => {
    const processed = processCount(samooha.rows, pack.rows, DEFAULT_SETTINGS, {
      replaceAll: true,
    });
    const cmp = compareWithManual(processed.rows, manual, DEFAULT_SETTINGS);

    expect(cmp.totals).toEqual({
      match: 54,
      batch: 2,
      quantity: 1,
      other: 0,
      stkNumber: 16,
      onlyApp: 0,
      onlyManual: 0,
      zeroQty: 0,
      toCheck: 3,
      manualRows: 73,
      appRows: 73,
      hasSharedKeys: true,
    });
  });
});

describe('parseManual (§4.1)', () => {
  it('finds header on a second sheet and ignores extra Check column', () => {
    const bytes = makeWorkbookBytes([
      { name: 'Notes', rows: [['Summary'], ['Prepared by team']] },
      {
        name: 'Count',
        rows: [
          ['Title row'],
          ['Locator', 'Product', 'Batch Number', 'Quantity', 'Check'],
          ['OB1-A01', 'PROD-1', 'B-100', 5, 'Unique'],
        ],
      },
    ]);

    const parsed = parseManual(bytes);
    expect(parsed.sheetName).toBe('Count');
    expect(parsed.rowCount).toBe(1);
    expect(parsed.rows[0]).toMatchObject({
      sourceRow: 3,
      locator: 'OB1-A01',
      product: 'PROD-1',
      batchNumber: 'B-100',
      quantity: 5,
    });
    expect(parsed.missingColumns).toEqual([
      'Description',
      'UOM',
      'Mfg Date',
      'Expiry Date',
      'Remarks',
    ]);
  });

  it('throws missing header error when no sheet has Locator, Product, and Batch Number', () => {
    const samoohaBytes = readFixtureBuffer('samooha-STK-25120001.xlsx');
    expect(() => parseManual(samoohaBytes)).toThrowError(ParseError);
    expect(() => parseManual(samoohaBytes)).toThrow(
      'No header row with "Locator", "Product" and "Batch Number" found — is this the finished manual file?',
    );
  });

  it('throws error when header exists but there are no count rows', () => {
    const bytes = makeWorkbookBytes([
      { name: 'Sheet1', rows: [['Locator', 'Product', 'Batch Number']] },
    ]);
    expect(() => parseManual(bytes)).toThrow('The manual file has a header but no count rows.');
  });

  it('sets allBatchesEmpty when every Batch Number is empty', () => {
    const bytes = makeWorkbookBytes([
      {
        name: 'Sheet1',
        rows: [
          ['Locator', 'Product', 'Batch Number', 'Quantity'],
          ['OB1-A01', 'PROD-1', '', 5],
          ['OB1-A02', 'PROD-2', null, 3],
        ],
      },
    ]);
    const parsed = parseManual(bytes);
    expect(parsed.allBatchesEmpty).toBe(true);
  });

  it('reads error cells (#N/A) using displayed text instead of numeric 42', () => {
    const bytes = makeWorkbookBytes([
      {
        name: 'Sheet1',
        rows: [
          ['Locator', 'Product', 'Batch Number', 'Quantity'],
          ['OB1-A01', 'PROD-1', '', ''],
        ],
        cells: {
          C2: { t: 'e', v: 42, w: '#N/A' },
          D2: { t: 'e', v: 42, w: '#N/A' },
        },
      },
    ]);

    const parsed = parseManual(bytes);
    expect(parsed.rows[0]!.batchNumber).toBe('#N/A');
    expect(parsed.rows[0]!.quantity).toBeNull();
    expect(parsed.rows[0]!.quantityText).toBe('#N/A');
  });

  it('keeps non-numeric quantity text and parses thousands separators', () => {
    const bytes = makeWorkbookBytes([
      {
        name: 'Sheet1',
        rows: [
          ['Locator', 'Product', 'Batch Number', 'Quantity'],
          ['OB1-A01', 'PROD-1', 'B-1', '1,250'],
          ['OB1-A02', 'PROD-2', 'B-2', 'check'],
        ],
      },
    ]);
    const parsed = parseManual(bytes);
    expect(parsed.rows[0]!.quantity).toBe(1250);
    expect(parsed.rows[0]!.quantityText).toBeNull();
    expect(parsed.rows[1]!.quantity).toBeNull();
    expect(parsed.rows[1]!.quantityText).toBe('check');
  });

  it('decodes UTF-8 CSV (with BOM) and Windows-1252 CSV, preserving leading zeros', () => {
    const utf8Csv = '\uFEFFLocator,Product,Description,Batch Number,Quantity\nOB1-A01,00123,Café,00456,10\n';
    const utf8Bytes = new TextEncoder().encode(utf8Csv);
    const parsedUtf8 = parseManual(utf8Bytes);
    expect(parsedUtf8.rows[0]!.product).toBe('00123');
    expect(parsedUtf8.rows[0]!.description).toBe('Café');
    expect(parsedUtf8.rows[0]!.batchNumber).toBe('00456');

    // Windows-1252 bytes: "Caf\xe9" (0xE9 = é in Windows-1252, invalid UTF-8)
    const prefix = new TextEncoder().encode('Locator,Product,Description,Batch Number,Quantity\nOB1-A01,00123,Caf');
    const suffix = new TextEncoder().encode(',00456,10\n');
    const win1252Bytes = new Uint8Array(prefix.length + 1 + suffix.length);
    win1252Bytes.set(prefix, 0);
    win1252Bytes[prefix.length] = 0xe9;
    win1252Bytes.set(suffix, prefix.length + 1);

    const parsedWin = parseManual(win1252Bytes);
    expect(parsedWin.rows[0]!.description).toBe('Café');
    expect(parsedWin.rows[0]!.product).toBe('00123');
    expect(parsedWin.rows[0]!.batchNumber).toBe('00456');
  });
});

describe('compareWithManual pairing and rules (§5.10)', () => {
  function makeAppRow(overrides: Partial<ProcessedRow>): ProcessedRow {
    return {
      index: 0,
      locator: 'OB1-A01',
      product: 'PROD-1',
      description: 'Item',
      uom: 'Piece',
      quantity: 5,
      batchNumber: 'B-1',
      isGenerated: false,
      samoohaBatch: 'B-1',
      mfgDate: null,
      expiryDate: null,
      remarks: null,
      flags: ['found'],
      ...overrides,
    };
  }

  function makeManual(rows: Partial<ManualParseResult['rows'][number]>[]): ManualParseResult {
    return {
      sheetName: 'Sheet1',
      rowCount: rows.length,
      missingColumns: [],
      allBatchesEmpty: false,
      rows: rows.map((r, idx) => ({
        index: idx,
        sourceRow: idx + 2,
        locator: 'OB1-A01',
        product: 'PROD-1',
        description: 'Item',
        uom: 'Piece',
        quantity: 5,
        quantityText: null,
        batchNumber: 'B-1',
        mfgDate: null,
        expiryDate: null,
        remarks: null,
        ...r,
      })),
    };
  }

  it('pairs shuffled rows and normalizes locator/product case and spacing', () => {
    const appRows = [
      makeAppRow({ index: 0, locator: 'OB1-A01', product: 'PROD-1', batchNumber: 'B-1' }),
      makeAppRow({ index: 1, locator: 'OB1-A02', product: 'PROD-2', batchNumber: 'B-2' }),
    ];
    const manual = makeManual([
      { locator: ' ob1-a02 ', product: 'prod-2', batchNumber: 'B-2' },
      { locator: 'OB1-A01', product: '  PROD-1  ', batchNumber: 'B-1' },
    ]);

    const cmp = compareWithManual(appRows, manual, DEFAULT_SETTINGS);
    expect(cmp.totals.match).toBe(2);
    expect(cmp.totals.toCheck).toBe(0);
  });

  it('pairs repeated keys through all three passes', () => {
    const appRows = [
      makeAppRow({ index: 0, batchNumber: 'B-1', quantity: 10 }), // matches manual[2] in pass 1 (batch+qty)
      makeAppRow({ index: 1, batchNumber: 'B-1', quantity: 20 }), // matches manual[1] in pass 2 (batch)
      makeAppRow({ index: 2, batchNumber: 'B-2', quantity: 30 }), // matches manual[0] in pass 3 (leftover)
    ];
    const manual = makeManual([
      { batchNumber: 'B-9', quantity: 99 }, // index 0
      { batchNumber: 'B-1', quantity: 99 }, // index 1
      { batchNumber: 'B-1', quantity: 10 }, // index 2
    ]);

    const cmp = compareWithManual(appRows, manual, DEFAULT_SETTINGS);
    expect(cmp.rows[0]!.results).toEqual(['match']);
    expect(cmp.rows[0]!.manualRow).toBe(4); // sourceRow of manual[2]
    expect(cmp.rows[1]!.results).toEqual(['quantity']);
    expect(cmp.rows[1]!.manualRow).toBe(3); // sourceRow of manual[1]
    expect(cmp.rows[2]!.results).toEqual(['batch', 'quantity']);
    expect(cmp.rows[2]!.manualRow).toBe(2); // sourceRow of manual[0]
  });

  it('distinguishes stkNumber from batch according to all 3 rules', () => {
    const appRows = [
      // 1. Normal stkNumber (different padding too)
      makeAppRow({
        index: 0,
        product: 'P1',
        batchNumber: 'STK-25120001-0',
        isGenerated: true,
        samoohaBatch: null,
      }),
      // 2. Different prefix -> batch
      makeAppRow({
        index: 1,
        product: 'P2',
        batchNumber: 'STK-25120001-1',
        isGenerated: true,
        samoohaBatch: null,
      }),
      // 3. Manual batch equals samoohaBatch -> batch
      makeAppRow({
        index: 2,
        product: 'P3',
        batchNumber: 'STK-25120001-2',
        isGenerated: true,
        samoohaBatch: 'STK-25120001-99',
      }),
      // 4. App batch not generated -> batch
      makeAppRow({
        index: 3,
        product: 'P4',
        batchNumber: 'PUI-1',
        isGenerated: false,
        samoohaBatch: 'PUI-1',
      }),
    ];

    const manual = makeManual([
      { product: 'P1', batchNumber: 'STK-25120001-005' },
      { product: 'P2', batchNumber: 'OTHER-5' },
      { product: 'P3', batchNumber: 'STK-25120001-99' },
      { product: 'P4', batchNumber: 'STK-25120001-10' },
    ]);

    const cmp = compareWithManual(appRows, manual, DEFAULT_SETTINGS);
    expect(cmp.rows[0]!.results).toEqual(['stkNumber']);
    expect(cmp.rows[1]!.results).toEqual(['batch']);
    expect(cmp.rows[2]!.results).toEqual(['batch']);
    expect(cmp.rows[3]!.results).toEqual(['batch']);
    expect(cmp.totals.stkNumber).toBe(1);
    expect(cmp.totals.batch).toBe(3);
    expect(cmp.totals.toCheck).toBe(3);
  });

  it('handles onlyApp, onlyManual, onlyManual with zero-qty note, and zeroQty', () => {
    const appRows = [
      makeAppRow({ index: 0, product: 'ONLY-APP' }),
      makeAppRow({
        index: 1,
        product: 'ZERO-BOTH',
        quantity: 0,
        batchNumber: null,
        flags: ['na', 'zeroQty'],
      }),
      makeAppRow({
        index: 2,
        product: 'ZERO-APP-ONLY',
        quantity: 0,
        batchNumber: null,
        flags: ['na', 'zeroQty'],
      }),
    ];
    const manual = makeManual([
      { product: 'ZERO-BOTH', quantity: 0, batchNumber: null },
      { product: 'ZERO-APP-ONLY', quantity: 4, batchNumber: 'B-1' },
      { product: 'ONLY-MANUAL', quantity: 3, batchNumber: 'B-2' },
    ]);

    const cmp = compareWithManual(appRows, manual, DEFAULT_SETTINGS);
    expect(cmp.rows.map((r) => ({ product: r.product, results: r.results, note: r.note }))).toEqual([
      { product: 'ONLY-APP', results: ['onlyApp'], note: null },
      { product: 'ZERO-BOTH', results: ['zeroQty'], note: null },
      {
        product: 'ZERO-APP-ONLY',
        results: ['onlyManual'],
        note: 'Quantity is 0 in The Pack count, so the app leaves it out.',
      },
      { product: 'ONLY-MANUAL', results: ['onlyManual'], note: null },
    ]);
    expect(cmp.totals.onlyApp).toBe(1);
    expect(cmp.totals.onlyManual).toBe(2);
    expect(cmp.totals.zeroQty).toBe(1);
    expect(cmp.totals.toCheck).toBe(3);
  });

  it('counts a row with two differences once in toCheck', () => {
    const appRows = [makeAppRow({ index: 0, batchNumber: 'B-1', quantity: 5 })];
    const manual = makeManual([{ batchNumber: 'B-2', quantity: 9 }]);
    const cmp = compareWithManual(appRows, manual, DEFAULT_SETTINGS);
    expect(cmp.rows[0]!.results).toEqual(['batch', 'quantity']);
    expect(cmp.totals.batch).toBe(1);
    expect(cmp.totals.quantity).toBe(1);
    expect(cmp.totals.toCheck).toBe(1);
  });

  it('round-trips writeOutputWorkbook and writeOutputCsv with accents, commas, quotes, and leading zeros', () => {
    const packRows: PackRow[] = [
      {
        index: 0,
        sourceRow: 2,
        locator: 'OB1-A01',
        product: '00123',
        description: 'Café, "Special"',
        uom: 'Piece',
        quantity: 12,
        mfgDate: '2025-12-01',
        expiryDate: '2027-12-01',
        remarks: 'Line 1',
      },
      {
        index: 1,
        sourceRow: 3,
        locator: 'OB1-A02',
        product: '00456',
        description: 'Zero item',
        uom: 'Piece',
        quantity: 0,
        mfgDate: null,
        expiryDate: null,
        remarks: null,
      },
    ];

    const processed = processCount([], packRows, DEFAULT_SETTINGS, {});
    const xlsxBytes = writeOutputWorkbook(processed.rows, DEFAULT_SETTINGS.stockTakeName);
    const csvBytes = writeOutputCsv(processed.rows);

    const cmpXlsx = compareWithManual(processed.rows, parseManual(xlsxBytes), DEFAULT_SETTINGS);
    expect(cmpXlsx.totals.toCheck).toBe(0);
    expect(cmpXlsx.totals.match).toBe(1);

    const cmpCsv = compareWithManual(processed.rows, parseManual(csvBytes), DEFAULT_SETTINGS);
    expect(cmpCsv.totals.toCheck).toBe(0);
    expect(cmpCsv.totals.match).toBe(1);
  });

  it('compares 10,000 rows in under 1 second', () => {
    const appRows: ProcessedRow[] = [];
    const manualRows: Partial<ManualParseResult['rows'][number]>[] = [];
    for (let i = 0; i < 10_000; i++) {
      const loc = `LOC-${Math.floor(i / 50)}`;
      const prod = `PROD-${i}`;
      appRows.push(
        makeAppRow({
          index: i,
          locator: loc,
          product: prod,
          batchNumber: `STK-25120001-${i}`,
          isGenerated: true,
          samoohaBatch: null,
        }),
      );
      manualRows.push({
        locator: loc,
        product: prod,
        batchNumber: `STK-25120001-${i}`,
      });
    }
    const manual = makeManual(manualRows);

    const start = performance.now();
    const cmp = compareWithManual(appRows, manual, DEFAULT_SETTINGS);
    const elapsed = performance.now() - start;

    expect(cmp.totals.match).toBe(10_000);
    expect(cmp.totals.toCheck).toBe(0);
    expect(elapsed).toBeLessThan(1000);
  });
});
