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

export type BatchMode = 'keep' | 'dup' | 'all';
export type DuplicateKey = 'batch' | 'product+batch' | 'locator+product+batch';
export type UomMode = 'blank' | 'fill';
export type PaddingOption = 0 | 2 | 3;

export type RowFlag =
  | 'found'
  | 'na'
  | 'conflict'
  | 'duplicateBatch'
  | 'zeroQty'
  | 'duplicateRow'
  | 'clash';

export interface ProcessSettings {
  stockTakeName: string;
  startNumber: number;
  padding: PaddingOption;
  mode: BatchMode;
  duplicateKey: DuplicateKey;
  uom: UomMode;
}

export type ConflictChoice =
  | { type: 'batch'; value: string }
  | { type: 'generate' };

export interface ProcessOverrides {
  conflictChoices: Record<number, ConflictChoice>;
  replacedBatches: string[];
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
