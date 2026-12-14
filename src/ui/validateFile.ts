const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.xlsx', '.xls', '.csv'];

export interface FileSlotState<T> {
  status: 'idle' | 'parsing' | 'ready' | 'error';
  fileName: string | null;
  summary: T | null;
  error: string | null;
}

export function validateFile(file: File): string | null {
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
