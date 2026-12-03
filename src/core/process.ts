import type {
  DuplicateKey,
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

export function formatGeneratedBatch(
  stockTakeName: string,
  counter: number,
  padding: PaddingOption,
): string {
  const prefix = stockTakeName.trim().toUpperCase();
  const numStr = padding > 0 ? String(counter).padStart(padding, '0') : String(counter);
  return `${prefix}-${numStr}`;
}

export function makeDuplicateKey(
  duplicateKey: DuplicateKey,
  locator: string,
  product: string,
  batch: string,
): string {
  const normBatch = normalizeKeyPart(batch);
  if (duplicateKey === 'batch') {
    return normBatch;
  }
  if (duplicateKey === 'product+batch') {
    return `${normalizeKeyPart(product)}|${normBatch}`;
  }
  return `${normalizeKeyPart(locator)}|${normalizeKeyPart(product)}|${normBatch}`;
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
  conflictChoices: {},
  replacedBatches: [],
};

export function processCount(
  samoohaRows: SamoohaRow[],
  packRows: PackRow[],
  settings: ProcessSettings,
  overrides: ProcessOverrides = EMPTY_OVERRIDES,
): ProcessResult {
  const index = buildSamoohaIndex(samoohaRows);

  // Count Locator + Product occurrences in Pack for duplicateRow flag (§5.6)
  const packKeyCounts = new Map<string, number>();
  for (const row of packRows) {
    const key = makeLocatorProductKey(row.locator, row.product);
    packKeyCounts.set(key, (packKeyCounts.get(key) ?? 0) + 1);
  }

  // Pass 1: Per-row resolution (§5.2) + conflict choices, before dup/all replacements
  interface IntermediateRow {
    packRow: PackRow;
    key: string;
    baseFlag: 'found' | 'na' | 'conflict';
    conflictOptions: string[];
    resolvedBatch: string | null;
    conflictSetToGenerate: boolean;
    isZeroQty: boolean;
    isDuplicateRow: boolean;
  }

  const intermediate: IntermediateRow[] = packRows.map((packRow) => {
    const key = makeLocatorProductKey(packRow.locator, packRow.product);
    const options = index.batchesByKey.get(key) ?? [];

    let baseFlag: 'found' | 'na' | 'conflict';
    let resolvedBatch: string | null = null;
    let conflictSetToGenerate = false;

    if (options.length === 1) {
      baseFlag = 'found';
      resolvedBatch = options[0]!;
    } else if (options.length === 0) {
      baseFlag = 'na';
    } else {
      baseFlag = 'conflict';
      const choice = overrides.conflictChoices[packRow.index];
      if (choice?.type === 'batch' && options.includes(choice.value)) {
        resolvedBatch = choice.value;
      } else if (choice?.type === 'generate') {
        conflictSetToGenerate = true;
      }
    }

    const isZeroQty =
      packRow.quantity === null || packRow.quantity === 0 || Number.isNaN(packRow.quantity);
    const isDuplicateRow = (packKeyCounts.get(key) ?? 0) >= 2;

    return {
      packRow,
      key,
      baseFlag,
      conflictOptions: options.length >= 2 ? options : [],
      resolvedBatch,
      conflictSetToGenerate,
      isZeroQty,
      isDuplicateRow,
    };
  });

  // Pass 2: Duplicate batch check (§5.5) — after §5.2 & conflict choices, before dup & all
  const dupKeyCounts = new Map<string, number>();
  for (const item of intermediate) {
    if (item.resolvedBatch !== null) {
      const dk = makeDuplicateKey(
        settings.duplicateKey,
        item.packRow.locator,
        item.packRow.product,
        item.resolvedBatch,
      );
      dupKeyCounts.set(dk, (dupKeyCounts.get(dk) ?? 0) + 1);
    }
  }

  const replacedBatchesSet = new Set(overrides.replacedBatches);

  // Pass 3: Apply mode, bulk-replace, numbering, clash check, and UOM (§5.3, §5.4, §5.7, §5.8)
  let counter = Math.max(0, Math.floor(settings.startNumber));
  let generatedCount = 0;
  let keptCount = 0;
  let unresolvedConflicts = 0;

  const flagCounts: Record<RowFlag, number> = {
    found: 0,
    na: 0,
    conflict: 0,
    duplicateBatch: 0,
    zeroQty: 0,
    duplicateRow: 0,
    clash: 0,
  };

  const rows: ProcessedRow[] = intermediate.map((item) => {
    const { packRow, key, baseFlag, conflictOptions, resolvedBatch, conflictSetToGenerate } = item;

    const isDuplicateBatch =
      resolvedBatch !== null &&
      (dupKeyCounts.get(
        makeDuplicateKey(settings.duplicateKey, packRow.locator, packRow.product, resolvedBatch),
      ) ?? 0) >= 2;

    const isBulkReplaced = resolvedBatch !== null && replacedBatchesSet.has(resolvedBatch);

    let shouldGenerate = false;
    if (settings.mode === 'all') {
      shouldGenerate = true;
    } else if (settings.mode === 'dup') {
      shouldGenerate =
        baseFlag === 'na' ||
        (baseFlag === 'conflict' && conflictSetToGenerate) ||
        isDuplicateBatch ||
        isBulkReplaced;
    } else {
      // 'keep'
      shouldGenerate =
        baseFlag === 'na' || (baseFlag === 'conflict' && conflictSetToGenerate) || isBulkReplaced;
    }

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
    } else {
      batchNumber = resolvedBatch;
      if (batchNumber !== null) {
        keptCount += 1;
      } else if (baseFlag === 'conflict') {
        unresolvedConflicts += 1;
      }
    }

    // UOM (§5.8)
    let uom: string | null = packRow.uom;
    if (settings.uom === 'fill' && (!uom || !uom.trim())) {
      uom =
        index.uomByKey.get(key) ??
        index.uomByProduct.get(normalizeKeyPart(packRow.product)) ??
        null;
    }

    const flags: RowFlag[] = [baseFlag];
    if (isDuplicateBatch) flags.push('duplicateBatch');
    if (item.isZeroQty) flags.push('zeroQty');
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
      conflictOptions,
      mfgDate: packRow.mfgDate,
      expiryDate: packRow.expiryDate,
      remarks: packRow.remarks,
      flags,
    };
  });

  return {
    rows,
    summary: {
      totalRows: rows.length,
      generatedCount,
      keptCount,
      unresolvedConflicts,
      flagCounts,
    },
  };
}
