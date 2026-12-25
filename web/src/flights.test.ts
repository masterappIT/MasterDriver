import assert from 'node:assert/strict';
import test from 'node:test';
import { toSimplified } from '@masterdriver/shared/zh-hans';
import {
  adjacentFlightDates,
  effectiveFlightStatusTone,
  filterCurrentWindowFlights,
  flightDetailChips,
  flightRouteParts,
  flightScheduleDelta,
  formatFlightDateLabel,
  formatFlightDetails,
  formatFlightRoute,
  formatFlightShareText,
  formatFlightUpdated,
  hkDateOffset,
  hkDateOfIso,
  matchesFlightFilter,
  mergeFlightBoards,
  normalizeFlightInput,
  parseFlightStatusTimestampMs,
  shiftDateString,
  type FlightItem,
  type FlightQueryResult,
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

test('flightDetailChips prioritizes key pickup and departure info with semantic tones', () => {
  assert.deepEqual(flightDetailChips(ARRIVAL), [
    { label: '接機大堂', value: 'B', tone: 'gold' },
    { label: '行李轉盤', value: '14', tone: 'blue' },
    { label: '停機位', value: 'D219', tone: 'neutral' },
  ]);

  const terminalOnlyArrival: FlightItem = {
    ...ARRIVAL,
    hall: null,
    baggage: null,
    stand: null,
    terminal: 'T1',
  };
  assert.deepEqual(flightDetailChips(terminalOnlyArrival), [
    { label: '客運大樓', value: 'T1', tone: 'neutral' },
  ]);

  const withTerminalAndBaggage: FlightItem = {
    ...ARRIVAL,
    hall: null,
    stand: null,
    terminal: 'T1',
  };
  assert.deepEqual(flightDetailChips(withTerminalAndBaggage), [
    { label: '行李轉盤', value: '14', tone: 'blue' },
  ]);

  assert.deepEqual(flightDetailChips(DEPARTURE), [
    { label: '值機段', value: 'G', tone: 'gold' },
    { label: '閘口', value: '35', tone: 'blue' },
    { label: '客運大樓', value: 'T1', tone: 'neutral' },
  ]);
});

test('flightRouteParts splits origin and destination cleanly including multi-stop routes', () => {
  assert.deepEqual(flightRouteParts(ARRIVAL), { from: '大阪關西 (KIX)', to: '香港' });
  assert.deepEqual(flightRouteParts(DEPARTURE), { from: '香港', to: '東京成田 (NRT)' });

  const multiStop: FlightItem = {
    ...ARRIVAL,
    origin: [
      { code: 'MEL', name: '墨爾本' },
      { code: 'SYD', name: '悉尼' },
    ],
  };
  assert.deepEqual(flightRouteParts(multiStop), { from: '墨爾本 (MEL) / 悉尼 (SYD)', to: '香港' });

  const emptyOrigin: FlightItem = { ...ARRIVAL, origin: [] };
  assert.deepEqual(flightRouteParts(emptyOrigin), { from: '—', to: '香港' });
});

test('shiftDateString, formatFlightDateLabel, and adjacentFlightDates handle rollover and bounds', () => {
  assert.equal(shiftDateString('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDateString('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftDateString('2026-02-30', 1), null);
  assert.equal(shiftDateString('not-a-date', 1), null);

  assert.equal(formatFlightDateLabel('2026-12-25', '2026-12-26'), '昨天');
  assert.equal(formatFlightDateLabel('2026-12-26', '2026-12-26'), '今天');
  assert.equal(formatFlightDateLabel('2026-12-27', '2026-12-26'), '明天');
  assert.equal(formatFlightDateLabel('2026-12-28', '2026-12-26'), '後天');
  assert.equal(formatFlightDateLabel('2026-12-30', '2026-12-26'), '12/30');

  assert.deepEqual(adjacentFlightDates('2026-12-26', '2026-12-26', '2026-11-26', '2027-01-09'), [
    { date: '2026-12-25', label: '查昨天 (12/25)' },
    { date: '2026-12-27', label: '查明天 (12/27)' },
  ]);
  assert.deepEqual(adjacentFlightDates('2026-12-27', '2026-12-26', '2026-11-26', '2027-01-09'), [
    { date: '2026-12-26', label: '查今天 (12/26)' },
    { date: '2026-12-28', label: '查後一天 (12/28)' },
  ]);
  assert.deepEqual(adjacentFlightDates('2026-12-25', '2026-12-26', '2026-11-26', '2027-01-09'), [
    { date: '2026-12-24', label: '查前一天 (12/24)' },
    { date: '2026-12-26', label: '查今天 (12/26)' },
  ]);
  assert.deepEqual(adjacentFlightDates('2026-11-26', '2026-12-26', '2026-11-26', '2027-01-09'), [
    { date: '2026-11-27', label: '查後一天 (11/27)' },
  ]);
  assert.deepEqual(adjacentFlightDates('2027-01-09', '2026-12-26', '2026-11-26', '2027-01-09'), [
    { date: '2027-01-08', label: '查前一天 (01/08)' },
  ]);
});

test('mergeFlightBoards sorts by effective movement time including cross-midnight arrivals and flags stale cache', () => {
  const carryover: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-18',
    time: '23:50',
    status: '到閘口 00:25 (19/12/2026)',
    flightNo: 'CX 888',
  };
  const boardArr: FlightQueryResult = {
    airport: 'HKG',
    date: '2026-12-19',
    direction: 'arrival',
    query: '',
    flights: [ARRIVAL, carryover],
    total: 2,
    lastUpdatedAt: '2026-12-19T06:10:00+08:00',
    stale: true,
  };
  const boardDep: FlightQueryResult = {
    airport: 'HKG',
    date: '2026-12-19',
    direction: 'departure',
    query: '',
    flights: [DEPARTURE],
    total: 1,
    lastUpdatedAt: '2026-12-19T06:15:00+08:00',
  };

  const merged = mergeFlightBoards([boardArr, boardDep], '2026-12-19');
  assert.deepEqual(
    merged.flights.map((f) => `${f.date}:${f.time}:${f.flightNo}`),
    ['2026-12-18:23:50:CX 888', '2026-12-19:09:15:CX 008', '2026-12-19:10:30:HX 613'],
  );
  assert.equal(merged.lastUpdatedAt, '2026-12-19T06:15:00+08:00');
  assert.equal(merged.stale, true);
});

test('formatFlightShareText produces clean group-ready lines for arrivals and departures', () => {
  const lateCrossMidnight: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-25',
    time: '23:40',
    flightNo: 'HX 613',
    status: '到閘口 02:31 (26/12/2026)',
    hall: 'B',
    baggage: '16',
    stand: 'D214',
  };
  assert.equal(
    formatFlightShareText(lateCrossMidnight, '2026-12-26'),
    'HX 613（大阪關西→香港）12/25 23:40｜到閘口 02:31 (26/12/2026)（晚 2 時 51 分）｜接機大堂 B · 行李轉盤 16 · 停機位 D214',
  );

  const plainDeparture: FlightItem = {
    ...DEPARTURE,
    status: '預計排班',
    statusTone: 'scheduled',
    terminal: null,
    aisle: null,
    gate: null,
  };
  assert.equal(
    formatFlightShareText(plainDeparture, '2026-12-19'),
    'CX 008（香港→東京成田）09:15｜預計排班',
  );
});

test('matchesFlightFilter prevents leading-zero prefix false matches and supports Simplified city queries', () => {
  const hx017: FlightItem = { ...DEPARTURE, flightNo: 'HX 017', codeshares: [], allFlightNos: ['HX 017'] };
  const hx170: FlightItem = { ...DEPARTURE, flightNo: 'HX 170', codeshares: [], allFlightNos: ['HX 170'] };
  const hx1705: FlightItem = { ...DEPARTURE, flightNo: 'HX 1705', codeshares: [], allFlightNos: ['HX 1705'] };

  assert.equal(matchesFlightFilter(hx017, 'HX017'), true);
  assert.equal(matchesFlightFilter(hx170, 'HX017'), false);
  assert.equal(matchesFlightFilter(hx1705, 'HX017'), false);

  assert.equal(matchesFlightFilter(DEPARTURE, '东京', toSimplified), true);
  assert.equal(matchesFlightFilter(ARRIVAL, '大阪关西', toSimplified), true);
  assert.equal(matchesFlightFilter(DEPARTURE, '上海', toSimplified), false);
});

test('parseFlightStatusTimestampMs, flightScheduleDelta, and effectiveFlightStatusTone compute delays accurately', () => {
  const lateWithExplicitDate: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-25',
    time: '23:40',
    status: '到閘口 02:31 (26/12/2026)',
    statusTone: 'arrived',
  };
  assert.equal(
    parseFlightStatusTimestampMs(lateWithExplicitDate),
    Date.parse('2026-12-25T18:31:00.000Z'), // 2026-12-26 02:31 HKT
  );
  assert.deepEqual(flightScheduleDelta(lateWithExplicitDate), {
    minutes: 171,
    label: '晚 2 時 51 分',
    kind: 'late',
  });

  // Cross-midnight without explicit date
  const lateNoDate: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-25',
    time: '23:40',
    status: '預計 00:20',
    statusTone: 'scheduled',
  };
  assert.deepEqual(flightScheduleDelta(lateNoDate), {
    minutes: 40,
    label: '晚 40 分',
    kind: 'late',
  });
  assert.equal(effectiveFlightStatusTone(lateNoDate), 'delayed');

  // Exact hour late
  const exactHourLate: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-26',
    time: '10:00',
    status: '預計 11:00',
    statusTone: 'scheduled',
  };
  assert.deepEqual(flightScheduleDelta(exactHourLate), {
    minutes: 60,
    label: '晚 1 小時',
    kind: 'late',
  });
  assert.equal(effectiveFlightStatusTone(exactHourLate), 'delayed');

  // Minor jitter (±9 min) returns null and keeps scheduled tone
  const minorDelay: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-26',
    time: '10:00',
    status: '預計 10:09',
    statusTone: 'scheduled',
  };
  assert.equal(flightScheduleDelta(minorDelay), null);
  assert.equal(effectiveFlightStatusTone(minorDelay), 'scheduled');

  // Early cross-midnight arrival
  const earlyCrossMidnight: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-26',
    time: '00:10',
    status: '到閘口 23:55',
    statusTone: 'arrived',
  };
  assert.deepEqual(flightScheduleDelta(earlyCrossMidnight), {
    minutes: -15,
    label: '早 15 分',
    kind: 'early',
  });
  assert.equal(effectiveFlightStatusTone(earlyCrossMidnight), 'arrived');

  // Cancelled flights do not report a delta
  const cancelled: FlightItem = {
    ...DEPARTURE,
    status: '取消 10:30',
    statusTone: 'cancelled',
  };
  assert.equal(flightScheduleDelta(cancelled), null);
  assert.equal(effectiveFlightStatusTone(cancelled), 'cancelled');
});

test('filterCurrentWindowFlights keeps [now-2h, now+4h] flights including cross-midnight arrivals sorted by effective time', () => {
  const nowMs = Date.parse('2026-12-25T19:00:00.000Z'); // 2026-12-26 03:00 HKT
  const tooOld: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-26',
    time: '00:10',
    status: '到閘口 00:20',
    flightNo: 'OLD 1',
  };
  const crossMidnightRecent: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-25',
    time: '23:40',
    status: '到閘口 02:31 (26/12/2026)',
    flightNo: 'HX 613',
  };
  const upcomingSoon: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-26',
    time: '05:30',
    status: '預計排班',
    statusTone: 'scheduled',
    flightNo: 'CX 100',
  };
  const tooFar: FlightItem = {
    ...ARRIVAL,
    date: '2026-12-26',
    time: '08:00',
    status: '預計排班',
    statusTone: 'scheduled',
    flightNo: 'FAR 9',
  };

  const result = filterCurrentWindowFlights(
    [tooFar, upcomingSoon, tooOld, crossMidnightRecent],
    '2026-12-26',
    nowMs,
  );
  assert.deepEqual(
    result.map((item) => item.flightNo),
    ['HX 613', 'CX 100'],
  );
});
