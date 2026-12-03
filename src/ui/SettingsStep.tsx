import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import { formatGeneratedBatch } from '../core/process';
import type { DuplicateKey, PaddingOption, ProcessSettings, UomMode } from '../core/types';

interface SettingsStepProps {
  settings: ProcessSettings;
  suggestedDocNumber: string | null;
  processing: boolean;
  onChange: (next: ProcessSettings) => void;
  onBack: () => void;
  onProcess: () => void;
}

const NAME_REGEX = /^[A-Za-z0-9_-]+$/;

export function SettingsStep({
  settings,
  suggestedDocNumber,
  processing,
  onChange,
  onBack,
  onProcess,
}: SettingsStepProps) {
  const trimmedName = settings.stockTakeName.trim();
  let nameError: string | null = null;
  if (!trimmedName) {
    nameError = 'Stock take name is required.';
  } else if (!NAME_REGEX.test(trimmedName)) {
    nameError = 'Only letters (A–Z), digits (0–9), hyphens (-), and underscores (_) are allowed.';
  }

  const startInvalid =
    !Number.isFinite(settings.startNumber) ||
    settings.startNumber < 0 ||
    !Number.isInteger(settings.startNumber);

  const canProcess = !nameError && !startInvalid && !processing;

  const previewValue = trimmedName
    ? formatGeneratedBatch(trimmedName, Math.max(0, Math.floor(settings.startNumber || 0)), settings.padding)
    : '—';

  const paddingOptions: Array<{ value: PaddingOption; label: string }> = [
    { value: 0, label: 'None' },
    { value: 2, label: '2 digits' },
    { value: 3, label: '3 digits' },
  ];

  const uomOptions: Array<{ value: UomMode; label: string; desc: string }> = [
    {
      value: 'blank',
      label: 'Leave blank',
      desc: 'Write UOM exactly as in The Pack file (normally empty).',
    },
    {
      value: 'fill',
      label: 'Fill from Samooha',
      desc: 'Fill empty Pack UOM cells from the matched Samooha row (or same product for N/A rows).',
    },
  ];

  const dupKeyOptions: Array<{ value: DuplicateKey; label: string; desc: string }> = [
    {
      value: 'batch',
      label: 'Batch',
      desc: 'Flag rows when the same batch number appears on 2+ rows.',
    },
    {
      value: 'product+batch',
      label: 'Product + Batch',
      desc: 'Flag rows when the same product and batch appear on 2+ rows.',
    },
    {
      value: 'locator+product+batch',
      label: 'Locator + Product + Batch',
      desc: 'Flag rows only when locator, product, and batch all repeat.',
    },
  ];

  return (
    <form
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 lg:p-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (canProcess) onProcess();
      }}
    >
      <div>
        <h2 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Stock take settings
        </h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Configure how generated batch numbers, UOM values, and duplicate checks are applied.
        </p>
      </div>

      {/* Generated batch numbering card */}
      <section
        className="space-y-5 rounded-xl border p-5"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Generated batch numbers
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Used for N/A rows, duplicate replacements, or full replacement.
            </p>
          </div>
          <div
            className="rounded-lg border px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--surface-panel)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span style={{ color: 'var(--text-muted)' }}>First value: </span>
            <span className="font-mono-code font-semibold" style={{ color: 'var(--accent)' }}>
              {previewValue}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label
              htmlFor="stock-take-name"
              className="block text-xs font-medium"
              style={{ color: 'var(--text-primary)' }}
            >
              Stock take name
            </label>
            <input
              id="stock-take-name"
              type="text"
              value={settings.stockTakeName}
              onChange={(e) => onChange({ ...settings, stockTakeName: e.target.value })}
              placeholder="e.g. STK-25120001"
              aria-invalid={Boolean(nameError)}
              className="font-mono-code mt-1.5 w-full rounded-lg border px-3 py-2 text-sm uppercase"
              style={{
                backgroundColor: 'var(--surface-panel)',
                borderColor: nameError ? 'var(--err-text)' : 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            {nameError ? (
              <p className="mt-1 text-xs" role="alert" style={{ color: 'var(--err-text)' }}>
                {nameError}
              </p>
            ) : (
              suggestedDocNumber && (
                <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Pre-filled from Samooha Document # {suggestedDocNumber}. Allowed: A–Z, 0–9, -, _.
                </p>
              )
            )}
          </div>

          <div>
            <label
              htmlFor="start-number"
              className="block text-xs font-medium"
              style={{ color: 'var(--text-primary)' }}
            >
              Start number
            </label>
            <input
              id="start-number"
              type="number"
              min={0}
              step={1}
              value={Number.isNaN(settings.startNumber) ? '' : settings.startNumber}
              onChange={(e) => {
                const raw = e.target.value;
                const val = raw === '' ? 0 : Number.parseInt(raw, 10);
                onChange({ ...settings, startNumber: Number.isNaN(val) ? 0 : Math.max(0, val) });
              }}
              className="font-mono-code mt-1.5 w-full rounded-lg border px-3 py-2 text-sm"
              style={{
                backgroundColor: 'var(--surface-panel)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div>
            <span className="block text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
              Zero padding
            </span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Zero padding">
              {paddingOptions.map((opt) => {
                const selected = settings.padding === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onChange({ ...settings, padding: opt.value })}
                    className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--surface-subtle)' : 'var(--surface-panel)',
                      borderColor: selected ? 'var(--text-primary)' : 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* UOM card */}
      <section
        className="space-y-3 rounded-xl border p-5"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Unit of measure (UOM)
        </h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Unit of measure">
          {uomOptions.map((opt) => {
            const selected = settings.uom === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange({ ...settings, uom: opt.value })}
                className="rounded-lg border p-3.5 text-left transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--surface-subtle)' : 'var(--surface-panel)',
                  borderColor: selected ? 'var(--text-primary)' : 'var(--border-subtle)',
                }}
              >
                <span className="block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  {opt.label}
                </span>
                <span className="mt-1 block text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {opt.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Duplicate key card */}
      <section
        className="space-y-3 rounded-xl border p-5"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Duplicate batch rule
        </h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Duplicate batch rule">
          {dupKeyOptions.map((opt) => {
            const selected = settings.duplicateKey === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange({ ...settings, duplicateKey: opt.value })}
                className="rounded-lg border p-3.5 text-left transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--surface-subtle)' : 'var(--surface-panel)',
                  borderColor: selected ? 'var(--text-primary)' : 'var(--border-subtle)',
                }}
              >
                <span className="block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  {opt.label}
                </span>
                <span className="mt-1 block text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {opt.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div
        className="flex items-center justify-between border-t pt-5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors hover:opacity-90"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>

        <button
          type="submit"
          disabled={!canProcess}
          className="inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          {processing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Processing…
            </>
          ) : (
            <>
              Process
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
