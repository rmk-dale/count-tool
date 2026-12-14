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

export type DateOrder = 'dmy' | 'mdy';

export interface DateInfo {
  order: DateOrder | null;
  mixed: boolean;
  needsChoice: boolean;
  unclearCount: number;
  example: string | null;
  evidence: string | null;
}

export interface DateIssue {
  column: 'Mfg Date' | 'Expiry Date';
  originalText: string;
  resolvedDate: string | null;
}

export interface PackParseResult {
  locatorCount: number;
  rowCount: number;
  rows: PackRow[];
  dateInfo: DateInfo;
}

export type UomMode = 'blank' | 'fill';
export type PaddingOption = 0 | 2 | 3;
export type OutputFormat = 'xlsx' | 'csv';

export type RowFlag =
  | 'found'
  | 'na'
  | 'multiBatch'
  | 'duplicateBatch'
  | 'zeroQty'
  | 'noDescription'
  | 'dateCheck'
  | 'duplicateRow'
  | 'clash';

export interface ProcessSettings {
  stockTakeName: string;
  startNumber: number;
  padding: PaddingOption;
  uom: UomMode;
  dateOrder?: DateOrder | null;
}

export interface ProcessOverrides {
  fixDuplicates: boolean;
  replaceAll: boolean;
  bulkReplaced: string[];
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
  mfgDate: string | null;
  expiryDate: string | null;
  remarks: string | null;
  flags: RowFlag[];
  dateIssues?: DateIssue[];
}

export interface ProcessSummary {
  totalRows: number;
  generatedCount: number;
  keptCount: number;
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

export type ManualOptionalColumn =
  | 'Description'
  | 'UOM'
  | 'Quantity'
  | 'Mfg Date'
  | 'Expiry Date'
  | 'Remarks';

export interface ManualRow {
  index: number;
  sourceRow: number;
  locator: string;
  product: string;
  description: string | null;
  uom: string | null;
  quantity: number | null;
  quantityText: string | null;
  batchNumber: string | null;
  mfgDate: string | null;
  expiryDate: string | null;
  remarks: string | null;
}

export interface ManualParseResult {
  sheetName: string;
  rowCount: number;
  rows: ManualRow[];
  missingColumns: ManualOptionalColumn[];
  allBatchesEmpty: boolean;
  dateInfo?: DateInfo;
}

export type CompareResultKind =
  | 'match'
  | 'batch'
  | 'quantity'
  | 'other'
  | 'stkNumber'
  | 'onlyApp'
  | 'onlyManual'
  | 'zeroQty';

export interface CompareFieldDiff {
  column: 'Description' | 'UOM' | 'Mfg Date' | 'Expiry Date' | 'Remarks';
  manual: string | null;
  app: string | null;
}

export interface CompareRow {
  key: string;
  locator: string;
  product: string;
  manualBatch: string | null;
  appBatch: string | null;
  appBatchIsGenerated: boolean;
  manualQty: number | null;
  manualQtyText: string | null;
  appQty: number | null;
  results: CompareResultKind[];
  otherDiffs: CompareFieldDiff[];
  manualRow: number | null;
  note: string | null;
  toCheck: boolean;
}

export interface CompareTotals {
  match: number;
  batch: number;
  quantity: number;
  other: number;
  stkNumber: number;
  onlyApp: number;
  onlyManual: number;
  zeroQty: number;
  toCheck: number;
  manualRows: number;
  appRows: number;
  hasSharedKeys: boolean;
}

export interface CompareResult {
  rows: CompareRow[];
  totals: CompareTotals;
}
