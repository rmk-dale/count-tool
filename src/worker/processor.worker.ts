/// <reference lib="webworker" />
import { compareWithManual } from '../core/compare';
import { parseManual } from '../core/parseManual';
import { parsePack } from '../core/parsePack';
import { parseSamooha } from '../core/parseSamooha';
import { processCount } from '../core/process';
import type {
  DateInfo,
  ManualParseResult,
  PackRow,
  ProcessedRow,
  ProcessSettings,
  SamoohaRow,
} from '../core/types';
import {
  writeExceptionsWorkbook,
  writeOutputCsv,
  writeOutputWorkbook,
} from '../core/writeOutput';
import type { WorkerRequest, WorkerResponse } from './protocol';

let cachedSamoohaRows: SamoohaRow[] = [];
let cachedPackRows: PackRow[] = [];
let cachedPackDateInfo: DateInfo | undefined;
let cachedProcessedRows: ProcessedRow[] = [];
let cachedLastSettings: ProcessSettings | null = null;
let cachedManualResult: ManualParseResult | null = null;

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'parseSamooha': {
        const result = parseSamooha(req.buffer);
        cachedSamoohaRows = result.rows;
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'parseSamooha',
          data: {
            documentNumber: result.documentNumber,
            locatorCount: result.locatorCount,
            rowCount: result.rowCount,
          },
        };
        ctx.postMessage(response);
        break;
      }

      case 'parsePack': {
        const result = parsePack(req.buffer);
        cachedPackRows = result.rows;
        cachedPackDateInfo = result.dateInfo;
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'parsePack',
          data: {
            locatorCount: result.locatorCount,
            rowCount: result.rowCount,
            dateInfo: result.dateInfo,
          },
        };
        ctx.postMessage(response);
        break;
      }

      case 'parseManual': {
        cachedManualResult = null;
        const result = parseManual(req.buffer);
        cachedManualResult = result;
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'parseManual',
          data: {
            sheetName: result.sheetName,
            rowCount: result.rowCount,
            missingColumns: result.missingColumns,
            allBatchesEmpty: result.allBatchesEmpty,
            dateInfo: result.dateInfo,
          },
        };
        ctx.postMessage(response);
        break;
      }

      case 'process': {
        const result = processCount(
          cachedSamoohaRows,
          cachedPackRows,
          req.settings,
          req.overrides,
          cachedPackDateInfo,
        );
        cachedProcessedRows = result.rows;
        cachedLastSettings = req.settings;
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'process',
          data: result,
        };
        ctx.postMessage(response);
        break;
      }

      case 'compare': {
        if (!cachedManualResult || !cachedLastSettings) {
          throw new Error('No manual file or processed result available to compare.');
        }
        const data = compareWithManual(
          cachedProcessedRows,
          cachedManualResult,
          cachedLastSettings,
          req.dateOrder,
        );
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'compare',
          data,
        };
        ctx.postMessage(response);
        break;
      }

      case 'clearManual': {
        cachedManualResult = null;
        const response: WorkerResponse = { id: req.id, ok: true, type: 'clearManual' };
        ctx.postMessage(response);
        break;
      }

      case 'export': {
        const bytes =
          req.kind === 'main'
            ? req.format === 'csv'
              ? writeOutputCsv(cachedProcessedRows)
              : writeOutputWorkbook(cachedProcessedRows, req.stockTakeName)
            : writeExceptionsWorkbook(cachedProcessedRows, req.stockTakeName);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const buffer = copy.buffer;
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'export',
          buffer,
        };
        ctx.postMessage(response, [buffer]);
        break;
      }

      case 'reset': {
        cachedSamoohaRows = [];
        cachedPackRows = [];
        cachedPackDateInfo = undefined;
        cachedProcessedRows = [];
        cachedLastSettings = null;
        cachedManualResult = null;
        const response: WorkerResponse = { id: req.id, ok: true, type: 'reset' };
        ctx.postMessage(response);
        break;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'An unexpected error occurred while processing the file.';
    const response: WorkerResponse = {
      id: req.id,
      ok: false,
      error: message,
    };
    ctx.postMessage(response);
  }
};
