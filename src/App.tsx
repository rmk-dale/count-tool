import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_OVERRIDES } from './core/process';
import type {
  CompareResult,
  DateOrder,
  OutputFormat,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
} from './core/types';
import { sanitizeFileName } from './core/writeOutput';
import { CompareStep, type CompareFilterId } from './ui/CompareStep';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { LeftRail, type StepId } from './ui/LeftRail';
import { ReviewStep } from './ui/ReviewStep';
import { SettingsStep } from './ui/SettingsStep';
import { UploadStep } from './ui/UploadStep';
import type { FileSlotState } from './ui/validateFile';
import type { ManualFileSummary, PackFileSummary, SamoohaFileSummary } from './worker/protocol';
import { ProcessorClient } from './worker/workerClient';

const DEFAULT_SETTINGS: ProcessSettings = {
  stockTakeName: '',
  startNumber: 0,
  padding: 0,
  uom: 'blank',
  dateOrder: null,
};

function emptySlot<T>(): FileSlotState<T> {
  return { status: 'idle', fileName: null, summary: null, error: null };
}

const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV_MIME_TYPE = 'text/csv;charset=utf-8';

function triggerBlobDownload(buffer: ArrayBuffer, fileName: string, mimeType: string) {
  const blob = new Blob([buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App() {
  const clientRef = useRef<ProcessorClient | null>(null);
  const getClient = () => {
    if (!clientRef.current) {
      clientRef.current = new ProcessorClient();
    }
    return clientRef.current;
  };

  useEffect(() => {
    return () => {
      clientRef.current?.terminate();
      clientRef.current = null;
    };
  }, []);

  const [step, setStep] = useState<StepId>('upload');
  const [samooha, setSamooha] = useState<FileSlotState<SamoohaFileSummary>>(emptySlot);
  const [pack, setPack] = useState<FileSlotState<PackFileSummary>>(emptySlot);
  const [manual, setManual] = useState<FileSlotState<ManualFileSummary>>(emptySlot);
  const [manualDateOrder, setManualDateOrder] = useState<DateOrder | null>(null);
  const [settings, setSettings] = useState<ProcessSettings>(DEFAULT_SETTINGS);
  const [overrides, setOverrides] = useState<ProcessOverrides>(EMPTY_OVERRIDES);
  const [result, setResult] = useState<ProcessResult | null>(null);
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);
  const [compareFilter, setCompareFilter] = useState<CompareFilterId>('toCheck');
  const [processing, setProcessing] = useState(false);
  const [exporting, setExporting] = useState<'main' | 'exceptions' | null>(null);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('xlsx');
  const [confirmStartOverOpen, setConfirmStartOverOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const processSeqRef = useRef(0);
  const compareSeqRef = useRef(0);
  const manualUploadSeqRef = useRef(0);
  const resetFilterNextCompareRef = useRef(false);

  useEffect(() => {
    const seq = ++compareSeqRef.current;
    const needsManualChoice = manual.summary?.dateInfo.needsChoice ?? false;
    if (result === null || manual.status !== 'ready' || (needsManualChoice && !manualDateOrder)) {
      setCompareResult(null);
      return;
    }

    const shouldResetFilter = resetFilterNextCompareRef.current;
    resetFilterNextCompareRef.current = false;

    void getClient()
      .compare(manualDateOrder)
      .then((nextCompare) => {
        if (seq !== compareSeqRef.current) return;
        setCompareResult(nextCompare);
        if (shouldResetFilter) {
          setCompareFilter(nextCompare.totals.toCheck > 0 ? 'toCheck' : 'all');
        } else {
          setCompareFilter((prev) => {
            if (prev === 'toCheck' || prev === 'all') return prev;
            if (nextCompare.totals[prev] > 0) return prev;
            return nextCompare.totals.toCheck > 0 ? 'toCheck' : 'all';
          });
        }
      })
      .catch((err) => {
        if (seq !== compareSeqRef.current) return;
        setBannerError(err instanceof Error ? err.message : 'Failed to compare with manual file.');
      });
  }, [result, manual.status, manual.summary, manualDateOrder]);

  const cancelProcessRun = useCallback(() => {
    processSeqRef.current += 1;
    setProcessing(false);
  }, []);

  const runProcess = useCallback(
    async (nextSettings: ProcessSettings, nextOverrides: ProcessOverrides, navigateToReview: boolean) => {
      const seq = ++processSeqRef.current;
      setProcessing(true);
      setBannerError(null);
      try {
        const processed = await getClient().process(nextSettings, nextOverrides);
        if (seq !== processSeqRef.current) return;
        setResult(processed);
        if (navigateToReview) {
          setStep('review');
        }
      } catch (err) {
        if (seq !== processSeqRef.current) return;
        setBannerError(err instanceof Error ? err.message : 'Failed to process files.');
      } finally {
        if (seq === processSeqRef.current) {
          setProcessing(false);
        }
      }
    },
    [],
  );

  const handleUploadSamooha = useCallback(async (file: File) => {
    cancelProcessRun();
    setBannerError(null);
    setSamooha({ status: 'parsing', fileName: file.name, summary: null, error: null });
    try {
      const buffer = await file.arrayBuffer();
      const summary = await getClient().parseSamooha(buffer);
      setSamooha({ status: 'ready', fileName: file.name, summary, error: null });
      setResult(null);
      setOverrides(EMPTY_OVERRIDES);
      if (summary.documentNumber) {
        setSettings((prev) => ({
          ...prev,
          stockTakeName: prev.stockTakeName.trim() ? prev.stockTakeName : summary.documentNumber!,
        }));
      }
    } catch (err) {
      setSamooha({
        status: 'error',
        fileName: file.name,
        summary: null,
        error: err instanceof Error ? err.message : 'Failed to parse Samooha file.',
      });
    }
  }, [cancelProcessRun]);

  const handleUploadPack = useCallback(async (file: File) => {
    cancelProcessRun();
    setBannerError(null);
    setSettings((prev) => ({ ...prev, dateOrder: null }));
    setPack({ status: 'parsing', fileName: file.name, summary: null, error: null });
    try {
      const buffer = await file.arrayBuffer();
      const summary = await getClient().parsePack(buffer);
      setPack({ status: 'ready', fileName: file.name, summary, error: null });
      setResult(null);
      setOverrides(EMPTY_OVERRIDES);
    } catch (err) {
      setPack({
        status: 'error',
        fileName: file.name,
        summary: null,
        error: err instanceof Error ? err.message : 'Failed to parse The Pack file.',
      });
    }
  }, [cancelProcessRun]);

  const handleRejectFile = useCallback(
    (kind: 'samooha' | 'pack', fileName: string, message: string) => {
      cancelProcessRun();
      const slot: FileSlotState<never> = {
        status: 'error',
        fileName,
        summary: null,
        error: message,
      };
      if (kind === 'samooha') setSamooha(slot);
      else setPack(slot);
    },
    [cancelProcessRun],
  );

  const handleUploadManual = useCallback(async (file: File) => {
    const seq = ++manualUploadSeqRef.current;
    compareSeqRef.current += 1;
    setBannerError(null);
    setManualDateOrder(null);
    setCompareResult(null);
    setManual({ status: 'parsing', fileName: file.name, summary: null, error: null });
    try {
      const buffer = await file.arrayBuffer();
      const summary = await getClient().parseManual(buffer);
      if (seq !== manualUploadSeqRef.current) return;
      resetFilterNextCompareRef.current = true;
      setManual({ status: 'ready', fileName: file.name, summary, error: null });
    } catch (err) {
      if (seq !== manualUploadSeqRef.current) return;
      setManual({
        status: 'error',
        fileName: file.name,
        summary: null,
        error: err instanceof Error ? err.message : 'Failed to parse manual file.',
      });
      setCompareResult(null);
    }
  }, []);

  const handleRejectManual = useCallback((fileName: string, message: string) => {
    manualUploadSeqRef.current += 1;
    compareSeqRef.current += 1;
    setManualDateOrder(null);
    setCompareResult(null);
    setManual({
      status: 'error',
      fileName,
      summary: null,
      error: message,
    });
    void getClient()
      .clearManual()
      .catch(() => {});
  }, []);

  const handleRemoveManual = useCallback(() => {
    manualUploadSeqRef.current += 1;
    compareSeqRef.current += 1;
    setManual(emptySlot());
    setManualDateOrder(null);
    setCompareResult(null);
    setCompareFilter('toCheck');
    void getClient()
      .clearManual()
      .catch(() => {});
  }, []);

  const handleSettingsChange = useCallback(
    (next: ProcessSettings) => {
      setSettings(next);
      // If we already have a processed result, keep it live-updated when settings change
      const hasRequiredDateOrder = !pack.summary?.dateInfo.needsChoice || Boolean(next.dateOrder);
      if (result !== null && next.stockTakeName.trim() && hasRequiredDateOrder) {
        void runProcess(next, overrides, false);
      }
    },
    [result, overrides, pack.summary, runProcess],
  );

  const handleSetFixDuplicates = useCallback(
    (fixDuplicates: boolean) => {
      const nextOverrides: ProcessOverrides = { ...overrides, fixDuplicates };
      setOverrides(nextOverrides);
      void runProcess(settings, nextOverrides, false);
    },
    [overrides, settings, runProcess],
  );

  const handleSetReplaceAll = useCallback(
    (replaceAll: boolean) => {
      const nextOverrides: ProcessOverrides = { ...overrides, replaceAll };
      setOverrides(nextOverrides);
      void runProcess(settings, nextOverrides, false);
    },
    [overrides, settings, runProcess],
  );

  const handleBulkReplaceBatch = useCallback(
    (batch: string) => {
      const trimmed = batch.trim();
      if (!trimmed || overrides.bulkReplaced.includes(trimmed)) return;
      const nextOverrides: ProcessOverrides = {
        ...overrides,
        bulkReplaced: [...overrides.bulkReplaced, trimmed],
      };
      setOverrides(nextOverrides);
      void runProcess(settings, nextOverrides, false);
    },
    [overrides, settings, runProcess],
  );

  const handleUndoReplaceBatch = useCallback(
    (batch: string) => {
      const nextOverrides: ProcessOverrides = {
        ...overrides,
        bulkReplaced: overrides.bulkReplaced.filter((b) => b !== batch),
      };
      setOverrides(nextOverrides);
      void runProcess(settings, nextOverrides, false);
    },
    [overrides, settings, runProcess],
  );

  const handleDownload = useCallback(
    async (kind: 'main' | 'exceptions') => {
      setExporting(kind);
      setBannerError(null);
      try {
        const cleanName = settings.stockTakeName.trim().toUpperCase();
        const format: OutputFormat = kind === 'main' ? outputFormat : 'xlsx';
        const buffer = await getClient().exportWorkbook(cleanName, kind, format);
        const base = sanitizeFileName(cleanName);
        const fileName = kind === 'main' ? `${base}.${format}` : `${base}-exceptions.xlsx`;
        const mimeType = format === 'csv' ? CSV_MIME_TYPE : XLSX_MIME_TYPE;
        triggerBlobDownload(buffer, fileName, mimeType);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Failed to generate the file.');
      } finally {
        setExporting(null);
      }
    },
    [settings.stockTakeName, outputFormat],
  );

  const handleConfirmStartOver = useCallback(async () => {
    setConfirmStartOverOpen(false);
    setBannerError(null);
    cancelProcessRun();
    manualUploadSeqRef.current += 1;
    compareSeqRef.current += 1;
    try {
      await getClient().reset();
    } catch {
      // Worker will be reset cleanly on next upload regardless
    }
    setSamooha(emptySlot());
    setPack(emptySlot());
    setManual(emptySlot());
    setManualDateOrder(null);
    setSettings(DEFAULT_SETTINGS);
    setOverrides(EMPTY_OVERRIDES);
    setResult(null);
    setCompareResult(null);
    setCompareFilter('toCheck');
    setOutputFormat('xlsx');
    setStep('upload');
  }, [cancelProcessRun]);

  const canAccessSettings = samooha.status === 'ready' && pack.status === 'ready';
  const canAccessReview = canAccessSettings && result !== null;
  const compareComplete =
    manual.status === 'ready' && compareResult !== null && compareResult.totals.toCheck === 0;
  const hasAnyData =
    samooha.status !== 'idle' ||
    pack.status !== 'idle' ||
    manual.status !== 'idle' ||
    result !== null;

  return (
    <div className="flex h-screen min-w-[720px] overflow-hidden">
      <LeftRail
        currentStep={step}
        canAccessSettings={canAccessSettings}
        canAccessReview={canAccessReview}
        hasAnyData={hasAnyData}
        samoohaReady={samooha.status === 'ready'}
        packReady={pack.status === 'ready'}
        hasProcessed={result !== null}
        compareComplete={compareComplete}
        onSelectStep={setStep}
        onRequestStartOver={() => setConfirmStartOverOpen(true)}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {bannerError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b px-6 py-2.5 text-xs font-medium"
            style={{
              backgroundColor: 'var(--err-bg)',
              borderColor: 'var(--err-text)',
              color: 'var(--err-text)',
            }}
          >
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="underline"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {step === 'upload' && (
            <UploadStep
              samooha={samooha}
              pack={pack}
              onUploadSamooha={handleUploadSamooha}
              onUploadPack={handleUploadPack}
              onRejectFile={handleRejectFile}
              onContinue={() => setStep('settings')}
            />
          )}

          {step === 'settings' && (
            <SettingsStep
              settings={settings}
              suggestedDocNumber={samooha.summary?.documentNumber ?? null}
              packDateInfo={pack.summary?.dateInfo ?? null}
              processing={processing}
              onChange={handleSettingsChange}
              onBack={() => setStep('upload')}
              onProcess={() => void runProcess(settings, overrides, true)}
            />
          )}

          {step === 'compare' && result && (
            <CompareStep
              manual={manual}
              manualDateOrder={manualDateOrder}
              compareResult={compareResult}
              activeFilter={compareFilter}
              onChangeManualDateOrder={setManualDateOrder}
              onChangeFilter={setCompareFilter}
              onUploadManual={(file) => void handleUploadManual(file)}
              onRejectManual={handleRejectManual}
              onRemoveManual={handleRemoveManual}
              onBack={() => setStep('settings')}
              onContinueToReview={() => setStep('review')}
            />
          )}

          {step === 'review' && result && (
            <ReviewStep
              settings={settings}
              overrides={overrides}
              result={result}
              exporting={exporting}
              outputFormat={outputFormat}
              onChangeOutputFormat={setOutputFormat}
              onSetFixDuplicates={handleSetFixDuplicates}
              onSetReplaceAll={handleSetReplaceAll}
              onBulkReplaceBatch={handleBulkReplaceBatch}
              onUndoReplaceBatch={handleUndoReplaceBatch}
              onDownloadMain={() => void handleDownload('main')}
              onDownloadExceptions={() => void handleDownload('exceptions')}
              onRequestStartOver={() => setConfirmStartOverOpen(true)}
            />
          )}
        </div>
      </main>

      <ConfirmDialog
        open={confirmStartOverOpen}
        title="Start over?"
        description="This will clear both uploaded files, your settings, and all batch replacements from memory."
        confirmLabel="Clear & start over"
        onConfirm={() => void handleConfirmStartOver()}
        onCancel={() => setConfirmStartOverOpen(false)}
      />
    </div>
  );
}

export default App;
