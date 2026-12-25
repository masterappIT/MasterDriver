export type FlightAirport = 'HKG' | 'MFM';
export type FlightProviderName = 'HKIA' | 'AACM';
export type FlightDirection = 'arrival' | 'departure';
export type FlightQueryDirection = 'all' | FlightDirection;
export type FlightLang = 'zh_HK' | 'zh_CN' | 'en';
export type FlightStatusTone = 'arrived' | 'scheduled' | 'delayed' | 'cancelled' | 'neutral';

export interface FlightAirportRef {
  code: string;
  name: string;
}

export interface FlightItem {
  provider: FlightProviderName;
  airport: FlightAirport;
  /** Scheduled date (YYYY-MM-DD) reported by the airport feed; may differ from requested date on cross-midnight flights. */
  date: string;
  direction: FlightDirection;
  /** Scheduled local time (HH:mm). */
  time: string;
  /** Operating / first listed flight number (e.g. "CX 123"). */
  flightNo: string;
  /** Codeshare flight numbers excluding `flightNo`. */
  codeshares: string[];
  /** All flight numbers associated with this movement (primary + codeshares). */
  allFlightNos: string[];
  status: string;
  statusTone: FlightStatusTone;
  origin: FlightAirportRef[];
  destination: FlightAirportRef[];
  terminal: string | null;
  /** Arrivals: baggage reclaim belt number. */
  baggage: string | null;
  /** Arrivals: arrival hall (A / B). */
  hall: string | null;
  /** Arrivals: parking stand. */
  stand: string | null;
  /** Departures: check-in aisle letter (e.g. F / G / Q). */
  aisle: string | null;
  /** Departures: boarding gate. */
  gate: string | null;
}

export interface FlightBoardResult {
  flights: FlightItem[];
  lastUpdatedAt: string | null;
  /** True when serving cached data after an upstream failure. */
  stale?: boolean;
}

export interface FlightQueryResult {
  airport: FlightAirport | 'ALL';
  /** Airports included in this response (e.g. ['HKG', 'MFM'] for today, ['HKG'] for other dates). */
  airports?: FlightAirport[];
  /** Airports that failed upstream during a unified query and were omitted from results. */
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

export interface FlightProvider {
  readonly airport: string;
  fetchBoard(date: string, direction: FlightDirection, lang: FlightLang): Promise<FlightBoardResult>;
}
