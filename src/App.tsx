import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_OVERRIDES } from './core/process';
import type {
  ConflictChoice,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
} from './core/types';
import { sanitizeFileName } from './core/writeOutput';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { LeftRail, type StepId } from './ui/LeftRail';
import { ReviewStep } from './ui/ReviewStep';
import { SettingsStep } from './ui/SettingsStep';
import { UploadStep, type FileSlotState } from './ui/UploadStep';
import type { PackFileSummary, SamoohaFileSummary } from './worker/protocol';
import { ProcessorClient } from './worker/workerClient';

const DEFAULT_SETTINGS: ProcessSettings = {
  stockTakeName: '',
  startNumber: 0,
  padding: 0,
  uom: 'blank',
};

function emptySlot<T>(): FileSlotState<T> {
  return { status: 'idle', fileName: null, summary: null, error: null };
}

function triggerBlobDownload(buffer: ArrayBuffer, fileName: string) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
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
  const [settings, setSettings] = useState<ProcessSettings>(DEFAULT_SETTINGS);
  const [overrides, setOverrides] = useState<ProcessOverrides>(EMPTY_OVERRIDES);
  const [result, setResult] = useState<ProcessResult | null>(null);
  const [processing, setProcessing] = useState(false);
  const [exporting, setExporting] = useState<'main' | 'exceptions' | null>(null);
  const [confirmStartOverOpen, setConfirmStartOverOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const runProcess = useCallback(
    async (nextSettings: ProcessSettings, nextOverrides: ProcessOverrides, navigateToReview: boolean) => {
      setProcessing(true);
      setBannerError(null);
      try {
        const processed = await getClient().process(nextSettings, nextOverrides);
        setResult(processed);
        if (navigateToReview) {
          setStep('review');
        }
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Failed to process files.');
      } finally {
        setProcessing(false);
      }
    },
    [],
  );

  const handleUploadSamooha = useCallback(async (file: File) => {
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
  }, []);

  const handleUploadPack = useCallback(async (file: File) => {
    setBannerError(null);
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
  }, []);

  const handleRejectFile = useCallback(
    (kind: 'samooha' | 'pack', fileName: string, message: string) => {
      const slot: FileSlotState<never> = {
        status: 'error',
        fileName,
        summary: null,
        error: message,
      };
      if (kind === 'samooha') setSamooha(slot);
      else setPack(slot);
    },
    [],
  );

  const handleSettingsChange = useCallback(
    (next: ProcessSettings) => {
      setSettings(next);
      // If we already have a processed result, keep it live-updated when settings change
      if (result !== null && next.stockTakeName.trim()) {
        void runProcess(next, overrides, false);
      }
    },
    [result, overrides, runProcess],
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

  const handleConflictChoice = useCallback(
    (rowIndex: number, choice: ConflictChoice | null) => {
      const nextChoices = { ...overrides.conflictChoices };
      if (choice === null) {
        delete nextChoices[rowIndex];
      } else {
        nextChoices[rowIndex] = choice;
      }
      const nextOverrides: ProcessOverrides = { ...overrides, conflictChoices: nextChoices };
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
        const buffer = await getClient().exportWorkbook(cleanName, kind);
        const base = sanitizeFileName(cleanName);
        const fileName = kind === 'main' ? `${base}.xlsx` : `${base}-exceptions.xlsx`;
        triggerBlobDownload(buffer, fileName);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Failed to generate Excel file.');
      } finally {
        setExporting(null);
      }
    },
    [settings.stockTakeName],
  );

  const handleConfirmStartOver = useCallback(async () => {
    setConfirmStartOverOpen(false);
    setBannerError(null);
    try {
      await getClient().reset();
    } catch {
      // Worker will be reset cleanly on next upload regardless
    }
    setSamooha(emptySlot());
    setPack(emptySlot());
    setSettings(DEFAULT_SETTINGS);
    setOverrides(EMPTY_OVERRIDES);
    setResult(null);
    setStep('upload');
  }, []);

  const canAccessSettings = samooha.status === 'ready' && pack.status === 'ready';
  const canAccessReview = canAccessSettings && result !== null;
  const hasAnyData =
    samooha.status !== 'idle' || pack.status !== 'idle' || result !== null;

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
              processing={processing}
              onChange={handleSettingsChange}
              onBack={() => setStep('upload')}
              onProcess={() => void runProcess(settings, overrides, true)}
            />
          )}

          {step === 'review' && result && (
            <ReviewStep
              settings={settings}
              overrides={overrides}
              result={result}
              exporting={exporting}
              onSetFixDuplicates={handleSetFixDuplicates}
              onSetReplaceAll={handleSetReplaceAll}
              onConflictChoice={handleConflictChoice}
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
        description="This will clear both uploaded files, your settings, and all conflict choices from memory."
        confirmLabel="Clear & start over"
        onConfirm={() => void handleConfirmStartOver()}
        onCancel={() => setConfirmStartOverOpen(false)}
      />
    </div>
  );
}

export default App;
