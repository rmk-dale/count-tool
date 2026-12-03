import { useRef, useState, type DragEvent } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import type { PackFileSummary, SamoohaFileSummary } from '../worker/protocol';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.xlsx', '.xls', '.csv'];

export interface FileSlotState<T> {
  status: 'idle' | 'parsing' | 'ready' | 'error';
  fileName: string | null;
  summary: T | null;
  error: string | null;
}

interface UploadStepProps {
  samooha: FileSlotState<SamoohaFileSummary>;
  pack: FileSlotState<PackFileSummary>;
  onUploadSamooha: (file: File) => void;
  onUploadPack: (file: File) => void;
  onRejectFile: (kind: 'samooha' | 'pack', fileName: string, message: string) => void;
  onContinue: () => void;
}

function validateFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return `Unsupported file type "${file.name}". Please upload an .xlsx, .xls, or .csv file.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `File "${file.name}" exceeds the 20 MB limit.`;
  }
  if (file.size === 0) {
    return `File "${file.name}" is empty.`;
  }
  return null;
}

interface DropCardProps {
  id: string;
  title: string;
  subtitle: string;
  status: 'idle' | 'parsing' | 'ready' | 'error';
  fileName: string | null;
  error: string | null;
  checklist: string[];
  onFileSelected: (file: File) => void;
}

function DropCard({
  id,
  title,
  subtitle,
  status,
  fileName,
  error,
  checklist,
  onFileSelected,
}: DropCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      onFileSelected(file);
    }
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const openPicker = () => {
    inputRef.current?.click();
  };

  return (
    <div
      className="flex flex-col rounded-xl border p-5 transition-colors"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: dragging
          ? 'var(--accent)'
          : status === 'error'
            ? 'var(--err-text)'
            : 'var(--border-subtle)',
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            {title}
          </h3>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
            {subtitle}
          </p>
        </div>
        <FileSpreadsheet className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
      </div>

      <input
        ref={inputRef}
        id={id}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="sr-only"
        onChange={(e) => handleFiles(e.target.files)}
        aria-label={title}
      />

      {status === 'idle' && (
        <button
          type="button"
          onClick={openPicker}
          className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed px-4 py-10 text-center transition-colors hover:opacity-90"
          style={{
            backgroundColor: dragging ? 'var(--accent-soft)' : 'var(--surface-panel)',
            borderColor: dragging ? 'var(--accent)' : 'var(--border-strong)',
          }}
        >
          <Upload className="mb-2.5 h-5 w-5" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
          <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            Click to choose or drag &amp; drop
          </span>
          <span className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            .xlsx, .xls, or .csv · up to 20 MB
          </span>
        </button>
      )}

      {status === 'parsing' && (
        <div
          className="flex flex-1 flex-col items-center justify-center rounded-lg border px-4 py-10 text-center"
          style={{
            backgroundColor: 'var(--surface-panel)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <Loader2 className="mb-2.5 h-5 w-5 animate-spin" style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            Parsing {fileName}…
          </span>
        </div>
      )}

      {status === 'ready' && (
        <div className="flex flex-1 flex-col justify-between">
          <div
            className="rounded-lg border p-3.5"
            style={{
              backgroundColor: 'var(--surface-panel)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--ok-text)' }} aria-hidden="true" />
              <span
                className="truncate text-sm font-medium"
                style={{ color: 'var(--text-primary)' }}
                title={fileName ?? undefined}
              >
                {fileName}
              </span>
            </div>
            <ul className="mt-3 space-y-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {checklist.map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: 'var(--ok-text)' }}
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={openPicker}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-90"
              style={{
                backgroundColor: 'var(--surface-panel)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              Replace file
            </button>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="flex flex-1 flex-col justify-between">
          <div
            className="rounded-lg border p-3.5"
            role="alert"
            style={{
              backgroundColor: 'var(--err-bg)',
              borderColor: 'var(--err-text)',
            }}
          >
            <div className="flex items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--err-text)' }}
                aria-hidden="true"
              />
              <div className="min-w-0">
                {fileName && (
                  <p className="truncate text-xs font-semibold" style={{ color: 'var(--err-text)' }}>
                    {fileName}
                  </p>
                )}
                <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--err-text)' }}>
                  {error}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={openPicker}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-90"
              style={{
                backgroundColor: 'var(--surface-panel)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              Replace file
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function UploadStep({
  samooha,
  pack,
  onUploadSamooha,
  onUploadPack,
  onRejectFile,
  onContinue,
}: UploadStepProps) {
  const canContinue = samooha.status === 'ready' && pack.status === 'ready';

  const samoohaChecklist = samooha.summary
    ? [
        samooha.summary.documentNumber
          ? `Document # ${samooha.summary.documentNumber}`
          : 'No Document # found (enter stock take name in Settings)',
        `${samooha.summary.locatorCount.toLocaleString()} locators`,
        `${samooha.summary.rowCount.toLocaleString()} product rows`,
      ]
    : [];

  const packChecklist = pack.summary
    ? [
        `${pack.summary.locatorCount.toLocaleString()} locators`,
        `${pack.summary.rowCount.toLocaleString()} count rows`,
        'Order preserved from file',
      ]
    : [];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6 lg:p-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Upload count files
        </h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Drop the Samooha Locator Count Sheet and The Pack physical count. Both files are parsed
          locally in your browser.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <DropCard
          id="samooha-file-input"
          title="1. Samooha export"
          subtitle="Locator Count Sheet with system batches"
          status={samooha.status}
          fileName={samooha.fileName}
          error={samooha.error}
          checklist={samoohaChecklist}
          onFileSelected={(file) => {
            const err = validateFile(file);
            if (err) onRejectFile('samooha', file.name, err);
            else onUploadSamooha(file);
          }}
        />

        <DropCard
          id="pack-file-input"
          title="2. The Pack count"
          subtitle="Physical count with blank Batch Number column"
          status={pack.status}
          fileName={pack.fileName}
          error={pack.error}
          checklist={packChecklist}
          onFileSelected={(file) => {
            const err = validateFile(file);
            if (err) onRejectFile('pack', file.name, err);
            else onUploadPack(file);
          }}
        />
      </div>

      <div className="flex items-center justify-end border-t pt-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <button
          type="button"
          disabled={!canContinue}
          onClick={onContinue}
          className="inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          Continue
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
