/** Excel 1900 date system, matching ExcelJS (`25569` is 1970-01-01). */

export function dateToSerial(date: Date): number {
  return Math.round(25569 + date.getTime() / 86400000);
}

export function serialToDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86400000));
}

/** Same characters ExcelJS treats as a date format, after quoted text is removed. */
export function isDateFormat(fmt: string | undefined): boolean {
  if (!fmt) return false;
  const bare = fmt.replace(/\[[^\]]*]/g, '').replace(/"[^"]*"/g, '');
  return /[ymdhMsb]/.test(bare);
}

/** General display: no grouping and no date substitution. */
export function formatGeneral(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Object.is(value, -0)) return '0';
  const trimmed = Number(value.toPrecision(12));
  if (Object.is(trimmed, -0)) return '0';
  return String(trimmed);
}

const KNOWN_NUMBER_FORMATS = new Set([
  '0.00',
  '#,##0',
  '#,##0.00',
  '0%',
  '0.0%',
  'yyyy-mm-dd',
  'yyyy/mm/dd',
  'ddd',
  'hh:mm',
]);

/** True for General and the format codes Folio draws itself. Comparison ignores case. */
export function isKnownNumberFormat(fmt: string | undefined): boolean {
  if (fmt == null) return true;
  const code = fmt.trim().toLowerCase();
  if (!code || code === 'general') return true;
  return KNOWN_NUMBER_FORMATS.has(code);
}

function grouped(value: number, decimals: number, thousands: boolean): string {
  const neg = value < 0;
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, frac] = fixed.split('.');
  const body = thousands ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  return `${neg ? '-' : ''}${body}${frac !== undefined && decimals > 0 ? `.${frac}` : ''}`;
}

function formatDate(serial: number, fmt: string): string {
  const date = serialToDate(serial);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const code = fmt.trim();
  const lower = code.toLowerCase();
  if (lower === 'ddd') return days[date.getUTCDay()];
  if (lower.includes('yyyy') && lower.includes('mm') && lower.includes('dd')) {
    const sep = code.includes('/') ? '/' : '-';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${y}${sep}${pad(m)}${sep}${pad(d)}`;
  }
  if (lower.includes('h')) {
    const mins = Math.round((serial - Math.floor(serial)) * 24 * 60);
    const hh = Math.floor(mins / 60) % 24;
    const mm = mins % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(hh)}:${pad(mm)}`;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Display text for a cell value and an Excel format code. */
export function formatCellValue(value: unknown, fmt?: string): string {
  if (value == null || value === '') return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string') {
    if (value.startsWith('#')) return value;
    return value;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  const code = (fmt || 'General').trim();
  if (!isKnownNumberFormat(code)) return formatGeneral(value);
  if (!code || code.toLowerCase() === 'general') return formatGeneral(value);
  if (isDateFormat(code)) return formatDate(value, code);
  if (code.includes('%')) {
    const decimals = (code.match(/\.([0]+)%/) || [])[1]?.length ?? 0;
    return `${grouped(value * 100, decimals, false)}%`;
  }
  const decimals = (code.match(/\.(0+)/) || [])[1]?.length ?? 0;
  const thousands = code.includes(',');
  return grouped(value, decimals, thousands);
}
