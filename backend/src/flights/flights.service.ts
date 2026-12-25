import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { toSimplified } from '@masterdriver/shared';
import { apiError } from '../common/errors';
import { telemetry } from '../observability/telemetry';
import type {
  FlightItem,
  FlightLang,
  FlightProvider,
  FlightQueryDirection,
  FlightQueryResult,
} from './flight-provider';
import { HkiaFlightProvider } from './hkia-flight.provider';

const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const MIN_DAY_OFFSET = -30;
const MAX_DAY_OFFSET = 14;
const QUERIES_PER_MINUTE = 30;
const MINUTE_MS = 60_000;
export const MAX_FLIGHT_LIMIT = 1500;

function parseHkLocalMs(dateText: string, timeText: string): number | null {
  const dayMs = parseUtcDayMs(dateText);
  const match = /^(\d{2}):(\d{2})$/.exec(timeText.trim());
  if (dayMs === null || !match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return dayMs + (hour * 60 + minute) * MINUTE_MS - HK_OFFSET_MS;
}

/** Effective Hong Kong timestamp (status time with cross-midnight handling, else scheduled time). */
export function effectiveFlightSortMs(item: FlightItem): number {
  const match = /(\d{2}):(\d{2})(?:\s*\((\d{2})\/(\d{2})\/(\d{4})\))?/.exec(item.status);
  if (match) {
    const timeStr = `${match[1]}:${match[2]}`;
    if (match[3] && match[4] && match[5]) {
      const explicit = parseHkLocalMs(`${match[5]}-${match[4]}-${match[3]}`, timeStr);
      if (explicit !== null) return explicit;
    } else {
      const actualMs = parseHkLocalMs(item.date, timeStr);
      if (actualMs !== null) {
        const scheduledMs = parseHkLocalMs(item.date, item.time);
        if (scheduledMs !== null) {
          const diff = actualMs - scheduledMs;
          if (diff < -HALF_DAY_MS) return actualMs + DAY_MS;
          if (diff > HALF_DAY_MS) return actualMs - DAY_MS;
        }
        return actualMs;
      }
    }
  }
  return parseHkLocalMs(item.date, item.time) ?? Number.MAX_SAFE_INTEGER;
}

export function hkTodayString(now = new Date()): string {
  return new Date(now.getTime() + HK_OFFSET_MS).toISOString().slice(0, 10);
}

function parseUtcDayMs(dateText: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText);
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

export function isDateInSupportedRange(dateText: string, now = new Date()): boolean {
  const targetMs = parseUtcDayMs(dateText);
  const todayMs = parseUtcDayMs(hkTodayString(now));
  if (targetMs === null || todayMs === null) return false;
  const diffDays = (targetMs - todayMs) / DAY_MS;
  return diffDays >= MIN_DAY_OFFSET && diffDays <= MAX_DAY_OFFSET;
}

export function normalizeFlightCode(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

export function stripFlightLeadingZeros(code: string): string {
  return code.replace(/^([A-Z0-9]{2})0+(\d+)$/, '$1$2');
}

export function matchesFlightQuery(item: FlightItem, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;

  const qNorm = normalizeFlightCode(trimmed);
  const qCompact = stripFlightLeadingZeros(qNorm);
  const qLower = trimmed.toLowerCase();
  const qSimp = toSimplified(trimmed).toLowerCase();

  for (const no of item.allFlightNos) {
    const noNorm = normalizeFlightCode(no);
    const noCompact = stripFlightLeadingZeros(noNorm);
    if (noNorm.includes(qNorm) || (qCompact.length >= 2 && noCompact === qCompact)) {
      return true;
    }
  }

  for (const airport of [...item.origin, ...item.destination]) {
    if (
      airport.code.includes(qNorm) ||
      airport.name.toLowerCase().includes(qLower) ||
      toSimplified(airport.name).toLowerCase().includes(qSimp)
    ) {
      return true;
    }
  }

  return false;
}

function createUserRateLimiter(limit = QUERIES_PER_MINUTE, nowFn: () => number = Date.now) {
  const windows = new Map<string, { startedAt: number; count: number }>();
  return (userId: string): boolean => {
    const now = nowFn();
    if (windows.size > 5_000) {
      for (const [key, win] of windows) {
        if (now - win.startedAt >= MINUTE_MS) windows.delete(key);
      }
    }
    const existing = windows.get(userId);
    if (!existing || now - existing.startedAt >= MINUTE_MS) {
      windows.set(userId, { startedAt: now, count: 1 });
      return true;
    }
    existing.count += 1;
    return existing.count <= limit;
  };
}

export interface HkgFlightQueryParams {
  date?: string;
  direction?: FlightQueryDirection;
  q?: string;
  lang?: FlightLang;
  limit?: number;
}

export const FLIGHTS_SERVICE_OPTIONS = Symbol('FLIGHTS_SERVICE_OPTIONS');

export interface FlightsServiceOptions {
  nowFn?: () => Date;
  rateLimitPerMinute?: number;
}

@Injectable()
export class FlightsService {
  private readonly logger = new Logger(FlightsService.name);
  private readonly allowQuery: (userId: string) => boolean;
  private readonly nowFn: () => Date;

  constructor(
    @Inject(HkiaFlightProvider) private readonly hkia: FlightProvider,
    @Optional() @Inject(FLIGHTS_SERVICE_OPTIONS) options?: FlightsServiceOptions,
  ) {
    this.nowFn = options?.nowFn ?? (() => new Date());
    this.allowQuery = createUserRateLimiter(options?.rateLimitPerMinute ?? QUERIES_PER_MINUTE, () => this.nowFn().getTime());
  }

  async queryHkg(userId: string, params: HkgFlightQueryParams): Promise<FlightQueryResult> {
    if (!this.allowQuery(userId)) {
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'FLIGHT_RATE_LIMITED', 'Too many flight queries');
    }

    const now = this.nowFn();
    const date = params.date || hkTodayString(now);
    if (!isDateInSupportedRange(date, now)) {
      throw apiError(HttpStatus.BAD_REQUEST, 'FLIGHT_DATE_OUT_OF_RANGE', 'Date out of supported range');
    }

    const query = (params.q ?? '').trim();
    const requestedDirection: FlightQueryDirection = params.direction ?? 'all';
    const lang: FlightLang = params.lang ?? 'zh_HK';

    // When searching by flight number with no explicit direction, query both directions in parallel.
    // When browsing the full board with no search text, default to arrivals to keep responses compact.
    const effectiveDirection: FlightQueryDirection =
      requestedDirection === 'all' && !query ? 'arrival' : requestedDirection;

    try {
      const boards =
        effectiveDirection === 'all'
          ? await Promise.all([
              this.hkia.fetchBoard(date, 'arrival', lang),
              this.hkia.fetchBoard(date, 'departure', lang),
            ])
          : [await this.hkia.fetchBoard(date, effectiveDirection, lang)];

      let combined = boards.flatMap((board) => board.flights);
      if (query) {
        combined = combined.filter((item) => matchesFlightQuery(item, query));
      }

      // Sort by effective movement time so cross-midnight arrivals land chronologically at the top.
      combined.sort((a, b) => {
        const diff = effectiveFlightSortMs(a) - effectiveFlightSortMs(b);
        if (diff !== 0) return diff;
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        const byTime = a.time.localeCompare(b.time);
        if (byTime !== 0) return byTime;
        return a.flightNo.localeCompare(b.flightNo);
      });

      const lastUpdatedAt = boards
        .map((board) => board.lastUpdatedAt)
        .filter((value): value is string => value !== null)
        .sort()
        .pop() ?? null;
      const stale = boards.some((board) => Boolean(board.stale));

      const total = combined.length;
      const effectiveLimit = Math.min(params.limit ?? MAX_FLIGHT_LIMIT, MAX_FLIGHT_LIMIT);
      const flights = combined.slice(0, effectiveLimit);

      telemetry.domain('flight.query', 'success');

      return {
        airport: 'HKG',
        date,
        direction: effectiveDirection,
        query,
        flights,
        total,
        lastUpdatedAt,
        ...(stale ? { stale: true } : {}),
      };
    } catch (error) {
      telemetry.domain('flight.query', 'error');
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`HKIA flight query failed (date=${date}, direction=${effectiveDirection}): ${message}`);
      throw apiError(HttpStatus.BAD_GATEWAY, 'FLIGHT_UPSTREAM_UNAVAILABLE', 'HKIA flight service unavailable');
    }
  }
}
