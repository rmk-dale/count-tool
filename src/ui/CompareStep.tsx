import { useMemo, useRef, useState } from 'react';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { formatDateOrderChecklist, formatIsoDisplayDate } from '../core/dates';
import type {
  CompareResult,
  CompareResultKind,
  CompareRow,
  DateOrder,
} from '../core/types';
import type { ManualFileSummary } from '../worker/protocol';
import { DateOrderQuestion } from './DateOrderQuestion';
import { DropCard } from './DropCard';
import { validateFile, type FileSlotState } from './validateFile';

export type CompareFilterId =
  | 'toCheck'
  | 'all'
  | 'match'
  | 'batch'
  | 'quantity'
  | 'other'
  | 'onlyManual'
  | 'onlyApp'
  | 'stkNumber'
  | 'zeroQty';

interface CompareStepProps {
  manual: FileSlotState<ManualFileSummary>;
  manualDateOrder: DateOrder | null;
  compareResult: CompareResult | null;
  activeFilter: CompareFilterId;
  onChangeManualDateOrder: (order: DateOrder) => void;
  onChangeFilter: (filter: CompareFilterId) => void;
  onUploadManual: (file: File) => void;
  onRejectManual: (fileName: string, message: string) => void;
  onRemoveManual: () => void;
  onBack: () => void;
  onContinueToReview: () => void;
}

function formatDisplayDate(value: string | null): string {
  if (!value) return '(blank)';
  return formatIsoDisplayDate(value);
}

function formatDiffValue(column: string, value: string | null): string {
  if (!value) return '(blank)';
  if (column === 'Mfg Date' || column === 'Expiry Date') {
    return formatDisplayDate(value);
  }
  return value;
}

const RESULT_META: Record<
  CompareResultKind,
  { label: string; tone: 'ok' | 'warn' | 'neutral' }
> = {
  match: { label: 'Match', tone: 'ok' },
  batch: { label: 'Batch', tone: 'warn' },
  quantity: { label: 'Quantity', tone: 'warn' },
  other: { label: 'Other', tone: 'warn' },
  onlyManual: { label: 'Only in manual', tone: 'warn' },
  onlyApp: { label: 'Only in app', tone: 'warn' },
  stkNumber: { label: 'STK number', tone: 'neutral' },
  zeroQty: { label: 'Zero qty', tone: 'neutral' },
};

const FILTER_CHIPS: Array<{ id: CompareFilterId; label: string; alwaysShow?: boolean }> = [
  { id: 'toCheck', label: 'To check', alwaysShow: true },
  { id: 'all', label: 'All', alwaysShow: true },
  { id: 'match', label: 'Matching' },
  { id: 'batch', label: 'Batch different' },
  { id: 'quantity', label: 'Quantity different' },
  { id: 'other', label: 'Other columns' },
  { id: 'onlyManual', label: 'Only in manual' },
  { id: 'onlyApp', label: 'Only in this app' },
  { id: 'stkNumber', label: 'STK number only' },
  { id: 'zeroQty', label: 'Zero qty' },
];

function ResultPill({ kind }: { kind: CompareResultKind }) {
  const meta = RESULT_META[kind];
  const style =
    meta.tone === 'ok'
      ? { backgroundColor: 'var(--ok-bg)', color: 'var(--ok-text)' }
      : meta.tone === 'warn'
        ? { backgroundColor: 'var(--warn-bg)', color: 'var(--warn-text)' }
        : { backgroundColor: 'var(--surface-subtle)', color: 'var(--text-secondary)' };

  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap"
      style={style}
    >
      {meta.label}
    </span>
  );
}

const columnHelper = createColumnHelper<CompareRow>();

export function CompareStep({
  manual,
  manualDateOrder,
  compareResult,
  activeFilter,
  onChangeManualDateOrder,
  onChangeFilter,
  onUploadManual,
  onRejectManual,
  onRemoveManual,
  onBack,
  onContinueToReview,
}: CompareStepProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const tableContainerRef = useRef<HTMLDivElement>(null);

  const manualDateOrderNote = manual.summary
    ? formatDateOrderChecklist(manual.summary.dateInfo)
    : null;

  const manualChecklist = manual.summary
    ? [
        `Sheet: ${manual.summary.sheetName}`,
        `${manual.summary.rowCount.toLocaleString()} count rows`,
        ...(manualDateOrderNote ? [manualDateOrderNote] : []),
      ]
    : [];

  const manualNotices = useMemo(() => {
    if (!manual.summary) return [];
    const list: string[] = [];
    if (manual.summary.missingColumns.length > 0) {
      list.push(`Not compared (column missing): ${manual.summary.missingColumns.join(', ')}`);
    }
    if (manual.summary.allBatchesEmpty) {
      list.push(
        'Every Batch Number is empty. Is this the Pack count instead of the finished manual file?',
      );
    }
    return list;
  }, [manual.summary]);

  const missingQtyColumn = manual.summary?.missingColumns.includes('Quantity') ?? false;

  const filteredRows = useMemo(() => {
    if (!compareResult) return [];
    const q = searchQuery.trim().toLowerCase();
    return compareResult.rows.filter((row) => {
      if (activeFilter === 'toCheck' && !row.toCheck) return false;
      if (
        activeFilter !== 'toCheck' &&
        activeFilter !== 'all' &&
        !row.results.includes(activeFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.locator.toLowerCase().includes(q) ||
        row.product.toLowerCase().includes(q) ||
        (row.manualBatch?.toLowerCase().includes(q) ?? false) ||
        (row.appBatch?.toLowerCase().includes(q) ?? false) ||
        (row.manualQtyText?.toLowerCase().includes(q) ?? false) ||
        (row.note?.toLowerCase().includes(q) ?? false) ||
        row.otherDiffs.some(
          (d) =>
            d.column.toLowerCase().includes(q) ||
            (d.manual?.toLowerCase().includes(q) ?? false) ||
            (d.app?.toLowerCase().includes(q) ?? false),
        )
      );
    });
  }, [compareResult, activeFilter, searchQuery]);

  const columns = useMemo(
    () => [
      columnHelper.accessor('locator', {
        header: 'Locator',
        size: 100,
        cell: (info) => (
          <span className="font-mono-code text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('product', {
        header: 'Product',
        size: 140,
        cell: (info) => (
          <span className="font-mono-code text-xs" style={{ color: 'var(--text-primary)' }}>
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('manualBatch', {
        header: 'Manual batch',
        size: 145,
        cell: (info) => {
          const row = info.row.original;
          const hasManualSide = !row.results.includes('onlyApp');
          if (!hasManualSide) {
            return (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                —
              </span>
            );
          }
          const isDiff = row.results.includes('batch');
          const val = row.manualBatch;
          return (
            <span
              className={`font-mono-code inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs ${
                isDiff ? 'font-bold' : ''
              }`}
              style={
                isDiff
                  ? { backgroundColor: 'var(--warn-bg)', color: 'var(--warn-text)' }
                  : { color: val ? 'var(--text-primary)' : 'var(--text-muted)' }
              }
            >
              {val || '(blank)'}
            </span>
          );
        },
      }),
      columnHelper.accessor('appBatch', {
        header: 'App batch',
        size: 145,
        cell: (info) => {
          const row = info.row.original;
          const hasAppSide =
            !row.results.includes('onlyManual') && !row.results.includes('zeroQty');
          if (!hasAppSide) {
            return (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                —
              </span>
            );
          }
          const isDiff = row.results.includes('batch');
          const val = row.appBatch;
          return (
            <span
              className={`font-mono-code inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs ${
                isDiff ? 'font-bold' : row.appBatchIsGenerated ? 'font-semibold' : ''
              }`}
              style={
                isDiff
                  ? {
                      backgroundColor: 'var(--warn-bg)',
                      color: row.appBatchIsGenerated ? 'var(--accent)' : 'var(--warn-text)',
                    }
                  : {
                      color: row.appBatchIsGenerated
                        ? 'var(--accent)'
                        : val
                          ? 'var(--text-primary)'
                          : 'var(--text-muted)',
                    }
              }
            >
              {val || '(blank)'}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: 'manualQty',
        header: 'Manual qty',
        size: 90,
        cell: (info) => {
          const row = info.row.original;
          const hasManualSide = !row.results.includes('onlyApp');
          if (!hasManualSide || missingQtyColumn) {
            return (
              <span className="block text-right text-xs" style={{ color: 'var(--text-muted)' }}>
                —
              </span>
            );
          }
          const isDiff = row.results.includes('quantity');
          const text =
            row.manualQtyText !== null
              ? row.manualQtyText
              : row.manualQty !== null
                ? row.manualQty.toLocaleString()
                : '(blank)';
          return (
            <span
              className={`font-mono-code block rounded px-1.5 py-0.5 text-right text-xs ${
                isDiff ? 'font-bold' : ''
              }`}
              style={
                isDiff
                  ? { backgroundColor: 'var(--warn-bg)', color: 'var(--warn-text)' }
                  : {
                      color:
                        row.manualQty === null && row.manualQtyText === null
                          ? 'var(--text-muted)'
                          : 'var(--text-primary)',
                    }
              }
            >
              {text}
            </span>
          );
        },
      }),
      columnHelper.accessor('appQty', {
        header: 'App qty',
        size: 85,
        cell: (info) => {
          const row = info.row.original;
          const hasAppSide =
            !row.results.includes('onlyManual') && !row.results.includes('zeroQty');
          if (!hasAppSide) {
            return (
              <span className="block text-right text-xs" style={{ color: 'var(--text-muted)' }}>
                —
              </span>
            );
          }
          const isDiff = row.results.includes('quantity');
          const val = row.appQty;
          return (
            <span
              className={`font-mono-code block rounded px-1.5 py-0.5 text-right text-xs ${
                isDiff ? 'font-bold' : ''
              }`}
              style={
                isDiff
                  ? { backgroundColor: 'var(--warn-bg)', color: 'var(--warn-text)' }
                  : { color: val === null ? 'var(--text-muted)' : 'var(--text-primary)' }
              }
            >
              {val === null ? '(blank)' : val.toLocaleString()}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: 'result',
        header: 'Result',
        size: 250,
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="space-y-1 py-0.5 text-xs">
              <div className="flex flex-wrap gap-1">
                {row.results.map((kind) => (
                  <ResultPill key={kind} kind={kind} />
                ))}
              </div>
              {row.otherDiffs.map((diff) => (
                <div key={diff.column} style={{ color: 'var(--warn-text)' }}>
                  <span className="font-semibold">{diff.column}:</span>{' '}
                  {formatDiffValue(diff.column, diff.manual)} →{' '}
                  {formatDiffValue(diff.column, diff.app)}
                </div>
              ))}
              {row.note && (
                <div style={{ color: 'var(--text-secondary)' }}>{row.note}</div>
              )}
              {row.manualRow !== null && (
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Manual row {row.manualRow.toLocaleString()}
                </div>
              )}
            </div>
          );
        },
      }),
    ],
    [missingQtyColumn],
  );

  const table = useReactTable({
    data: filteredRows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const tableRows = table.getRowModel().rows;

  const rowVirtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => 48,
    overscan: 12,
  });

  const totals = compareResult?.totals;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div
        className="shrink-0 space-y-4 border-b px-6 py-4"
        style={{
          backgroundColor: 'var(--surface-panel)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div>
          <h2 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Compare with manual file
          </h2>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            Check the file you made by hand against this app&apos;s current result, including any
            batch replacements.
          </p>
        </div>

        <DropCard
          id="manual-file-input"
          title="Manual count file (optional)"
          subtitle="Finished count file prepared by hand for Samooha"
          status={manual.status}
          fileName={manual.fileName}
          error={manual.error}
          checklist={manualChecklist}
          notices={manualNotices}
          compactWhenReady
          onFileSelected={(file) => {
            const err = validateFile(file);
            if (err) onRejectManual(file.name, err);
            else onUploadManual(file);
          }}
          onRemoveFile={manual.status === 'ready' ? onRemoveManual : undefined}
        />

        {manual.status === 'ready' && manual.summary?.dateInfo.needsChoice && (
          <DateOrderQuestion
            title="How are dates written in the manual file?"
            dateInfo={manual.summary.dateInfo}
            value={manualDateOrder}
            onChange={onChangeManualDateOrder}
            showMissingHint
          />
        )}

        {totals && (
          <>
            {/* Summary banner (§6 Step 3) */}
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border px-4 py-3 text-xs"
              style={
                !totals.hasSharedKeys || totals.toCheck > 0
                  ? {
                      backgroundColor: 'var(--warn-bg)',
                      borderColor: 'var(--warn-text)',
                      color: 'var(--warn-text)',
                    }
                  : {
                      backgroundColor: 'var(--ok-bg)',
                      borderColor: 'var(--ok-text)',
                      color: 'var(--ok-text)',
                    }
              }
            >
              <div className="flex items-center gap-2 font-semibold">
                {!totals.hasSharedKeys ? (
                  <>
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      No rows share a locator and product. Are both files from the same stock take?
                    </span>
                  </>
                ) : totals.toCheck > 0 ? (
                  <>
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {totals.toCheck.toLocaleString()}{' '}
                      {totals.toCheck === 1 ? 'row' : 'rows'} to check
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>No differences to check</span>
                  </>
                )}
              </div>
              <p className="mt-1 font-normal" style={{ color: 'var(--text-secondary)' }}>
                {totals.match.toLocaleString()} rows match · Manual file:{' '}
                {totals.manualRows.toLocaleString()} rows · This app:{' '}
                {totals.appRows.toLocaleString()} rows
              </p>
              {totals.stkNumber > 0 && (
                <p className="mt-1 font-normal" style={{ color: 'var(--text-secondary)' }}>
                  {totals.stkNumber.toLocaleString()}{' '}
                  {totals.stkNumber === 1 ? 'row differs' : 'rows differ'} only in{' '}
                  {totals.stkNumber === 1 ? 'its' : 'their'} STK number. This is normal when the
                  two files number rows in a different order.
                </p>
              )}
            </div>

            {/* Filter chips + Search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Filter comparison rows"
              >
                {FILTER_CHIPS.map((chip) => {
                  const count =
                    chip.id === 'toCheck'
                      ? totals.toCheck
                      : chip.id === 'all'
                        ? compareResult.rows.length
                        : totals[chip.id];
                  if (!chip.alwaysShow && count === 0) return null;
                  const active = activeFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeFilter(chip.id)}
                      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors"
                      style={{
                        backgroundColor: active
                          ? 'var(--text-primary)'
                          : 'var(--surface-elevated)',
                        borderColor: active ? 'var(--text-primary)' : 'var(--border-subtle)',
                        color: active ? 'var(--surface-elevated)' : 'var(--text-primary)',
                      }}
                    >
                      <span>{chip.label}</span>
                      <span className="font-mono-code text-[11px] opacity-80">
                        {count.toLocaleString()}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search locator, product, batch…"
                  aria-label="Search comparison table"
                  className="w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Virtualized Table (only when a manual file comparison is active) */}
      <div
        ref={tableContainerRef}
        className="min-h-0 flex-1 overflow-auto"
        style={{ backgroundColor: compareResult ? 'var(--surface-elevated)' : 'var(--surface-canvas)' }}
      >
        {compareResult && (
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead
              className="sticky top-0 z-10 border-b"
              style={{
                backgroundColor: 'var(--surface-panel)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => (
                    <th
                      key={header.id}
                      scope="col"
                      style={{
                        width: header.getSize(),
                        color: 'var(--text-secondary)',
                      }}
                      className={`px-3 py-2.5 text-[11px] font-semibold tracking-wide uppercase ${
                        header.id === 'manualQty' || header.id === 'appQty'
                          ? 'text-right'
                          : 'text-left'
                      }`}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>

            <tbody>
              {tableRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-6 py-12 text-center text-sm"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    No rows match this filter.
                  </td>
                </tr>
              ) : (
                <>
                  {rowVirtualizer.getVirtualItems().length > 0 && (
                    <tr style={{ height: `${rowVirtualizer.getVirtualItems()[0]!.start}px` }}>
                      <td colSpan={columns.length} className="p-0" />
                    </tr>
                  )}
                  {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                    const row = tableRows[virtualRow.index]!;
                    return (
                      <tr
                        key={row.id}
                        ref={rowVirtualizer.measureElement}
                        data-index={virtualRow.index}
                        className="border-b transition-colors"
                        style={{
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <td
                            key={cell.id}
                            className="px-3 py-1.5 align-top"
                            style={{ maxWidth: cell.column.getSize() }}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  {rowVirtualizer.getVirtualItems().length > 0 && (
                    <tr
                      style={{
                        height: `${
                          rowVirtualizer.getTotalSize() -
                          rowVirtualizer.getVirtualItems()[
                            rowVirtualizer.getVirtualItems().length - 1
                          ]!.end
                        }px`,
                      }}
                    >
                      <td colSpan={columns.length} className="p-0" />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer */}
      <div
        className="flex shrink-0 items-center justify-between border-t px-6 py-3.5"
        style={{
          backgroundColor: 'var(--surface-panel)',
          borderColor: 'var(--border-subtle)',
        }}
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
          type="button"
          onClick={onContinueToReview}
          className="inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-medium text-white transition-opacity hover:opacity-95"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          Continue to review &amp; download
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
