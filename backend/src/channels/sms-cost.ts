import type { SmsCostRange } from '@masterdriver/shared';
import type { SmsProviderKind, SmsRoute } from '../../generated/prisma';

export const SMS_PRICE_SCALE = 1_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HK_OFFSET_MS = 8 * 60 * 60 * 1000;

export type SmsCostProviderKey = 'ACCESSYOU' | 'SPUG' | 'SMS253_DOMESTIC' | 'SMS253_INTERNATIONAL';

export interface SmsCostRate {
  unitPriceMicros: number;
  priceCurrency: string;
}

export interface SmsProviderRates {
  ACCESSYOU: SmsCostRate;
  SPUG: SmsCostRate;
  SMS253_DOMESTIC: SmsCostRate;
  SMS253_INTERNATIONAL: SmsCostRate;
}

export interface SmsCostRowInput {
  route: SmsRoute;
  provider: SmsProviderKind;
  countryCode: string;
  purpose: string;
  status: string;
  costMicros: number | null;
  costCurrency: string | null;
  createdAt: Date;
}

export interface CurrencyTotal {
  currency: string;
  amount: number;
}

export interface SmsCostPeriod {
  sent: number;
  otpSent: number;
  testSent: number;
  failed: number;
  unpricedSent: number;
  totals: CurrencyTotal[];
}

export interface SmsProviderCostRow extends SmsCostPeriod {
  key: SmsCostProviderKey;
  provider: SmsProviderKind;
  route: SmsRoute | null;
  currentUnitPrice: number;
  currentCurrency: string;
}

export interface SmsCountryCostRow extends SmsCostPeriod {
  countryCode: string;
}

export interface SmsCostSummary {
  range: SmsCostRange;
  from: string | null;
  to: string;
  periods: {
    today: SmsCostPeriod;
    thisMonth: SmsCostPeriod;
    last30Days: SmsCostPeriod;
  };
  summary: SmsCostPeriod;
  byProvider: SmsProviderCostRow[];
  byCountry: SmsCountryCostRow[];
}

const PROVIDER_ORDER: SmsCostProviderKey[] = ['ACCESSYOU', 'SPUG', 'SMS253_DOMESTIC', 'SMS253_INTERNATIONAL'];
const CURRENCY_ORDER = ['HKD', 'CNY', 'USD'];
const COUNTRY_ORDER = ['+852', '+853', '+86'];

export function toPriceMicros(price: number): number {
  return Math.round(price * SMS_PRICE_SCALE);
}

/** Converts stored integer micros to a displayable number with up to 4 decimal places. */
export function fromPriceMicros(micros: number): number {
  return Math.round(micros / 100) / 10_000;
}

/** Start of today in Hong Kong (UTC+8), as a UTC instant. */
export function startOfHongKongDay(now: Date): Date {
  const shifted = now.getTime() + HK_OFFSET_MS;
  return new Date(shifted - (shifted % DAY_MS) - HK_OFFSET_MS);
}

/** Start of the current month in Hong Kong (UTC+8), as a UTC instant. */
export function startOfHongKongMonth(now: Date): Date {
  const shifted = new Date(now.getTime() + HK_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - HK_OFFSET_MS);
}

export function smsRangeStart(range: SmsCostRange, now: Date): Date | null {
  if (range === 'today') return startOfHongKongDay(now);
  if (range === 'month') return startOfHongKongMonth(now);
  if (range === '30d') return new Date(startOfHongKongDay(now).getTime() - 29 * DAY_MS);
  return null;
}

/** Earliest instant needed so a single query accurately covers today, thisMonth, last30Days, and the requested range. */
export function smsCostQuerySince(range: SmsCostRange, now: Date): Date | null {
  if (range === 'all') return null;
  const monthStart = startOfHongKongMonth(now).getTime();
  const thirtyDaysStart = startOfHongKongDay(now).getTime() - 29 * DAY_MS;
  return new Date(Math.min(monthStart, thirtyDaysStart));
}

function providerKeyOf(provider: SmsProviderKind, route: SmsRoute): SmsCostProviderKey {
  if (provider === 'ACCESSYOU') return 'ACCESSYOU';
  if (provider === 'SPUG') return 'SPUG';
  return route === 'DOMESTIC' ? 'SMS253_DOMESTIC' : 'SMS253_INTERNATIONAL';
}

interface Accumulator {
  sent: number;
  otpSent: number;
  testSent: number;
  failed: number;
  unpricedSent: number;
  microsByCurrency: Map<string, number>;
}

function makeAccumulator(): Accumulator {
  return { sent: 0, otpSent: 0, testSent: 0, failed: 0, unpricedSent: 0, microsByCurrency: new Map() };
}

function addRow(acc: Accumulator, row: SmsCostRowInput, rates: SmsProviderRates) {
  if (row.status !== 'sent') {
    acc.failed += 1;
    return;
  }
  acc.sent += 1;
  if (row.purpose === 'TEST') acc.testSent += 1;
  else acc.otpSent += 1;

  if (row.costMicros !== null && row.costMicros > 0 && row.costCurrency) {
    acc.microsByCurrency.set(row.costCurrency, (acc.microsByCurrency.get(row.costCurrency) ?? 0) + row.costMicros);
    return;
  }
  const fallback = rates[providerKeyOf(row.provider, row.route)];
  if (fallback.unitPriceMicros > 0) {
    acc.microsByCurrency.set(fallback.priceCurrency, (acc.microsByCurrency.get(fallback.priceCurrency) ?? 0) + fallback.unitPriceMicros);
    return;
  }
  acc.unpricedSent += 1;
}

function currencyRank(currency: string): number {
  const index = CURRENCY_ORDER.indexOf(currency);
  return index === -1 ? CURRENCY_ORDER.length : index;
}

function finishAccumulator(acc: Accumulator): SmsCostPeriod {
  const totals: CurrencyTotal[] = [...acc.microsByCurrency.entries()]
    .filter(([, micros]) => micros > 0)
    .sort(([a], [b]) => currencyRank(a) - currencyRank(b) || a.localeCompare(b))
    .map(([currency, micros]) => ({ currency, amount: fromPriceMicros(micros) }));
  return {
    sent: acc.sent,
    otpSent: acc.otpSent,
    testSent: acc.testSent,
    failed: acc.failed,
    unpricedSent: acc.unpricedSent,
    totals,
  };
}

function countryRank(code: string): number {
  const index = COUNTRY_ORDER.indexOf(code);
  return index === -1 ? COUNTRY_ORDER.length : index;
}

/** Aggregates SMS cost totals using integer micros; failed/rejected attempts are never billed. */
export function summarizeSmsCosts(
  rows: SmsCostRowInput[],
  rates: SmsProviderRates,
  range: SmsCostRange,
  now = new Date(),
): SmsCostSummary {
  const todayStart = startOfHongKongDay(now).getTime();
  const monthStart = startOfHongKongMonth(now).getTime();
  const last30Start = todayStart - 29 * DAY_MS;
  const from = smsRangeStart(range, now);
  const fromMs = from ? from.getTime() : null;

  const todayAcc = makeAccumulator();
  const monthAcc = makeAccumulator();
  const last30Acc = makeAccumulator();
  const summaryAcc = makeAccumulator();
  const providerAccs = new Map<SmsCostProviderKey, Accumulator>(PROVIDER_ORDER.map((key) => [key, makeAccumulator()]));
  const countryAccs = new Map<string, Accumulator>();

  for (const row of rows) {
    const ts = row.createdAt.getTime();
    if (ts >= todayStart) addRow(todayAcc, row, rates);
    if (ts >= monthStart) addRow(monthAcc, row, rates);
    if (ts >= last30Start) addRow(last30Acc, row, rates);
    if (fromMs === null || ts >= fromMs) {
      addRow(summaryAcc, row, rates);
      const pKey = providerKeyOf(row.provider, row.route);
      addRow(providerAccs.get(pKey)!, row, rates);
      let cAcc = countryAccs.get(row.countryCode);
      if (!cAcc) {
        cAcc = makeAccumulator();
        countryAccs.set(row.countryCode, cAcc);
      }
      addRow(cAcc, row, rates);
    }
  }

  const byProvider: SmsProviderCostRow[] = PROVIDER_ORDER.map((key) => {
    const rate = rates[key];
    const provider: SmsProviderKind = key === 'ACCESSYOU' ? 'ACCESSYOU' : key === 'SPUG' ? 'SPUG' : 'SMS253';
    const route: SmsRoute | null = key === 'SMS253_DOMESTIC' ? 'DOMESTIC' : key === 'SMS253_INTERNATIONAL' ? 'INTERNATIONAL' : null;
    return {
      key,
      provider,
      route,
      currentUnitPrice: fromPriceMicros(rate.unitPriceMicros),
      currentCurrency: rate.priceCurrency,
      ...finishAccumulator(providerAccs.get(key)!),
    };
  });

  const byCountry: SmsCountryCostRow[] = [...countryAccs.entries()]
    .sort(([a], [b]) => countryRank(a) - countryRank(b) || a.localeCompare(b))
    .map(([countryCode, acc]) => ({ countryCode, ...finishAccumulator(acc) }));

  return {
    range,
    from: from ? from.toISOString() : null,
    to: now.toISOString(),
    periods: {
      today: finishAccumulator(todayAcc),
      thisMonth: finishAccumulator(monthAcc),
      last30Days: finishAccumulator(last30Acc),
    },
    summary: finishAccumulator(summaryAcc),
    byProvider,
    byCountry,
  };
}
