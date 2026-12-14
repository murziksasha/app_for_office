import { formatCellValue, serialToDate } from '../numberFormat';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Excel TEXT for the codes this workbook uses. Other codes use the cell formatter. */
export function excelText(value: unknown, format: unknown): string {
  const fmt = String(format ?? '').trim();
  if (fmt.toLowerCase() === 'ddd') {
    const serial = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(serial)) return '#VALUE!';
    return DAYS[serialToDate(serial).getUTCDay()];
  }
  if (typeof value === 'number') return formatCellValue(value, fmt || 'General');
  if (value == null) return '';
  return String(value);
}
