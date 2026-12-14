import {
  Check,
  FileSpreadsheet,
  GitCompareArrows,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Table2,
} from 'lucide-react';

export type StepId = 'upload' | 'settings' | 'compare' | 'review';

interface LeftRailProps {
  currentStep: StepId;
  canAccessSettings: boolean;
  canAccessReview: boolean;
  hasAnyData: boolean;
  samoohaReady: boolean;
  packReady: boolean;
  hasProcessed: boolean;
  compareComplete: boolean;
  onSelectStep: (step: StepId) => void;
  onRequestStartOver: () => void;
}

const STEPS: Array<{
  id: StepId;
  number: string;
  label: string;
  sublabel: string;
  icon: typeof FileSpreadsheet;
}> = [
  {
    id: 'upload',
    number: '01',
    label: 'Upload',
    sublabel: 'Samooha & Pack files',
    icon: FileSpreadsheet,
  },
  {
    id: 'settings',
    number: '02',
    label: 'Settings',
    sublabel: 'Stock take & rules',
    icon: SlidersHorizontal,
  },
  {
    id: 'compare',
    number: '03',
    label: 'Compare',
    sublabel: 'Optional check',
    icon: GitCompareArrows,
  },
  {
    id: 'review',
    number: '04',
    label: 'Review & download',
    sublabel: 'Verify & export file',
    icon: Table2,
  },
];

export function LeftRail({
  currentStep,
  canAccessSettings,
  canAccessReview,
  hasAnyData,
  samoohaReady,
  packReady,
  hasProcessed,
  compareComplete,
  onSelectStep,
  onRequestStartOver,
}: LeftRailProps) {
  const isEnabled = (id: StepId) => {
    if (id === 'upload') return true;
    if (id === 'settings') return canAccessSettings;
    return canAccessReview;
  };

  const isCompleted = (id: StepId) => {
    if (id === 'upload') return samoohaReady && packReady;
    if (id === 'settings') return hasProcessed;
    if (id === 'compare') return compareComplete;
    return false;
  };

  return (
    <aside
      className="flex w-56 shrink-0 flex-col justify-between border-r p-4 lg:w-64 lg:p-5"
      style={{
        backgroundColor: 'var(--surface-panel)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div>
        <div className="mb-7 flex items-center gap-2.5 px-1">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white"
            style={{ backgroundColor: 'var(--accent)' }}
            aria-hidden="true"
          >
            CT
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Count Tool
            </h1>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Batch number fill
            </p>
          </div>
        </div>

        <nav aria-label="Workflow steps" className="space-y-1.5">
          {STEPS.map((step) => {
            const active = currentStep === step.id;
            const enabled = isEnabled(step.id);
            const completed = isCompleted(step.id);
            const Icon = step.icon;

            return (
              <button
                key={step.id}
                type="button"
                disabled={!enabled}
                onClick={() => enabled && onSelectStep(step.id)}
                aria-current={active ? 'step' : undefined}
                className="flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                style={{
                  backgroundColor: active ? 'var(--surface-elevated)' : 'transparent',
                  borderColor: active ? 'var(--border-strong)' : 'transparent',
                  color: 'var(--text-primary)',
                }}
              >
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-medium"
                  style={{
                    backgroundColor: active
                      ? 'var(--surface-subtle)'
                      : completed
                        ? 'var(--ok-bg)'
                        : 'var(--surface-subtle)',
                    color: completed && !active ? 'var(--ok-text)' : 'var(--text-primary)',
                  }}
                >
                  {completed && !active ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{step.label}</span>
                  <span className="block truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                    {step.sublabel}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        {hasAnyData && (
          <button
            type="button"
            onClick={onRequestStartOver}
            className="flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Start over
          </button>
        )}

        <div
          className="flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs"
          style={{
            backgroundColor: 'var(--surface-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Browser-only processing. Files never leave this device.</span>
        </div>
      </div>
    </aside>
  );
}
