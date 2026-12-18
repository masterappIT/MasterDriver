import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpException, HttpStatus } from '@nestjs/common';
import {
  FlightsService,
  hkTodayString,
  isDateInSupportedRange,
  matchesFlightQuery,
  normalizeFlightCode,
  stripFlightLeadingZeros,
} from './flights.service';
import { classifyFlightStatusTone, HkiaFlightProvider, parseHkiaPayload } from './hkia-flight.provider';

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
  assert.equal(matchesFlightQuery(arr[1], 'EY 6812'), true);
  assert.equal(matchesFlightQuery(arr[1], 'CX999'), false);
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
    { nowFn: () => fixedNow, rateLimitPerMinute: 4 },
  );

  // Dual-direction search for CX finds both departure CX 123 (exact date), arrival CX636 (exact date), and carryover CX 6898 (2026-12-18)
  const result = await service.queryHkg('user-1', { q: 'cx', date: '2026-12-19', direction: 'all', lang: 'zh_HK' });
  assert.equal(result.total, 3);
  assert.equal(result.flights[0].flightNo, 'CX 123');
  assert.equal(result.flights[0].direction, 'departure');
  assert.equal(result.flights[1].flightNo, 'CX636');
  assert.equal(result.flights[2].date, '2026-12-18');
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
