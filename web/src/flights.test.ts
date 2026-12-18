import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatFlightDetails,
  formatFlightRoute,
  formatFlightUpdated,
  hkDateOffset,
  hkDateOfIso,
  matchesFlightFilter,
  normalizeFlightInput,
  type FlightItem,
} from './flights';

const ARRIVAL: FlightItem = {
  provider: 'HKIA',
  airport: 'HKG',
  date: '2026-12-19',
  direction: 'arrival',
  time: '10:30',
  flightNo: 'HX 613',
  codeshares: ['EY 6812'],
  allFlightNos: ['HX 613', 'EY 6812'],
  status: '到閘口 10:25',
  statusTone: 'arrived',
  origin: [{ code: 'KIX', name: '大阪關西' }],
  destination: [{ code: 'HKG', name: '香港國際機場' }],
  terminal: null,
  baggage: '14',
  hall: 'B',
  stand: 'D219',
  aisle: null,
  gate: null,
};

const DEPARTURE: FlightItem = {
  provider: 'HKIA',
  airport: 'HKG',
  date: '2026-12-19',
  direction: 'departure',
  time: '09:15',
  flightNo: 'CX 008',
  codeshares: [],
  allFlightNos: ['CX 008'],
  status: '預計 09:30',
  statusTone: 'scheduled',
  origin: [{ code: 'HKG', name: '香港國際機場' }],
  destination: [{ code: 'NRT', name: '東京成田' }],
  terminal: 'T1',
  baggage: null,
  hall: null,
  stand: null,
  aisle: 'G',
  gate: '35',
};

test('HK date helpers use UTC+8', () => {
  const utc = Date.parse('2026-12-18T17:00:00.000Z'); // 2026-12-19 01:00 HKT
  assert.equal(hkDateOffset(0, utc), '2026-12-19');
  assert.equal(hkDateOffset(1, utc), '2026-12-20');
  assert.equal(hkDateOffset(-1, utc), '2026-12-18');
  assert.equal(hkDateOfIso('2026-12-18T17:00:00.000Z'), '2026-12-19');
});

test('normalizeFlightInput and matchesFlightFilter match spaces, leading zeros, codeshares, and names', () => {
  assert.equal(normalizeFlightInput('cx-008 '), 'CX008');
  assert.equal(matchesFlightFilter(ARRIVAL, 'hx613'), true);
  assert.equal(matchesFlightFilter(ARRIVAL, 'ey 6812'), true);
  assert.equal(matchesFlightFilter(ARRIVAL, '大阪'), true);
  assert.equal(matchesFlightFilter(ARRIVAL, 'kix'), true);
  assert.equal(matchesFlightFilter(DEPARTURE, 'cx8'), true);
  assert.equal(matchesFlightFilter(DEPARTURE, 'CX999'), false);
});

test('formatFlightRoute, formatFlightDetails, and formatFlightUpdated format driver-facing lines', () => {
  assert.equal(formatFlightRoute(ARRIVAL), '大阪關西 (KIX) → 香港');
  assert.equal(formatFlightDetails(ARRIVAL), '接機大堂 B · 行李轉盤 14 · 停機位 D219');

  assert.equal(formatFlightRoute(DEPARTURE), '香港 → 東京成田 (NRT)');
  assert.equal(formatFlightDetails(DEPARTURE), 'T1 客運大樓 · 值機 G 段 · 閘口 35');

  assert.equal(formatFlightUpdated('2026-12-19T05:21:41+08:00'), '05:21');
  assert.equal(formatFlightUpdated(null), '');
});
