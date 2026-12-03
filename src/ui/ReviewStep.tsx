import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileWarning,
  MoreHorizontal,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type {
  BatchMode,
  ConflictChoice,
  ProcessedRow,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
  RowFlag,
} from '../core/types';
import { sanitizeFileName } from '../core/writeOutput';

interface ReviewStepProps {
  settings: ProcessSettings;
  overrides: ProcessOverrides;
  result: ProcessResult;
  exporting: 'main' | 'exceptions' | null;
  onChangeMode: (mode: BatchMode) => void;
  onConflictChoice: (rowIndex: number, choice: ConflictChoice | null) => void;
  onBulkReplaceBatch: (batch: string) => void;
  onUndoReplaceBatch: (batch: string) => void;
  onDownloadMain: () => void;
  onDownloadExceptions: () => void;
  onRequestStartOver: () => void;
}

type FilterId = 'all' | RowFlag;

const MODE_OPTIONS: Array<{ value: BatchMode; label: string; description: string }> = [
  {
    value: 'keep',
    label: 'Use Samooha batches',
    description: 'Only N/A rows (and conflicts set to Generate) get generated batches.',
  },
  {
    value: 'dup',
    label: 'Fix duplicates',
    description:
      'Also generate for every row whose batch is a duplicate. Use when Samooha rejects the file for duplicates.',
  },
  {
    value: 'all',
    label: 'Replace all with STK numbers',
    description: 'Every row gets a generated batch. Conflicts need no choice.',
  },
];

const FLAG_META: Record<RowFlag, { label: string; tone: 'neutral' | 'ok' | 'warn' | 'err' }> = {
  found: { label: 'Found', tone: 'ok' },
  na: { label: 'N/A', tone: 'warn' },
  conflict: { label: 'Conflict', tone: 'err' },
  duplicateBatch: { label: 'Duplicate batch', tone: 'warn' },
  zeroQty: { label: 'Zero qty', tone: 'neutral' },
  duplicateRow: { label: 'Duplicate row', tone: 'warn' },
  clash: { label: 'Name clash', tone: 'err' },
};

const FILTER_ORDER: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'found', label: 'Found' },
  { id: 'na', label: 'N/A' },
  { id: 'conflict', label: 'Conflict' },
  { id: 'duplicateBatch', label: 'Duplicate batch' },
  { id: 'zeroQty', label: 'Zero qty' },
  { id: 'duplicateRow', label: 'Duplicate row' },
  { id: 'clash', label: 'Name clash' },
];

const columnHelper = createColumnHelper<ProcessedRow>();

function FlagPill({ flag }: { flag: RowFlag }) {
  const meta = FLAG_META[flag];
  const style =
    meta.tone === 'ok'
      ? { backgroundColor: 'var(--ok-bg)', color: 'var(--ok-text)' }
      : meta.tone === 'warn'
        ? { backgroundColor: 'var(--warn-bg)', color: 'var(--warn-text)' }
        : meta.tone === 'err'
          ? { backgroundColor: 'var(--err-bg)', color: 'var(--err-text)' }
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

export function ReviewStep({
  settings,
  overrides,
  result,
  exporting,
  onChangeMode,
  onConflictChoice,
  onBulkReplaceBatch,
  onUndoReplaceBatch,
  onDownloadMain,
  onDownloadExceptions,
  onRequestStartOver,
}: ReviewStepProps) {
  const [activeFilter, setActiveFilter] = useState<FilterId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openMenuRowIndex, setOpenMenuRowIndex] = useState<number | null>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openMenuRowIndex === null) return;
    const handleClickOutside = () => setOpenMenuRowIndex(null);
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuRowIndex(null);
    };
    window.addEventListener('click', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenuRowIndex]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return result.rows.filter((row) => {
      if (activeFilter !== 'all' && !row.flags.includes(activeFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        row.locator.toLowerCase().includes(q) ||
        row.product.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        (row.batchNumber?.toLowerCase().includes(q) ?? false) ||
        (row.uom?.toLowerCase().includes(q) ?? false) ||
        (row.remarks?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [result.rows, activeFilter, searchQuery]);

  const columns = useMemo(
    () => [
      columnHelper.accessor('locator', {
        header: 'Locator',
        size: 105,
        cell: (info) => (
          <span className="font-mono-code text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('product', {
        header: 'Product',
        size: 145,
        cell: (info) => (
          <span className="font-mono-code text-xs" style={{ color: 'var(--text-primary)' }}>
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('description', {
        header: 'Description',
        size: 240,
        cell: (info) => (
          <span
            className="block truncate text-xs"
            style={{ color: 'var(--text-secondary)' }}
            title={info.getValue()}
          >
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('uom', {
        header: 'UOM',
        size: 72,
        cell: (info) => (
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {info.getValue() ?? ''}
          </span>
        ),
      }),
      columnHelper.accessor('quantity', {
        header: 'Qty',
        size: 68,
        cell: (info) => {
          const val = info.getValue();
          return (
            <span
              className="font-mono-code block text-right text-xs"
              style={{ color: val === 0 || val === null ? 'var(--warn-text)' : 'var(--text-primary)' }}
            >
              {val === null ? '—' : val.toLocaleString()}
            </span>
          );
        },
      }),
      columnHelper.accessor('batchNumber', {
        header: 'Batch Number',
        size: 230,
        cell: (info) => {
          const row = info.row.original;
          const isConflict = row.flags.includes('conflict');

          if (isConflict && settings.mode !== 'all') {
            const choice = overrides.conflictChoices[row.index];
            const selectValue =
              choice?.type === 'generate'
                ? '__GENERATE__'
                : choice?.type === 'batch'
                  ? choice.value
                  : '';

            return (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label={`Choose batch for ${row.locator} ${row.product}`}
                  value={selectValue}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) onConflictChoice(row.index, null);
                    else if (v === '__GENERATE__') onConflictChoice(row.index, { type: 'generate' });
                    else onConflictChoice(row.index, { type: 'batch', value: v });
                  }}
                  className="font-mono-code w-full max-w-[185px] rounded border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: 'var(--surface-panel)',
                    borderColor: selectValue ? 'var(--border-strong)' : 'var(--err-text)',
                    color: row.isGenerated ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  <option value="">Choose batch…</option>
                  {row.conflictOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  <option value="__GENERATE__">
                    Generate STK{row.isGenerated && row.batchNumber ? ` (${row.batchNumber})` : ''}
                  </option>
                </select>
              </div>
            );
          }

          const canBulkReplace =
            !row.isGenerated && Boolean(row.batchNumber) && settings.mode !== 'all';
          const menuOpen = openMenuRowIndex === row.index;

          return (
            <div className="relative flex items-center justify-between gap-1">
              <span
                className="font-mono-code truncate text-xs font-medium"
                style={{
                  color: row.isGenerated ? 'var(--accent)' : 'var(--text-primary)',
                }}
                title={row.batchNumber ?? undefined}
              >
                {row.batchNumber ?? '—'}
              </span>

              {canBulkReplace && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    aria-label={`Batch actions for ${row.batchNumber}`}
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuRowIndex(menuOpen ? null : row.index);
                    }}
                    className="rounded p-1 transition-colors hover:opacity-80"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  {menuOpen && row.batchNumber && (
                    <div
                      role="menu"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-0 top-full z-30 mt-1 w-56 rounded-lg border p-1 shadow-lg"
                      style={{
                        backgroundColor: 'var(--surface-elevated)',
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onBulkReplaceBatch(row.batchNumber!);
                          setOpenMenuRowIndex(null);
                        }}
                        className="w-full rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors hover:opacity-90"
                        style={{
                          backgroundColor: 'var(--surface-panel)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        Replace this batch on all rows
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('flags', {
        header: 'Indicators',
        size: 190,
        cell: (info) => {
          const flags = info.getValue();
          return (
            <div className="flex flex-wrap items-center gap-1">
              {flags.map((f) => (
                <FlagPill key={f} flag={f} />
              ))}
            </div>
          );
        },
      }),
    ],
    [settings.mode, overrides.conflictChoices, openMenuRowIndex, onConflictChoice, onBulkReplaceBatch],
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
    estimateSize: () => 40,
    overscan: 12,
  });

  const { summary } = result;
  const downloadDisabled =
    exporting !== null || (settings.mode !== 'all' && summary.unresolvedConflicts > 0);

  const flaggedRowCount = useMemo(
    () =>
      result.rows.filter(
        (r) =>
          r.flags.includes('na') ||
          r.flags.includes('conflict') ||
          r.flags.includes('duplicateBatch') ||
          r.flags.includes('zeroQty') ||
          r.flags.includes('duplicateRow') ||
          r.flags.includes('clash'),
      ).length,
    [result.rows],
  );

  const downloadFileName = `${sanitizeFileName(settings.stockTakeName.toUpperCase())}.xlsx`;

  // Status line (§6)
  let statusTone: 'err' | 'warn' | 'ok' = 'ok';
  let statusText = `Ready: ${summary.totalRows.toLocaleString()} rows (${summary.generatedCount.toLocaleString()} generated, ${summary.keptCount.toLocaleString()} kept)`;

  if (settings.mode !== 'all' && summary.unresolvedConflicts > 0) {
    statusTone = 'err';
    statusText = `${summary.unresolvedConflicts.toLocaleString()} conflict${summary.unresolvedConflicts === 1 ? '' : 's'} to resolve before download`;
  } else if (summary.flagCounts.clash > 0) {
    statusTone = 'warn';
    statusText = `${summary.flagCounts.clash.toLocaleString()} generated batch${summary.flagCounts.clash === 1 ? '' : 'es'} clash with existing Samooha batches`;
  } else if (settings.mode === 'keep' && summary.flagCounts.duplicateBatch > 0) {
    statusTone = 'warn';
    statusText = `${summary.flagCounts.duplicateBatch.toLocaleString()} rows share a batch — Samooha may reject the import`;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top controls */}
      <div className="shrink-0 space-y-4 border-b px-6 py-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Review &amp; download
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {summary.totalRows.toLocaleString()} rows ·{' '}
              <span className="font-medium" style={{ color: 'var(--accent)' }}>
                {summary.generatedCount.toLocaleString()} generated
              </span>{' '}
              · {summary.keptCount.toLocaleString()} from Samooha
            </p>
          </div>
          <span
            className="font-mono-code rounded-md border px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor: 'var(--surface-panel)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {settings.stockTakeName.trim().toUpperCase()}
          </span>
        </div>

        {/* Batch numbers mode switch (§5.3) */}
        <div
          className="grid grid-cols-1 gap-2 md:grid-cols-3"
          role="radiogroup"
          aria-label="Batch numbers mode"
        >
          {MODE_OPTIONS.map((opt) => {
            const selected = settings.mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChangeMode(opt.value)}
                className="rounded-lg border p-3 text-left transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--surface-elevated)' : 'var(--surface-panel)',
                  borderColor: selected ? 'var(--text-primary)' : 'var(--border-subtle)',
                }}
              >
                <span className="block text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {opt.label}
                </span>
                <span
                  className="mt-1 block text-[11px] leading-snug"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {opt.description}
                </span>
              </button>
            );
          })}
        </div>

        {/* Replaced batches list (§5.7) */}
        {overrides.replacedBatches.length > 0 && settings.mode !== 'all' && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Replaced batches:
            </span>
            {overrides.replacedBatches.map((batch) => (
              <span
                key={batch}
                className="font-mono-code inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs"
                style={{
                  backgroundColor: 'var(--surface-panel)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {batch}
                <button
                  type="button"
                  onClick={() => onUndoReplaceBatch(batch)}
                  aria-label={`Undo replace for batch ${batch}`}
                  className="rounded p-0.5 hover:opacity-75"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Filter chips + Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter rows">
            {FILTER_ORDER.map((chip) => {
              const count =
                chip.id === 'all' ? summary.totalRows : summary.flagCounts[chip.id];
              const active = activeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveFilter(active && chip.id !== 'all' ? 'all' : chip.id)}
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--text-primary)' : 'var(--surface-elevated)',
                    borderColor: active ? 'var(--text-primary)' : 'var(--border-subtle)',
                    color: active ? 'var(--surface-elevated)' : 'var(--text-primary)',
                  }}
                >
                  <span>{chip.label}</span>
                  <span
                    className="font-mono-code text-[11px] opacity-80"
                  >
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
              aria-label="Search table"
              className="w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>
      </div>

      {/* Virtualized Table */}
      <div
        ref={tableContainerRef}
        className="min-h-0 flex-1 overflow-auto"
        style={{ backgroundColor: 'var(--surface-elevated)' }}
      >
        <table className="w-full min-w-[920px] border-collapse text-left">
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
                      header.id === 'quantity' ? 'text-right' : 'text-left'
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
                  No rows match the current filter or search.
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
                      data-index={virtualRow.index}
                      className="border-b transition-colors"
                      style={{
                        height: `${virtualRow.size}px`,
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className="px-3 py-1.5 align-middle"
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
      </div>

      {/* Bottom Action Bar */}
      <footer
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-6 py-3.5"
        style={{
          backgroundColor: 'var(--surface-panel)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 text-xs font-medium" role="status" aria-live="polite">
          {statusTone === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--ok-text)' }} aria-hidden="true" />
          ) : (
            <AlertTriangle
              className="h-4 w-4 shrink-0"
              style={{ color: statusTone === 'err' ? 'var(--err-text)' : 'var(--warn-text)' }}
              aria-hidden="true"
            />
          )}
          <span
            style={{
              color:
                statusTone === 'err'
                  ? 'var(--err-text)'
                  : statusTone === 'warn'
                    ? 'var(--warn-text)'
                    : 'var(--text-primary)',
            }}
          >
            {statusText}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRequestStartOver}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Start over
          </button>

          <button
            type="button"
            disabled={flaggedRowCount === 0 || exporting !== null}
            onClick={onDownloadExceptions}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <FileWarning className="h-3.5 w-3.5" aria-hidden="true" />
            {exporting === 'exceptions' ? 'Exporting…' : 'Export exceptions'}
          </button>

          <button
            type="button"
            disabled={downloadDisabled}
            onClick={onDownloadMain}
            className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {exporting === 'main' ? 'Preparing…' : `Download ${downloadFileName}`}
          </button>
        </div>
      </footer>
    </div>
  );
}
