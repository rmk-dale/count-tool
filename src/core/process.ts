import { classifyTextDate, isValidIsoDate, resolveUnclearDate } from './dates';
import type {
  DateInfo,
  DateIssue,
  DateOrder,
  PackRow,
  PaddingOption,
  ProcessedRow,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
  RowFlag,
  SamoohaRow,
} from './types';

export function normalizeKeyPart(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

export function makeLocatorProductKey(locator: string, product: string): string {
  return `${normalizeKeyPart(locator)}|${normalizeKeyPart(product)}`;
}

function makeDuplicateKey(locator: string, product: string, trimmedBatch: string): string {
  return `${makeLocatorProductKey(locator, product)}|${trimmedBatch}`;
}

export function formatGeneratedBatch(
  stockTakeName: string,
  counter: number,
  padding: PaddingOption,
): string {
  const prefix = stockTakeName.trim().toUpperCase();
  const numStr = padding > 0 ? String(counter).padStart(padding, '0') : String(counter);
  return `${prefix}-${numStr}`;
}

export interface SamoohaIndex {
  batchesByKey: Map<string, string[]>;
  uomByKey: Map<string, string>;
  uomByProduct: Map<string, string>;
  allBatchesNormalized: Set<string>;
}

export function buildSamoohaIndex(samoohaRows: SamoohaRow[]): SamoohaIndex {
  const batchesByKey = new Map<string, string[]>();
  const seenBatchPerKey = new Map<string, Set<string>>();
  const uomByKey = new Map<string, string>();
  const uomByProduct = new Map<string, string>();
  const allBatchesNormalized = new Set<string>();

  for (const row of samoohaRows) {
    const key = makeLocatorProductKey(row.locator, row.product);
    const prodKey = normalizeKeyPart(row.product);

    const uom = row.uom.trim();
    if (uom) {
      if (!uomByKey.has(key)) uomByKey.set(key, uom);
      if (!uomByProduct.has(prodKey)) uomByProduct.set(prodKey, uom);
    }

    const batch = row.batch.trim();
    if (!batch) continue;

    const normBatch = normalizeKeyPart(batch);
    allBatchesNormalized.add(normBatch);

    let seen = seenBatchPerKey.get(key);
    if (!seen) {
      seen = new Set<string>();
      seenBatchPerKey.set(key, seen);
    }
    if (!seen.has(normBatch)) {
      seen.add(normBatch);
      let list = batchesByKey.get(key);
      if (!list) {
        list = [];
        batchesByKey.set(key, list);
      }
      list.push(batch);
    }
  }

  return { batchesByKey, uomByKey, uomByProduct, allBatchesNormalized };
}

export const EMPTY_OVERRIDES: ProcessOverrides = {
  fixDuplicates: false,
  replaceAll: false,
  bulkReplaced: [],
};

function resolveRowDate(
  raw: string | null,
  column: 'Mfg Date' | 'Expiry Date',
  effectiveOrder: DateOrder | null,
  isMixed: boolean,
  isZeroQty: boolean,
  issues: DateIssue[],
): string | null {
  if (!raw) return null;
  if (isValidIsoDate(raw)) return raw;

  const c = classifyTextDate(raw);
  if (c.kind === 'clear') {
    return c.iso;
  }
  if (c.kind === 'unclear') {
    if (effectiveOrder !== null) {
      const resolved = resolveUnclearDate(raw, effectiveOrder);
      if (!isZeroQty && isMixed) {
        issues.push({ column, originalText: raw, resolvedDate: resolved });
      }
      return resolved ?? raw;
    }
    if (!isZeroQty) {
      issues.push({ column, originalText: raw, resolvedDate: null });
    }
    return raw;
  }

  // Invalid date text
  if (!isZeroQty) {
    issues.push({ column, originalText: raw, resolvedDate: null });
  }
  return raw;
}

export function processCount(
  samoohaRows: SamoohaRow[],
  packRows: PackRow[],
  settings: ProcessSettings,
  overrides: Partial<ProcessOverrides> = EMPTY_OVERRIDES,
  dateInfo?: DateInfo,
): ProcessResult {
  const fixDuplicates = overrides.fixDuplicates ?? false;
  const replaceAll = overrides.replaceAll ?? false;
  const bulkReplaced = overrides.bulkReplaced ?? [];

  const index = buildSamoohaIndex(samoohaRows);

  // Count Locator + Product occurrences in Pack for duplicateRow flag (§5.6)
  const packKeyCounts = new Map<string, number>();
  for (const row of packRows) {
    const key = makeLocatorProductKey(row.locator, row.product);
    packKeyCounts.set(key, (packKeyCounts.get(key) ?? 0) + 1);
  }

  // Pass 1: Per-row resolution (§5.2), before dup/all replacements
  interface IntermediateRow {
    packRow: PackRow;
    key: string;
    baseFlag: 'found' | 'na';
    resolvedBatch: string | null;
    hasMultipleBatches: boolean;
    isZeroQty: boolean;
    isDuplicateRow: boolean;
  }

  const intermediate: IntermediateRow[] = packRows.map((packRow) => {
    const key = makeLocatorProductKey(packRow.locator, packRow.product);
    // §5.1: only the exact Locator + Product pair matches; a batch is never taken
    // from another locator. 2+ distinct batches for the pair → the first one listed
    // in the Samooha file is used (§5.2), no user choice needed.
    const options = index.batchesByKey.get(key) ?? [];

    const baseFlag: 'found' | 'na' = options.length > 0 ? 'found' : 'na';
    const resolvedBatch: string | null = options[0] ?? null;
    const hasMultipleBatches = options.length >= 2;

    const isZeroQty =
      packRow.quantity === null || packRow.quantity === 0 || Number.isNaN(packRow.quantity);
    const isDuplicateRow = (packKeyCounts.get(key) ?? 0) >= 2;

    return {
      packRow,
      key,
      baseFlag,
      resolvedBatch,
      hasMultipleBatches,
      isZeroQty,
      isDuplicateRow,
    };
  });

  const bulkReplacedSet = new Set(bulkReplaced.map((b) => b.trim()));

  // Pass 2: Duplicate batch check (§5.5) — after §5.2 and bulk replaces,
  // before fixDuplicates & replaceAll. Same normalized locator + normalized product + exact trimmed batch.
  const dupCounts = new Map<string, { batch: string; count: number }>();
  // Zero-quantity rows are left out of the download (§5.6), so they never count.
  for (const item of intermediate) {
    if (item.resolvedBatch !== null && !item.isZeroQty) {
      const trimmed = item.resolvedBatch.trim();
      if (trimmed && !bulkReplacedSet.has(trimmed)) {
        const dupKey = makeDuplicateKey(item.packRow.locator, item.packRow.product, trimmed);
        const entry = dupCounts.get(dupKey);
        if (entry) {
          entry.count += 1;
        } else {
          dupCounts.set(dupKey, { batch: trimmed, count: 1 });
        }
      }
    }
  }

  const duplicateBatchValues: string[] = [];
  const seenDuplicateBatches = new Set<string>();
  for (const { batch, count } of dupCounts.values()) {
    if (count >= 2 && !seenDuplicateBatches.has(batch)) {
      seenDuplicateBatches.add(batch);
      duplicateBatchValues.push(batch);
    }
  }

  // Pass 3: Apply actions, numbering, clash check, and UOM (§5.3, §5.4, §5.7, §5.8)
  let counter = Math.max(0, Math.floor(settings.startNumber));
  let generatedCount = 0;
  let keptCount = 0;

  const flagCounts: Record<RowFlag, number> = {
    found: 0,
    na: 0,
    multiBatch: 0,
    duplicateBatch: 0,
    zeroQty: 0,
    noDescription: 0,
    dateCheck: 0,
    duplicateRow: 0,
    clash: 0,
  };

  const effectiveDateOrder: DateOrder | null = dateInfo?.order ?? settings.dateOrder ?? null;
  const isMixedDates = dateInfo?.mixed ?? false;

  const rows: ProcessedRow[] = intermediate.map((item) => {
    const { packRow, key, baseFlag, resolvedBatch } = item;

    const trimmedResolved = resolvedBatch !== null ? resolvedBatch.trim() : null;
    const isBulkReplaced = trimmedResolved !== null && bulkReplacedSet.has(trimmedResolved);
    const isDuplicateBatch =
      !item.isZeroQty &&
      trimmedResolved !== null &&
      !isBulkReplaced &&
      (dupCounts.get(makeDuplicateKey(packRow.locator, packRow.product, trimmedResolved))?.count ?? 0) >= 2;

    // Zero-quantity rows are not exported: no batch, no STK number used up.
    const shouldGenerate =
      !item.isZeroQty &&
      (replaceAll ||
      baseFlag === 'na' ||
        (fixDuplicates && isDuplicateBatch) ||
        isBulkReplaced);

    let batchNumber: string | null = null;
    let isGenerated = false;
    let isClash = false;

    if (shouldGenerate) {
      batchNumber = formatGeneratedBatch(settings.stockTakeName, counter, settings.padding);
      counter += 1;
      isGenerated = true;
      generatedCount += 1;

      if (index.allBatchesNormalized.has(normalizeKeyPart(batchNumber))) {
        isClash = true;
      }
    } else if (!item.isZeroQty) {
      batchNumber = resolvedBatch;
      if (batchNumber !== null) keptCount += 1;
    }

    // UOM (§5.8)
    let uom: string | null = packRow.uom;
    if (settings.uom === 'fill' && (!uom || !uom.trim())) {
      uom =
        index.uomByKey.get(key) ??
        index.uomByProduct.get(normalizeKeyPart(packRow.product)) ??
        null;
    }

    const dateIssues: DateIssue[] = [];
    const mfgDate = resolveRowDate(
      packRow.mfgDate,
      'Mfg Date',
      effectiveDateOrder,
      isMixedDates,
      item.isZeroQty,
      dateIssues,
    );
    const expiryDate = resolveRowDate(
      packRow.expiryDate,
      'Expiry Date',
      effectiveDateOrder,
      isMixedDates,
      item.isZeroQty,
      dateIssues,
    );

    const flags: RowFlag[] = [baseFlag];
    if (item.hasMultipleBatches) flags.push('multiBatch');
    if (isDuplicateBatch) flags.push('duplicateBatch');
    if (item.isZeroQty) flags.push('zeroQty');
    if (!item.isZeroQty && !packRow.description.trim()) flags.push('noDescription');
    if (dateIssues.length > 0) flags.push('dateCheck');
    if (item.isDuplicateRow) flags.push('duplicateRow');
    if (isClash) flags.push('clash');

    for (const f of flags) {
      flagCounts[f] += 1;
    }

    return {
      index: packRow.index,
      locator: packRow.locator,
      product: packRow.product,
      description: packRow.description,
      uom,
      quantity: packRow.quantity,
      batchNumber,
      isGenerated,
      samoohaBatch: resolvedBatch,
      mfgDate,
      expiryDate,
      remarks: packRow.remarks,
      flags,
      dateIssues,
    };
  });

  return {
    rows,
    summary: {
      totalRows: rows.length,
      generatedCount,
      keptCount,
      flagCounts,
      duplicateBatchValues,
    },
  };
}
