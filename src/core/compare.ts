import { resolveUnclearDate } from './dates';
import { makeLocatorProductKey } from './process';
import type {
  CompareFieldDiff,
  CompareResult,
  CompareResultKind,
  CompareRow,
  CompareTotals,
  DateOrder,
  ManualOptionalColumn,
  ManualParseResult,
  ManualRow,
  ProcessedRow,
  ProcessSettings,
} from './types';
import { exportableRows } from './writeOutput';

const ZERO_QTY_NOTE = 'Quantity is 0 in The Pack count, so the app leaves it out.';

function normalizeText(value: string | null | undefined): string {
  if (!value) return '';
  return value.trim().replace(/\s+/g, ' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function quantitiesEqualForPairing(appQty: number | null, manual: ManualRow): boolean {
  if (manual.quantityText !== null) return false;
  if (appQty === null && manual.quantity === null) return true;
  if (appQty !== null && manual.quantity !== null) return appQty === manual.quantity;
  return false;
}

function makeBatchKey(batch: string | null): string {
  return (batch ?? '').trim();
}

function makeBatchQtyKey(batch: string | null, qty: number | null): string {
  const b = makeBatchKey(batch);
  const q = qty === null ? '' : String(qty);
  return `${b}\u0000${q}`;
}

function isStkNumberDiff(
  appRow: ProcessedRow,
  manualBatch: string,
  stkRegex: RegExp | null,
): boolean {
  if (!appRow.isGenerated || !stkRegex) return false;
  if (!stkRegex.test(manualBatch)) return false;
  const samoohaBatch = (appRow.samoohaBatch ?? '').trim();
  if (samoohaBatch && manualBatch === samoohaBatch) return false;
  return true;
}

function pairGroup(
  appList: ProcessedRow[],
  manualList: ManualRow[],
  pairedManualByAppIndex: Map<number, ManualRow>,
  pairedManualIndices: Set<number>,
): void {
  if (appList.length === 1 && manualList.length === 1) {
    const appRow = appList[0]!;
    const manualRow = manualList[0]!;
    pairedManualByAppIndex.set(appRow.index, manualRow);
    pairedManualIndices.add(manualRow.index);
    return;
  }

  const usedApp = new Uint8Array(appList.length);
  const usedManual = new Uint8Array(manualList.length);

  const byBatchQty = new Map<string, number[]>();
  const byBatch = new Map<string, number[]>();

  for (let j = 0; j < manualList.length; j++) {
    const m = manualList[j]!;
    const bKey = makeBatchKey(m.batchNumber);
    let bBucket = byBatch.get(bKey);
    if (!bBucket) {
      bBucket = [];
      byBatch.set(bKey, bBucket);
    }
    bBucket.push(j);

    if (m.quantityText === null) {
      const bqKey = makeBatchQtyKey(m.batchNumber, m.quantity);
      let bqBucket = byBatchQty.get(bqKey);
      if (!bqBucket) {
        bqBucket = [];
        byBatchQty.set(bqKey, bqBucket);
      }
      bqBucket.push(j);
    }
  }

  const bqCursor = new Map<string, number>();
  const bCursor = new Map<string, number>();

  // Pass 1: same batch and same quantity
  for (let i = 0; i < appList.length; i++) {
    const appRow = appList[i]!;
    const bqKey = makeBatchQtyKey(appRow.batchNumber, appRow.quantity);
    const bucket = byBatchQty.get(bqKey);
    if (!bucket) continue;

    let pos = bqCursor.get(bqKey) ?? 0;
    while (pos < bucket.length) {
      const j = bucket[pos++]!;
      if (!usedManual[j] && quantitiesEqualForPairing(appRow.quantity, manualList[j]!)) {
        usedApp[i] = 1;
        usedManual[j] = 1;
        pairedManualByAppIndex.set(appRow.index, manualList[j]!);
        pairedManualIndices.add(manualList[j]!.index);
        break;
      }
    }
    bqCursor.set(bqKey, pos);
  }

  // Pass 2: same batch
  for (let i = 0; i < appList.length; i++) {
    if (usedApp[i]) continue;
    const appRow = appList[i]!;
    const bKey = makeBatchKey(appRow.batchNumber);
    const bucket = byBatch.get(bKey);
    if (!bucket) continue;

    let pos = bCursor.get(bKey) ?? 0;
    while (pos < bucket.length) {
      const j = bucket[pos++]!;
      if (!usedManual[j]) {
        usedApp[i] = 1;
        usedManual[j] = 1;
        pairedManualByAppIndex.set(appRow.index, manualList[j]!);
        pairedManualIndices.add(manualList[j]!.index);
        break;
      }
    }
    bCursor.set(bKey, pos);
  }

  // Pass 3: whatever is left in row order
  let j = 0;
  for (let i = 0; i < appList.length; i++) {
    if (usedApp[i]) continue;
    while (j < manualList.length && usedManual[j]) {
      j++;
    }
    if (j >= manualList.length) break;
    usedApp[i] = 1;
    usedManual[j] = 1;
    pairedManualByAppIndex.set(appList[i]!.index, manualList[j]!);
    pairedManualIndices.add(manualList[j]!.index);
    j++;
  }
}

export function compareWithManual(
  processedRows: ProcessedRow[],
  manual: ManualParseResult,
  settings: ProcessSettings,
  manualDateOrder?: DateOrder | null,
): CompareResult {
  const appRows = exportableRows(processedRows);
  const zeroQtyAppRows = processedRows.filter((r) => r.flags.includes('zeroQty'));
  const missingSet = new Set<ManualOptionalColumn>(manual.missingColumns);

  const effectiveManualOrder = manual.dateInfo?.order ?? manualDateOrder ?? null;
  const resolvedManualRows: ManualRow[] =
    effectiveManualOrder && (manual.dateInfo?.unclearCount ?? 0) > 0
      ? manual.rows.map((row) => {
          const mfg = row.mfgDate
            ? (resolveUnclearDate(row.mfgDate, effectiveManualOrder) ?? row.mfgDate)
            : null;
          const exp = row.expiryDate
            ? (resolveUnclearDate(row.expiryDate, effectiveManualOrder) ?? row.expiryDate)
            : null;
          if (mfg === row.mfgDate && exp === row.expiryDate) return row;
          return { ...row, mfgDate: mfg, expiryDate: exp };
        })
      : manual.rows;

  const prefix = settings.stockTakeName.trim().toUpperCase();
  const stkRegex = prefix ? new RegExp(`^${escapeRegExp(prefix)}-\\d+$`) : null;

  const appByKey = new Map<string, ProcessedRow[]>();
  for (const row of appRows) {
    const key = makeLocatorProductKey(row.locator, row.product);
    let list = appByKey.get(key);
    if (!list) {
      list = [];
      appByKey.set(key, list);
    }
    list.push(row);
  }

  const manualByKey = new Map<string, ManualRow[]>();
  for (const row of resolvedManualRows) {
    const key = makeLocatorProductKey(row.locator, row.product);
    let list = manualByKey.get(key);
    if (!list) {
      list = [];
      manualByKey.set(key, list);
    }
    list.push(row);
  }

  const zeroQtyAppCounts = new Map<string, number>();
  for (const row of zeroQtyAppRows) {
    const key = makeLocatorProductKey(row.locator, row.product);
    zeroQtyAppCounts.set(key, (zeroQtyAppCounts.get(key) ?? 0) + 1);
  }

  const pairedManualByAppIndex = new Map<number, ManualRow>();
  const pairedManualIndices = new Set<number>();

  for (const [key, appList] of appByKey.entries()) {
    const manualList = manualByKey.get(key);
    if (!manualList) continue;
    pairGroup(appList, manualList, pairedManualByAppIndex, pairedManualIndices);
  }

  const compareRows: CompareRow[] = [];
  let hasSharedKeys = pairedManualByAppIndex.size > 0;

  // 1. App rows in Pack order
  for (const appRow of appRows) {
    const key = makeLocatorProductKey(appRow.locator, appRow.product);
    const manualRow = pairedManualByAppIndex.get(appRow.index);

    if (!manualRow) {
      compareRows.push({
        key,
        locator: appRow.locator,
        product: appRow.product,
        manualBatch: null,
        appBatch: appRow.batchNumber,
        appBatchIsGenerated: appRow.isGenerated,
        manualQty: null,
        manualQtyText: null,
        appQty: appRow.quantity,
        results: ['onlyApp'],
        otherDiffs: [],
        manualRow: null,
        note: null,
        toCheck: true,
      });
      continue;
    }

    const results: CompareResultKind[] = [];
    const otherDiffs: CompareFieldDiff[] = [];

    const appBatch = (appRow.batchNumber ?? '').trim();
    const manualBatch = (manualRow.batchNumber ?? '').trim();
    if (appBatch !== manualBatch) {
      if (isStkNumberDiff(appRow, manualBatch, stkRegex)) {
        results.push('stkNumber');
      } else {
        results.push('batch');
      }
    }

    if (!missingSet.has('Quantity')) {
      if (!quantitiesEqualForPairing(appRow.quantity, manualRow)) {
        results.push('quantity');
      }
    }

    const otherChecks: Array<{
      column: CompareFieldDiff['column'];
      appVal: string | null;
      manualVal: string | null;
    }> = [
      { column: 'Description', appVal: appRow.description, manualVal: manualRow.description },
      { column: 'UOM', appVal: appRow.uom, manualVal: manualRow.uom },
      { column: 'Mfg Date', appVal: appRow.mfgDate, manualVal: manualRow.mfgDate },
      { column: 'Expiry Date', appVal: appRow.expiryDate, manualVal: manualRow.expiryDate },
      { column: 'Remarks', appVal: appRow.remarks, manualVal: manualRow.remarks },
    ];

    for (const check of otherChecks) {
      if (missingSet.has(check.column)) continue;
      const appNorm = normalizeText(check.appVal);
      const manualNorm = normalizeText(check.manualVal);
      if (appNorm !== manualNorm) {
        otherDiffs.push({
          column: check.column,
          manual: manualNorm || null,
          app: appNorm || null,
        });
      }
    }

    if (otherDiffs.length > 0) {
      results.push('other');
    }

    if (results.length === 0) {
      results.push('match');
    }

    const toCheck = results.some((r) => r === 'batch' || r === 'quantity' || r === 'other');

    compareRows.push({
      key,
      locator: appRow.locator,
      product: appRow.product,
      manualBatch: manualRow.batchNumber,
      appBatch: appRow.batchNumber,
      appBatchIsGenerated: appRow.isGenerated,
      manualQty: manualRow.quantity,
      manualQtyText: manualRow.quantityText,
      appQty: appRow.quantity,
      results,
      otherDiffs,
      manualRow: manualRow.sourceRow,
      note: null,
      toCheck,
    });
  }

  // 2. Unpaired manual rows in manual file order
  for (const manualRow of resolvedManualRows) {
    if (pairedManualIndices.has(manualRow.index)) continue;

    const key = makeLocatorProductKey(manualRow.locator, manualRow.product);
    const remainingZeroQty = zeroQtyAppCounts.get(key) ?? 0;

    if (remainingZeroQty > 0) {
      zeroQtyAppCounts.set(key, remainingZeroQty - 1);
      hasSharedKeys = true;

      const manualIsZeroOrEmpty =
        manualRow.quantity === 0 ||
        (manualRow.quantity === null && manualRow.quantityText === null);

      if (manualIsZeroOrEmpty) {
        compareRows.push({
          key,
          locator: manualRow.locator,
          product: manualRow.product,
          manualBatch: manualRow.batchNumber,
          appBatch: null,
          appBatchIsGenerated: false,
          manualQty: manualRow.quantity,
          manualQtyText: manualRow.quantityText,
          appQty: null,
          results: ['zeroQty'],
          otherDiffs: [],
          manualRow: manualRow.sourceRow,
          note: null,
          toCheck: false,
        });
      } else {
        compareRows.push({
          key,
          locator: manualRow.locator,
          product: manualRow.product,
          manualBatch: manualRow.batchNumber,
          appBatch: null,
          appBatchIsGenerated: false,
          manualQty: manualRow.quantity,
          manualQtyText: manualRow.quantityText,
          appQty: null,
          results: ['onlyManual'],
          otherDiffs: [],
          manualRow: manualRow.sourceRow,
          note: ZERO_QTY_NOTE,
          toCheck: true,
        });
      }
      continue;
    }

    compareRows.push({
      key,
      locator: manualRow.locator,
      product: manualRow.product,
      manualBatch: manualRow.batchNumber,
      appBatch: null,
      appBatchIsGenerated: false,
      manualQty: manualRow.quantity,
      manualQtyText: manualRow.quantityText,
      appQty: null,
      results: ['onlyManual'],
      otherDiffs: [],
      manualRow: manualRow.sourceRow,
      note: null,
      toCheck: true,
    });
  }

  const totals: CompareTotals = {
    match: 0,
    batch: 0,
    quantity: 0,
    other: 0,
    stkNumber: 0,
    onlyApp: 0,
    onlyManual: 0,
    zeroQty: 0,
    toCheck: 0,
    manualRows: manual.rowCount,
    appRows: appRows.length,
    hasSharedKeys,
  };

  for (const row of compareRows) {
    for (const res of row.results) {
      totals[res] += 1;
    }
    if (row.toCheck) {
      totals.toCheck += 1;
    }
  }

  return { rows: compareRows, totals };
}
