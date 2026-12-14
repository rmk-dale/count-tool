import type {
  CompareResult,
  DateInfo,
  DateOrder,
  ManualOptionalColumn,
  OutputFormat,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
} from '../core/types';

export interface SamoohaFileSummary {
  documentNumber: string | null;
  locatorCount: number;
  rowCount: number;
}

export interface PackFileSummary {
  locatorCount: number;
  rowCount: number;
  dateInfo: DateInfo;
}

export interface ManualFileSummary {
  sheetName: string;
  rowCount: number;
  missingColumns: ManualOptionalColumn[];
  allBatchesEmpty: boolean;
  dateInfo: DateInfo;
}

export type WorkerRequest =
  | { id: number; type: 'parseSamooha'; buffer: ArrayBuffer }
  | { id: number; type: 'parsePack'; buffer: ArrayBuffer }
  | { id: number; type: 'parseManual'; buffer: ArrayBuffer }
  | {
      id: number;
      type: 'process';
      settings: ProcessSettings;
      overrides: ProcessOverrides;
    }
  | { id: number; type: 'compare'; dateOrder?: DateOrder | null }
  | { id: number; type: 'clearManual' }
  | {
      id: number;
      type: 'export';
      stockTakeName: string;
      kind: 'main' | 'exceptions';
      format: OutputFormat;
    }
  | { id: number; type: 'reset' };

export type WorkerResponse =
  | { id: number; ok: true; type: 'parseSamooha'; data: SamoohaFileSummary }
  | { id: number; ok: true; type: 'parsePack'; data: PackFileSummary }
  | { id: number; ok: true; type: 'parseManual'; data: ManualFileSummary }
  | { id: number; ok: true; type: 'process'; data: ProcessResult }
  | { id: number; ok: true; type: 'compare'; data: CompareResult }
  | { id: number; ok: true; type: 'clearManual' }
  | { id: number; ok: true; type: 'export'; buffer: ArrayBuffer }
  | { id: number; ok: true; type: 'reset' }
  | { id: number; ok: false; error: string };
