import type {
  CompareResult,
  DateOrder,
  OutputFormat,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
} from '../core/types';
import type {
  ManualFileSummary,
  PackFileSummary,
  SamoohaFileSummary,
  WorkerRequest,
  WorkerResponse,
} from './protocol';

type PendingResolver = {
  resolve: (value: WorkerResponse) => void;
  reject: (err: Error) => void;
};

export class ProcessorClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingResolver>();

  constructor() {
    this.worker = new Worker(new URL('./processor.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg);
      } else {
        entry.reject(new Error(msg.error));
      }
    };
    this.worker.onerror = (event) => {
      const err = new Error(event.message || 'Worker encountered an unexpected error.');
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    };
  }

  private send(req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      this.worker.postMessage(req, transfer);
    });
  }

  async parseSamooha(buffer: ArrayBuffer): Promise<SamoohaFileSummary> {
    const id = this.nextId++;
    const res = await this.send({ id, type: 'parseSamooha', buffer }, [buffer]);
    if (res.ok && res.type === 'parseSamooha') return res.data;
    throw new Error('Unexpected worker response for Samooha parse.');
  }

  async parsePack(buffer: ArrayBuffer): Promise<PackFileSummary> {
    const id = this.nextId++;
    const res = await this.send({ id, type: 'parsePack', buffer }, [buffer]);
    if (res.ok && res.type === 'parsePack') return res.data;
    throw new Error('Unexpected worker response for Pack parse.');
  }

  async parseManual(buffer: ArrayBuffer): Promise<ManualFileSummary> {
    const id = this.nextId++;
    const res = await this.send({ id, type: 'parseManual', buffer }, [buffer]);
    if (res.ok && res.type === 'parseManual') return res.data;
    throw new Error('Unexpected worker response for manual parse.');
  }

  async process(settings: ProcessSettings, overrides: ProcessOverrides): Promise<ProcessResult> {
    const id = this.nextId++;
    const res = await this.send({ id, type: 'process', settings, overrides });
    if (res.ok && res.type === 'process') return res.data;
    throw new Error('Unexpected worker response for process.');
  }

  async compare(dateOrder?: DateOrder | null): Promise<CompareResult> {
    const id = this.nextId++;
    const res = await this.send({ id, type: 'compare', dateOrder });
    if (res.ok && res.type === 'compare') return res.data;
    throw new Error('Unexpected worker response for compare.');
  }

  async clearManual(): Promise<void> {
    const id = this.nextId++;
    await this.send({ id, type: 'clearManual' });
  }

  async exportWorkbook(
    stockTakeName: string,
    kind: 'main' | 'exceptions',
    format: OutputFormat = 'xlsx',
  ): Promise<ArrayBuffer> {
    const id = this.nextId++;
    const res = await this.send({ id, type: 'export', stockTakeName, kind, format });
    if (res.ok && res.type === 'export') return res.buffer;
    throw new Error('Unexpected worker response for export.');
  }

  async reset(): Promise<void> {
    const id = this.nextId++;
    await this.send({ id, type: 'reset' });
  }

  terminate(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
