import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { toSimplified } from '@masterdriver/shared';
import { resolveAirportByName } from './airports';
import type {
  FlightAirportRef,
  FlightBoardResult,
  FlightDirection,
  FlightItem,
  FlightLang,
  FlightProvider,
} from './flight-provider';
import { classifyFlightStatusTone } from './hkia-flight.provider';

const MACAU_API_BASE = 'https://aacm.apigateway.data.gov.mo/api/open';
// Publicly documented APPCODE on data.gov.mo (open dataset, overridable via MACAU_FLIGHT_APPCODE).
const PUBLIC_MACAU_APPCODE = '09d43a591fba407fb862412970667de4';
const CACHE_TTL_MS = 120_000;
const STALE_CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX_ENTRIES = 16;
const REQUEST_TIMEOUT_MS = 8_000;

interface MacauRawItem {
  time?: unknown;
  airline?: unknown;
  origin?: unknown;
  destination?: unknown;
  flightNo?: unknown;
  gate?: unknown;
  status?: unknown;
  date?: unknown;
}

interface CacheEntry {
  expiresAt: number;
  staleExpiresAt: number;
  value: FlightBoardResult;
}

export const MACAU_PROVIDER_OPTIONS = Symbol('MACAU_PROVIDER_OPTIONS');

export interface MacauProviderOptions {
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  cacheTtlMs?: number;
  staleTtlMs?: number;
  maxCacheEntries?: number;
  timeoutMs?: number;
  appCode?: string;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function fallbackScheduledStatus(lang: FlightLang): string {
  if (lang === 'zh_CN') return '计划中';
  if (lang === 'en') return 'Scheduled';
  return '預計排班';
}

function isValidYmd(year: number, month: number, day: number): boolean {
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parses AACM "DD-MM-YYYY" into "YYYY-MM-DD", falling back to `fallbackDate`. */
function parseMacauDate(raw: unknown, fallbackDate: string): string {
  const text = cleanText(raw);
  if (!text) return fallbackDate;
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text);
  if (!match) return fallbackDate;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (!isValidYmd(year, month, day)) return fallbackDate;
  return formatYmd(year, month, day);
}

/** Parses AACM "DD-MM HH:mm" or "HH:mm", adjusting year on Dec 31 / Jan 1 cross-midnight flights. */
function parseMacauDateTime(rawTime: unknown, baseDate: string): { date: string; time: string } {
  const text = cleanText(rawTime);
  if (!text) return { date: baseDate, time: '--:--' };

  const fullMatch = /^(\d{2})-(\d{2})\s+(\d{2}:\d{2})$/.exec(text);
  if (fullMatch) {
    const day = Number(fullMatch[1]);
    const month = Number(fullMatch[2]);
    const time = fullMatch[3];
    const baseParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseDate);
    if (baseParts) {
      let year = Number(baseParts[1]);
      const baseMonth = Number(baseParts[2]);
      if (baseMonth === 12 && month === 1) year += 1;
      else if (baseMonth === 1 && month === 12) year -= 1;
      if (isValidYmd(year, month, day)) {
        return { date: formatYmd(year, month, day), time };
      }
    }
    return { date: baseDate, time };
  }

  const timeOnly = /^(\d{2}:\d{2})$/.exec(text);
  if (timeOnly) return { date: baseDate, time: timeOnly[1] };

  return { date: baseDate, time: text };
}

function formatMacauFlightNo(raw: unknown): string {
  const text = cleanText(raw);
  if (!text) return '—';
  const normalized = text.toUpperCase().replace(/\s+/g, '');
  const match = /^([A-Z0-9]{2})(\d+[A-Z]?)$/.exec(normalized);
  if (match) return `${match[1]} ${match[2]}`;
  return text.toUpperCase();
}

function parseMacauGate(raw: unknown): string | null {
  const text = cleanText(raw);
  if (!text || text === '0' || text === '-') return null;
  return text;
}

function extractMacauAisle(rawStatus: string | null): string | null {
  if (!rawStatus) return null;
  const zhMatch = /櫃[檯台]\s*([A-Z0-9]+(?:-[A-Z0-9]+)?)/i.exec(rawStatus);
  if (zhMatch) return zhMatch[1].toUpperCase();
  const enMatch = /Check-?in(?:\s+(?:Counter|Desk))?\s*([A-Z0-9]+(?:-[A-Z0-9]+)?)/i.exec(rawStatus);
  if (enMatch) return enMatch[1].toUpperCase();
  return null;
}

function unwrapMacauArray(payload: unknown): MacauRawItem[] {
  if (Array.isArray(payload)) {
    return payload as MacauRawItem[];
  }
  if (payload && typeof payload === 'object' && 'data' in payload) {
    const rawData = (payload as { data?: unknown }).data;
    if (Array.isArray(rawData)) return rawData as MacauRawItem[];
    if (typeof rawData === 'string') {
      const parsed: unknown = JSON.parse(rawData);
      if (Array.isArray(parsed)) return parsed as MacauRawItem[];
    }
  }
  throw new Error('Unexpected Macau AACM flight payload format');
}

function macauAirportRef(lang: FlightLang): FlightAirportRef {
  if (lang === 'zh_CN') return { code: 'MFM', name: '澳门国际机场' };
  if (lang === 'en') return { code: 'MFM', name: 'Macau' };
  return { code: 'MFM', name: '澳門國際機場' };
}

export function parseMacauPayload(
  payload: unknown,
  fallbackDate: string,
  direction: FlightDirection,
  lang: FlightLang,
  lastUpdatedAt: string | null = null,
): FlightBoardResult {
  const rawItems = unwrapMacauArray(payload);
  const mfm = macauAirportRef(lang);
  const flights: FlightItem[] = [];

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const baseDate = parseMacauDate(item.date, fallbackDate);
    const { date, time } = parseMacauDateTime(item.time, baseDate);
    const flightNo = formatMacauFlightNo(item.flightNo);
    const rawStatus = cleanText(item.status);
    const meaningfulStatus = rawStatus && rawStatus !== '0' && rawStatus !== '-' ? rawStatus : null;
    const status = meaningfulStatus
      ? lang === 'zh_CN'
        ? toSimplified(meaningfulStatus)
        : meaningfulStatus
      : fallbackScheduledStatus(lang);
    const aisle = direction === 'departure' ? extractMacauAisle(rawStatus) : null;
    const gate = direction === 'departure' ? parseMacauGate(item.gate) : null;

    const rawPlace = cleanText(direction === 'arrival' ? item.origin : item.destination);
    const remoteRef = rawPlace
      ? [resolveAirportByName(rawPlace, lang === 'zh_CN' ? toSimplified(rawPlace) : rawPlace)]
      : [];

    flights.push({
      provider: 'AACM',
      airport: 'MFM',
      date,
      direction,
      time,
      flightNo,
      codeshares: [],
      allFlightNos: flightNo === '—' ? [] : [flightNo],
      status,
      statusTone: classifyFlightStatusTone(status),
      origin: direction === 'arrival' ? remoteRef : [mfm],
      destination: direction === 'departure' ? remoteRef : [mfm],
      terminal: null,
      baggage: null,
      hall: null,
      stand: null,
      aisle,
      gate,
    });
  }

  return { flights, lastUpdatedAt };
}

@Injectable()
export class MacauFlightProvider implements FlightProvider {
  readonly airport = 'MFM';
  private readonly logger = new Logger(MacauFlightProvider.name);
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly cacheTtlMs: number;
  private readonly staleTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly timeoutMs: number;
  private readonly appCode: string;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<FlightBoardResult>>();

  constructor(@Optional() @Inject(MACAU_PROVIDER_OPTIONS) options?: MacauProviderOptions) {
    this.fetchFn = options?.fetchFn ?? fetch;
    this.nowFn = options?.nowFn ?? Date.now;
    this.cacheTtlMs = options?.cacheTtlMs ?? CACHE_TTL_MS;
    this.staleTtlMs = options?.staleTtlMs ?? STALE_CACHE_TTL_MS;
    this.maxCacheEntries = options?.maxCacheEntries ?? CACHE_MAX_ENTRIES;
    this.timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.appCode = options?.appCode?.trim() || process.env.MACAU_FLIGHT_APPCODE?.trim() || PUBLIC_MACAU_APPCODE;
  }

  async fetchBoard(date: string, direction: FlightDirection, lang: FlightLang): Promise<FlightBoardResult> {
    const key = `${date}:${direction}:${lang}`;
    const now = this.nowFn();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) {
      return { ...cached.value, stale: false };
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = this.loadFromUpstream(date, direction, lang)
      .then((value) => {
        this.setCache(key, value);
        return { ...value, stale: false };
      })
      .catch((error) => {
        const failureNow = this.nowFn();
        if (cached && cached.staleExpiresAt > failureNow) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn(`Macau AACM upstream failed (key=${key}), serving stale cache: ${message}`);
          return { ...cached.value, stale: true };
        }
        if (cached) this.cache.delete(key);
        throw error;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, task);
    return task;
  }

  private setCache(key: string, value: FlightBoardResult) {
    const now = this.nowFn();
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, {
      expiresAt: now + this.cacheTtlMs,
      staleExpiresAt: now + Math.max(this.staleTtlMs, this.cacheTtlMs),
      value,
    });
    while (this.cache.size > this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  private async loadFromUpstream(date: string, direction: FlightDirection, lang: FlightLang): Promise<FlightBoardResult> {
    const path = direction === 'arrival' ? 'listArrivalFlight' : 'listDepartureFlight';
    const upstreamLang = lang === 'en' ? 'ENGLISH' : 'CHINESE';
    const url = `${MACAU_API_BASE}/${path}/${upstreamLang}`;
    const response = await this.fetchFn(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `APPCODE ${this.appCode}`,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`Macau AACM flight API returned HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    const lastUpdatedAt = new Date(this.nowFn()).toISOString();
    return parseMacauPayload(payload, date, direction, lang, lastUpdatedAt);
  }
}
