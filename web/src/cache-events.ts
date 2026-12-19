import { reactive } from 'vue';

/**
 * Lightweight invalidation bus so <KeepAlive> tabs know when server or local writes
 * changed orders, bookings, carpools, deals or profile data.
 */
export const dataVersion = reactive({
  orders: 0,
  all: 0,
});

export function invalidateAppData(scope: 'orders' | 'all' = 'orders') {
  dataVersion.orders += 1;
  if (scope === 'all') dataVersion.all += 1;
}

const IGNORED_WRITE_PREFIXES = [
  '/public/load-report',
  '/public/ads/impressions',
  '/notifications/read',
  '/me/update-notice/seen',
  '/me/push-tokens',
];

/** Returns true when a successful non-GET request should invalidate cached tab data. */
export function shouldInvalidateOnWrite(path: string): boolean {
  const clean = path.split('?')[0];
  const normalized = clean.startsWith('/api/') ? clean.slice(4) : clean;
  return !IGNORED_WRITE_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`));
}
