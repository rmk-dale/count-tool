import { useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Upload,
} from 'lucide-react';

interface DropCardProps {
  id: string;
  title: string;
  subtitle: string;
  status: 'idle' | 'parsing' | 'ready' | 'error';
  fileName: string | null;
  error: string | null;
  checklist: string[];
  notices?: string[];
  onFileSelected: (file: File) => void;
  onRemoveFile?: () => void;
  /** Shrink the loaded state to one line, to leave room for content below the card. */
  compactWhenReady?: boolean;
}

export function DropCard({
  id,
  title,
  subtitle,
  status,
  fileName,
  error,
  checklist,
  notices = [],
  onFileSelected,
  onRemoveFile,
  compactWhenReady = false,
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

  const compact = compactWhenReady && status === 'ready';

  const noticesBlock = notices.length > 0 && (
    <div
      className="mt-3 space-y-1.5 rounded-md border px-2.5 py-2 text-xs"
      role="status"
      style={{
        backgroundColor: 'var(--warn-bg)',
        borderColor: 'var(--warn-text)',
        color: 'var(--warn-text)',
      }}
    >
      {notices.map((notice) => (
        <div key={notice} className="flex items-start gap-1.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ))}
    </div>
  );

  const fileButtons = (
    <>
      {onRemoveFile && (
        <button
          type="button"
          onClick={onRemoveFile}
          className="rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-90"
          style={{
            backgroundColor: 'var(--surface-panel)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-secondary)',
          }}
        >
          Remove file
        </button>
      )}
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
    </>
  );

  return (
    <div
      className={`flex flex-col rounded-xl border transition-colors ${compact ? 'px-4 py-2' : 'p-5'}`}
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
      {!compact && (
        <div className="mb-4 flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {title}
            </h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              {subtitle}
            </p>
          </div>
          <FileSpreadsheet
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--text-muted)' }}
            aria-hidden="true"
          />
        </div>
      )}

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
          <Upload
            className="mb-2.5 h-5 w-5"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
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
          <Loader2
            className="mb-2.5 h-5 w-5 animate-spin"
            style={{ color: 'var(--accent)' }}
            aria-hidden="true"
          />
          <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            Parsing {fileName}…
          </span>
        </div>
      )}

      {compact && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <CheckCircle2
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--ok-text)' }}
              aria-hidden="true"
            />
            <span
              className="min-w-0 truncate text-sm font-medium"
              style={{ color: 'var(--text-primary)' }}
              title={fileName ?? undefined}
            >
              {fileName}
            </span>
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {checklist.join(' · ')}
            </span>
            <div className="ml-auto flex gap-2">{fileButtons}</div>
          </div>
          {noticesBlock}
        </>
      )}

      {status === 'ready' && !compact && (
        <div className="flex flex-1 flex-col justify-between">
          <div
            className="rounded-lg border p-3.5"
            style={{
              backgroundColor: 'var(--surface-panel)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--ok-text)' }}
                aria-hidden="true"
              />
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
            {noticesBlock}
          </div>

          <div className="mt-4 flex flex-wrap justify-end gap-2">{fileButtons}</div>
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
                  <p
                    className="truncate text-xs font-semibold"
                    style={{ color: 'var(--err-text)' }}
                  >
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
