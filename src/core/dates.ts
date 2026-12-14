import * as XLSX from 'xlsx';
import type { DateInfo, DateOrder } from './types';

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const DISPLAY_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  return day <= daysInMonth(year, month);
}

export function formatYmd(year: number, month: number, day: number): string {
  const yy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function parseIsoYmd(iso: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

export function isValidIsoDate(iso: string): boolean {
  return parseIsoYmd(iso) !== null;
}

export function formatIsoDisplayDate(iso: string): string {
  const parsed = parseIsoYmd(iso);
  if (!parsed) return iso;
  const mon = DISPLAY_MONTHS[parsed.month - 1];
  if (!mon) return iso;
  return `${String(parsed.day).padStart(2, '0')}-${mon}-${String(parsed.year).padStart(4, '0')}`;
}

export function formatDateOrderChecklist(dateInfo: DateInfo): string | null {
  if (!dateInfo.order || !dateInfo.evidence) return null;
  const label = dateInfo.order === 'dmy' ? 'day first' : 'month first';
  return `Dates read as ${label} (from ${dateInfo.evidence})`;
}

export type TextDateClassification =
  | { kind: 'clear'; iso: string; evidenceOrder: DateOrder | null; raw: string }
  | { kind: 'unclear'; first: number; second: number; year: number; raw: string }
  | { kind: 'invalid'; raw: string };

function stripTimePart(raw: string): string {
  return raw
    .replace(/(?:\s+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AaPp][Mm])?)$/, '')
    .replace(/(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)$/, '')
    .trim();
}

export function classifyTextDate(input: string): TextDateClassification {
  const raw = input.trim();
  if (!raw) return { kind: 'invalid', raw };

  const datePart = stripTimePart(raw);
  if (!datePart) return { kind: 'invalid', raw };

  // 1. Excel date number: exactly 5 digits (e.g. 45992 -> 2025-12-01)
  if (/^\d{5}$/.test(datePart)) {
    const serial = Number(datePart);
    const parsed = XLSX.SSF.parse_date_code(serial);
    if (parsed && isValidCalendarDate(parsed.y, parsed.m, parsed.d)) {
      return {
        kind: 'clear',
        iso: formatYmd(parsed.y, parsed.m, parsed.d),
        evidenceOrder: null,
        raw,
      };
    }
    return { kind: 'invalid', raw };
  }

  // 2. Year first: YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  const ymdMatch = /^(\d{4})([/\-.])(\d{1,2})\2(\d{1,2})$/.exec(datePart);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[3]);
    const day = Number(ymdMatch[4]);
    if (isValidCalendarDate(year, month, day)) {
      return { kind: 'clear', iso: formatYmd(year, month, day), evidenceOrder: null, raw };
    }
    return { kind: 'invalid', raw };
  }

  // 3. Month name: day first (01-Dec-2025, 1-Dec-25, 1 December 2025)
  const dmyNameMatch = /^(\d{1,2})[\s/\-.]([A-Za-z]+)[\s/\-.](\d{2}|\d{4})$/.exec(datePart);
  if (dmyNameMatch) {
    const day = Number(dmyNameMatch[1]);
    const month = MONTH_MAP[dmyNameMatch[2]!.toLowerCase()];
    let year = Number(dmyNameMatch[3]);
    if (dmyNameMatch[3]!.length === 2) year += 2000;
    if (month && isValidCalendarDate(year, month, day)) {
      return { kind: 'clear', iso: formatYmd(year, month, day), evidenceOrder: null, raw };
    }
    return { kind: 'invalid', raw };
  }

  // 4. Month name: month first (Dec 1, 2025, December 1 2025, Dec-01-25)
  const mdyNameMatch = /^([A-Za-z]+)[\s/\-.](\d{1,2})(?:,\s*|\s+|[/\-.])(\d{2}|\d{4})$/.exec(
    datePart,
  );
  if (mdyNameMatch) {
    const month = MONTH_MAP[mdyNameMatch[1]!.toLowerCase()];
    const day = Number(mdyNameMatch[2]);
    let year = Number(mdyNameMatch[3]);
    if (mdyNameMatch[3]!.length === 2) year += 2000;
    if (month && isValidCalendarDate(year, month, day)) {
      return { kind: 'clear', iso: formatYmd(year, month, day), evidenceOrder: null, raw };
    }
    return { kind: 'invalid', raw };
  }

  // 5. Numeric, year last: 31/12/2025, 5-12-25, 05.12.2025
  const numLastMatch = /^(\d{1,2})([/\-.])(\d{1,2})\2(\d{2}|\d{4})$/.exec(datePart);
  if (numLastMatch) {
    const a = Number(numLastMatch[1]);
    const b = Number(numLastMatch[3]);
    let year = Number(numLastMatch[4]);
    if (numLastMatch[4]!.length === 2) year += 2000;

    if (a < 1 || b < 1 || (a > 12 && b > 12)) {
      return { kind: 'invalid', raw };
    }

    if (a > 12 && b <= 12) {
      if (isValidCalendarDate(year, b, a)) {
        return { kind: 'clear', iso: formatYmd(year, b, a), evidenceOrder: 'dmy', raw };
      }
      return { kind: 'invalid', raw };
    }

    if (b > 12 && a <= 12) {
      if (isValidCalendarDate(year, a, b)) {
        return { kind: 'clear', iso: formatYmd(year, a, b), evidenceOrder: 'mdy', raw };
      }
      return { kind: 'invalid', raw };
    }

    if (a === b) {
      if (isValidCalendarDate(year, a, a)) {
        return { kind: 'clear', iso: formatYmd(year, a, a), evidenceOrder: null, raw };
      }
      return { kind: 'invalid', raw };
    }

    // Both a and b are 1..12 and a !== b -> unclear
    return { kind: 'unclear', first: a, second: b, year, raw };
  }

  return { kind: 'invalid', raw };
}

export function resolveUnclearDate(raw: string, order: DateOrder): string | null {
  const c = classifyTextDate(raw);
  if (c.kind === 'clear') return c.iso;
  if (c.kind === 'unclear') {
    const month = order === 'dmy' ? c.second : c.first;
    const day = order === 'dmy' ? c.first : c.second;
    return isValidCalendarDate(c.year, month, day) ? formatYmd(c.year, month, day) : null;
  }
  return null;
}

export class DateInfoCollector {
  private firstDmyEvidence: string | null = null;
  private firstMdyEvidence: string | null = null;
  private unclearCount = 0;
  private firstUnclearExample: string | null = null;

  add(c: TextDateClassification): void {
    if (c.kind === 'clear') {
      if (c.evidenceOrder === 'dmy' && this.firstDmyEvidence === null) {
        this.firstDmyEvidence = c.raw;
      } else if (c.evidenceOrder === 'mdy' && this.firstMdyEvidence === null) {
        this.firstMdyEvidence = c.raw;
      }
    } else if (c.kind === 'unclear') {
      this.unclearCount += 1;
      if (this.firstUnclearExample === null) {
        this.firstUnclearExample = c.raw;
      }
    }
  }

  build(): DateInfo {
    const sawDmy = this.firstDmyEvidence !== null;
    const sawMdy = this.firstMdyEvidence !== null;
    const mixed = sawDmy && sawMdy;
    let order: DateOrder | null = null;
    let evidence: string | null = null;

    if (sawDmy && !sawMdy) {
      order = 'dmy';
      evidence = this.firstDmyEvidence;
    } else if (sawMdy && !sawDmy) {
      order = 'mdy';
      evidence = this.firstMdyEvidence;
    }

    const needsChoice = this.unclearCount > 0 && order === null;

    return {
      order,
      mixed,
      needsChoice,
      unclearCount: this.unclearCount,
      example: this.firstUnclearExample,
      evidence,
    };
  }
}

export function analyzeDateInfo(classifications: Iterable<TextDateClassification>): DateInfo {
  const collector = new DateInfoCollector();
  for (const c of classifications) {
    collector.add(c);
  }
  return collector.build();
}

export interface ParsedCellDate {
  value: string | null;
  textClassification: TextDateClassification | null;
}

export function parseCellDate(cell: XLSX.CellObject | undefined): ParsedCellDate {
  if (!cell || cell.v === null || cell.v === undefined || cell.v === '') {
    return { value: null, textClassification: null };
  }

  // Real Excel numeric date serial (always clear)
  if (cell.t === 'n' && typeof cell.v === 'number') {
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (parsed && isValidCalendarDate(parsed.y, parsed.m, parsed.d)) {
      return { value: formatYmd(parsed.y, parsed.m, parsed.d), textClassification: null };
    }
    return { value: null, textClassification: null };
  }

  // JS Date object (if cellDates was used)
  if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    return {
      value: formatYmd(cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate()),
      textClassification: null,
    };
  }

  const raw = String(cell.w ?? cell.v).trim();
  if (!raw) return { value: null, textClassification: null };

  const classification = classifyTextDate(raw);
  if (classification.kind === 'clear') {
    return { value: classification.iso, textClassification: classification };
  }
  return { value: raw, textClassification: classification };
}
