import { useRef } from 'react';
import { formatIsoDisplayDate, resolveUnclearDate } from '../core/dates';
import type { DateInfo, DateOrder } from '../core/types';

interface DateOrderQuestionProps {
  title: string;
  dateInfo: DateInfo;
  value: DateOrder | null;
  onChange: (order: DateOrder) => void;
  showMissingHint?: boolean;
}

export function DateOrderQuestion({
  title,
  dateInfo,
  value,
  onChange,
  showMissingHint = false,
}: DateOrderQuestionProps) {
  const dmyRef = useRef<HTMLButtonElement>(null);
  const mdyRef = useRef<HTMLButtonElement>(null);

  const example = dateInfo.example ?? '05/12/2025';
  const dmyIso = resolveUnclearDate(example, 'dmy');
  const mdyIso = resolveUnclearDate(example, 'mdy');
  const dmyDisplay = dmyIso ? formatIsoDisplayDate(dmyIso) : example;
  const mdyDisplay = mdyIso ? formatIsoDisplayDate(mdyIso) : example;

  const count = dateInfo.unclearCount;
  const countLabel =
    count === 1
      ? `1 date can be read two ways, for example ${example}.`
      : `${count.toLocaleString()} dates can be read two ways, for example ${example}.`;

  const options: Array<{
    order: DateOrder;
    label: string;
    ref: React.RefObject<HTMLButtonElement>;
  }> = [
    { order: 'dmy', label: `Day first: ${dmyDisplay}`, ref: dmyRef },
    { order: 'mdy', label: `Month first: ${mdyDisplay}`, ref: mdyRef },
  ];

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = options[(idx + 1) % options.length]!;
      onChange(next.order);
      next.ref.current?.focus();
    }
  };

  return (
    <section
      className="space-y-3 rounded-xl border p-5"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div>
        <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {title}
        </h3>
        <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {countLabel}
          {dateInfo.mixed && (
            <>
              {' '}
              This file mixes day-first and month-first dates, so check the rows marked &quot;Check
              date&quot;.
            </>
          )}
        </p>
      </div>

      <div
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        role="radiogroup"
        aria-label={title}
      >
        {options.map((opt, idx) => {
          const selected = value === opt.order;
          return (
            <button
              key={opt.order}
              ref={opt.ref}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(opt.order)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className="rounded-lg border px-3.5 py-2.5 text-left text-sm font-medium transition-colors"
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

      {showMissingHint && value === null && (
        <p className="text-xs font-medium" style={{ color: 'var(--warn-text)' }}>
          Choose how to read the dates.
        </p>
      )}
    </section>
  );
}
