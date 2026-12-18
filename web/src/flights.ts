import { api } from './api';
import { language } from './i18n';

export type FlightDirection = 'arrival' | 'departure';
export type FlightQueryDirection = 'all' | FlightDirection;
export type FlightStatusTone = 'arrived' | 'scheduled' | 'delayed' | 'cancelled' | 'neutral';

export interface FlightAirportRef {
  code: string;
  name: string;
}

export interface FlightItem {
  provider: 'HKIA';
  airport: 'HKG';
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
  airport: 'HKG';
  date: string;
  direction: FlightQueryDirection;
  query: string;
  flights: FlightItem[];
  total: number;
  lastUpdatedAt: string | null;
}

const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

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
export function matchesFlightFilter(item: FlightItem, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;
  const qNorm = normalizeFlightInput(trimmed);
  const qCompact = stripLeadingZeros(qNorm);
  const qLower = trimmed.toLowerCase();

  for (const no of item.allFlightNos) {
    const noNorm = normalizeFlightInput(no);
    const noCompact = stripLeadingZeros(noNorm);
    if (noNorm.includes(qNorm) || (qCompact.length >= 2 && noCompact.includes(qCompact))) {
      return true;
    }
  }
  for (const airport of [...item.origin, ...item.destination]) {
    if (airport.code.includes(qNorm) || airport.name.toLowerCase().includes(qLower)) {
      return true;
    }
  }
  return false;
}

function formatAirportShort(airport: FlightAirportRef): string {
  if (!airport.name || airport.name === airport.code) return airport.code;
  return `${airport.name} (${airport.code})`;
}

export function formatFlightRoute(item: FlightItem): string {
  if (item.direction === 'arrival') {
    const from = item.origin.map(formatAirportShort).join(' / ') || '—';
    return `${from} → 香港`;
  }
  const to = item.destination.map(formatAirportShort).join(' / ') || '—';
  return `香港 → ${to}`;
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
    if (item.aisle) parts.push(`值機 ${item.aisle} 段`);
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

export async function queryHkgFlights(params: {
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
  return api<FlightQueryResult>('GET', `/flights/hkg?${query}`);
}
