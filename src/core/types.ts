export interface SamoohaRow {
  locator: string;
  product: string;
  name: string;
  batch: string;
  uom: string;
  mfg: string;
  expiry: string;
  sourceRow: number;
}

export interface SamoohaParseResult {
  documentNumber: string | null;
  locatorCount: number;
  rowCount: number;
  rows: SamoohaRow[];
}

export interface PackRow {
  index: number;
  sourceRow: number;
  locator: string;
  product: string;
  description: string;
  uom: string | null;
  quantity: number | null;
  mfgDate: string | null;
  expiryDate: string | null;
  remarks: string | null;
}

export interface PackParseResult {
  locatorCount: number;
  rowCount: number;
  rows: PackRow[];
}

export type UomMode = 'blank' | 'fill';
export type PaddingOption = 0 | 2 | 3;

export type RowFlag =
  | 'found'
  | 'na'
  | 'conflict'
  | 'duplicateBatch'
  | 'zeroQty'
  | 'duplicateRow'
  | 'clash'
  | 'otherLocator';

export interface ProcessSettings {
  stockTakeName: string;
  startNumber: number;
  padding: PaddingOption;
  uom: UomMode;
}

export type ConflictChoice =
  | { type: 'batch'; value: string }
  | { type: 'generate' };

export interface ProcessOverrides {
  fixDuplicates: boolean;
  replaceAll: boolean;
  bulkReplaced: string[];
  conflictChoices: Record<number, ConflictChoice>;
}

export interface ProcessedRow {
  index: number;
  locator: string;
  product: string;
  description: string;
  uom: string | null;
  quantity: number | null;
  batchNumber: string | null;
  isGenerated: boolean;
  samoohaBatch: string | null;
  conflictOptions: string[];
  mfgDate: string | null;
  expiryDate: string | null;
  remarks: string | null;
  flags: RowFlag[];
}

export interface ProcessSummary {
  totalRows: number;
  generatedCount: number;
  keptCount: number;
  unresolvedConflicts: number;
  flagCounts: Record<RowFlag, number>;
  duplicateBatchValues: string[];
}

export interface ProcessResult {
  rows: ProcessedRow[];
  summary: ProcessSummary;
}

export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParseError';
  }
}
