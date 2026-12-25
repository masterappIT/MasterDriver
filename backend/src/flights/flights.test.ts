import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpException, HttpStatus } from '@nestjs/common';
import { resolveAirport, resolveAirportByName } from './airports';
import {
  effectiveFlightSortMs,
  FlightsService,
  hkTodayString,
  isDateInSupportedRange,
  latestUpdatedAt,
  matchesFlightQuery,
  normalizeFlightCode,
  stripFlightLeadingZeros,
} from './flights.service';
import { classifyFlightStatusTone, HkiaFlightProvider, parseHkiaPayload } from './hkia-flight.provider';
import { MacauFlightProvider, parseMacauPayload } from './macau-flight.provider';

const SAMPLE_ARRIVALS = [
  {
    date: '2026-12-18',
    arrival: true,
    cargo: false,
    list: [
      {
        time: '23:40',
        flight: [
          { no: 'PX 008', airline: 'ANG' },
          { no: 'CX 6898', airline: 'CPA' },
        ],
        status: '到閘口 00:23 (19/12/2026)',
        origin: ['POM'],
        baggage: '16',
        hall: 'B',
        terminal: '',
        stand: 'S35',
      },
    ],
  },
  {
    date: '2026-12-19',
    arrival: true,
    cargo: false,
    lastUpdatedTime: '2026-12-19T06:10:00+08:00',
    list: [
      {
        time: '10:30',
        flight: [
          { no: 'HX 613', airline: 'CRK' },
          { no: 'EY 6812', airline: 'ETD' },
        ],
        status: '延誤 11:15',
        origin: ['KIX'],
        baggage: '14',
        hall: 'B',
        terminal: 'T1',
        stand: 'D219',
      },
      {
        time: '14:00',
        flight: [{ no: 'CX636', airline: 'CPA' }],
        status: null,
        origin: ['SIN'],
        baggage: '',
        hall: '',
        terminal: '',
        stand: '',
      },
    ],
  },
];

const SAMPLE_DEPARTURES = [
  {
    date: '2026-12-19',
    arrival: false,
    cargo: false,
    lastUpdatedTime: '2026-12-19T06:12:00+08:00',
    list: [
      {
        time: '09:15',
        flight: [
          { no: 'CX 123', airline: 'CPA' },
          { no: 'QF 4001', airline: 'QFA' },
        ],
        status: '取消',
        destination: ['NRT'],
        terminal: 'T1',
        aisle: 'G',
        gate: '35',
      },
    ],
  },
];

test('parseHkiaPayload parses arrivals, departures, codeshares, aisle, null status, and cross-midnight dates', () => {
  const arr = parseHkiaPayload(SAMPLE_ARRIVALS, '2026-12-19', 'arrival', 'zh_HK');
  assert.equal(arr.lastUpdatedAt, '2026-12-19T06:10:00+08:00');
  assert.equal(arr.flights.length, 3);

  const carryover = arr.flights[0];
  assert.equal(carryover.date, '2026-12-18');
  assert.equal(carryover.flightNo, 'PX 008');
  assert.deepEqual(carryover.codeshares, ['CX 6898']);
  assert.equal(carryover.statusTone, 'arrived');
  assert.equal(carryover.terminal, null);
  assert.equal(carryover.baggage, '16');
  assert.equal(carryover.hall, 'B');
  assert.equal(carryover.stand, 'S35');
  assert.equal(carryover.origin[0].code, 'POM');
  assert.equal(carryover.destination[0].code, 'HKG');

  const future = arr.flights[2];
  assert.equal(future.status, '預計排班');
  assert.equal(future.statusTone, 'scheduled');
  assert.equal(future.baggage, null);

  const dep = parseHkiaPayload(SAMPLE_DEPARTURES, '2026-12-19', 'departure', 'zh_HK');
  assert.equal(dep.flights[0].terminal, 'T1');
  assert.equal(dep.flights[0].aisle, 'G');
  assert.equal(dep.flights[0].gate, '35');
  assert.equal(dep.flights[0].statusTone, 'cancelled');
  assert.equal(dep.flights[0].destination[0].name, '東京成田');
  assert.equal(dep.flights[0].origin[0].code, 'HKG');
});

test('classifyFlightStatusTone handles Traditional, Simplified, and English statuses', () => {
  assert.equal(classifyFlightStatusTone('取消'), 'cancelled');
  assert.equal(classifyFlightStatusTone('Cancelled'), 'cancelled');
  assert.equal(classifyFlightStatusTone('延誤 12:30'), 'delayed');
  assert.equal(classifyFlightStatusTone('延误'), 'delayed');
  assert.equal(classifyFlightStatusTone('到閘口 00:23 (19/12/2026)'), 'arrived');
  assert.equal(classifyFlightStatusTone('到闸口 00:23'), 'arrived');
  assert.equal(classifyFlightStatusTone('著陸於 06:15'), 'arrived');
  assert.equal(classifyFlightStatusTone('啟航 00:04'), 'arrived');
  assert.equal(classifyFlightStatusTone('启航 00:04'), 'arrived');
  assert.equal(classifyFlightStatusTone('Dep 01:27 (19/12/2026)'), 'arrived');
  assert.equal(classifyFlightStatusTone('預備登機'), 'scheduled');
  assert.equal(classifyFlightStatusTone('最後召集'), 'scheduled');
  assert.equal(classifyFlightStatusTone('預計 00:25'), 'scheduled');
  assert.equal(classifyFlightStatusTone('计划中'), 'scheduled');
  assert.equal(classifyFlightStatusTone('其他狀態'), 'neutral');
});

test('matchesFlightQuery handles whitespace, case, leading zeros, codeshares, IATA codes, and Chinese airport names', () => {
  const arr = parseHkiaPayload(SAMPLE_ARRIVALS, '2026-12-19', 'arrival', 'zh_HK').flights;
  assert.equal(normalizeFlightCode('cx 6898'), 'CX6898');
  assert.equal(stripFlightLeadingZeros('PX008'), 'PX8');

  assert.equal(matchesFlightQuery(arr[0], 'px8'), true);
  assert.equal(matchesFlightQuery(arr[0], 'CX6898'), true);
  assert.equal(matchesFlightQuery(arr[1], 'kix'), true);
  assert.equal(matchesFlightQuery(arr[1], '大阪'), true);
  assert.equal(matchesFlightQuery(arr[1], '大阪关西'), true);
  assert.equal(matchesFlightQuery(arr[1], 'EY 6812'), true);
  assert.equal(matchesFlightQuery(arr[1], 'CX999'), false);

  const dep = parseHkiaPayload(SAMPLE_DEPARTURES, '2026-12-19', 'departure', 'zh_HK').flights;
  assert.equal(matchesFlightQuery(dep[0], '东京'), true);

  // Leading-zero normalization must not falsely match longer flight numbers (e.g. HX017 -> HX170 / HX1705)
  const hx017 = { ...dep[0], flightNo: 'HX 017', codeshares: [], allFlightNos: ['HX 017'] };
  const hx170 = { ...dep[0], flightNo: 'HX 170', codeshares: [], allFlightNos: ['HX 170'] };
  const hx1705 = { ...dep[0], flightNo: 'HX 1705', codeshares: [], allFlightNos: ['HX 1705'] };
  assert.equal(matchesFlightQuery(hx017, 'HX017'), true);
  assert.equal(matchesFlightQuery(hx170, 'HX017'), false);
  assert.equal(matchesFlightQuery(hx1705, 'HX017'), false);
});

test('HkiaFlightProvider caches within TTL and deduplicates concurrent in-flight requests', async () => {
  let calls = 0;
  let now = 1_000_000;
  const provider = new HkiaFlightProvider({
    nowFn: () => now,
    cacheTtlMs: 90_000,
    fetchFn: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return new Response(JSON.stringify(SAMPLE_ARRIVALS), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const [first, second] = await Promise.all([
    provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK'),
    provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK'),
  ]);
  assert.equal(calls, 1);
  assert.equal(first.flights.length, second.flights.length);

  // Within TTL: hits cache
  now += 30_000;
  await provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK');
  assert.equal(calls, 1);

  // Past TTL: refetches
  now += 90_001;
  await provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK');
  assert.equal(calls, 2);
});

test('FlightsService searches both directions when q is provided, sorts exact date first, and validates range/rate limit/errors', async () => {
  const fixedNow = new Date('2026-12-19T02:00:00.000Z'); // 2026-12-19 10:00 HKT
  assert.equal(hkTodayString(fixedNow), '2026-12-19');
  assert.equal(isDateInSupportedRange('2026-11-19', fixedNow), true);
  assert.equal(isDateInSupportedRange('2026-11-18', fixedNow), false);
  assert.equal(isDateInSupportedRange('2027-01-02', fixedNow), true);
  assert.equal(isDateInSupportedRange('2027-01-03', fixedNow), false);

  const service = new FlightsService(
    {
      airport: 'HKG',
      async fetchBoard(_date, direction, lang) {
        return parseHkiaPayload(
          direction === 'arrival' ? SAMPLE_ARRIVALS : SAMPLE_DEPARTURES,
          '2026-12-19',
          direction,
          lang,
        );
      },
    },
    undefined,
    { nowFn: () => fixedNow, rateLimitPerMinute: 4 },
  );

  // Dual-direction search for CX sorts by effective time: cross-midnight PX 008/CX 6898 (00:23) comes first,
  // then departure CX 123 (09:15), then arrival CX636 (14:00).
  const result = await service.queryHkg('user-1', { q: 'cx', date: '2026-12-19', direction: 'all', lang: 'zh_HK' });
  assert.equal(result.total, 3);
  assert.equal(result.flights[0].date, '2026-12-18');
  assert.equal(result.flights[0].flightNo, 'PX 008');
  assert.equal(result.flights[1].flightNo, 'CX 123');
  assert.equal(result.flights[1].direction, 'departure');
  assert.equal(result.flights[2].flightNo, 'CX636');
  assert.equal(result.lastUpdatedAt, '2026-12-19T06:12:00+08:00');

  // Empty query with direction=all defaults to arrival board
  const board = await service.queryHkg('user-1', { date: '2026-12-19', direction: 'all', limit: 2 });
  assert.equal(board.direction, 'arrival');
  assert.equal(board.total, 3);
  assert.equal(board.flights.length, 2);

  // Out of range date
  await assert.rejects(
    () => service.queryHkg('user-1', { date: '2027-02-01' }),
    (err: unknown) =>
      err instanceof HttpException &&
      err.getStatus() === HttpStatus.BAD_REQUEST &&
      (err.getResponse() as { code?: string }).code === 'FLIGHT_DATE_OUT_OF_RANGE',
  );

  // 4th call passes; 5th hits rate limit
  await service.queryHkg('user-1', { date: '2026-12-19' });
  await assert.rejects(
    () => service.queryHkg('user-1', { date: '2026-12-19' }),
    (err: unknown) =>
      err instanceof HttpException &&
      err.getStatus() === HttpStatus.TOO_MANY_REQUESTS &&
      (err.getResponse() as { code?: string }).code === 'FLIGHT_RATE_LIMITED',
  );

  // Upstream failure maps to BAD_GATEWAY
  const failing = new FlightsService(
    {
      airport: 'HKG',
      async fetchBoard() {
        throw new Error('timeout');
      },
    },
    undefined,
    { nowFn: () => fixedNow },
  );
  await assert.rejects(
    () => failing.queryHkg('user-2', { date: '2026-12-19' }),
    (err: unknown) =>
      err instanceof HttpException &&
      err.getStatus() === HttpStatus.BAD_GATEWAY &&
      (err.getResponse() as { code?: string }).code === 'FLIGHT_UPSTREAM_UNAVAILABLE',
  );
});

test('HkiaFlightProvider serves stale cache on upstream failure within staleTtlMs and throws once expired', async () => {
  let now = 2_000_000;
  let shouldFail = false;
  const provider = new HkiaFlightProvider({
    nowFn: () => now,
    cacheTtlMs: 90_000,
    staleTtlMs: 1_800_000,
    fetchFn: async () => {
      if (shouldFail) throw new Error('upstream timeout');
      return new Response(JSON.stringify(SAMPLE_ARRIVALS), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const fresh = await provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK');
  assert.equal(fresh.stale, false);
  assert.equal(fresh.flights.length, 3);

  // Past fresh TTL, within 30-min stale TTL: upstream failure falls back to stale cache
  now += 120_000;
  shouldFail = true;
  const stale = await provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK');
  assert.equal(stale.stale, true);
  assert.equal(stale.flights.length, 3);

  // Past 30-min stale TTL: upstream failure throws
  now += 1_800_000;
  await assert.rejects(() => provider.fetchBoard('2026-12-19', 'arrival', 'zh_HK'));
});

test('resolveAirport covers newly added HKG direct destinations', () => {
  assert.equal(resolveAirport('TNA').name, '濟南遙牆');
  assert.equal(resolveAirport('PQC').name, '富國島');
  assert.equal(resolveAirport('KTI').name, '金邊德崇');
  assert.equal(resolveAirport('KWL').name, '桂林兩江');
  assert.equal(resolveAirport('ADL').name, '阿德萊德');
  assert.equal(resolveAirport('CXR').name, '芽莊金蘭');
});

const SAMPLE_MACAU_ARRIVALS = [
  { time: '26-12 08:25', airline: 'CZ', origin: '廣州', flightNo: 'CZ5013', status: '0', date: '26-12-2026' },
  { time: '26-12 10:00', airline: 'TW', origin: '首爾仁川', flightNo: 'TW641', status: '0', date: '26-12-2026' },
  { time: '26-12 10:20', airline: 'FD', origin: '不明城市', flightNo: 'FD775', status: '航班取消', date: '26-12-2026' },
  { time: '26-12 23:30', airline: 'NX', origin: '曼谷', flightNo: 'NX991', status: '航班更改時間 23:20', date: '26-12-2026' },
  { time: '01-01 00:15', airline: 'NX', origin: 'Taipei', flightNo: 'NX621', status: '0', date: '31-12-2026' },
];

const SAMPLE_MACAU_DEPARTURES = [
  {
    time: '26-12 08:00',
    airline: 'NX',
    destination: '台北',
    flightNo: 'NX632',
    gate: '15',
    status: '櫃檯 C1-D5 開放時間為 05:45',
    date: '26-12-2026',
  },
  {
    time: '26-12 21:35',
    airline: 'VZ',
    destination: '曼谷',
    flightNo: 'VZ3733',
    gate: '0',
    status: '已取消',
    date: '26-12-2026',
  },
  {
    time: '26-12 22:25',
    airline: '5J',
    destination: '馬尼拉',
    flightNo: '5J363',
    gate: '6',
    status: '0',
    date: '26-12-2026',
  },
];

test('parseMacauPayload parses array and wrapped payloads, hides sentinel zeros, extracts counters, and formats codes', () => {
  const arr = parseMacauPayload(SAMPLE_MACAU_ARRIVALS, '2026-12-26', 'arrival', 'zh_HK', '2026-12-26T01:00:00.000Z');
  assert.equal(arr.flights.length, 5);
  assert.equal(arr.lastUpdatedAt, '2026-12-26T01:00:00.000Z');

  const gz = arr.flights[0];
  assert.equal(gz.provider, 'AACM');
  assert.equal(gz.airport, 'MFM');
  assert.equal(gz.date, '2026-12-26');
  assert.equal(gz.time, '08:25');
  assert.equal(gz.flightNo, 'CZ 5013');
  assert.equal(gz.status, '預計排班');
  assert.equal(gz.statusTone, 'scheduled');
  assert.deepEqual(gz.origin[0], { code: 'CAN', name: '廣州' });
  assert.deepEqual(gz.destination[0], { code: 'MFM', name: '澳門國際機場' });

  const unknown = arr.flights[2];
  assert.equal(unknown.statusTone, 'cancelled');
  assert.deepEqual(unknown.origin[0], { code: '', name: '不明城市' });

  const rescheduled = arr.flights[3];
  assert.equal(rescheduled.statusTone, 'scheduled');

  const crossYear = arr.flights[4];
  assert.equal(crossYear.date, '2027-01-01');
  assert.equal(crossYear.time, '00:15');
  assert.equal(crossYear.origin[0].code, 'TPE');

  // Envelope `{ data: "[...]" }` format and zh_CN simplification
  const dep = parseMacauPayload(
    { data: JSON.stringify(SAMPLE_MACAU_DEPARTURES), errCode: 0 },
    '2026-12-26',
    'departure',
    'zh_CN',
    null,
  );
  assert.equal(dep.flights.length, 3);
  assert.equal(dep.flights[0].flightNo, 'NX 632');
  assert.equal(dep.flights[0].aisle, 'C1-D5');
  assert.equal(dep.flights[0].gate, '15');
  assert.equal(dep.flights[0].statusTone, 'scheduled');
  assert.equal(dep.flights[0].status, '柜台 C1-D5 开放时间为 05:45');
  assert.equal(dep.flights[0].origin[0].name, '澳门国际机场');

  assert.equal(dep.flights[1].gate, null);
  assert.equal(dep.flights[1].statusTone, 'cancelled');

  assert.equal(dep.flights[2].flightNo, '5J 363');
  assert.equal(dep.flights[2].status, '计划中');
  assert.equal(dep.flights[2].aisle, null);
  assert.equal(dep.flights[2].gate, '6');

  assert.deepEqual(resolveAirportByName('Seoul-Incheon'), { code: 'ICN', name: 'Seoul-Incheon' });
  assert.deepEqual(resolveAirportByName('Unknown Place'), { code: '', name: 'Unknown Place' });
});

test('effectiveFlightSortMs ignores check-in counter open times while honoring rescheduled times', () => {
  const dep = parseMacauPayload(SAMPLE_MACAU_DEPARTURES, '2026-12-26', 'departure', 'zh_HK').flights[0];
  const expected0800 = Date.parse('2026-12-26T00:00:00.000Z');
  assert.equal(effectiveFlightSortMs(dep), expected0800);

  const arr = parseMacauPayload(SAMPLE_MACAU_ARRIVALS, '2026-12-26', 'arrival', 'zh_HK').flights[3];
  const expected2320 = Date.parse('2026-12-26T15:20:00.000Z');
  assert.equal(effectiveFlightSortMs(arr), expected2320);
});

test('MacauFlightProvider sends APPCODE header, caches responses, and falls back to stale cache on failure', async () => {
  let now = 3_000_000;
  let shouldFail = false;
  let seenAuth = '';
  let callCount = 0;

  const provider = new MacauFlightProvider({
    nowFn: () => now,
    cacheTtlMs: 120_000,
    staleTtlMs: 1_800_000,
    appCode: 'test-appcode',
    fetchFn: async (_url, init) => {
      callCount += 1;
      seenAuth = new Headers(init?.headers).get('Authorization') ?? '';
      if (shouldFail) throw new Error('network down');
      return new Response(JSON.stringify(SAMPLE_MACAU_ARRIVALS), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const first = await provider.fetchBoard('2026-12-26', 'arrival', 'zh_HK');
  assert.equal(seenAuth, 'APPCODE test-appcode');
  assert.equal(first.stale, false);
  assert.equal(first.flights.length, 5);
  assert.equal(callCount, 1);

  // Within cache TTL: served without refetching
  now += 60_000;
  const cached = await provider.fetchBoard('2026-12-26', 'arrival', 'zh_HK');
  assert.equal(cached.stale, false);
  assert.equal(callCount, 1);

  // Past fresh TTL, within stale TTL: upstream error returns stale cache
  now += 120_000;
  shouldFail = true;
  const stale = await provider.fetchBoard('2026-12-26', 'arrival', 'zh_HK');
  assert.equal(stale.stale, true);
  assert.equal(stale.flights.length, 5);

  // Blank appCode falls back to default public APPCODE instead of sending empty Authorization
  let fallbackAuth = '';
  const blankCodeProvider = new MacauFlightProvider({
    nowFn: () => now,
    appCode: '   ',
    fetchFn: async (_url, init) => {
      fallbackAuth = new Headers(init?.headers).get('Authorization') ?? '';
      return new Response(JSON.stringify(SAMPLE_MACAU_ARRIVALS), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  await blankCodeProvider.fetchBoard('2026-12-26', 'arrival', 'zh_HK');
  assert.match(fallbackAuth, /^APPCODE [a-f0-9]{32}$/);
});

test('latestUpdatedAt compares parsed timestamps across time zones instead of lexicographic strings', () => {
  assert.equal(
    latestUpdatedAt(['2026-12-26T04:27:00+08:00', '2026-12-25T21:28:00.000Z']),
    '2026-12-25T21:28:00.000Z',
  );
  assert.equal(
    latestUpdatedAt(['2026-12-25T20:00:00.000Z', '2026-12-26T04:27:00+08:00', 'invalid', null]),
    '2026-12-26T04:27:00+08:00',
  );
  assert.equal(latestUpdatedAt([null, undefined, 'not-a-date']), null);
});

test('FlightsService.queryMfm supports dual-direction search, Simplified city matching, and enforces today-only date', async () => {
  const fixedNow = new Date('2026-12-26T01:00:00.000Z'); // 2026-12-26 09:00 UTC+8
  const service = new FlightsService(
    {
      airport: 'HKG',
      async fetchBoard() {
        return { flights: [], lastUpdatedAt: null };
      },
    },
    {
      airport: 'MFM',
      async fetchBoard(_date, direction, lang) {
        return parseMacauPayload(
          direction === 'arrival' ? SAMPLE_MACAU_ARRIVALS : SAMPLE_MACAU_DEPARTURES,
          '2026-12-26',
          direction,
          lang,
          '2026-12-26T01:00:00.000Z',
        );
      },
    },
    { nowFn: () => fixedNow },
  );

  // Simplified query matches Traditional airport name
  const seoul = await service.queryMfm('user-mfm', { q: '首尔', date: '2026-12-26', direction: 'all', lang: 'zh_HK' });
  assert.equal(seoul.airport, 'MFM');
  assert.equal(seoul.total, 1);
  assert.equal(seoul.flights[0].flightNo, 'TW 641');

  // Empty-code airport must not match random IATA substring
  const emptyCodeCheck = await service.queryMfm('user-mfm', { q: 'FD775', date: '2026-12-26', direction: 'all' });
  assert.equal(emptyCodeCheck.total, 1);

  // Non-today date is rejected
  await assert.rejects(
    () => service.queryMfm('user-mfm', { date: '2026-12-27' }),
    (err: unknown) =>
      err instanceof HttpException &&
      err.getStatus() === HttpStatus.BAD_REQUEST &&
      (err.getResponse() as { code?: string }).code === 'FLIGHT_DATE_OUT_OF_RANGE',
  );
});

test('FlightsService.queryAll merges HKG and MFM for today, limits future dates to HKG, and degrades gracefully on single-airport failure', async () => {
  const fixedNow = new Date('2026-12-26T01:00:00.000Z'); // 2026-12-26 09:00 UTC+8
  let macauCalled = 0;

  const hkgPayloadForToday = [
    {
      date: '2026-12-26',
      arrival: true,
      lastUpdatedTime: '2026-12-26T09:00:00+08:00',
      list: [
        {
          time: '09:00',
          flight: [{ no: 'CX 101', airline: 'CPA' }],
          status: '預計 09:00',
          origin: ['NRT'],
          baggage: '5',
          hall: 'A',
          terminal: 'T1',
          stand: 'N1',
        },
      ],
    },
  ];

  const combinedService = new FlightsService(
    {
      airport: 'HKG',
      async fetchBoard(date, direction, lang) {
        return parseHkiaPayload(
          direction === 'arrival' ? hkgPayloadForToday : SAMPLE_DEPARTURES,
          date,
          direction,
          lang,
        );
      },
    },
    {
      airport: 'MFM',
      async fetchBoard(date, direction, lang) {
        macauCalled += 1;
        return parseMacauPayload(
          direction === 'arrival' ? SAMPLE_MACAU_ARRIVALS : SAMPLE_MACAU_DEPARTURES,
          date,
          direction,
          lang,
          '2026-12-26T01:00:00.000Z',
        );
      },
    },
    { nowFn: () => fixedNow },
  );

  // Today's arrivals merge HKG + MFM sorted chronologically (MFM 08:25 before HKG 09:00)
  const todayMerged = await combinedService.queryAll('user-all', { date: '2026-12-26', direction: 'arrival' });
  assert.equal(todayMerged.airport, 'ALL');
  assert.deepEqual(todayMerged.airports, ['HKG', 'MFM']);
  assert.equal(todayMerged.unavailableAirports, undefined);
  assert.equal(todayMerged.flights[0].flightNo, 'CZ 5013');
  assert.equal(todayMerged.flights[0].airport, 'MFM');
  assert.equal(todayMerged.flights[1].flightNo, 'CX 101');
  assert.equal(todayMerged.flights[1].airport, 'HKG');

  // Filtering by "澳门" returns only Macau flights across both directions
  const macauOnly = await combinedService.queryAll('user-all', { date: '2026-12-26', direction: 'all', q: '澳门' });
  assert.ok(macauOnly.total > 0);
  assert.ok(macauOnly.flights.every((item) => item.airport === 'MFM'));

  // Filtering by "香港" returns only HKG flights
  const hkgOnly = await combinedService.queryAll('user-all', { date: '2026-12-26', direction: 'all', q: '香港' });
  assert.ok(hkgOnly.total > 0);
  assert.ok(hkgOnly.flights.every((item) => item.airport === 'HKG'));

  // Tomorrow only queries HKG and never invokes Macau provider
  const callsBeforeTomorrow = macauCalled;
  const tomorrow = await combinedService.queryAll('user-all', { date: '2026-12-27', direction: 'arrival' });
  assert.equal(macauCalled, callsBeforeTomorrow);
  assert.deepEqual(tomorrow.airports, ['HKG']);
  assert.ok(tomorrow.flights.every((item) => item.airport === 'HKG'));

  // Partial failure: MFM down still returns HKG results with unavailableAirports=['MFM']
  const partialService = new FlightsService(
    {
      airport: 'HKG',
      async fetchBoard(date, direction, lang) {
        return parseHkiaPayload(hkgPayloadForToday, date, direction, lang);
      },
    },
    {
      airport: 'MFM',
      async fetchBoard() {
        throw new Error('AACM 503');
      },
    },
    { nowFn: () => fixedNow },
  );
  const partial = await partialService.queryAll('user-partial', { date: '2026-12-26', direction: 'arrival' });
  assert.deepEqual(partial.airports, ['HKG']);
  assert.deepEqual(partial.unavailableAirports, ['MFM']);
  assert.equal(partial.flights.length, 1);
  assert.equal(partial.flights[0].airport, 'HKG');

  // Total failure: both down returns 502 FLIGHT_UPSTREAM_UNAVAILABLE
  const allDown = new FlightsService(
    {
      airport: 'HKG',
      async fetchBoard() {
        throw new Error('HKIA down');
      },
    },
    {
      airport: 'MFM',
      async fetchBoard() {
        throw new Error('AACM down');
      },
    },
    { nowFn: () => fixedNow },
  );
  await assert.rejects(
    () => allDown.queryAll('user-down', { date: '2026-12-26', direction: 'arrival' }),
    (err: unknown) =>
      err instanceof HttpException &&
      err.getStatus() === HttpStatus.BAD_GATEWAY &&
      (err.getResponse() as { code?: string }).code === 'FLIGHT_UPSTREAM_UNAVAILABLE',
  );
});
