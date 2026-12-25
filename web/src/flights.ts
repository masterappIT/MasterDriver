import { api } from './api';
import { language } from './i18n';

export type FlightAirport = 'HKG' | 'MFM';
export type FlightProviderName = 'HKIA' | 'AACM';
export type FlightDirection = 'arrival' | 'departure';
export type FlightQueryDirection = 'all' | FlightDirection;
export type FlightStatusTone = 'arrived' | 'scheduled' | 'delayed' | 'cancelled' | 'neutral';

export interface FlightAirportRef {
  code: string;
  name: string;
}

export interface FlightItem {
  provider: FlightProviderName;
  airport: FlightAirport;
  date: string;
  direction: FlightDirection;
  time: string;
  flightNo: string;
  codeshares: string[];
  allFlightNos: string[];
  status: string;
  statusTone: FlightStatusTone;
  origin: FlightAirportRef[];
  destination: FlightAirportRef[];
  terminal: string | null;
  baggage: string | null;
  hall: string | null;
  stand: string | null;
  aisle: string | null;
  gate: string | null;
}

export interface FlightQueryResult {
  airport: FlightAirport | 'ALL';
  airports?: FlightAirport[];
  unavailableAirports?: FlightAirport[];
  date: string;
  direction: FlightQueryDirection;
  query: string;
  flights: FlightItem[];
  total: number;
  lastUpdatedAt: string | null;
  /** True when one or more upstream boards fell back to stale cache. */
  stale?: boolean;
}

export interface FlightDetailChip {
  label: string;
  value: string;
  tone: 'gold' | 'blue' | 'neutral';
}

export interface FlightAdjacentDate {
  date: string;
  label: string;
}

export interface FlightScheduleDelta {
  minutes: number;
  label: string;
  kind: 'late' | 'early';
}

const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const WINDOW_BEFORE_MS = 2 * 60 * 60 * 1000;
const WINDOW_AFTER_MS = 4 * 60 * 60 * 1000;

function parseHkLocalMs(dateStr: string, timeStr: string): number | null {
  const dayMs = parseUtcDayMs(dateStr);
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (dayMs === null || !match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return dayMs + (hour * 60 + minute) * MINUTE_MS - HK_OFFSET_MS;
}

/** Parses the status time (with optional "(DD/MM/YYYY)") as a UTC epoch ms timestamp. */
export function parseFlightStatusTimestampMs(item: FlightItem): number | null {
  if (/櫃[檯台]|柜[台檯]|Check-?in|Counter/i.test(item.status)) return null;
  const match = /(\d{2}):(\d{2})(?:\s*\((\d{2})\/(\d{2})\/(\d{4})\))?/.exec(item.status);
  if (!match) return null;
  const timeStr = `${match[1]}:${match[2]}`;
  if (match[3] && match[4] && match[5]) {
    const explicitDate = `${match[5]}-${match[4]}-${match[3]}`;
    return parseHkLocalMs(explicitDate, timeStr);
  }
  const actualMs = parseHkLocalMs(item.date, timeStr);
  if (actualMs === null) return null;
  const scheduledMs = parseHkLocalMs(item.date, item.time);
  if (scheduledMs !== null) {
    const diff = actualMs - scheduledMs;
    if (diff < -HALF_DAY_MS) return actualMs + DAY_MS;
    if (diff > HALF_DAY_MS) return actualMs - DAY_MS;
  }
  return actualMs;
}

function formatDurationDelta(absMinutes: number, kind: 'late' | 'early'): string {
  const word = kind === 'late' ? '晚' : '早';
  if (absMinutes < 60) return `${word} ${absMinutes} 分`;
  const hours = Math.floor(absMinutes / 60);
  const rem = absMinutes % 60;
  if (rem === 0) return `${word} ${hours} 小時`;
  return `${word} ${hours} 時 ${rem} 分`;
}

/** Computes early/late difference vs scheduled time; ignores minor ±9 min jitter. */
export function flightScheduleDelta(item: FlightItem): FlightScheduleDelta | null {
  if (item.statusTone === 'cancelled') return null;
  const scheduledMs = parseHkLocalMs(item.date, item.time);
  const actualMs = parseFlightStatusTimestampMs(item);
  if (scheduledMs === null || actualMs === null) return null;
  const minutes = Math.round((actualMs - scheduledMs) / MINUTE_MS);
  if (Math.abs(minutes) < 10) return null;
  const kind: 'late' | 'early' = minutes > 0 ? 'late' : 'early';
  return {
    minutes,
    label: formatDurationDelta(Math.abs(minutes), kind),
    kind,
  };
}

/** Promotes "預計 HH:MM" flights running ≥ 15 min late to the gold `delayed` tone. */
export function effectiveFlightStatusTone(item: FlightItem): FlightStatusTone {
  if (item.statusTone === 'scheduled') {
    const delta = flightScheduleDelta(item);
    if (delta && delta.minutes >= 15) return 'delayed';
  }
  return item.statusTone;
}

/** Filters flights within [now - 2h, now + 4h] using effective time (captures cross-midnight arrivals). */
export function filterCurrentWindowFlights(
  flights: FlightItem[],
  requestedDate: string,
  nowMs: number,
): FlightItem[] {
  const minMs = nowMs - WINDOW_BEFORE_MS;
  const maxMs = nowMs + WINDOW_AFTER_MS;
  const matched: { item: FlightItem; ts: number }[] = [];
  for (const item of flights) {
    const ts = parseFlightStatusTimestampMs(item) ?? parseHkLocalMs(item.date || requestedDate, item.time);
    if (ts === null) continue;
    if (ts >= minMs && ts <= maxMs) {
      matched.push({ item, ts });
    }
  }
  matched.sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts;
    const byTime = a.item.time.localeCompare(b.item.time);
    if (byTime !== 0) return byTime;
    return a.item.flightNo.localeCompare(b.item.flightNo);
  });
  return matched.map((entry) => entry.item);
}

function parseUtcDayMs(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return ms;
}

function formatMonthDay(dateStr: string): string {
  return dateStr.slice(5).replace('-', '/');
}

/** Shifts a valid "YYYY-MM-DD" date by `deltaDays`; returns null for invalid input. */
export function shiftDateString(dateStr: string, deltaDays: number): string | null {
  const ms = parseUtcDayMs(dateStr);
  if (ms === null) return null;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/** Human-friendly label relative to `todayStr` (昨天／今天／明天／後天 or MM/DD). */
export function formatFlightDateLabel(dateStr: string, todayStr: string): string {
  const targetMs = parseUtcDayMs(dateStr);
  const todayMs = parseUtcDayMs(todayStr);
  if (targetMs === null || todayMs === null) return formatMonthDay(dateStr);
  const diffDays = Math.round((targetMs - todayMs) / DAY_MS);
  if (diffDays === -1) return '昨天';
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '明天';
  if (diffDays === 2) return '後天';
  return formatMonthDay(dateStr);
}

/** Adjacent day shortcuts kept inside `[minDate, maxDate]` for red-eye / date-mismatch recovery. */
export function adjacentFlightDates(
  dateStr: string,
  todayStr: string,
  minDate: string,
  maxDate: string,
): FlightAdjacentDate[] {
  const items: FlightAdjacentDate[] = [];
  const yesterdayStr = shiftDateString(todayStr, -1);
  const tomorrowStr = shiftDateString(todayStr, 1);

  const prev = shiftDateString(dateStr, -1);
  if (prev && prev >= minDate && prev <= maxDate) {
    const mmdd = formatMonthDay(prev);
    const dayWord = prev === yesterdayStr ? '昨天' : prev === todayStr ? '今天' : '前一天';
    items.push({ date: prev, label: `查${dayWord} (${mmdd})` });
  }

  const next = shiftDateString(dateStr, 1);
  if (next && next >= minDate && next <= maxDate) {
    const mmdd = formatMonthDay(next);
    const dayWord = next === tomorrowStr ? '明天' : next === todayStr ? '今天' : '後一天';
    items.push({ date: next, label: `查${dayWord} (${mmdd})` });
  }

  return items;
}

/** Merges arrival/departure boards ordered by effective movement time (captures cross-midnight arrivals). */
export function mergeFlightBoards(
  boards: FlightQueryResult[],
  requestedDate: string,
): {
  flights: FlightItem[];
  lastUpdatedAt: string | null;
  stale: boolean;
  airports: FlightAirport[];
  unavailableAirports: FlightAirport[];
} {
  const flights = boards.flatMap((board) => board.flights);
  flights.sort((a, b) => {
    const aTs = parseFlightStatusTimestampMs(a) ?? parseHkLocalMs(a.date || requestedDate, a.time) ?? Number.MAX_SAFE_INTEGER;
    const bTs = parseFlightStatusTimestampMs(b) ?? parseHkLocalMs(b.date || requestedDate, b.time) ?? Number.MAX_SAFE_INTEGER;
    if (aTs !== bTs) return aTs - bTs;
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const byTime = a.time.localeCompare(b.time);
    if (byTime !== 0) return byTime;
    return a.flightNo.localeCompare(b.flightNo);
  });

  let lastUpdatedAt: string | null = null;
  let lastUpdatedMs = Number.NEGATIVE_INFINITY;
  for (const board of boards) {
    if (!board.lastUpdatedAt) continue;
    const ms = Date.parse(board.lastUpdatedAt);
    if (Number.isNaN(ms)) continue;
    if (ms > lastUpdatedMs) {
      lastUpdatedMs = ms;
      lastUpdatedAt = board.lastUpdatedAt;
    }
  }

  const airportSet = new Set<FlightAirport>();
  const unavailableSet = new Set<FlightAirport>();
  for (const board of boards) {
    if (board.airports) {
      for (const code of board.airports) airportSet.add(code);
    } else if (board.airport !== 'ALL') {
      airportSet.add(board.airport);
    }
    if (board.unavailableAirports) {
      for (const code of board.unavailableAirports) unavailableSet.add(code);
    }
  }

  return {
    flights,
    lastUpdatedAt,
    stale: boards.some((board) => Boolean(board.stale)),
    airports: [...airportSet],
    unavailableAirports: [...unavailableSet],
  };
}

/** "YYYY-MM-DD" in Hong Kong (UTC+8), `days` from `now`. */
export function hkDateOffset(days: number, now = Date.now()): string {
  return new Date(now + HK_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" in Hong Kong (UTC+8) for an ISO timestamp. */
export function hkDateOfIso(iso: string): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return hkDateOffset(0);
  return new Date(time + HK_OFFSET_MS).toISOString().slice(0, 10);
}

/** Normalizes flight input for matching (uppercase, strips spaces and hyphens). */
export function normalizeFlightInput(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

function stripLeadingZeros(code: string): string {
  return code.replace(/^([A-Z0-9]{2})0+(\d+)$/, '$1$2');
}

/** Client-side filter used on the full daily board page for instant typing response. */
export function matchesFlightFilter(
  item: FlightItem,
  rawQuery: string,
  normalizeText?: (text: string) => string,
): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;
  const qNorm = normalizeFlightInput(trimmed);
  const qCompact = stripLeadingZeros(qNorm);
  const qLower = trimmed.toLowerCase();
  const qNormText = normalizeText ? normalizeText(trimmed).toLowerCase() : '';

  for (const no of item.allFlightNos) {
    const noNorm = normalizeFlightInput(no);
    const noCompact = stripLeadingZeros(noNorm);
    if (noNorm.includes(qNorm) || (qCompact.length >= 2 && noCompact === qCompact)) {
      return true;
    }
  }
  for (const airport of [...item.origin, ...item.destination]) {
    if ((Boolean(airport.code) && airport.code.includes(qNorm)) || airport.name.toLowerCase().includes(qLower)) {
      return true;
    }
    if (normalizeText && normalizeText(airport.name).toLowerCase().includes(qNormText)) {
      return true;
    }
  }
  return false;
}

function formatAirportShort(airport: FlightAirportRef): string {
  if (!airport.code || airport.name === airport.code) return airport.name || airport.code || '—';
  if (!airport.name) return airport.code;
  return `${airport.name} (${airport.code})`;
}

export function flightRouteParts(item: FlightItem): { from: string; to: string } {
  const home = item.airport === 'MFM' ? '澳門' : '香港';
  if (item.direction === 'arrival') {
    return {
      from: item.origin.map(formatAirportShort).join(' / ') || '—',
      to: home,
    };
  }
  return {
    from: home,
    to: item.destination.map(formatAirportShort).join(' / ') || '—',
  };
}

export function formatFlightRoute(item: FlightItem): string {
  const parts = flightRouteParts(item);
  return `${parts.from} → ${parts.to}`;
}

export function flightDetailChips(item: FlightItem): FlightDetailChip[] {
  const chips: FlightDetailChip[] = [];
  if (item.direction === 'arrival') {
    if (item.hall) chips.push({ label: '接機大堂', value: item.hall, tone: 'gold' });
    if (item.baggage) chips.push({ label: '行李轉盤', value: item.baggage, tone: 'blue' });
    if (item.stand) chips.push({ label: '停機位', value: item.stand, tone: 'neutral' });
    if (item.terminal && chips.length === 0) {
      chips.push({ label: '客運大樓', value: item.terminal, tone: 'neutral' });
    }
  } else {
    if (item.aisle) {
      chips.push({
        label: item.airport === 'MFM' ? '值機櫃檯' : '值機段',
        value: item.aisle,
        tone: 'gold',
      });
    }
    if (item.gate) chips.push({ label: '閘口', value: item.gate, tone: 'blue' });
    if (item.terminal) chips.push({ label: '客運大樓', value: item.terminal, tone: 'neutral' });
  }
  return chips;
}

export function formatFlightDetails(item: FlightItem): string {
  const parts: string[] = [];
  if (item.direction === 'arrival') {
    if (item.hall) parts.push(`接機大堂 ${item.hall}`);
    if (item.baggage) parts.push(`行李轉盤 ${item.baggage}`);
    if (item.stand) parts.push(`停機位 ${item.stand}`);
    if (item.terminal && parts.length === 0) parts.push(`${item.terminal} 客運大樓`);
  } else {
    if (item.terminal) parts.push(`${item.terminal} 客運大樓`);
    if (item.aisle) {
      parts.push(item.airport === 'MFM' ? `值機櫃檯 ${item.aisle}` : `值機 ${item.aisle} 段`);
    }
    if (item.gate) parts.push(`閘口 ${item.gate}`);
  }
  return parts.join(' · ');
}

export function formatFlightUpdated(iso: string | null): string {
  if (!iso) return '';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  return new Date(time + HK_OFFSET_MS).toISOString().slice(11, 16);
}

/** Formats a single flight status line ready to paste into WeChat or WhatsApp groups. */
export function formatFlightShareText(item: FlightItem, queryDate?: string): string {
  const nameOf = (airport: FlightAirportRef) => (airport.name && airport.name !== airport.code ? airport.name : airport.code);
  const home = item.airport === 'MFM' ? '澳門' : '香港';
  const route =
    item.direction === 'arrival'
      ? `${item.origin.map(nameOf).join(' / ') || '—'}→${home}`
      : `${home}→${item.destination.map(nameOf).join(' / ') || '—'}`;
  const timePart = queryDate && item.date !== queryDate ? `${formatMonthDay(item.date)} ${item.time}` : item.time;
  const delta = flightScheduleDelta(item);
  const statusPart = delta ? `${item.status}（${delta.label}）` : item.status;
  const skipAisle =
    item.direction === 'departure' &&
    Boolean(item.aisle) &&
    item.status.toLowerCase().includes(item.aisle!.toLowerCase());
  const details = formatFlightDetails(skipAisle ? { ...item, aisle: null } : item);
  const parts = [`${item.flightNo}（${route}）${timePart}`, statusPart];
  if (details) parts.push(details);
  return parts.join('｜');
}

export async function queryFlights(params: {
  airport?: FlightAirport;
  date: string;
  direction?: FlightQueryDirection;
  q?: string;
  limit?: number;
}): Promise<FlightQueryResult> {
  const query = new URLSearchParams();
  query.set('date', params.date);
  query.set('direction', params.direction ?? 'all');
  query.set('lang', language.value === 'zh-Hans' ? 'zh_CN' : 'zh_HK');
  if (params.q && params.q.trim()) query.set('q', params.q.trim());
  if (params.limit) query.set('limit', String(params.limit));
  const path = params.airport ? `/flights/${params.airport.toLowerCase()}?${query}` : `/flights?${query}`;
  return api<FlightQueryResult>('GET', path);
}

export async function queryHkgFlights(params: {
  date: string;
  direction?: FlightQueryDirection;
  q?: string;
  limit?: number;
}): Promise<FlightQueryResult> {
  return queryFlights({ ...params, airport: 'HKG' });
}
