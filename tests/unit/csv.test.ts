import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseManual } from '../../src/core/parseManual';
import { parsePack } from '../../src/core/parsePack';
import { parseSamooha } from '../../src/core/parseSamooha';
import { processCount } from '../../src/core/process';
import { writeOutputCsv, writeOutputWorkbook } from '../../src/core/writeOutput';

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function encodeUtf8Bom(text: string): Uint8Array {
  const body = encodeUtf8(text);
  const out = new Uint8Array(3 + body.length);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(body, 3);
  return out;
}

function encodeWin1252(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0xff) {
      bytes[i] = code;
    } else {
      throw new Error(`Unsupported Win-1252 char code: ${code}`);
    }
  }
  return bytes;
}

describe('CSV plain-text parsing (§4.2)', () => {
  it('keeps 00123, 1E5, Café (UTF-8 without BOM) and reads 31/12/2025 as 2025-12-31', () => {
    const csv = [
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
      'OB1-A01,00123,Café Latte,Piece,10,,31/12/2025,05/12/2025,1E5',
    ].join('\n');

    const result = parsePack(encodeUtf8(csv));
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0]!;
    expect(row.product).toBe('00123');
    expect(row.description).toBe('Café Latte');
    expect(row.remarks).toBe('1E5');
    expect(row.mfgDate).toBe('2025-12-31');
    expect(row.expiryDate).toBe('2025-12-05');
  });

  it('preserves 00123, 1E5, 0.50, 1-2, TRUE, #N/A and +639171234567 in Product and Remarks', () => {
    const values = ['00123', '1E5', '0.50', '1-2', 'TRUE', '#N/A', '+639171234567'];
    const lines = [
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
      ...values.map((v, i) => `OB1-A0${i + 1},${v},Item ${i},Piece,1,,,,${v}`),
    ];

    const parsed = parsePack(encodeUtf8(lines.join('\n')));
    expect(parsed.rows).toHaveLength(values.length);
    for (let i = 0; i < values.length; i++) {
      expect(parsed.rows[i]!.product).toBe(values[i]);
      expect(parsed.rows[i]!.remarks).toBe(values[i]);
    }
  });

  it('matches Pack product 00123 with Samooha 00123, gets PUI-1, and keeps 00123 in both downloads', () => {
    const samoohaCsv = [
      'Date : 31-Dec-2025,Document # : STK-25120001,,,,,,,',
      'Part Number,Product Name,Batch Number,Mfg Date,,Expiry Date,UOM,,,',
      'OB1-A01,,,,,,,,,',
      '00123,Sample Item,PUI-1,01-Jan-2025,,01-Jan-2026,Piece,,,',
    ].join('\n');

    const packCsv = [
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
      'OB1-A01,00123,Sample Item,Piece,5,,01-Jan-2025,01-Jan-2026,',
    ].join('\n');

    const samooha = parseSamooha(encodeUtf8(samoohaCsv));
    const pack = parsePack(encodeUtf8(packCsv));
    const processed = processCount(
      samooha.rows,
      pack.rows,
      { stockTakeName: 'STK-25120001', startNumber: 0, padding: 0, uom: 'blank' },
      {},
      pack.dateInfo,
    );

    expect(processed.rows[0]!.batchNumber).toBe('PUI-1');
    expect(processed.rows[0]!.flags).toContain('found');

    const xlsxBytes = writeOutputWorkbook(processed.rows, 'STK-25120001');
    const reopened = parseManual(xlsxBytes);
    expect(reopened.rows[0]!.product).toBe('00123');
    expect(reopened.rows[0]!.batchNumber).toBe('PUI-1');

    const csvBytes = writeOutputCsv(processed.rows);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    expect(csvText).toContain('OB1-A01,00123,Sample Item,Piece,5,PUI-1,');
  });

  it.each([
    ['UTF-8 without BOM', encodeUtf8],
    ['UTF-8 with BOM', encodeUtf8Bom],
    ['Windows-1252', encodeWin1252],
  ])('decodes Café from %s in all three parsers', (_label, encode) => {
    const samoohaCsv = [
      'Part Number,Product Name,Batch Number',
      'OB1-A01,,',
      'SKU-1,Café Roast,B-01',
    ].join('\n');
    const packCsv = [
      'Locator,Product,Description,Quantity',
      'OB1-A01,SKU-1,Café Roast,4',
    ].join('\n');
    const manualCsv = [
      'Locator,Product,Description,Quantity,Batch Number',
      'OB1-A01,SKU-1,Café Roast,4,B-01',
    ].join('\n');

    expect(parseSamooha(encode(samoohaCsv)).rows[0]!.name).toBe('Café Roast');
    expect(parsePack(encode(packCsv)).rows[0]!.description).toBe('Café Roast');
    expect(parseManual(encode(manualCsv)).rows[0]!.description).toBe('Café Roast');
  });

  it('parses numeric quantities (10, "1,250", -3, 2.5, 1e3) and returns null for empty or non-numeric text', () => {
    const csv = [
      'Locator,Product,Description,Quantity',
      'OB1-A01,P1,Item 1,10',
      'OB1-A01,P2,Item 2,"1,250"',
      'OB1-A01,P3,Item 3,-3',
      'OB1-A01,P4,Item 4,2.5',
      'OB1-A01,P5,Item 5,1e3',
      'OB1-A01,P6,Item 6,',
      'OB1-A01,P7,Item 7,10 pcs',
      'OB1-A01,P8,Item 8,$5',
      'OB1-A01,P9,Item 9,5%',
      'OB1-A01,P10,Item 10,(5)',
    ].join('\n');

    const parsed = parsePack(encodeUtf8(csv));
    expect(parsed.rows.map((r) => r.quantity)).toEqual([
      10,
      1250,
      -3,
      2.5,
      1000,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('handles comma, semicolon, tab, sep=; first line, CRLF, and quoted commas/quotes/newlines', () => {
    const commaCsv = [
      'Locator,Product,Description,Quantity,Remarks',
      'OB1-A01,P1,"Item, ""Special""\nLine 2",3,"Note, 1"',
    ].join('\r\n');
    const commaParsed = parsePack(encodeUtf8(commaCsv));
    expect(commaParsed.rows[0]!.description).toBe('Item, "Special"\nLine 2');
    expect(commaParsed.rows[0]!.remarks).toBe('Note, 1');

    const semiCsv = [
      'sep=;',
      'Locator;Product;Description;Quantity',
      'OB1-A01;00123;Semicolon Item;7',
    ].join('\r\n');
    const semiParsed = parsePack(encodeUtf8(semiCsv));
    expect(semiParsed.rows[0]!.product).toBe('00123');
    expect(semiParsed.rows[0]!.quantity).toBe(7);

    const tabCsv = [
      'Locator\tProduct\tDescription\tQuantity',
      'OB1-A01\t00456\tTab Item\t9',
    ].join('\r\n');
    const tabParsed = parsePack(encodeUtf8(tabCsv));
    expect(tabParsed.rows[0]!.product).toBe('00456');
    expect(tabParsed.rows[0]!.quantity).toBe(9);
  });

  it('opens an .xlsx file even if named .csv, and Samooha CSV keeps batch 00777', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Locator', 'Product', 'Description', 'Quantity'],
      ['OB1-A01', '00123', 'Binary Xlsx', 5],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

    const parsedPack = parsePack(xlsxBytes);
    expect(parsedPack.rows[0]!.product).toBe('00123');

    const samoohaCsv = [
      'Part Number,Product Name,Batch Number',
      'OB1-A01,,',
      'P-1,Widget,00777',
    ].join('\n');
    const parsedSamooha = parseSamooha(encodeUtf8(samoohaCsv));
    expect(parsedSamooha.rows[0]!.batch).toBe('00777');
  });
});

describe('CSV Excel text cells (§4.2 rule 8)', () => {
  it('reads ="00123" and CSV-quoted "=""00123""" as 00123 in all three parsers', () => {
    const packCsv = [
      'Locator,Product,Description,Quantity',
      'OB1-A01,="00123",Plain wrapper,5',
      'OB1-A02,"=""00123""",Quoted wrapper,6',
    ].join('\n');
    const pack = parsePack(encodeUtf8(packCsv));
    expect(pack.rows.map((r) => r.product)).toEqual(['00123', '00123']);

    const samoohaCsv = [
      'Part Number,Product Name,Batch Number',
      'OB1-A01,,',
      '="00123",Plain wrapper,B-1',
      '"=""00123""",Quoted wrapper,B-2',
    ].join('\n');
    const samooha = parseSamooha(encodeUtf8(samoohaCsv));
    expect(samooha.rows.map((r) => r.product)).toEqual(['00123', '00123']);

    const manualCsv = [
      'Locator,Product,Description,Quantity,Batch Number',
      'OB1-A01,="00123",Plain wrapper,5,B-1',
      'OB1-A02,"=""00123""",Quoted wrapper,6,B-2',
    ].join('\n');
    const manual = parseManual(encodeUtf8(manualCsv));
    expect(manual.rows.map((r) => r.product)).toEqual(['00123', '00123']);
  });

  it('matches Pack ="00123" with Samooha 00123, gets its batch, and downloads 00123 in .xlsx and .csv', () => {
    const samoohaCsv = [
      'Date : 31-Dec-2025,Document # : STK-25120001,,,,,,,',
      'Part Number,Product Name,Batch Number,Mfg Date,,Expiry Date,UOM,,,',
      'OB1-A01,,,,,,,,,',
      '00123,Sample Item,PUI-1,01-Jan-2025,,01-Jan-2026,Piece,,,',
    ].join('\n');

    const packCsv = [
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
      'OB1-A01,="00123",Sample Item,Piece,5,,01-Jan-2025,01-Jan-2026,',
    ].join('\n');

    const samooha = parseSamooha(encodeUtf8(samoohaCsv));
    const pack = parsePack(encodeUtf8(packCsv));
    const processed = processCount(
      samooha.rows,
      pack.rows,
      { stockTakeName: 'STK-25120001', startNumber: 0, padding: 0, uom: 'blank' },
      {},
      pack.dateInfo,
    );

    expect(processed.rows[0]!.product).toBe('00123');
    expect(processed.rows[0]!.batchNumber).toBe('PUI-1');
    expect(processed.rows[0]!.flags).toContain('found');

    const xlsxBytes = writeOutputWorkbook(processed.rows, 'STK-25120001');
    const reopened = parseManual(xlsxBytes);
    expect(reopened.rows[0]!.product).toBe('00123');
    expect(reopened.rows[0]!.batchNumber).toBe('PUI-1');

    const csvBytes = writeOutputCsv(processed.rows);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    expect(csvText).toContain('OB1-A01,00123,Sample Item,Piece,5,PUI-1,');
  });

  it('unwraps headers, quantity ="10", and dates ="31/12/2025" as day-first evidence', () => {
    const packCsv = [
      '="Locator",="Product",="Description",="Quantity",="Mfg Date",="Expiry Date"',
      'OB1-A01,="00123",Item,="10",="31/12/2025",="05/12/2025"',
    ].join('\n');

    const pack = parsePack(encodeUtf8(packCsv));
    expect(pack.rows).toHaveLength(1);
    const row = pack.rows[0]!;
    expect(row.product).toBe('00123');
    expect(row.quantity).toBe(10);
    expect(pack.dateInfo.order).toBe('dmy');
    expect(pack.dateInfo.evidence).toBe('31/12/2025');
    expect(row.mfgDate).toBe('2025-12-31');
    expect(row.expiryDate).toBe('2025-12-05');
  });

  it('unwraps ="5"" pipe" to 5" pipe, ="" to empty, and ignores surrounding spaces', () => {
    const packCsv = [
      'Locator,Product,Description,Quantity,Remarks',
      'OB1-A01,  ="00123"  ,"=""5"""" pipe""",="10",=""',
    ].join('\n');
    const pack = parsePack(encodeUtf8(packCsv));
    expect(pack.rows[0]!.product).toBe('00123');
    expect(pack.rows[0]!.description).toBe('5" pipe');
    expect(pack.rows[0]!.remarks).toBeNull();

    const samoohaCsv = [
      'Part Number,Product Name,Batch Number',
      'OB1-A01,,',
      '  ="00123"  ,"=""5"""" pipe""",=""',
    ].join('\n');
    const samooha = parseSamooha(encodeUtf8(samoohaCsv));
    expect(samooha.rows[0]!.product).toBe('00123');
    expect(samooha.rows[0]!.name).toBe('5" pipe');
    expect(samooha.rows[0]!.batch).toBe('');

    const manualCsv = [
      'Locator,Product,Description,Quantity,Batch Number,Remarks',
      'OB1-A01,  ="00123"  ,"=""5"""" pipe""",="10",B-1,=""',
    ].join('\n');
    const manual = parseManual(encodeUtf8(manualCsv));
    expect(manual.rows[0]!.product).toBe('00123');
    expect(manual.rows[0]!.description).toBe('5" pipe');
    expect(manual.rows[0]!.remarks).toBeNull();
  });

  it('leaves =1+1, =A1, ="A"&"B", and ="00123 as written', () => {
    const packCsv = [
      'Locator,Product,Description,Quantity,Remarks',
      'OB1-A01,P1,Item 1,1,=1+1',
      'OB1-A02,P2,Item 2,1,=A1',
      'OB1-A03,P3,Item 3,1,"=""A""&""B"""',
      'OB1-A04,P4,Item 4,1,"=""00123"',
    ].join('\n');

    const pack = parsePack(encodeUtf8(packCsv));
    expect(pack.rows.map((r) => r.remarks)).toEqual([
      '=1+1',
      '=A1',
      '="A"&"B"',
      '="00123',
    ]);
  });

  it('keeps a text cell ="00123" in an .xlsx file as written', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Locator', 'Product', 'Description', 'Quantity'],
      ['OB1-A01', '="00123"', 'Excel Text Cell', 5],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

    const parsedPack = parsePack(xlsxBytes);
    expect(parsedPack.rows[0]!.product).toBe('="00123"');
  });
});
