export interface ParsedLocalDateTime {
  date: string;
  hour: string;
  minute: string;
}

export interface QuickDateOption {
  date: string;
  label: string;
  shortDate: string;
  disabled: boolean;
}

const LOCAL_DT_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_LABELS = ['今天', '明天', '後天', '大後天'] as const;
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const pad2 = (n: number) => String(n).padStart(2, '0');

export function hkDateStr(nowMs = Date.now(), offsetDays = 0): string {
  const shifted = new Date(nowMs + HK_OFFSET_MS + offsetDays * DAY_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function parseLocalDateTime(value: string): ParsedLocalDateTime | null {
  const match = LOCAL_DT_RE.exec((value ?? '').trim());
  if (!match) return null;
  const [, date, hour, minute] = match;
  const h = Number(hour);
  const m = Number(minute);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return { date, hour, minute };
}

export function formatLocalDateTime(date: string, hour: string, minute: string): string {
  const safeDate = DATE_RE.test(date) ? date : hkDateStr();
  const safeHour = pad2(Math.min(23, Math.max(0, Number.parseInt(hour, 10) || 0)));
  const safeMinute = pad2(Math.min(59, Math.max(0, Number.parseInt(minute, 10) || 0)));
  return `${safeDate}T${safeHour}:${safeMinute}`;
}

export function clampLocalDateTime(value: string, min?: string, max?: string): string {
  const parsed = parseLocalDateTime(value);
  if (!parsed) return value;
  const normalized = formatLocalDateTime(parsed.date, parsed.hour, parsed.minute);
  const minVal = min && parseLocalDateTime(min) ? min.trim() : undefined;
  const maxVal = max && parseLocalDateTime(max) ? max.trim() : undefined;
  if (minVal && normalized < minVal) return minVal;
  if (maxVal && normalized > maxVal) return maxVal;
  return normalized;
}

function addOneDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

export function snapToFiveMinutes(value: string, min?: string, max?: string): string {
  const parsed = parseLocalDateTime(value);
  if (!parsed) return value;
  let date = parsed.date;
  let hour = Number(parsed.hour);
  let minute = Number(parsed.minute);
  if (minute % 5 !== 0) {
    minute = Math.ceil(minute / 5) * 5;
    if (minute === 60) {
      minute = 0;
      hour += 1;
      if (hour === 24) {
        hour = 0;
        date = addOneDay(date);
      }
    }
  }
  const rounded = formatLocalDateTime(date, pad2(hour), pad2(minute));
  const clamped = clampLocalDateTime(rounded, min, max);
  const cp = parseLocalDateTime(clamped);
  if (!cp) return clamped;
  const cm = Number(cp.minute);
  if (cm % 5 === 0) return clamped;
  const floored = formatLocalDateTime(cp.date, cp.hour, pad2(Math.floor(cm / 5) * 5));
  const minVal = min && parseLocalDateTime(min) ? min.trim() : undefined;
  if (!minVal || floored >= minVal) return floored;
  return clamped;
}

export function quickDateOptions(nowMs = Date.now(), min?: string, max?: string): QuickDateOption[] {
  const minDate = min && DATE_RE.test(min.slice(0, 10)) ? min.slice(0, 10) : '';
  const maxDate = max && DATE_RE.test(max.slice(0, 10)) ? max.slice(0, 10) : '';
  return DAY_LABELS.map((label, offset) => {
    const date = hkDateStr(nowMs, offset);
    const shortDate = `${date.slice(5, 7)}/${date.slice(8, 10)}`;
    const disabled = Boolean((minDate && date < minDate) || (maxDate && date > maxDate));
    return { date, label, shortDate, disabled };
  });
}

export function formatTriggerDisplay(
  value: string,
  locale: 'zh-Hant' | 'zh-Hans' | 'en',
  nowMs = Date.now(),
): string {
  const parsed = parseLocalDateTime(value);
  if (!parsed) return '';
  const shortDate = `${parsed.date.slice(5, 7)}/${parsed.date.slice(8, 10)}`;
  const time = `${parsed.hour}:${parsed.minute}`;

  if (locale === 'en') {
    const [y, m, d] = parsed.date.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d));
    const wd = EN_WEEKDAYS[utcDay.getUTCDay()];
    const mon = EN_MONTHS[m - 1];
    return `${wd}, ${mon} ${d} · ${time}`;
  }

  for (let offset = 0; offset < DAY_LABELS.length; offset += 1) {
    if (hkDateStr(nowMs, offset) === parsed.date) {
      const label =
        locale === 'zh-Hans'
          ? DAY_LABELS[offset].replace('後', '后')
          : DAY_LABELS[offset];
      return `${label} ${shortDate} ${time}`;
    }
  }
  return `${shortDate} ${time}`;
}
