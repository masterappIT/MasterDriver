import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fromPriceMicros,
  smsCostQuerySince,
  smsRangeStart,
  startOfHongKongDay,
  startOfHongKongMonth,
  summarizeSmsCosts,
  toPriceMicros,
  type SmsCostRowInput,
  type SmsProviderRates,
} from './sms-cost';

const RATES: SmsProviderRates = {
  ACCESSYOU: { unitPriceMicros: 300_000, priceCurrency: 'HKD' },
  SPUG: { unitPriceMicros: 0, priceCurrency: 'CNY' },
  SMS253_DOMESTIC: { unitPriceMicros: 50_000, priceCurrency: 'CNY' },
  SMS253_INTERNATIONAL: { unitPriceMicros: 280_000, priceCurrency: 'HKD' },
};

test('toPriceMicros and fromPriceMicros preserve 4 decimal places accurately', () => {
  assert.equal(toPriceMicros(0.3), 300_000);
  assert.equal(fromPriceMicros(300_000), 0.3);
  assert.equal(toPriceMicros(0.0455), 45_500);
  assert.equal(fromPriceMicros(45_500), 0.0455);
  assert.equal(fromPriceMicros(300_000 + 300_000 + 300_000), 0.9);
});

test('Hong Kong day/month boundaries handle UTC+8 rollover and year change', () => {
  // 2026-12-31T16:00:00Z is 2027-01-01 00:00:00 HKT.
  const newYearHkt = new Date('2026-12-31T16:00:00Z');
  assert.equal(startOfHongKongDay(newYearHkt).toISOString(), '2026-12-31T16:00:00.000Z');
  assert.equal(startOfHongKongMonth(newYearHkt).toISOString(), '2026-12-31T16:00:00.000Z');

  // 1 minute earlier is still 2026-12-31 23:59:00 HKT.
  const beforeMidnightHkt = new Date('2026-12-31T15:59:00Z');
  assert.equal(startOfHongKongDay(beforeMidnightHkt).toISOString(), '2026-12-30T16:00:00.000Z');
  assert.equal(startOfHongKongMonth(beforeMidnightHkt).toISOString(), '2026-11-30T16:00:00.000Z');

  assert.equal(smsRangeStart('all', newYearHkt), null);
  assert.equal(smsCostQuerySince('all', newYearHkt), null);
  assert.equal(smsCostQuerySince('today', newYearHkt)?.toISOString(), '2026-12-02T16:00:00.000Z');
});

test('summarizeSmsCosts separates currencies, keeps snapshots, skips failed rows, and tracks unpriced sends', () => {
  const now = new Date('2026-12-21T03:00:00Z'); // 2026-12-21 11:00 HKT
  const rows: SmsCostRowInput[] = [
    // Today: AccessYou sent with snapshot cost (0.35 HKD overrides current 0.30 HKD).
    {
      route: 'INTERNATIONAL',
      provider: 'ACCESSYOU',
      countryCode: '+852',
      purpose: 'OTP',
      status: 'sent',
      costMicros: 350_000,
      costCurrency: 'HKD',
      createdAt: new Date('2026-12-21T01:00:00Z'),
    },
    // Today: AccessYou sent with null snapshot -> falls back to current rate (0.30 HKD).
    {
      route: 'INTERNATIONAL',
      provider: 'ACCESSYOU',
      countryCode: '+853',
      purpose: 'TEST',
      status: 'sent',
      costMicros: null,
      costCurrency: null,
      createdAt: new Date('2026-12-21T02:00:00Z'),
    },
    // Today: AccessYou rejected -> excluded from cost, counted as failed.
    {
      route: 'INTERNATIONAL',
      provider: 'ACCESSYOU',
      countryCode: '+852',
      purpose: 'TEST',
      status: 'rejected',
      costMicros: null,
      costCurrency: null,
      createdAt: new Date('2026-12-21T02:10:00Z'),
    },
    // This month (earlier): 253 DOMESTIC sent (0.05 CNY).
    {
      route: 'DOMESTIC',
      provider: 'SMS253',
      countryCode: '+86',
      purpose: 'OTP',
      status: 'sent',
      costMicros: null,
      costCurrency: null,
      createdAt: new Date('2026-12-10T05:00:00Z'),
    },
    // This month (earlier): Spug sent with unpriced rate (0 CNY).
    {
      route: 'DOMESTIC',
      provider: 'SPUG',
      countryCode: '+86',
      purpose: 'OTP',
      status: 'sent',
      costMicros: null,
      costCurrency: null,
      createdAt: new Date('2026-12-11T05:00:00Z'),
    },
    // Older than 30 days, only included in 'all'.
    {
      route: 'INTERNATIONAL',
      provider: 'SMS253',
      countryCode: '+852',
      purpose: 'OTP',
      status: 'sent',
      costMicros: 280_000,
      costCurrency: 'HKD',
      createdAt: new Date('2026-10-01T05:00:00Z'),
    },
  ];

  const month = summarizeSmsCosts(rows, RATES, 'month', now);
  assert.deepEqual(month.periods.today, {
    sent: 2,
    otpSent: 1,
    testSent: 1,
    failed: 1,
    unpricedSent: 0,
    totals: [{ currency: 'HKD', amount: 0.65 }],
  });
  assert.deepEqual(month.summary, {
    sent: 4,
    otpSent: 3,
    testSent: 1,
    failed: 1,
    unpricedSent: 1,
    totals: [
      { currency: 'HKD', amount: 0.65 },
      { currency: 'CNY', amount: 0.05 },
    ],
  });
  assert.deepEqual(month.byProvider.map((p) => p.key), ['ACCESSYOU', 'SPUG', 'SMS253_DOMESTIC', 'SMS253_INTERNATIONAL']);
  assert.equal(month.byProvider.find((p) => p.key === 'SMS253_DOMESTIC')!.currentUnitPrice, 0.05);
  assert.equal(month.byProvider.find((p) => p.key === 'SMS253_INTERNATIONAL')!.currentUnitPrice, 0.28);
  assert.deepEqual(month.byProvider.find((p) => p.key === 'SMS253_INTERNATIONAL')!.totals, []);
  assert.deepEqual(month.byCountry.map((c) => c.countryCode), ['+852', '+853', '+86']);
  assert.equal(month.byCountry.find((c) => c.countryCode === '+86')!.unpricedSent, 1);

  const all = summarizeSmsCosts(rows, RATES, 'all', now);
  assert.deepEqual(all.summary.totals, [
    { currency: 'HKD', amount: 0.93 },
    { currency: 'CNY', amount: 0.05 },
  ]);
});
