import { Injectable, Inject, Logger, Optional } from '@nestjs/common';
import { resolveAirport } from './airports';
import type {
  FlightBoardResult,
  FlightDirection,
  FlightItem,
  FlightLang,
  FlightProvider,
  FlightStatusTone,
} from './flight-provider';

const HKIA_ENDPOINT = 'https://www.hongkongairport.com/flightinfo-rest/rest/flights/past';
const CACHE_TTL_MS = 90_000;
const STALE_CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX_ENTRIES = 24;
const REQUEST_TIMEOUT_MS = 8_000;

interface HkiaFlightEntry {
  no?: unknown;
  airline?: unknown;
}

interface HkiaListItem {
  time?: unknown;
  status?: unknown;
  flight?: HkiaFlightEntry[];
  origin?: unknown;
  destination?: unknown;
  terminal?: unknown;
  baggage?: unknown;
  hall?: unknown;
  stand?: unknown;
  aisle?: unknown;
  gate?: unknown;
}

interface HkiaDayBlock {
  date?: unknown;
  arrival?: unknown;
  list?: HkiaListItem[];
  lastUpdatedTime?: unknown;
}

interface CacheEntry {
  expiresAt: number;
  staleExpiresAt: number;
  value: FlightBoardResult;
}

export const HKIA_PROVIDER_OPTIONS = Symbol('HKIA_PROVIDER_OPTIONS');

export interface HkiaProviderOptions {
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  cacheTtlMs?: number;
  staleTtlMs?: number;
  maxCacheEntries?: number;
  timeoutMs?: number;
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

export function classifyFlightStatusTone(status: string): FlightStatusTone {
  if (/取消|Cancelled/i.test(status)) return 'cancelled';
  if (/延誤|延误|Delayed|轉飛|转飞|改道|Diverted/i.test(status)) return 'delayed';
  if (
    /到閘口|到闸口|著陸|着陆|已降落|已抵港|已離澳|已抵澳|離澳|抵澳|At gate|Landed|Departed|啟航|启航|已起飛|已起飞|已離港|已离港|^Dep\b/i.test(
      status,
    )
  ) {
    return 'arrived';
  }
  if (
    /預計|预计|Est|預備登機|预备登机|登機|登机|Boarding|閘口|闸口|Gate|最後召集|最后召集|計劃|计划|Scheduled|更改時間|更改时间|Reschedule|櫃[檯台]|柜[台檯]|Check-?in|Counter|開放|开放|預定|预定|準時|准时|On time/i.test(
      status,
    )
  ) {
    return 'scheduled';
  }
  return 'neutral';
}

function parseAirportList(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => (typeof entry === 'string' ? entry.trim().toUpperCase() : ''))
    .filter((code) => code.length > 0)
    .map(resolveAirport);
}

export function parseHkiaPayload(
  payload: unknown,
  fallbackDate: string,
  direction: FlightDirection,
  lang: FlightLang,
): FlightBoardResult {
  if (!Array.isArray(payload)) {
    throw new Error('Unexpected HKIA flight payload format');
  }

  const flights: FlightItem[] = [];
  let lastUpdatedAt: string | null = null;
  const hkg = resolveAirport('HKG');

  for (const rawDay of payload as HkiaDayBlock[]) {
    if (!rawDay || typeof rawDay !== 'object') continue;
    const dayDate = cleanText(rawDay.date) ?? fallbackDate;
    const updated = cleanText(rawDay.lastUpdatedTime);
    if (updated && (!lastUpdatedAt || updated > lastUpdatedAt)) {
      lastUpdatedAt = updated;
    }

    const list = Array.isArray(rawDay.list) ? rawDay.list : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const flightEntries = Array.isArray(item.flight) ? item.flight : [];
      const allFlightNos = flightEntries
        .map((entry) => cleanText(entry?.no))
        .filter((no): no is string => no !== null);

      const flightNo = allFlightNos[0] ?? '—';
      const codeshares = allFlightNos.slice(1);
      const status = cleanText(item.status) ?? fallbackScheduledStatus(lang);
      const origin = direction === 'arrival' ? parseAirportList(item.origin) : [hkg];
      const destination = direction === 'departure' ? parseAirportList(item.destination) : [hkg];

      flights.push({
        provider: 'HKIA',
        airport: 'HKG',
        date: dayDate,
        direction,
        time: cleanText(item.time) ?? '--:--',
        flightNo,
        codeshares,
        allFlightNos,
        status,
        statusTone: classifyFlightStatusTone(status),
        origin,
        destination,
        terminal: cleanText(item.terminal),
        baggage: direction === 'arrival' ? cleanText(item.baggage) : null,
        hall: direction === 'arrival' ? cleanText(item.hall) : null,
        stand: direction === 'arrival' ? cleanText(item.stand) : null,
        aisle: direction === 'departure' ? cleanText(item.aisle) : null,
        gate: direction === 'departure' ? cleanText(item.gate) : null,
      });
    }
  }

  return { flights, lastUpdatedAt };
}

@Injectable()
export class HkiaFlightProvider implements FlightProvider {
  readonly airport = 'HKG';
  private readonly logger = new Logger(HkiaFlightProvider.name);
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly cacheTtlMs: number;
  private readonly staleTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<FlightBoardResult>>();

  constructor(@Optional() @Inject(HKIA_PROVIDER_OPTIONS) options?: HkiaProviderOptions) {
    this.fetchFn = options?.fetchFn ?? fetch;
    this.nowFn = options?.nowFn ?? Date.now;
    this.cacheTtlMs = options?.cacheTtlMs ?? CACHE_TTL_MS;
    this.staleTtlMs = options?.staleTtlMs ?? STALE_CACHE_TTL_MS;
    this.maxCacheEntries = options?.maxCacheEntries ?? CACHE_MAX_ENTRIES;
    this.timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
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
          this.logger.warn(`HKIA upstream failed (key=${key}), serving stale cache: ${message}`);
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
    const arrival = direction === 'arrival';
    const url = `${HKIA_ENDPOINT}?date=${encodeURIComponent(date)}&lang=${encodeURIComponent(lang)}&cargo=false&arrival=${arrival}`;
    const response = await this.fetchFn(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`HKIA flight API returned HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    return parseHkiaPayload(payload, date, direction, lang);
  }
}
