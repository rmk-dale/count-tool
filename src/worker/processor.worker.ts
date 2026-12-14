/// <reference lib="webworker" />
import { parsePack } from '../core/parsePack';
import { parseSamooha } from '../core/parseSamooha';
import { processCount } from '../core/process';
import type { PackRow, ProcessedRow, SamoohaRow } from '../core/types';
import {
  writeExceptionsWorkbook,
  writeOutputCsv,
  writeOutputWorkbook,
} from '../core/writeOutput';
import type { WorkerRequest, WorkerResponse } from './protocol';

let cachedSamoohaRows: SamoohaRow[] = [];
let cachedPackRows: PackRow[] = [];
let cachedProcessedRows: ProcessedRow[] = [];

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
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'parsePack',
          data: {
            locatorCount: result.locatorCount,
            rowCount: result.rowCount,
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
        );
        cachedProcessedRows = result.rows;
        const response: WorkerResponse = {
          id: req.id,
          ok: true,
          type: 'process',
          data: result,
        };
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
        cachedProcessedRows = [];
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
