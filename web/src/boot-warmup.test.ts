import assert from 'node:assert/strict';
import test from 'node:test';
import { session } from './api';
import {
  abortLaunchSplash,
  COMPACT_MIN_MS,
  DAILY_SPLASH_KEY,
  FULL_MIN_MS,
  isFastLanePath,
  launchSplash,
  resetLaunchSplashForTest,
  resolveLaunchSplashMode,
  startLaunchGate,
} from './boot-warmup';
import { invalidateAppData } from './cache-events';
import {
  fetchOrdersByRole,
  fetchPoolOrders,
  peekOrdersByRole,
  peekPoolOrders,
  resetWarmupStoreForTest,
} from './warmup-store';

function installMemoryStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  return store;
}

test('isFastLanePath bypasses decorative splash for deep links, push targets, and public pages', () => {
  assert.equal(isFastLanePath('/'), false);
  assert.equal(isFastLanePath('/app'), false);
  assert.equal(isFastLanePath('/app/'), false);
  assert.equal(isFastLanePath('/login?next=/app'), false);
  assert.equal(isFastLanePath('/o/ABC123'), true);
  assert.equal(isFastLanePath('/app/orders/ord_1'), true);
  assert.equal(isFastLanePath('/app/notifications'), true);
  assert.equal(isFastLanePath('/support'), true);
});

test('resolveLaunchSplashMode plays full once per HK day/version, compact on repeat, and skips fast-lane without consuming quota', () => {
  const store = installMemoryStorage();
  const day1 = Date.parse('2026-12-20T09:00:00+08:00');
  const day2 = Date.parse('2026-12-21T09:00:00+08:00');

  // Web & reduced motion always skip without storing daily quota.
  assert.equal(resolveLaunchSplashMode({ isNative: false, path: '/app', appVersion: '1.0.0', reducedMotion: false, nowMs: day1 }), 'skip');
  assert.equal(resolveLaunchSplashMode({ isNative: true, path: '/app', appVersion: '1.0.0', reducedMotion: true, nowMs: day1 }), 'skip');
  assert.equal(resolveLaunchSplashMode({ isNative: true, path: '/o/CODE1', appVersion: '1.0.0', reducedMotion: false, nowMs: day1 }), 'skip');
  assert.equal(store.get(DAILY_SPLASH_KEY), undefined, 'skipped launches must not consume daily full animation quota');

  // First cold open of HK day -> full (2.1s).
  assert.equal(resolveLaunchSplashMode({ isNative: true, path: '/app', appVersion: '1.0.0', reducedMotion: false, nowMs: day1 }), 'full');
  assert.equal(FULL_MIN_MS, 2_100);

  // Second cold open same HK day & version -> compact (1.1s).
  assert.equal(resolveLaunchSplashMode({ isNative: true, path: '/app', appVersion: '1.0.0', reducedMotion: false, nowMs: day1 + 60_000 }), 'compact');
  assert.equal(COMPACT_MIN_MS, 1_100);

  // Next HK day resets to full.
  assert.equal(resolveLaunchSplashMode({ isNative: true, path: '/app', appVersion: '1.0.0', reducedMotion: false, nowMs: day2 }), 'full');

  // App version upgrade same day resets to full.
  assert.equal(resolveLaunchSplashMode({ isNative: true, path: '/app', appVersion: '1.0.1', reducedMotion: false, nowMs: day2 + 60_000 }), 'full');
});

test('warmup-store deduplicates concurrent requests, serves synchronous peeks, and invalidates on dataVersion bump', async () => {
  resetWarmupStoreForTest();
  session.user = { id: 'drv_1', code: 'ABCDEF', countryCode: '+852', phone: '91234567', locale: 'zh-Hant' };

  const previousFetch = globalThis.fetch;
  let ordersCalls = 0;
  let poolCalls = 0;
  globalThis.fetch = ((url: string) => {
    if (String(url).includes('/orders/pool')) {
      poolCalls += 1;
      return Promise.resolve(new Response(JSON.stringify([{ id: 'pool_1' }]), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    ordersCalls += 1;
    return Promise.resolve(new Response(JSON.stringify([{ id: 'ord_1' }]), { status: 200, headers: { 'content-type': 'application/json' } }));
  }) as typeof fetch;

  try {
    const [a, b, p1, p2] = await Promise.all([
      fetchOrdersByRole<{ id: string }>('claimed'),
      fetchOrdersByRole<{ id: string }>('claimed'),
      fetchPoolOrders<{ id: string }>(''),
      fetchPoolOrders<{ id: string }>(''),
    ]);
    assert.equal(ordersCalls, 1, 'concurrent claimed requests share one fetch');
    assert.equal(poolCalls, 1, 'concurrent pool requests share one fetch');
    assert.deepEqual(a, [{ id: 'ord_1' }]);
    assert.deepEqual(b, [{ id: 'ord_1' }]);
    assert.deepEqual(p1, [{ id: 'pool_1' }]);
    assert.deepEqual(p2, [{ id: 'pool_1' }]);

    assert.deepEqual(peekOrdersByRole<{ id: string }>('claimed'), [{ id: 'ord_1' }]);
    assert.deepEqual(peekPoolOrders<{ id: string }>(), [{ id: 'pool_1' }]);

    // Invalidation clears peeks immediately.
    invalidateAppData('orders');
    assert.equal(peekOrdersByRole('claimed'), null);
    assert.equal(peekPoolOrders(), null);
  } finally {
    globalThis.fetch = previousFetch;
    session.user = null;
    resetWarmupStoreForTest();
  }
});

test('startLaunchGate respects min duration, enforces max cap timeout on weak network, and supports instant abort', async () => {
  // Fast network still waits at least minMs.
  resetLaunchSplashForTest();
  launchSplash.active = true;
  launchSplash.mode = 'full';
  const startFast = Date.now();
  const fastOutcome = await startLaunchGate({ minMs: 40, maxMs: 200, prewarm: async () => undefined });
  assert.equal(fastOutcome, 'ready');
  assert.equal(launchSplash.readyToExit, true);
  assert.equal(launchSplash.timedOut, false);
  assert.ok(Date.now() - startFast >= 30);

  // Slow network unlocks at maxMs safety cap.
  resetLaunchSplashForTest();
  launchSplash.active = true;
  launchSplash.mode = 'full';
  const slowOutcome = await startLaunchGate({
    minMs: 30,
    maxMs: 80,
    prewarm: () => new Promise<void>((resolve) => setTimeout(resolve, 400)),
  });
  assert.equal(slowOutcome, 'timeout');
  assert.equal(launchSplash.timedOut, true);
  assert.equal(launchSplash.readyToExit, true);

  // Mid-animation abort (deep link) releases immediately.
  resetLaunchSplashForTest();
  launchSplash.active = true;
  launchSplash.mode = 'full';
  const startAbort = Date.now();
  const pending = startLaunchGate({
    minMs: 500,
    maxMs: 800,
    prewarm: () => new Promise<void>((resolve) => setTimeout(resolve, 600)),
  });
  setTimeout(() => abortLaunchSplash(), 15);
  const abortOutcome = await pending;
  assert.equal(abortOutcome, 'aborted');
  assert.equal(launchSplash.aborted, true);
  assert.ok(Date.now() - startAbort < 200);
  resetLaunchSplashForTest();
});
