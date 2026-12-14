import { ArrowRight } from 'lucide-react';
import { formatDateOrderChecklist } from '../core/dates';
import type { PackFileSummary, SamoohaFileSummary } from '../worker/protocol';
import { DropCard } from './DropCard';
import { validateFile, type FileSlotState } from './validateFile';

export type { FileSlotState };

interface UploadStepProps {
  samooha: FileSlotState<SamoohaFileSummary>;
  pack: FileSlotState<PackFileSummary>;
  onUploadSamooha: (file: File) => void;
  onUploadPack: (file: File) => void;
  onRejectFile: (kind: 'samooha' | 'pack', fileName: string, message: string) => void;
  onContinue: () => void;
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

  const packDateOrderNote = pack.summary ? formatDateOrderChecklist(pack.summary.dateInfo) : null;

  const packChecklist = pack.summary
    ? [
        `${pack.summary.locatorCount.toLocaleString()} locators`,
        `${pack.summary.rowCount.toLocaleString()} count rows`,
        ...(packDateOrderNote ? [packDateOrderNote] : []),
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
