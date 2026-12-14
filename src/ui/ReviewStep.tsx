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
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  FileWarning,
  MoreHorizontal,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { formatIsoDisplayDate } from '../core/dates';
import type {
  OutputFormat,
  ProcessedRow,
  ProcessOverrides,
  ProcessResult,
  ProcessSettings,
  RowFlag,
} from '../core/types';
import { findCsvFormulaRows, sanitizeFileName, type CsvFormulaRow } from '../core/writeOutput';

interface ReviewStepProps {
  settings: ProcessSettings;
  overrides: ProcessOverrides;
  result: ProcessResult;
  exporting: 'main' | 'exceptions' | null;
  outputFormat: OutputFormat;
  onChangeOutputFormat: (format: OutputFormat) => void;
  onSetFixDuplicates: (fix: boolean) => void;
  onSetReplaceAll: (replaceAll: boolean) => void;
  onBulkReplaceBatch: (batch: string) => void;
  onUndoReplaceBatch: (batch: string) => void;
  onDownloadMain: () => void;
  onDownloadExceptions: () => void;
  onRequestStartOver: () => void;
}

type FilterId = 'all' | RowFlag;

function formatDuplicateBatchList(batches: string[]): string {
  if (batches.length === 0) return '';
  const firstThree = batches.slice(0, 3);
  const remaining = batches.length - firstThree.length;
  return remaining > 0
    ? `${firstThree.join(', ')}, + ${remaining} more`
    : firstThree.join(', ');
}

function formatCsvFormulaList(rows: CsvFormulaRow[]): string {
  const firstThree = rows
    .slice(0, 3)
    .map((r) => `${r.locator} / ${r.product}: ${r.columns.join(', ')}`);
  const remaining = rows.length - firstThree.length;
  return remaining > 0
    ? `${firstThree.join('; ')}; + ${remaining} more`
    : firstThree.join('; ');
}

const FLAG_META: Record<RowFlag, { label: string; tone: 'neutral' | 'ok' | 'warn' | 'err' }> = {
  found: { label: 'Found', tone: 'ok' },
  na: { label: 'N/A', tone: 'warn' },
  duplicateBatch: { label: 'Duplicate batch', tone: 'warn' },
  zeroQty: { label: 'Zero qty · not exported', tone: 'warn' },
  noDescription: { label: 'No description', tone: 'warn' },
  dateCheck: { label: 'Check date', tone: 'warn' },
  duplicateRow: { label: 'Duplicate row', tone: 'warn' },
  clash: { label: 'Name clash', tone: 'err' },
  multiBatch: { label: 'Multiple batches', tone: 'neutral' },
};

const FILTER_ORDER: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'found', label: 'Found' },
  { id: 'na', label: 'N/A' },
  { id: 'duplicateBatch', label: 'Duplicate batch' },
  { id: 'zeroQty', label: 'Zero qty' },
  { id: 'noDescription', label: 'No description' },
  { id: 'dateCheck', label: 'Check date' },
  { id: 'duplicateRow', label: 'Duplicate row' },
  { id: 'clash', label: 'Name clash' },
  { id: 'multiBatch', label: 'Multiple batches' },
];

function formatDateWarningText(rows: ProcessedRow[]): string | null {
  const dateCheckRows = rows.filter(
    (r) => r.flags.includes('dateCheck') && (r.dateIssues?.length ?? 0) > 0,
  );
  if (dateCheckRows.length === 0) return null;

  const formatEntry = (row: ProcessedRow): string => {
    const parts = (row.dateIssues ?? []).map((issue) =>
      issue.resolvedDate
        ? `${issue.column} ${issue.originalText} read as ${formatIsoDisplayDate(issue.resolvedDate)}`
        : `${issue.column} ${issue.originalText} is not a date`,
    );
    return `${row.locator} / ${row.product}: ${parts.join(', ')}`;
  };

  const firstThree = dateCheckRows.slice(0, 3).map(formatEntry);
  const remaining = dateCheckRows.length - firstThree.length;
  const listText =
    remaining > 0 ? `${firstThree.join('; ')}, + ${remaining} more` : firstThree.join('; ');

  const countText =
    dateCheckRows.length === 1
      ? '1 row has a date to check'
      : `${dateCheckRows.length.toLocaleString()} rows have a date to check`;

  return `${countText} (${listText}).`;
}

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

/** Total quantity (§6): rows without a description are not counted. */
function sumQuantity(rows: ProcessedRow[]): number {
  return rows.reduce(
    (sum, row) => (row.flags.includes('noDescription') ? sum : sum + (row.quantity || 0)),
    0,
  );
}

export function ReviewStep({
  settings,
  overrides,
  result,
  exporting,
  outputFormat,
  onChangeOutputFormat,
  onSetFixDuplicates,
  onSetReplaceAll,
  onBulkReplaceBatch,
  onUndoReplaceBatch,
  onDownloadMain,
  onDownloadExceptions,
  onRequestStartOver,
}: ReviewStepProps) {
  const [activeFilter, setActiveFilter] = useState<FilterId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openMenuRowIndex, setOpenMenuRowIndex] = useState<number | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [batchPickerOpen, setBatchPickerOpen] = useState(false);
  const [batchPickerQuery, setBatchPickerQuery] = useState('');
  const tableContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openMenuRowIndex === null && !moreMenuOpen) return;
    const handleClickOutside = () => {
      setOpenMenuRowIndex(null);
      setMoreMenuOpen(false);
      setBatchPickerOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuRowIndex(null);
        setMoreMenuOpen(false);
        setBatchPickerOpen(false);
      }
    };
    window.addEventListener('click', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenuRowIndex, moreMenuOpen]);

  // Distinct kept Samooha batches available for "Replace a batch on all rows…" (§5.7)
  const replaceableBatches = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of result.rows) {
      if (!row.isGenerated && row.batchNumber) {
        const b = row.batchNumber.trim();
        if (b) {
          counts.set(b, (counts.get(b) ?? 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .map(([batch, count]) => ({ batch, count }))
      .sort((a, b) => b.count - a.count || a.batch.localeCompare(b.batch));
  }, [result.rows]);

  const filteredReplaceableBatches = useMemo(() => {
    const q = batchPickerQuery.trim().toLowerCase();
    if (!q) return replaceableBatches;
    return replaceableBatches.filter((item) => item.batch.toLowerCase().includes(q));
  }, [replaceableBatches, batchPickerQuery]);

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

  const dateWarningText = useMemo(() => formatDateWarningText(result.rows), [result.rows]);

  const totalQuantity = useMemo(() => sumQuantity(result.rows), [result.rows]);
  const shownQuantity = useMemo(() => sumQuantity(filteredRows), [filteredRows]);
  const isFiltered = activeFilter !== 'all' || searchQuery.trim() !== '';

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
        cell: (info) =>
          info.row.original.flags.includes('noDescription') ? (
            <span className="text-xs font-medium" style={{ color: 'var(--warn-text)' }}>
              (blank)
            </span>
          ) : (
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
          const canBulkReplace =
            !row.isGenerated && Boolean(row.batchNumber) && !overrides.replaceAll;
          const menuOpen = openMenuRowIndex === row.index;

          return (
            <div className="relative flex items-center justify-between gap-1">
              <span
                className="font-mono-code truncate text-xs font-medium"
                style={{
                  color: row.isGenerated ? 'var(--accent)' : 'var(--text-primary)',
                }}
                title={
                  row.batchNumber ??
                  (row.flags.includes('zeroQty')
                    ? 'Zero quantity: no batch, not in the download'
                    : undefined)
                }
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
    [overrides.replaceAll, openMenuRowIndex, onBulkReplaceBatch],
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
  const downloadDisabled = exporting !== null;

  const flaggedRowCount = useMemo(
    () =>
      result.rows.filter(
        (r) =>
          r.flags.includes('na') ||
          r.flags.includes('multiBatch') ||
          r.flags.includes('duplicateBatch') ||
          r.flags.includes('zeroQty') ||
          r.flags.includes('noDescription') ||
          r.flags.includes('duplicateRow') ||
          r.flags.includes('clash'),
      ).length,
    [result.rows],
  );

  const csvFormulaRows = useMemo(() => findCsvFormulaRows(result.rows), [result.rows]);

  const csvFormulaWarningText = useMemo(() => {
    if (outputFormat !== 'csv' || csvFormulaRows.length === 0) return '';
    const count = csvFormulaRows.length;
    const noun = count === 1 ? 'row has' : 'rows have';
    return `${count} ${noun} text that Excel could run as a formula (${formatCsvFormulaList(csvFormulaRows)}). Import this CSV straight into Samooha. To view it in Excel, download the .xlsx.`;
  }, [outputFormat, csvFormulaRows]);

  const downloadFileName = `${sanitizeFileName(settings.stockTakeName.toUpperCase())}.${outputFormat}`;

  // Status line (§6)
  let statusTone: 'warn' | 'ok' = 'ok';
  const exportRowCount = summary.totalRows - summary.flagCounts.zeroQty;
  let statusText = `Ready: ${exportRowCount.toLocaleString()} rows to download (${summary.generatedCount.toLocaleString()} generated, ${summary.keptCount.toLocaleString()} kept)`;

  if (summary.flagCounts.clash > 0) {
    statusTone = 'warn';
    statusText = `${summary.flagCounts.clash.toLocaleString()} generated batch${summary.flagCounts.clash === 1 ? '' : 'es'} clash with existing Samooha batches`;
  } else if (
    !overrides.replaceAll &&
    !overrides.fixDuplicates &&
    summary.flagCounts.duplicateBatch > 0
  ) {
    statusTone = 'warn';
    statusText = `${summary.flagCounts.duplicateBatch.toLocaleString()} rows repeat the same locator, product and batch — Samooha may reject the import`;
  } else if (summary.flagCounts.noDescription > 0) {
    statusTone = 'warn';
    statusText = `${summary.flagCounts.noDescription.toLocaleString()} ${summary.flagCounts.noDescription === 1 ? 'row has' : 'rows have'} a quantity but no description`;
  }

  const showDuplicateBanner = summary.flagCounts.duplicateBatch > 0 && !overrides.replaceAll;
  const dupBatchListText = formatDuplicateBatchList(summary.duplicateBatchValues);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top controls */}
      <div className="shrink-0 space-y-4 border-b px-6 py-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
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
              {summary.flagCounts.zeroQty > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <span className="font-medium" style={{ color: 'var(--warn-text)' }}>
                    {summary.flagCounts.zeroQty.toLocaleString()} zero qty left out of download
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2">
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

            {/* More options menu (§5.7) */}
            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenuRowIndex(null);
                  setMoreMenuOpen((prev) => {
                    if (prev) setBatchPickerOpen(false);
                    return !prev;
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-90"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <span>More options</span>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  aria-label="More options"
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full z-30 mt-1.5 w-72 rounded-xl border p-1.5 shadow-lg"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {!batchPickerOpen ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={overrides.replaceAll || replaceableBatches.length === 0}
                        onClick={() => {
                          setBatchPickerQuery('');
                          setBatchPickerOpen(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                        style={{
                          backgroundColor: 'var(--surface-panel)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <span>Replace a batch on all rows…</span>
                      </button>

                      <div
                        className="my-1.5 border-t"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />

                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={overrides.replaceAll}
                        onClick={() => {
                          onSetReplaceAll(!overrides.replaceAll);
                          setMoreMenuOpen(false);
                          setBatchPickerOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors hover:opacity-90"
                        style={{
                          backgroundColor: 'var(--surface-panel)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <div>
                          <span className="block">Replace all with STK numbers</span>
                          <span
                            className="mt-0.5 block text-[11px] font-normal"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            Give every row a generated STK batch
                          </span>
                        </div>
                        <span
                          aria-hidden="true"
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                          style={{
                            backgroundColor: overrides.replaceAll
                              ? 'var(--accent)'
                              : 'var(--surface-elevated)',
                            borderColor: overrides.replaceAll
                              ? 'var(--accent)'
                              : 'var(--border-strong)',
                            color: '#ffffff',
                          }}
                        >
                          {overrides.replaceAll && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    </>
                  ) : (
                    <div className="space-y-1.5 p-1">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span
                          className="text-xs font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          Pick a batch to replace
                        </span>
                        <button
                          type="button"
                          onClick={() => setBatchPickerOpen(false)}
                          className="text-[11px] underline"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Back
                        </button>
                      </div>

                      {replaceableBatches.length > 5 && (
                        <input
                          type="search"
                          value={batchPickerQuery}
                          onChange={(e) => setBatchPickerQuery(e.target.value)}
                          placeholder="Filter batches…"
                          aria-label="Filter batches to replace"
                          className="w-full rounded-md border px-2 py-1 text-xs"
                          style={{
                            backgroundColor: 'var(--surface-panel)',
                            borderColor: 'var(--border-strong)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      )}

                      <div className="max-h-52 space-y-1 overflow-y-auto">
                        {filteredReplaceableBatches.length === 0 ? (
                          <p
                            className="px-2 py-3 text-center text-xs"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            No matching batches.
                          </p>
                        ) : (
                          filteredReplaceableBatches.map(({ batch, count }) => (
                            <button
                              key={batch}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                onBulkReplaceBatch(batch);
                                setBatchPickerOpen(false);
                                setMoreMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:opacity-90"
                              style={{
                                backgroundColor: 'var(--surface-panel)',
                                color: 'var(--text-primary)',
                              }}
                            >
                              <span className="font-mono-code truncate font-medium">{batch}</span>
                              <span
                                className="shrink-0 text-[11px]"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {count} {count === 1 ? 'row' : 'rows'}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Date warning (§6) */}
        {dateWarningText && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-lg border px-4 py-3 text-xs font-medium"
            style={{
              backgroundColor: 'var(--warn-bg)',
              borderColor: 'var(--warn-text)',
              color: 'var(--warn-text)',
            }}
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{dateWarningText}</span>
          </div>
        )}

        {/* Duplicate batch banner (§5.5) */}
        {showDuplicateBanner && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs"
            style={
              overrides.fixDuplicates
                ? {
                    backgroundColor: 'var(--ok-bg)',
                    borderColor: 'var(--ok-text)',
                    color: 'var(--ok-text)',
                  }
                : {
                    backgroundColor: 'var(--warn-bg)',
                    borderColor: 'var(--warn-text)',
                    color: 'var(--warn-text)',
                  }
            }
          >
            <div className="flex items-center gap-2 font-medium">
              {overrides.fixDuplicates ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {overrides.fixDuplicates
                  ? `${summary.flagCounts.duplicateBatch.toLocaleString()} duplicate rows now have STK numbers.`
                  : `${summary.flagCounts.duplicateBatch.toLocaleString()} rows repeat the same locator, product and batch (${dupBatchListText}). Samooha may reject this file.`}
              </span>
            </div>

            {overrides.fixDuplicates ? (
              <button
                type="button"
                onClick={() => onSetFixDuplicates(false)}
                className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                Undo
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSetFixDuplicates(true)}
                className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--warn-text)',
                  color: 'var(--text-primary)',
                }}
              >
                Give them STK numbers
              </button>
            )}
          </div>
        )}

        {/* Replace all notice (§5.7) */}
        {overrides.replaceAll && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <span className="font-medium">All batches replaced with STK numbers</span>
            <button
              type="button"
              onClick={() => onSetReplaceAll(false)}
              className="font-semibold underline hover:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              Turn off
            </button>
          </div>
        )}

        {/* Replaced batches list (§5.7) */}
        {overrides.bulkReplaced.length > 0 && !overrides.replaceAll && (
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
            {overrides.bulkReplaced.map((batch) => (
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

          <div className="ml-auto flex items-center gap-3">
            <p className="whitespace-nowrap text-xs" style={{ color: 'var(--text-secondary)' }}>
              Total qty:{' '}
              <span className="font-mono-code font-semibold" style={{ color: 'var(--text-primary)' }}>
                {shownQuantity.toLocaleString()}
              </span>
              {isFiltered && ` of ${totalQuantity.toLocaleString()}`}
            </p>
            <div className="relative w-64">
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
        className="flex shrink-0 flex-col border-t px-6 py-3.5"
        style={{
          backgroundColor: 'var(--surface-panel)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div role="status" aria-live="polite" className={csvFormulaWarningText ? 'mb-3' : ''}>
          {csvFormulaWarningText && (
            <div
              className="flex items-start gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed font-medium break-words"
              style={{
                backgroundColor: 'var(--warn-bg)',
                color: 'var(--warn-text)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{csvFormulaWarningText}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium" role="status" aria-live="polite">
            {statusTone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--ok-text)' }} aria-hidden="true" />
            ) : (
              <AlertTriangle
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--warn-text)' }}
                aria-hidden="true"
              />
            )}
            <span
              style={{
                color: statusTone === 'warn' ? 'var(--warn-text)' : 'var(--text-primary)',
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

          <fieldset
            disabled={downloadDisabled}
            aria-label="File format"
            className="inline-flex items-center rounded-lg border p-0.5 disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              backgroundColor: 'var(--surface-subtle)',
              borderColor: 'var(--border-strong)',
            }}
          >
            {(
              [
                { value: 'xlsx', label: 'Excel (.xlsx)' },
                { value: 'csv', label: 'CSV (.csv)' },
              ] as const
            ).map((opt) => {
              const selected = outputFormat === opt.value;
              return (
                <label
                  key={opt.value}
                  className={downloadDisabled ? 'cursor-not-allowed' : 'cursor-pointer'}
                >
                  <input
                    type="radio"
                    name="output-format"
                    value={opt.value}
                    checked={selected}
                    onChange={() => onChangeOutputFormat(opt.value)}
                    className="peer sr-only"
                  />
                  <span
                    className="inline-flex items-center rounded-md px-2.5 py-1.5 text-xs leading-4 font-medium transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-[var(--accent)]"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--surface-elevated)',
                            color: 'var(--text-primary)',
                            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.08)',
                          }
                        : {
                            backgroundColor: 'transparent',
                            color: 'var(--text-secondary)',
                          }
                    }
                  >
                    {opt.label}
                  </span>
                </label>
              );
            })}
          </fieldset>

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
        </div>
      </footer>
    </div>
  );
}
