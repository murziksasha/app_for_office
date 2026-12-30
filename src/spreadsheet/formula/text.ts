import { formatCellValue, serialToDate } from '../numberFormat';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Replaces `yyyy`, `mm`, `dd`, and `ddd` tokens. Returns null when the format is not a date code. */
function formatDateTokens(serial: number, fmt: string): string | null {
  if (!/(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d)/i.test(fmt)) return null;
  const date = serialToDate(serial);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const weekday = date.getUTCDay();
  let out = '';
  let i = 0;
  let used = false;
  while (i < fmt.length) {
    if (fmt[i] === '"') {
      i += 1;
      while (i < fmt.length && fmt[i] !== '"') {
        out += fmt[i];
        i += 1;
      }
      if (fmt[i] === '"') i += 1;
      continue;
    }
    const token = /^(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d)/i.exec(fmt.slice(i));
    if (!token) {
      out += fmt[i];
      i += 1;
      continue;
    }
    used = true;
    const code = token[1].toLowerCase();
    if (code === 'yyyy') out += String(year);
    else if (code === 'yy') out += String(year).slice(-2);
    else if (code === 'mmmm') out += MONTHS_LONG[month - 1];
    else if (code === 'mmm') out += MONTHS[month - 1];
    else if (code === 'mm') out += pad(month);
    else if (code === 'm') out += String(month);
    else if (code === 'dddd') out += DAYS_LONG[weekday];
    else if (code === 'ddd') out += DAYS[weekday];
    else if (code === 'dd') out += pad(day);
    else out += String(day);
    i += token[1].length;
  }
  return used ? out : null;
}

/** Excel TEXT for the codes this workbook uses. Other codes use the cell formatter. */
export function excelText(value: unknown, format: unknown): string {
  const fmt = String(format ?? '').trim();
  if (typeof value === 'number') {
    const dated = formatDateTokens(value, fmt);
    if (dated != null) return dated;
    return formatCellValue(value, fmt || 'General');
  }
  if (value == null) return '';
  return String(value);
}
